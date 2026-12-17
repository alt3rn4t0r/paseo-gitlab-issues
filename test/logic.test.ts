import assert from "node:assert/strict";
import { test } from "node:test";
import {
  groupLabels,
  issueContext,
  labelScope,
  mergeLabels,
  toggleLabel,
  toggleExcluded,
  labelChips,
  sameFilter,
  EMPTY_FILTER,
  builtinViews,
  isBuiltin,
  peopleIn,
  typedPerson,
  upsertView,
  moveView,
  removeView,
  uniqueName,
  filterSummary,
  matchesQuery,
  readProviders,
  relativeAgo,
  relativeTime,
  resolve,
  type ProviderEntry,
} from "../client/logic.ts";

const ENTRIES: ProviderEntry[] = [
  {
    provider: "claude-personal",
    label: "Personal",
    defaultModeId: "auto",
    modes: [
      { id: "default", label: "Default" },
      { id: "auto", label: "Auto mode" },
    ],
    models: [
      {
        id: "claude-opus-5-5",
        label: "Opus 5.5",
        isDefault: true,
        defaultThinkingOptionId: "high",
        thinkingOptions: [
          { id: "low", label: "Low" },
          { id: "high", label: "High" },
        ],
      },
      { id: "claude-sonnet-5-5", label: "Sonnet 5.5", description: "Fast opus-like model" },
      { id: "hidden", label: "Hidden", isSelectable: false },
    ],
  },
  {
    provider: "claude-work",
    label: "Work",
    models: [{ id: "claude-opus-5-5", label: "Opus 5.5" }],
  },
  { provider: "disabled", label: "Disabled", enabled: false, models: [{ id: "x", label: "X" }] },
  { provider: "empty", label: "No models", models: [] },
];

test("readProviders drops disabled providers, providers without models and unselectable models", () => {
  const providers = readProviders(ENTRIES);
  assert.deepEqual(
    providers.map((provider) => provider.id),
    ["claude-personal", "claude-work"],
  );
  assert.deepEqual(
    providers[0].models.map((model) => model.id),
    ["claude-opus-5-5", "claude-sonnet-5-5"],
  );
  assert.equal(providers[0].defaultMode, "auto");
  assert.equal(providers[1].defaultMode, null);
});

test("resolve falls back to the host defaults", () => {
  const providers = readProviders(ENTRIES);
  assert.deepEqual(resolve(providers, null), {
    provider: "claude-personal",
    model: "claude-opus-5-5",
    thinking: "high",
    mode: "auto",
  });
});

test("resolve keeps a wanted configuration the host still offers", () => {
  const providers = readProviders(ENTRIES);
  assert.deepEqual(
    resolve(providers, { provider: "claude-personal", model: "claude-opus-5-5", thinking: "low", mode: "default" }),
    { provider: "claude-personal", model: "claude-opus-5-5", thinking: "low", mode: "default" },
  );
});

test("resolve replaces stale parts of a wanted configuration", () => {
  const providers = readProviders(ENTRIES);
  // Unknown model → provider default; Sonnet has no thinking options → null.
  assert.deepEqual(resolve(providers, { provider: "claude-personal", model: "gone" }), {
    provider: "claude-personal",
    model: "claude-opus-5-5",
    thinking: "high",
    mode: "auto",
  });
  assert.deepEqual(resolve(providers, { provider: "claude-personal", model: "claude-sonnet-5-5" }), {
    provider: "claude-personal",
    model: "claude-sonnet-5-5",
    thinking: null,
    mode: "auto",
  });
  // Unknown provider → first provider; a provider without modes → null mode.
  assert.equal(resolve(providers, { provider: "uninstalled" })?.provider, "claude-personal");
  assert.equal(resolve(providers, { provider: "claude-work" })?.mode, null);
  assert.equal(resolve([], null), null);
});

test("matchesQuery narrows with every typed letter, by word prefix", () => {
  const providers = readProviders(ENTRIES);
  const all = providers.flatMap((provider) => provider.models.map((model) => ({ provider, model })));
  const count = (query: string) => all.filter(({ provider, model }) => matchesQuery(query, provider, model)).length;
  assert.equal(count(""), 3);
  assert.equal(count("o"), 2);
  assert.equal(count("op"), 2);
  assert.equal(count("pers op"), 1);
  assert.equal(count("PERS OPUS"), 1);
  assert.equal(count("5.5"), 3);
  assert.equal(count("sonnet"), 1);
  // Descriptions are not searched: "opus-like" in Sonnet's description must not match.
  assert.equal(count("opus-like"), 0);
  // Substrings inside a word do not match.
  assert.equal(count("pus"), 0);
});

test("relativeTime and relativeAgo", () => {
  const now = Date.parse("2026-12-07T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  assert.equal(relativeTime(ago(10_000), now), "now");
  assert.equal(relativeTime(ago(5 * minute), now), "5 min");
  assert.equal(relativeTime(ago(3 * hour), now), "3 h");
  assert.equal(relativeTime(ago(2 * day), now), "2 d");
  assert.equal(relativeTime(ago(14 * day), now), "2 w");
  assert.equal(relativeTime("not a date", now), "not a date");
  assert.equal(relativeAgo(ago(10_000), now), "just now");
  assert.equal(relativeAgo(ago(3 * hour), now), "3 h ago");
  assert.match(relativeAgo(ago(400 * day), now), /^on /);
});

test("issueContext appends comments after the issue snapshot", () => {
  const issue = { attachment: { text: "GitLab issue ai/agents#2: Title" } } as Parameters<typeof issueContext>[0];
  assert.equal(issueContext(issue, null), "GitLab issue ai/agents#2: Title");
  assert.equal(issueContext(issue, []), "GitLab issue ai/agents#2: Title");
  const text = issueContext(issue, [
    { id: 1, author: "petr", body: "Reproduced.", createdAt: "2026-12-06T10:00:00Z" },
  ]);
  assert.match(text, /^GitLab issue ai\/agents#2: Title\n\nComments:\n/);
  assert.match(text, /@petr \(2026-12-06T10:00:00Z\):\nReproduced\./);
});

test("labelScope splits at the last ::", () => {
  assert.equal(labelScope("type::bug"), "type");
  assert.equal(labelScope("a::b::c"), "a::b");
  assert.equal(labelScope("needs-design"), null);
  assert.equal(labelScope("::odd"), null);
});

test("toggleLabel adds labels of one scope as either, and moves a label out of excluded", () => {
  const none = { labels: [], notLabels: [] };
  assert.deepEqual(toggleLabel(none, "type::bug"), { labels: ["type::bug"], notLabels: [] });
  assert.deepEqual(toggleLabel({ labels: ["type::bug"], notLabels: [] }, "type::feature").labels, [
    "type::bug",
    "type::feature",
  ]);
  assert.deepEqual(toggleLabel({ labels: ["type::bug"], notLabels: [] }, "type::bug").labels, []);
  assert.deepEqual(toggleLabel({ labels: [], notLabels: ["x"] }, "x"), { labels: ["x"], notLabels: [] });
});

test("toggleExcluded moves a label out of included and back", () => {
  assert.deepEqual(toggleExcluded({ labels: ["x", "y"], notLabels: [] }, "x"), {
    labels: ["y"],
    notLabels: ["x"],
  });
  assert.deepEqual(toggleExcluded({ labels: [], notLabels: ["x"] }, "x"), { labels: [], notLabels: [] });
});

test("labelChips joins labels of one scope", () => {
  assert.deepEqual(
    labelChips(["type::bug", "priority::high", "frontend", "priority::critical"]).map((chip) => chip.text),
    ["type::bug", "priority::high or ::critical", "frontend"],
  );
});

test("sameFilter ignores label order and search whitespace", () => {
  const a = { ...EMPTY_FILTER, labels: ["a", "b"], search: "x " };
  assert.equal(sameFilter(a, { ...EMPTY_FILTER, labels: ["b", "a"], search: "x" }), true);
  assert.equal(sameFilter(a, { ...a, assignee: "me" }), false);
  assert.equal(sameFilter(a, { ...a, where: { kind: "group", path: "acme" } }), false);
});

test("builtinViews offers All issues only inside a workspace", () => {
  assert.deepEqual(builtinViews(false).map((view) => view.id), ["builtin:assigned", "builtin:created"]);
  assert.equal(builtinViews(true)[0].id, "builtin:all");
  assert.equal(isBuiltin("builtin:all"), true);
  assert.equal(isBuiltin("v123"), false);
});

test("peopleIn counts assignees or authors and filters by query", () => {
  const issues = [
    { assignees: ["petra", "tom"], author: "jan" },
    { assignees: ["petra"], author: "petra" },
  ];
  assert.deepEqual(peopleIn(issues, "assignee"), [
    { username: "petra", count: 2 },
    { username: "tom", count: 1 },
  ]);
  assert.deepEqual(peopleIn(issues, "author", "@pe"), [{ username: "petra", count: 1 }]);
  assert.equal(typedPerson(" @petra "), "@petra");
  assert.equal(typedPerson("two words"), null);
});

test("view set helpers add, move, rename and remove", () => {
  const view = (id: string) => ({ id, name: id, filter: EMPTY_FILTER });
  let set = upsertView({ views: [], defaultId: null }, view("a"));
  set = upsertView(set, view("b"));
  set = { ...set, defaultId: "a" };
  assert.deepEqual(moveView(set, "b", -1).views.map((entry) => entry.id), ["b", "a"]);
  assert.deepEqual(moveView(set, "a", -1), set);
  assert.equal(upsertView(set, { ...view("a"), name: "A" }).views[0].name, "A");
  assert.deepEqual(removeView(set, "a"), { views: [view("b")], defaultId: null });
  assert.equal(uniqueName("a", set.views), "a 2");
  assert.equal(uniqueName("  ", []), "Untitled view");
});

test("filterSummary describes the view", () => {
  const lines = filterSummary(
    { ...EMPTY_FILTER, where: { kind: "group", path: "acme" }, assignee: "none", notLabels: ["blocked"] },
    false,
  );
  assert.deepEqual(lines, [
    "In acme/ · Open · sorted by updated",
    "Assignee Unassigned · Author Anyone",
    "Labels not blocked",
  ]);
});

test("mergeLabels prefers a known color", () => {
  const merged = mergeLabels([{ name: "a", color: null }], [{ name: "a", color: "#fff000" }, { name: "b", color: null }]);
  assert.deepEqual(merged, [{ name: "a", color: "#fff000" }, { name: "b", color: null }]);
});

test("groupLabels groups by scope, counts and filters", () => {
  const labels = [
    { name: "type::bug", color: null },
    { name: "type::feature", color: null },
    { name: "area::checkout", color: null },
    { name: "needs-design", color: null },
  ];
  const issues = [{ labels: [labels[1]] }, { labels: [labels[1], labels[2]] }];
  const groups = groupLabels(labels, issues, ["type::bug"]);
  assert.deepEqual(groups.map((group) => group.scope), ["area", "type", null]);
  assert.deepEqual(
    groups[1].options.map((option) => [option.short, option.count, option.selected]),
    [["feature", 2, false], ["bug", 0, true]],
  );
  assert.deepEqual(
    groupLabels(labels, issues, [], "", ["needs-design"])[2].options.map((option) => option.excluded),
    [true],
  );
  assert.deepEqual(groupLabels(labels, issues, [], "BUG").map((group) => group.scope), ["type"]);
});
