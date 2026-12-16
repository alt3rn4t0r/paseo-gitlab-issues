import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyPatch,
  boardDimensions,
  buildColumns,
  CLOSED,
  invertPatch,
  keepLabelColors,
  mergePatch,
  NONE,
  patchFor,
  pickColumns,
  priorityOf,
  valueOf,
} from "../client/logic.ts";
import { glabApiArgs } from "../server/glab.ts";
import type { Issue, Label } from "../shared/gitlab.ts";

function issue(iid: number, overrides: Partial<Issue> = {}): Issue {
  return {
    id: `h/${iid}`,
    host: "h",
    iid,
    reference: `acme/shop#${iid}`,
    projectPath: "acme/shop",
    title: `Issue ${iid}`,
    state: "opened",
    labels: [],
    milestone: null,
    author: null,
    assignees: [],
    updatedAt: "2026-12-01T10:00:00.000Z",
    comments: 0,
    webUrl: `https://h/acme/shop/-/issues/${iid}`,
    description: "",
    attachment: { id: `h/${iid}`, identifier: `acme/shop#${iid}`, title: "t", text: "t" },
    ...overrides,
  };
}

const l = (name: string, color: string | null = null, priority?: number): Label => ({
  name,
  color,
  ...(priority === undefined ? {} : { priority }),
});

const PROJECT_LABELS = [
  l("workflow::review", "#a46ee0", 3),
  l("workflow::ready", "#4c8dff", 1),
  l("workflow::doing", "#e0a63a", 2),
  l("priority::high", "#f00"),
  l("bug", "#d00"),
];

test("boardDimensions lists scopes first, workflow-like scopes before others", () => {
  const issues = [
    issue(1, { labels: [l("team::web")], assignees: ["jan"], milestone: "v1" }),
    issue(2, { assignees: ["eva"], projectPath: "acme/api" }),
  ];
  const dims = boardDimensions(issues, PROJECT_LABELS, true);
  assert.deepEqual(
    dims.map((d) => d.id),
    ["scope:workflow", "scope:priority", "scope:team", "state", "assignee", "milestone", "project"],
  );
  assert.equal(dims[0].values, 3);
  assert.equal(dims.find((d) => d.id === "assignee")?.values, 2);
  assert.equal(dims.find((d) => d.id === "project")?.writable, false);
  assert.ok(!boardDimensions(issues, [], false).some((d) => d.id === "project"));
});

test("pickColumns keeps a saved choice, else prefers workflow, else state", () => {
  const dims = boardDimensions([], PROJECT_LABELS, false);
  assert.equal(pickColumns(dims, "assignee"), "assignee");
  assert.equal(pickColumns(dims, "scope:gone"), "scope:workflow");
  assert.equal(pickColumns(boardDimensions([], [l("team::x")], false), null), "state");
});

test("buildColumns orders scoped labels by priority and adds backlog and closed", () => {
  const issues = [
    issue(1, { labels: [l("workflow::doing")] }),
    issue(2),
    issue(3, { labels: [l("workflow::ready")], state: "closed" }),
  ];
  const columns = buildColumns("scope:workflow", issues, PROJECT_LABELS, true);
  assert.deepEqual(
    columns.map((c) => [c.key, c.title, c.issues.map((i) => i.iid)]),
    [
      [NONE, "No workflow", [2]],
      ["workflow::ready", "ready", []],
      ["workflow::doing", "doing", [1]],
      ["workflow::review", "review", []],
      [CLOSED, "Closed", [3]],
    ],
  );
  assert.equal(columns[1].color, "#4c8dff");
});

test("buildColumns orders stages by meaning when labels have no priority", () => {
  const issues = [
    issue(1, { labels: [l("workflow::in review")] }),
    issue(2, { labels: [l("workflow::ready")] }),
    issue(3, { labels: [l("workflow::in progress")] }),
    issue(4, { labels: [l("workflow::blocked")] }),
  ];
  assert.deepEqual(
    buildColumns("scope:workflow", issues, [], false).map((c) => c.title),
    ["No workflow", "ready", "in progress", "in review", "blocked"],
  );
});

test("buildColumns for lanes keeps closed issues in their value", () => {
  const issues = [issue(1, { assignees: ["jan"], state: "closed" }), issue(2)];
  const lanes = buildColumns("assignee", issues, [], false);
  assert.deepEqual(
    lanes.map((c) => [c.key, c.title, c.issues.map((i) => i.iid)]),
    [
      [NONE, "Unassigned", [2]],
      ["jan", "@jan", [1]],
    ],
  );
});

test("buildColumns by state has Open and Closed only", () => {
  const columns = buildColumns("state", [issue(1), issue(2, { state: "closed" })], [], true);
  assert.deepEqual(
    columns.map((c) => [c.key, c.issues.length]),
    [
      ["opened", 1],
      ["closed", 1],
    ],
  );
});

test("valueOf reads each dimension", () => {
  const it = issue(1, {
    labels: [l("workflow::doing"), l("bug")],
    assignees: ["jan", "eva"],
    milestone: "v2",
  });
  assert.equal(valueOf("scope:workflow", it), "workflow::doing");
  assert.equal(valueOf("scope:priority", it), NONE);
  assert.equal(valueOf("assignee", it), "jan");
  assert.equal(valueOf("milestone", it), "v2");
  assert.equal(valueOf("project", it), "acme/shop");
});

test("patchFor swaps scoped labels, closes, reopens and skips no-ops", () => {
  const doing = issue(1, { labels: [l("workflow::doing")] });
  assert.deepEqual(patchFor("scope:workflow", doing, "workflow::review"), {
    addLabels: ["workflow::review"],
    removeLabels: ["workflow::doing"],
  });
  assert.deepEqual(patchFor("scope:workflow", doing, NONE), { removeLabels: ["workflow::doing"] });
  assert.equal(patchFor("scope:workflow", doing, "workflow::doing"), null);
  assert.deepEqual(patchFor("scope:workflow", doing, CLOSED), { state: "closed" });

  const closed = issue(2, { state: "closed", labels: [l("workflow::doing")] });
  assert.equal(patchFor("scope:workflow", closed, CLOSED), null);
  assert.deepEqual(patchFor("scope:workflow", closed, "workflow::doing"), { state: "opened" });
  assert.deepEqual(patchFor("scope:workflow", closed, "workflow::ready"), {
    state: "opened",
    addLabels: ["workflow::ready"],
    removeLabels: ["workflow::doing"],
  });

  assert.deepEqual(patchFor("state", doing, "closed"), { state: "closed" });
  assert.deepEqual(patchFor("assignee", doing, "eva"), { assignee: "eva" });
  assert.deepEqual(patchFor("assignee", issue(3, { assignees: ["eva"] }), NONE), { assignee: null });
  assert.deepEqual(patchFor("milestone", doing, "v3"), { milestone: "v3" });
  assert.equal(patchFor("project", doing, "acme/api"), null);
});

test("mergePatch joins label lists", () => {
  assert.deepEqual(mergePatch({ addLabels: ["a"] }, { addLabels: ["b"], assignee: "x" }), {
    addLabels: ["a", "b"],
    assignee: "x",
  });
  assert.equal(mergePatch(null, null), null);
});

test("applyPatch and invertPatch round-trip", () => {
  const before = issue(1, {
    labels: [l("workflow::doing", "#e0a63a"), l("bug", "#d00")],
    assignees: ["jan"],
    milestone: "v1",
  });
  const patch = {
    addLabels: ["workflow::review"],
    removeLabels: ["workflow::doing"],
    state: "closed" as const,
    assignee: "eva",
    milestone: null,
  };
  const colors = new Map([["workflow::review", "#a46ee0"]]);
  const after = applyPatch(before, patch, colors);
  assert.deepEqual(after.labels, [l("bug", "#d00"), l("workflow::review", "#a46ee0")]);
  assert.equal(after.state, "closed");
  assert.deepEqual(after.assignees, ["eva"]);
  assert.equal(after.milestone, null);

  const undo = invertPatch(before, patch);
  assert.deepEqual(undo, {
    addLabels: ["workflow::doing"],
    removeLabels: ["workflow::review"],
    state: "opened",
    assignee: "jan",
    milestone: "v1",
  });
  const back = applyPatch(after, undo, new Map([["workflow::doing", "#e0a63a"]]));
  assert.deepEqual(
    back.labels.map((x) => x.name).sort(),
    before.labels.map((x) => x.name).sort(),
  );
  assert.equal(back.state, "opened");
});

test("keepLabelColors fills colors missing from a write answer", () => {
  const answered = issue(1, { labels: [l("bug"), l("new", "#123456")] });
  const kept = keepLabelColors(answered, new Map([["bug", "#d00"]]));
  assert.deepEqual(kept.labels, [l("bug", "#d00"), l("new", "#123456")]);
});

test("priorityOf reads priority and severity labels", () => {
  assert.equal(priorityOf({ labels: [l("priority::high")] }), "high");
  assert.equal(priorityOf({ labels: [l("severity::critical")] }), "critical");
  assert.equal(priorityOf({ labels: [l("priority::P2")] }), "medium");
  assert.equal(priorityOf({ labels: [l("priority::low")] }), "low");
  assert.equal(priorityOf({ labels: [l("bug")] }), null);
});

test("glabApiArgs adds method and raw fields for writes", () => {
  assert.deepEqual(glabApiArgs("h", "issues"), ["api", "--hostname", "h", "issues"]);
  assert.deepEqual(
    glabApiArgs("h", "projects/x/issues/1", {
      method: "PUT",
      fields: { add_labels: "a,b", state_event: "close" },
    }),
    [
      "api",
      "--hostname",
      "h",
      "--method",
      "PUT",
      "--raw-field",
      "add_labels=a,b",
      "--raw-field",
      "state_event=close",
      "projects/x/issues/1",
    ],
  );
});
