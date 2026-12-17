import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hasPersonFilter,
  labelRequests,
  mergeIssues,
  personParams,
  withoutLabels,
} from "../server/filter.ts";
import type { Issue } from "../shared/gitlab.ts";

const issue = (id: string, updatedAt: string, createdAt: string, labels: string[] = []) =>
  ({ id, updatedAt, createdAt, labels: labels.map((name) => ({ name, color: null })) }) as Issue;

test("hasPersonFilter needs a named assignee or author", () => {
  assert.equal(hasPersonFilter({ assignee: "any", author: "any" }), false);
  assert.equal(hasPersonFilter({ assignee: "none", author: "any" }), false);
  assert.equal(hasPersonFilter({ assignee: "me", author: "any" }), true);
  assert.equal(hasPersonFilter({ assignee: "any", author: "@petra" }), true);
});

test("personParams maps people to GitLab parameters", () => {
  assert.deepEqual(personParams({ assignee: "me", author: "@petra" }, "jan"), {
    assignee_username: "jan",
    author_username: "petra",
  });
  assert.deepEqual(personParams({ assignee: "none", author: "any" }, null), { assignee_id: "None" });
  assert.deepEqual(personParams({ assignee: "some", author: "me" }, "jan"), {
    assignee_id: "Any",
    author_username: "jan",
  });
});

test("labelRequests asks once per value of a scope with several", () => {
  assert.deepEqual(labelRequests([]), [[]]);
  assert.deepEqual(labelRequests(["a", "type::bug"]), [["a", "type::bug"]]);
  assert.deepEqual(labelRequests(["a", "p::1", "p::2", "t::x", "t::y"]), [
    ["a", "p::1", "t::x"],
    ["a", "p::1", "t::y"],
    ["a", "p::2", "t::x"],
    ["a", "p::2", "t::y"],
  ]);
});

test("mergeIssues dedupes, sorts newest first and limits", () => {
  const a = issue("a", "2026-01-03", "2026-01-01");
  const b = issue("b", "2026-01-02", "2026-01-05");
  assert.deepEqual(mergeIssues([[a], [b, a]], "updated", 10).map((entry) => entry.id), ["a", "b"]);
  assert.deepEqual(mergeIssues([[a], [b]], "created", 10).map((entry) => entry.id), ["b", "a"]);
  assert.equal(mergeIssues([[a], [b]], "updated", 1).length, 1);
});

test("withoutLabels drops issues with any excluded label", () => {
  const list = [issue("a", "", "", ["x"]), issue("b", "", "", ["y"]), issue("c", "", "")];
  assert.deepEqual(withoutLabels(list, ["x", "y"]).map((entry) => entry.id), ["c"]);
  assert.equal(withoutLabels(list, []).length, 3);
});
