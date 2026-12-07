import assert from "node:assert/strict";
import { test } from "node:test";
import {
  issueContext,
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
