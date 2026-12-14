import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeProject, toIssue, type GitLabIssue } from "../server/glab.ts";
import { getIssueRpc, IssueSchema, listIssuesRpc } from "../shared/gitlab.ts";

const HOST = "git.example.com";

function raw(overrides: Partial<GitLabIssue> = {}): GitLabIssue {
  return {
    id: 9001,
    iid: 12,
    title: "Úklid 5/5: Tagy",
    state: "opened",
    description: "Body text",
    labels: [],
    milestone: null,
    author: { username: "alice" },
    assignees: [{ username: "bob" }, { username: "carol" }],
    updated_at: "2026-12-01T10:00:00.000Z",
    web_url: "https://git.example.com/group/sub/project/-/issues/12",
    references: { full: "group/sub/project#12" },
    ...overrides,
  };
}

test("labels as strings get null color", () => {
  const issue = toIssue(HOST, raw({ labels: ["bug", "p1"] }));
  assert.deepEqual(issue.labels, [
    { name: "bug", color: null },
    { name: "p1", color: null },
  ]);
});

test("labels as detail objects keep color; missing/null color becomes null", () => {
  const issue = toIssue(
    HOST,
    raw({
      labels: [
        { name: "bug", color: "#d9534f" },
        { name: "x" },
        { name: "y", color: null },
      ],
    }),
  );
  assert.deepEqual(issue.labels, [
    { name: "bug", color: "#d9534f" },
    { name: "x", color: null },
    { name: "y", color: null },
  ]);
});

test("mixed labels and missing labels array", () => {
  assert.equal(
    toIssue(HOST, raw({ labels: ["a", { name: "b", color: "#fff" }] })).labels
      .length,
    2,
  );
  assert.deepEqual(
    toIssue(HOST, raw({ labels: undefined as never })).labels,
    [],
  );
});

test("milestone null vs present, in model and attachment text", () => {
  const none = toIssue(HOST, raw({ milestone: null }));
  assert.equal(none.milestone, null);
  assert.doesNotMatch(none.attachment.text, /Milestone:/);
  assert.equal(toIssue(HOST, raw({ milestone: undefined })).milestone, null);
  const some = toIssue(HOST, raw({ milestone: { title: "Sprint 7" } }));
  assert.equal(some.milestone, "Sprint 7");
  assert.match(some.attachment.text, /^Milestone: Sprint 7$/m);
});

test("description is truncated to 20000 chars and flagged", () => {
  const long = toIssue(HOST, raw({ description: "x".repeat(25_000) }));
  assert.equal(long.description.length, 20_000);
  assert.match(long.attachment.text, /\(description truncated\)$/);
  const exact = toIssue(HOST, raw({ description: "x".repeat(20_000) }));
  assert.doesNotMatch(exact.attachment.text, /truncated/);
});

test("null/empty description", () => {
  for (const description of [null, ""]) {
    const issue = toIssue(HOST, raw({ description }));
    assert.equal(issue.description, "");
    assert.match(issue.attachment.text, /\(no description\)/);
  }
});

test("attachment text contents", () => {
  const issue = toIssue(
    HOST,
    raw({
      labels: [{ name: "bug", color: "#f00" }, "ux"],
      milestone: { title: "M1" },
    }),
  );
  assert.deepEqual(issue.attachment.text.split("\n"), [
    "GitLab issue group/sub/project#12: Úklid 5/5: Tagy",
    "URL: https://git.example.com/group/sub/project/-/issues/12",
    "State: opened",
    "Labels: bug, ux",
    "Milestone: M1",
    "Author: @alice",
    "Assignees: @bob, @carol",
    "",
    "Body text",
  ]);
  assert.equal(issue.attachment.identifier, "group/sub/project#12");
  assert.equal(issue.attachment.subtitle, "group/sub/project");
  assert.equal(issue.attachment.resourceType, "gitlab-issue");
});

test("reference falls back to projectPath#iid; null author/assignees", () => {
  const issue = toIssue(
    HOST,
    raw({ references: undefined, author: null, assignees: null }),
  );
  assert.equal(issue.reference, "group/sub/project#12");
  assert.equal(issue.author, null);
  assert.deepEqual(issue.assignees, []);
  assert.doesNotMatch(issue.attachment.text, /Author:|Assignees:/);
});

test("unparseable web_url gives empty projectPath and no subtitle", () => {
  const issue = toIssue(HOST, raw({ references: undefined, web_url: "weird" }));
  assert.equal(issue.projectPath, "");
  assert.equal(issue.attachment.subtitle, undefined);
});

test("encodeProject encodes slashes", () => {
  assert.equal(encodeProject("group/sub/project"), "group%2Fsub%2Fproject");
});

test("toIssue output satisfies IssueSchema (string and object labels, null fields)", () => {
  for (const r of [
    raw({ labels: ["a"] }),
    raw({ labels: [{ name: "a", color: "#fff" }], milestone: { title: "M" } }),
    raw({
      description: null,
      author: null,
      assignees: null,
      references: undefined,
    }),
  ]) {
    IssueSchema.parse(toIssue(HOST, r));
  }
});

test("getIssueRpc / listIssuesRpc output schemas accept built results", () => {
  const issue = toIssue(HOST, raw({ labels: [{ name: "a", color: "#fff" }] }));
  const comments = [
    { id: 1, author: "alice", body: "hi", createdAt: "2026-12-01T10:00:00Z" },
  ];
  getIssueRpc.output.parse({ status: "ok", issue, comments });
  getIssueRpc.output.parse({ status: "needs_login", host: HOST, message: "m" });
  getIssueRpc.output.parse({ status: "glab_missing", message: "m" });
  listIssuesRpc.output.parse({
    status: "ok",
    host: HOST,
    project: null,
    issues: [issue],
  });
  assert.throws(() =>
    getIssueRpc.output.parse({
      status: "ok",
      issue: { ...issue, iid: "1" },
      comments,
    }),
  );
});

test("glab CLI complexity stderr is classified before numeric HTTP error patterns", async () => {
  const { glabApi } = await import("../server/glab.ts");
  const { fileURLToPath } = await import("node:url");
  const path = fileURLToPath(
    new URL("./fixtures/glab-complexity.cjs", import.meta.url),
  );
  await assert.rejects(
    glabApi(HOST, "graphql", path, { query: "query { failure }" }),
    (error: unknown) => (error as { kind?: string }).kind === "complexity",
  );
});

test("actual failing glab subprocesses split a cold batch and preserve supported groups", async () => {
  const { listEpics } = await import("../server/epics.ts");
  const { fileURLToPath } = await import("node:url");
  const glabPath = fileURLToPath(
    new URL("./fixtures/glab-complexity.cjs", import.meta.url),
  );
  const result = await listEpics(
    { scope: "assigned_to_me", state: "all", search: "" },
    { host: HOST, glabPath },
  );
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(
    result.epics.map((epic) => epic.reference),
    ["good&1"],
  );
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /bad.*complexity/);
});
