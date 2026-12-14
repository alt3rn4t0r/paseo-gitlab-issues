import assert from "node:assert/strict";
import { test } from "node:test";
import {
  probeEpicCapability,
  epicCapability,
} from "../server/epic-capability.ts";
import { searchAvailableEpicAttachments, listEpics } from "../server/epics.ts";
import { accessibleEpicGroups } from "../server/epic-search.ts";
import { GlabError, type glabApi } from "../server/glab.ts";
const settings = { host: "gitlab.example.com", glabPath: "" };
function fake(
  handler: (endpoint: string, query: string) => unknown,
): typeof glabApi {
  return async <T>(_host, endpoint, _path, fields = {}): Promise<T> =>
    handler(endpoint, fields.query ?? "") as T;
}

test("only explicit CE metadata hides Epics, with one cached probe and silent attachments", async () => {
  let calls = 0;
  const api = fake((endpoint) => {
    calls++;
    assert.equal(endpoint, "metadata");
    return { enterprise: false };
  });
  assert.equal(await probeEpicCapability(settings, api), "unsupported");
  assert.equal(await probeEpicCapability(settings, api), "unsupported");
  assert.equal(calls, 1);
  assert.deepEqual(
    await searchAvailableEpicAttachments({ query: "" }, settings, api),
    { items: [] },
  );
  assert.deepEqual(
    await searchAvailableEpicAttachments({ query: "team&1" }, settings, api),
    { items: [] },
  );
  assert.equal(calls, 1);
});

test("EE always displays without inspecting groups, EPIC enum fields, licensing or REST permissions", async () => {
  const api = fake((endpoint) => {
    assert.equal(endpoint, "metadata");
    return { enterprise: true };
  });
  assert.equal(await probeEpicCapability(settings, api), "supported");
});

test("valid non-ee version is CE evidence only when metadata lacks enterprise", async () => {
  for (const [version, expected] of [
    ["19.6.3-ee", "supported"],
    ["19.6.3-ee.0", "supported"],
    ["19.6.3", "unsupported"],
    ["19.6.3-ce.0", "unsupported"],
    ["unknown", "unknown"],
  ] as const) {
    const seen: string[] = [];
    const api = fake((endpoint) => {
      seen.push(endpoint);
      return endpoint === "metadata" ? {} : { version };
    });
    assert.equal(await probeEpicCapability(settings, api), expected);
    assert.deepEqual(seen, ["metadata", "version"]);
  }
});

test("metadata network and permission failures remain cached unknown; they do not trigger version or group inference", async () => {
  for (const kind of ["forbidden", "not_found", "auth", "other"] as const) {
    let calls = 0;
    const api = fake((endpoint) => {
      calls++;
      assert.equal(endpoint, "metadata");
      throw new GlabError(kind, "request failed");
    });
    assert.equal(await probeEpicCapability(settings, api), "unknown");
    assert.equal(await probeEpicCapability(settings, api), "unknown");
    assert.equal(calls, 1);
  }
});

test("edition cache is scoped to host and glabPath, Refresh forces a fresh edition probe", async () => {
  let enterprise = false,
    calls = 0;
  const api = fake((endpoint) => {
    assert.equal(endpoint, "metadata");
    calls++;
    return { enterprise };
  });
  assert.equal(await probeEpicCapability(settings, api), "unsupported");
  enterprise = true;
  assert.equal(await probeEpicCapability(settings, api), "unsupported");
  assert.equal(calls, 1);
  assert.equal(
    (await epicCapability({ refresh: true }, settings, api)).status,
    "supported",
  );
  assert.equal(calls, 2);
  assert.equal(
    await probeEpicCapability({ ...settings, glabPath: "/another/glab" }, api),
    "supported",
  );
  assert.equal(
    await probeEpicCapability(
      { ...settings, host: "another.example.com" },
      api,
    ),
    "supported",
  );
  assert.equal(calls, 4);
});

test("edition cache expires after ten minutes, including unknown results", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  let calls = 0;
  const api = fake(() => {
    calls++;
    return { enterprise: false };
  });
  await probeEpicCapability(settings, api);
  t.mock.timers.tick(600001);
  await probeEpicCapability(settings, api);
  assert.equal(calls, 2);
});

test("workspace edition uses the remote host but never reads project or group licensing", async () => {
  const seen: string[] = [];
  const api: typeof glabApi = async <T>(host, endpoint): Promise<T> => {
    seen.push(host + "/" + endpoint);
    return { enterprise: true } as T;
  };
  assert.equal(
    (
      await epicCapability(
        { directory: "/workspace" },
        settings,
        api,
        async () => ({ host: "remote.example.com", path: "team/project" }),
      )
    ).status,
    "supported",
  );
  assert.deepEqual(seen, ["remote.example.com/metadata"]);
});

test("unlicensed EE remains visible and returns a normal Premium/Ultimate explanation without affecting Issues", async () => {
  const api = fake((endpoint, query) => {
    if (endpoint === "metadata") return { enterprise: true };
    if (endpoint.startsWith("groups?")) return [{ full_path: "free" }];
    if (query === "query { currentUser { username } }")
      return { data: { currentUser: { username: "alice" } } };
    if (endpoint === "graphql")
      return { errors: [{ message: "EPIC requires Premium license" }] };
    throw new GlabError("forbidden", "HTTP 403");
  });
  assert.equal(await probeEpicCapability(settings, api), "supported");
  const list = await listEpics(
    { scope: "assigned_to_me", state: "all", search: "" },
    settings,
    api,
  );
  assert.equal(list.status, "unavailable");
  if (list.status === "unavailable")
    assert.match(list.message, /requires Premium\/Ultimate/);
  assert.equal(await probeEpicCapability(settings, api), "supported");
  assert.deepEqual(
    await searchAvailableEpicAttachments({ query: "" }, settings, api),
    { items: [] },
  );
});

test("member groups are paged first and truncation is reported without influencing edition", async () => {
  let pages = 0;
  const api = fake((endpoint) => {
    if (endpoint === "metadata") return { enterprise: true };
    assert.ok(endpoint.includes("min_access_level=10"));
    assert.ok(!endpoint.includes("all_available=true"));
    pages++;
    return Array.from({ length: 100 }, (_, i) => ({
      full_path: "member" + ((pages - 1) * 100 + i),
    }));
  });
  const warnings: string[] = [];
  const roots = await accessibleEpicGroups(settings, api, warnings);
  assert.equal(pages, 10);
  assert.equal(roots.length, 1000);
  assert.match(warnings.join(" "), /member groups.*incomplete/);
  assert.equal(await probeEpicCapability(settings, api), "supported");
});

test("member discovery completes before public groups consume remaining capacity", async () => {
  const calls: string[] = [];
  const api = fake((endpoint) => {
    calls.push(endpoint);
    return endpoint.includes("min_access_level=10")
      ? [{ full_path: "member/sub" }]
      : [{ full_path: "public" }, { full_path: "member/sub" }];
  });
  const warnings: string[] = [];
  const roots = await accessibleEpicGroups(settings, api, warnings);
  assert.deepEqual(new Set(roots), new Set(["member/sub", "public"]));
  assert.ok(calls[0].includes("min_access_level=10"));
  assert.ok(calls[1].includes("all_available=true"));
  assert.deepEqual(warnings, []);
});

test("list discovery refresh does not separately invalidate the unified edition-query cache", async () => {
  let metadataCalls = 0;
  const api = fake((endpoint, query) => {
    if (endpoint === "metadata") {
      metadataCalls++;
      return { enterprise: true };
    }
    if (endpoint.startsWith("groups?")) return [];
    return { data: { currentUser: { username: "alice" } } };
  });
  await probeEpicCapability(settings, api);
  const result = await listEpics(
    { scope: "assigned_to_me", state: "all", search: "", refresh: true },
    settings,
    api,
  );
  assert.equal(result.status, "ok");
  await probeEpicCapability(settings, api);
  assert.equal(metadataCalls, 1);
  await epicCapability({ refresh: true }, settings, api);
  assert.equal(metadataCalls, 2);
});
