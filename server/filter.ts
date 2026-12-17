import type { Filter, Issue, Person } from "../shared/gitlab";

/** Most label requests one list may make when labels of one scope mean "either". */
export const MAX_LABEL_REQUESTS = 6;

/** A scoped label's scope: the part before the last "::", else null. */
function scopeOf(name: string): string | null {
  const index = name.lastIndexOf("::");
  return index > 0 ? name.slice(0, index) : null;
}

/** True when the filter names a person, so "All my projects" stays a small list. */
export function hasPersonFilter(filter: Pick<Filter, "assignee" | "author">): boolean {
  const named = (person: Person) => person === "me" || person.startsWith("@");
  return named(filter.assignee) || named(filter.author);
}

/** GitLab query parameters for the assignee and author filters. `me` = the logged-in username. */
export function personParams(
  filter: Pick<Filter, "assignee" | "author">,
  me: string | null,
): Record<string, string> {
  const params: Record<string, string> = {};
  const username = (person: Person) => (person === "me" ? me : person.slice(1));
  if (filter.assignee === "none") params.assignee_id = "None";
  else if (filter.assignee === "some") params.assignee_id = "Any";
  else if (filter.assignee !== "any") {
    const name = username(filter.assignee);
    if (name) params.assignee_username = name;
  }
  if (filter.author.startsWith("@") || filter.author === "me") {
    const name = username(filter.author);
    if (name) params.author_username = name;
  }
  return params;
}

/**
 * GitLab ANDs `labels`, and an issue carries one label per scope, so "priority::high or
 * ::critical" needs one request per value. Returns the label sets to request: unscoped labels and
 * single scoped labels in each, one set per combination of the scopes with several values.
 */
export function labelRequests(labels: readonly string[]): string[][] {
  const fixed: string[] = [];
  const either = new Map<string, string[]>();
  for (const name of labels) {
    const scope = scopeOf(name);
    if (scope === null) fixed.push(name);
    else either.set(scope, [...(either.get(scope) ?? []), name]);
  }
  let sets: string[][] = [fixed];
  for (const values of either.values()) {
    sets = sets.flatMap((set) => values.map((value) => [...set, value]));
  }
  return sets;
}

/** Issues from several requests: once each, newest first by the sort field, at most `limit`. */
export function mergeIssues(
  lists: readonly (readonly Issue[])[],
  sort: Filter["sort"],
  limit: number,
): Issue[] {
  const byId = new Map<string, Issue>();
  for (const list of lists) for (const issue of list) byId.set(issue.id, issue);
  const key = (issue: Issue) => (sort === "created" ? issue.createdAt : issue.updatedAt);
  return [...byId.values()].sort((a, b) => key(b).localeCompare(key(a))).slice(0, limit);
}

/** Drops issues with any excluded label; GitLab's `not[labels]` may only exclude all of them together. */
export function withoutLabels(issues: readonly Issue[], notLabels: readonly string[]): Issue[] {
  if (!notLabels.length) return [...issues];
  const excluded = new Set(notLabels);
  return issues.filter((issue) => !issue.labels.some((label) => excluded.has(label.name)));
}
