import assert from "node:assert/strict";
import { test } from "node:test";
import { EpicSchema, getEpicRpc, listEpicsRpc } from "../shared/gitlab.ts";
import {
  parseEpicReference,
  toEpic,
  withEpicRelations,
  type GitLabEpic,
} from "../server/epic-model.ts";
import { getEpic, listEpics, searchEpicAttachments } from "../server/epics.ts";
import { GlabError } from "../server/glab.ts";

const host = "gitlab.example.com";
const settings = { host, glabPath: "" };
const raw = (overrides: Partial<GitLabEpic> = {}): GitLabEpic => ({
  id: 15,
  iid: 2,
  title: "Delivery",
  state: "opened",
  web_url: `https://${host}/groups/team/platform/-/epics/2`,
  description: "Plan",
  labels: ["roadmap", { name: "priority", color: "#ff0000" }],
  updated_at: "2026-12-01T00:00:00Z",
  ...overrides,
});
function fake(
  handler: (endpoint: string) => unknown,
): typeof import("../server/glab.ts").glabApi {
  return async <T>(_host: string, endpoint: string): Promise<T> =>
    handler(endpoint) as T;
}
const group = { id: 10, full_path: "team/platform", parent_id: 1 };
const ancestor = { id: 1, full_path: "team", parent_id: null };

test("epic references distinguish group epics from project issues and reject unsafe hosts", () => {
  assert.deepEqual(parseEpicReference("team/platform&15"), {
    group: "team/platform",
    iid: 15,
  });
  assert.deepEqual(
    parseEpicReference(`https://${host}/groups/team/platform/-/epics/15`),
    { host, group: "team/platform", iid: 15 },
  );
  for (const value of [
    "team#15",
    "team&0",
    "file:///groups/team/-/epics/15",
    `https://${host}/team/project/-/issues/15`,
  ])
    assert.equal(parseEpicReference(value), null);
  assert.throws(() =>
    getEpicRpc.input.parse({
      kind: "epic",
      host: "--evil",
      group: "team",
      iid: 1,
    }),
  );
});

test("epic conversion preserves group, labels, inherited dates and bounded description", () => {
  const epic = toEpic(
    host,
    raw({
      description: "x".repeat(20_001),
      start_date_is_fixed: false,
      start_date_from_inherited_source: "2026-12-01",
      due_date_is_fixed: true,
      due_date_fixed: "2026-12-30",
    }),
    "wrong",
  );
  EpicSchema.parse(epic);
  assert.equal(epic.groupPath, "team/platform");
  assert.equal(epic.projectPath, "");
  assert.equal(epic.reference, "team/platform&2");
  assert.equal(epic.startDate, "2026-12-01");
  assert.equal(epic.dueDate, "2026-12-30");
  assert.equal(epic.labels[1].color, "#ff0000");
  assert.equal(epic.description.length, 20_000);
  assert.match(epic.attachment.text, /description truncated/);
  assert.equal(epic.attachment.resourceType, "gitlab-epic");
});

test("list walks ancestors, encodes search and keeps source groups", async () => {
  const calls: string[] = [];
  const api = fake((endpoint) => {
    calls.push(endpoint);
    if (endpoint === "groups/team%2Fplatform") return group;
    if (endpoint === "groups/1") return ancestor;
    if (endpoint.startsWith("groups/10/epics?")) return [raw()];
    if (endpoint.startsWith("groups/1/epics?"))
      return [
        raw({
          id: 31,
          iid: 8,
          web_url: `https://${host}/groups/team/-/epics/8`,
        }),
      ];
    throw new Error(endpoint);
  });
  const result = await listEpics(
    { group: "team/platform", state: "closed", search: "release & plan" },
    settings,
    api,
  );
  listEpicsRpc.output.parse(result);
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(
    result.epics.map((epic) => epic.groupPath),
    ["team/platform", "team"],
  );
  assert.ok(
    calls.some((endpoint) =>
      endpoint.includes("state=closed&search=release+%26+plan"),
    ),
  );
  assert.ok(
    calls.some((endpoint) =>
      endpoint.includes("include_descendant_groups=false"),
    ),
  );
});

test("403/404 skip unsupported groups, but authentication errors stay visible", async () => {
  for (const kind of ["forbidden", "not_found"] as const) {
    const result = await listEpics(
      { group: "team/platform", state: "opened", search: "" },
      settings,
      fake((endpoint) => {
        if (endpoint === "groups/team%2Fplatform") return group;
        if (endpoint === "groups/1") return ancestor;
        if (endpoint.startsWith("groups/10/epics?"))
          throw new GlabError(kind, "unavailable");
        return [raw({ id: 31 })];
      }),
    );
    assert.equal(result.status, "ok");
    if (result.status === "ok") assert.equal(result.warnings.length, 1);
  }
  const unavailable = await listEpics(
    { group: "team", state: "all", search: "" },
    settings,
    fake(() => {
      throw new GlabError("not_found", "404");
    }),
  );
  assert.equal(unavailable.status, "unavailable");
  const auth = await listEpics(
    { group: "team", state: "all", search: "" },
    settings,
    fake(() => {
      throw new GlabError("auth", "401", host);
    }),
  );
  assert.equal(auth.status, "needs_login");
});

test("detail resolves parent, children, linked issues and non-system discussion into attachment", async () => {
  const result = await getEpic(
    { kind: "epic", host, group: "team/platform", iid: 2 },
    settings,
    fake((endpoint) => {
      if (endpoint === "groups/team%2Fplatform/epics/2")
        return raw({ parent_id: 31 });
      if (endpoint.includes("/epics/2/epics?"))
        return [raw({ id: 99, iid: 3, title: "Child" })];
      if (endpoint.includes("/epics/2/issues?"))
        return [
          {
            id: 42,
            iid: 5,
            title: "Implement",
            state: "opened",
            description: null,
            labels: [],
            author: null,
            assignees: [],
            updated_at: "",
            web_url: `https://${host}/team/other/-/issues/5`,
          },
        ];
      if (endpoint.includes("/epics/15/notes?"))
        return [
          {
            id: 1,
            body: "Proceed",
            system: false,
            author: { username: "alice" },
            created_at: "2026-12-01",
          },
          { id: 2, system: true },
        ];
      if (endpoint === "groups/team%2Fplatform") return group;
      if (endpoint === "groups/1") return ancestor;
      if (endpoint.startsWith("groups/10/epics?")) return [];
      if (endpoint.startsWith("groups/1/epics?"))
        return [
          raw({
            id: 31,
            iid: 8,
            title: "Parent",
            web_url: `https://${host}/groups/team/-/epics/8`,
          }),
        ];
      throw new Error(endpoint);
    }),
  );
  getEpicRpc.output.parse(result);
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.equal(result.epic.parent?.groupPath, "team");
  assert.equal(result.issues[0].projectPath, "team/other");
  assert.equal(result.comments.length, 1);
  assert.match(
    result.epic.attachment.text,
    /Child epics \(1\):\n- team\/platform&3: Child/,
  );
  assert.match(result.epic.attachment.text, /team\/other#5: Implement/);
  assert.match(result.epic.attachment.text, /Parent epic: team&8: Parent/);
});

test("missing optional endpoints produce explicit incomplete-data warnings, not empty success claims", async () => {
  const result = await getEpic(
    { kind: "epic", host, group: "team/platform", iid: 2 },
    settings,
    fake((endpoint) => {
      if (endpoint.endsWith("/epics/2")) return raw();
      throw new GlabError("not_found", "404");
    }),
  );
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.equal(result.warnings.length, 3);
  assert.match(result.epic.attachment.text, /Incomplete data:/);
  assert.deepEqual(result.comments, []);
});

test("pagination reads subsequent pages and labels the bound", async () => {
  let count = 0;
  const result = await getEpic(
    { kind: "epic", host, group: "team/platform", iid: 2 },
    settings,
    fake((endpoint) => {
      if (endpoint.endsWith("/epics/2")) return raw();
      if (endpoint.includes("/epics/2/epics?")) {
        count++;
        return Array.from({ length: 100 }, (_, i) =>
          raw({ id: count * 100 + i }),
        );
      }
      return [];
    }),
  );
  assert.equal(count, 10);
  if (result.status !== "ok") assert.fail(JSON.stringify(result));
  assert.equal(result.children.length, 1000);
  assert.match(result.warnings[0], /first 1000/);
  assert.match(
    withEpicRelations(toEpic(host, raw(), "team"), [], [], ["Unavailable"])
      .attachment.text,
    /Unavailable/,
  );
});

test("workspace lookup uses the remote host and API namespace, including personal namespaces", async () => {
  const input = {
    directory: "/workspace",
    state: "opened" as const,
    search: "",
  };
  const remoteOf = async () => ({
    host: "workspace.example.com",
    path: "team/platform/project",
  });
  const calls: string[] = [];
  const api: typeof import("../server/glab.ts").glabApi = async <T>(
    requestHost: string,
    endpoint: string,
  ): Promise<T> => {
    assert.equal(requestHost, "workspace.example.com");
    calls.push(endpoint);
    if (endpoint === "projects/team%2Fplatform%2Fproject")
      return { namespace: { kind: "group", id: 10 } } as T;
    if (endpoint === "groups/10") return group as T;
    if (endpoint === "groups/1") return ancestor as T;
    return [] as T;
  };
  const result = await listEpics(input, settings, api, remoteOf);
  assert.equal(result.status, "ok");
  assert.ok(calls.includes("groups/10"));
  const personal = await listEpics(
    input,
    settings,
    fake(() => ({ namespace: { kind: "user", id: 10 } })),
    remoteOf,
  );
  assert.equal(personal.status, "unavailable");
});

test("a 401 on optional detail data stops the fetch instead of being hidden as unsupported", async () => {
  const calls: string[] = [];
  const result = await getEpic(
    { kind: "epic", host, group: "team/platform", iid: 2 },
    settings,
    fake((endpoint) => {
      calls.push(endpoint);
      if (endpoint.endsWith("/epics/2")) return raw();
      throw new GlabError("auth", "401", host);
    }),
  );
  assert.equal(result.status, "needs_login");
  assert.ok(calls.length <= 4);
});

test("inaccessible group metadata only leaves a parent warning after the epic was read", async () => {
  const result = await getEpic(
    { kind: "epic", host, group: "team/platform", iid: 2 },
    settings,
    fake((endpoint) => {
      if (endpoint.endsWith("/epics/2")) return raw({ parent_id: 31 });
      if (endpoint === "groups/team%2Fplatform")
        throw new GlabError("forbidden", "403");
      return [];
    }),
  );
  assert.equal(result.status, "ok");
  if (result.status === "ok")
    assert.match(result.warnings[0], /Parent epic is inaccessible/);
});

test("epic attachment search loads relation summaries and surfaces unavailable errors", async () => {
  const api = fake((endpoint) => (endpoint.endsWith("/epics/2") ? raw() : []));
  const result = await searchEpicAttachments(
    { query: "team/platform&2" },
    settings,
    api,
  );
  assert.match(result.items[0].text, /Child epics \(0\)/);
  assert.match(result.items[0].text, /Linked issues \(0\)/);
  await assert.rejects(
    searchEpicAttachments(
      { query: "team/platform&2" },
      settings,
      fake(() => {
        throw new GlabError("forbidden", "403");
      }),
    ),
    /requires Premium\/Ultimate/,
  );
});

test("parent links resolve unrelated groups using the configured API host and group metadata", async () => {
  for (const link of [
    `https://${host}:8443/api/v4/groups/39/epics/31`,
    "https://another.example.com:9443/gitlab/api/v4/groups/39/epics/31?ignored=true#fragment",
    "/api/v4/groups/39/epics/31",
  ]) {
    const calls: string[] = [];
    const api: typeof import("../server/glab.ts").glabApi = async <T>(
      requestHost: string,
      endpoint: string,
    ): Promise<T> => {
      assert.equal(requestHost, host);
      calls.push(endpoint);
      if (endpoint === "groups/team%2Fplatform/epics/2")
        return raw({ parent_id: 118, _links: { parent: link } }) as T;
      if (endpoint === "groups/39/epics/31")
        return raw({
          id: 118,
          iid: 31,
          title: "Cross-group parent",
          web_url: `https://${host}/groups/39/-/work_items/31`,
        }) as T;
      if (endpoint === "groups/39")
        return { id: 39, full_path: "other/roadmap", parent_id: null } as T;
      if (
        endpoint.includes("/epics/2/epics?") ||
        endpoint.includes("/epics/2/issues?") ||
        endpoint.includes("/epics/15/notes?")
      )
        return [] as T;
      assert.fail(`Unexpected ancestor scan or endpoint: ${endpoint}`);
    };
    const result = await getEpic(
      { kind: "epic", host, group: "team/platform", iid: 2 },
      settings,
      api,
    );
    assert.equal(result.status, "ok");
    if (result.status !== "ok") continue;
    assert.equal(result.epic.parent?.iid, 31);
    assert.equal(result.epic.parent?.groupPath, "other/roadmap");
    assert.deepEqual(result.warnings, []);
    assert.match(result.epic.attachment.text, /Parent epic: other\/roadmap&31/);
    assert.ok(calls.includes("groups/39/epics/31"));
    assert.ok(calls.includes("groups/39"));
  }
});

test("403/404 from the parent link or its group metadata fall back to ancestor lookup", async () => {
  for (const kind of ["forbidden", "not_found"] as const) {
    for (const failedEndpoint of ["groups/39/epics/31", "groups/39"]) {
      const calls: string[] = [];
      const result = await getEpic(
        { kind: "epic", host, group: "team/platform", iid: 2 },
        settings,
        fake((endpoint) => {
          calls.push(endpoint);
          if (endpoint === "groups/team%2Fplatform/epics/2")
            return raw({
              parent_id: 118,
              _links: { parent: `https://${host}/api/v4/groups/39/epics/31` },
            });
          if (endpoint === failedEndpoint)
            throw new GlabError(kind, "unavailable");
          if (endpoint === "groups/39/epics/31")
            return raw({ id: 118, iid: 31 });
          if (endpoint === "groups/team%2Fplatform") return group;
          if (endpoint === "groups/1") return ancestor;
          if (endpoint.startsWith("groups/1/epics?"))
            return [
              raw({
                id: 118,
                iid: 31,
                web_url: `https://${host}/groups/team/-/epics/31`,
              }),
            ];
          return [];
        }),
      );
      assert.equal(result.status, "ok");
      if (result.status !== "ok") continue;
      assert.equal(result.epic.parent?.groupPath, "team");
      assert.deepEqual(result.warnings, []);
      assert.ok(
        calls.indexOf(failedEndpoint) < calls.indexOf("groups/team%2Fplatform"),
      );
    }
  }
});

test("malformed parent links retain ancestor compatibility", async () => {
  const result = await getEpic(
    { kind: "epic", host, group: "team/platform", iid: 2 },
    settings,
    fake((endpoint) => {
      if (endpoint === "groups/team%2Fplatform/epics/2")
        return raw({ parent_id: 118, _links: { parent: "https://[invalid" } });
      if (endpoint === "groups/team%2Fplatform") return group;
      if (endpoint === "groups/1") return ancestor;
      if (endpoint.startsWith("groups/10/epics?"))
        return [raw({ id: 118, iid: 31 })];
      return [];
    }),
  );
  assert.equal(result.status, "ok");
  if (result.status === "ok") assert.equal(result.epic.parent?.iid, 31);
});

test("authentication failures from parent links remain visible without ancestor fallback", async () => {
  const result = await getEpic(
    { kind: "epic", host, group: "team/platform", iid: 2 },
    settings,
    fake((endpoint) => {
      if (endpoint === "groups/team%2Fplatform/epics/2")
        return raw({
          parent_id: 118,
          _links: { parent: `https://${host}/api/v4/groups/39/epics/31` },
        });
      if (endpoint === "groups/39/epics/31")
        throw new GlabError("auth", "401", host);
      if (endpoint === "groups/team%2Fplatform")
        assert.fail("Must not fall back on authentication errors");
      return [];
    }),
  );
  assert.equal(result.status, "needs_login");
});

test("child epics and linked issues keep their own group and project across unrelated groups", async () => {
  const result = await getEpic(
    { kind: "epic", host, group: "team/platform", iid: 2 },
    settings,
    fake((endpoint) => {
      if (endpoint === "groups/team%2Fplatform/epics/2") return raw();
      if (endpoint.includes("/epics/2/epics?"))
        return [
          raw({
            id: 99,
            iid: 7,
            web_url: `https://${host}/groups/other/children/-/epics/7`,
          }),
        ];
      if (endpoint.includes("/epics/2/issues?"))
        return [
          {
            id: 42,
            iid: 5,
            title: "Linked",
            state: "opened",
            description: null,
            labels: [],
            author: null,
            assignees: [],
            updated_at: "",
            web_url: `https://${host}/other/project/-/issues/5`,
          },
        ];
      return [];
    }),
  );
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.equal(result.children[0].groupPath, "other/children");
  assert.equal(result.issues[0].projectPath, "other/project");
  assert.match(result.epic.attachment.text, /other\/children&7/);
  assert.match(result.epic.attachment.text, /other\/project#5/);
});

test('review #4: epic/work-item URLs preserve namespace across deployment prefixes',()=>{
  for(const kind of ['epics','work_items']){
    assert.deepEqual(parseEpicReference(`https://${host}:8443/gitlab/groups/other/sub/-/${kind}/42`),{host:`${host}:8443`,group:'other/sub',iid:42});
    assert.deepEqual(parseEpicReference(`https://${host}/groups/other/sub/-/${kind}/42`),{host,group:'other/sub',iid:42});
  }
});

test('review #4: child work-item URLs resolve their own group and unknown URLs never use the current group',async()=>{
  const result=await getEpic({kind:'epic',host,group:'team/platform',iid:2},settings,fake(endpoint=>{
    if(endpoint.endsWith('/epics/2'))return raw();
    if(endpoint.includes('/epics/2/epics?'))return [raw({id:9,iid:42,web_url:`https://${host}/gitlab/groups/other/sub/-/work_items/42`}),raw({id:10,iid:43,web_url:'https://example.com/unrecognized'})];
    return [];
  }));
  assert.equal(result.status,'ok');if(result.status!=='ok')return;
  assert.equal(result.children.length,1);assert.equal(result.children[0].groupPath,'other/sub');
  assert.match(result.warnings[0],/Source group unavailable for child epic 43/);
  assert.ok(!result.epic.attachment.text.includes('team/platform&43'));
});

test('review #4: an exact work-item attachment URL targets the right REST group with a deployment prefix',async()=>{
  const calls:string[]=[];
  const result=await searchEpicAttachments({query:`https://${host}/gitlab/groups/other/sub/-/work_items/42`},settings,fake(endpoint=>{
    calls.push(endpoint);if(endpoint==='groups/other%2Fsub/epics/42')return raw({iid:42,web_url:`https://${host}/gitlab/groups/other/sub/-/work_items/42`});return [];
  }));
  assert.equal(result.items[0].identifier,'other/sub&42');assert.equal(calls[0],'groups/other%2Fsub/epics/42');
});
