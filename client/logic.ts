/**
 * Pure helpers of the client: no React, React Native or Paseo client imports, so Node tests can
 * import this file directly.
 */
import type {
  Comment,
  DimensionId,
  Filter,
  Issue,
  IssuePatch,
  Label,
  Person,
  SavedView,
  ViewSet,
} from "../shared/gitlab";

/** The fields of a Paseo provider snapshot entry this plugin reads. */
export interface ProviderEntry {
  provider: string;
  enabled?: boolean;
  label?: string;
  description?: string;
  defaultModeId?: string | null;
  modes?: readonly { id: string; label: string; description?: string }[];
  models?: readonly {
    id: string;
    label: string;
    description?: string;
    isDefault?: boolean;
    isSelectable?: boolean;
    defaultThinkingOptionId?: string;
    thinkingOptions?: readonly { id: string; label: string }[];
  }[];
}

export interface Choice {
  id: string;
  label: string;
  description?: string | null;
}

export interface ModelChoice extends Choice {
  isDefault: boolean;
  thinking: Choice[];
  defaultThinking: string | null;
}

export interface ProviderChoice extends Choice {
  models: ModelChoice[];
  modes: Choice[];
  defaultMode: string | null;
}

export interface Configuration {
  provider: string;
  model: string;
  thinking: string | null;
  mode: string | null;
}

export function readProviders(entries: readonly ProviderEntry[]): ProviderChoice[] {
  const providers: ProviderChoice[] = [];
  for (const entry of entries) {
    if (entry.enabled === false) continue;
    const models = (entry.models ?? [])
      .filter((model) => model.isSelectable !== false)
      .map((model) => ({
        id: model.id,
        label: model.label,
        description: model.description ?? null,
        isDefault: model.isDefault === true,
        thinking: (model.thinkingOptions ?? []).map((option) => ({
          id: option.id,
          label: option.label,
        })),
        defaultThinking: model.defaultThinkingOptionId ?? null,
      }));
    // Agents are created as `provider/model`; a provider with no model cannot be launched.
    if (!models.length) continue;
    providers.push({
      id: entry.provider,
      label: entry.label ?? entry.provider,
      description: entry.description ?? null,
      models,
      modes: (entry.modes ?? []).map((mode) => ({
        id: mode.id,
        label: mode.label,
        description: mode.description ?? null,
      })),
      defaultMode: entry.defaultModeId ?? null,
    });
  }
  return providers;
}

/** Keeps what was asked for where the host still offers it, else falls back to the host's defaults. */
export function resolve(
  providers: ProviderChoice[],
  wanted: Partial<Configuration> | null,
): Configuration | null {
  const provider =
    providers.find((entry) => entry.id === wanted?.provider) ?? providers[0];
  if (!provider) return null;
  const model =
    provider.models.find((entry) => entry.id === wanted?.model) ??
    provider.models.find((entry) => entry.isDefault) ??
    provider.models[0];
  if (!model) return null;
  const thinking =
    model.thinking.find((option) => option.id === wanted?.thinking) ??
    model.thinking.find((option) => option.id === model.defaultThinking) ??
    model.thinking[0];
  const mode =
    provider.modes.find((option) => option.id === wanted?.mode) ??
    provider.modes.find((option) => option.id === provider.defaultMode) ??
    provider.modes[0];
  return {
    provider: provider.id,
    model: model.id,
    thinking: thinking?.id ?? null,
    mode: mode?.id ?? null,
  };
}

/** The issue as the agent reads it: the snapshot plus its comments. */
export function issueContext(
  issue: Issue,
  comments: readonly Comment[] | null,
): string {
  const parts = [issue.attachment.text];
  if (comments?.length) {
    parts.push(
      "",
      "Comments:",
      ...comments.map(
        (comment) =>
          `\n@${comment.author} (${comment.createdAt}):\n${comment.body}`,
      ),
    );
  }
  return parts.join("\n");
}

/**
 * Every typed word starts a word of the account or model name ("pers op" → "Personal · Opus 5.5"),
 * so each extra letter narrows the list instead of matching somewhere in a long description.
 */
export function matchesQuery(
  query: string,
  provider: ProviderChoice,
  model: ModelChoice,
): boolean {
  const words = `${provider.label} ${model.label} ${model.id}`
    .toLowerCase()
    .split(/[^a-z0-9.]+/)
    .filter(Boolean);
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((typed) => words.some((word) => word.startsWith(typed)));
}

/** For a sentence: "just now", "3 h ago", "on 3/4/2025". */
export function relativeAgo(value: string, now = Date.now()): string {
  const short = relativeTime(value, now);
  if (short === "now") return "just now";
  return /^\d+ (min|h|d|w)$/.test(short) ? `${short} ago` : `on ${short}`;
}

/** "now", "5 min", "3 h", "2 d", "4 w", else the local date. */
export function relativeTime(value: string, now = Date.now()): string {
  const date = new Date(value);
  const time = date.getTime();
  if (Number.isNaN(time)) return value;
  const minutes = Math.round((now - time) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} d`;
  if (days < 35) return `${Math.round(days / 7)} w`;
  return date.toLocaleDateString();
}

/** A scoped label's scope: the part before the last "::" ("type::bug" → "type"), else null. */
export function labelScope(name: string): string | null {
  const index = name.lastIndexOf("::");
  return index > 0 ? name.slice(0, index) : null;
}

/**
 * Clicking a label: include it, or drop it when already included. Labels of one scope add up to
 * "either", since an issue carries only one of them. An excluded label becomes included.
 */
export function toggleLabel(
  filter: Pick<Filter, "labels" | "notLabels">,
  name: string,
): Pick<Filter, "labels" | "notLabels"> {
  const notLabels = filter.notLabels.filter((entry) => entry !== name);
  const labels = filter.labels.includes(name)
    ? filter.labels.filter((entry) => entry !== name)
    : [...filter.labels, name];
  return { labels, notLabels };
}

/** The "−" of a label: exclude it, or drop the exclusion. An included label becomes excluded. */
export function toggleExcluded(
  filter: Pick<Filter, "labels" | "notLabels">,
  name: string,
): Pick<Filter, "labels" | "notLabels"> {
  const labels = filter.labels.filter((entry) => entry !== name);
  const notLabels = filter.notLabels.includes(name)
    ? filter.notLabels.filter((entry) => entry !== name)
    : [...filter.notLabels, name];
  return { labels, notLabels };
}

export interface LabelChip {
  /** Labels in the chip: one, or several of one scope meaning "either". */
  names: string[];
  /** "priority::high or ::critical", "type::bug", "needs-design". */
  text: string;
}

/** Active label filters as chips: one per unscoped label, one per scope. */
export function labelChips(labels: readonly string[]): LabelChip[] {
  const chips: LabelChip[] = [];
  const byScope = new Map<string, LabelChip>();
  for (const name of labels) {
    const scope = labelScope(name);
    const chip = scope === null ? undefined : byScope.get(scope);
    if (chip && scope !== null) {
      chip.names.push(name);
      chip.text += ` or ::${name.slice(scope.length + 2)}`;
      continue;
    }
    const next = { names: [name], text: name };
    chips.push(next);
    if (scope !== null) byScope.set(scope, next);
  }
  return chips;
}

/** Every label once, by name; a known color wins over null. */
export function mergeLabels(...lists: readonly (readonly Label[])[]): Label[] {
  const byName = new Map<string, Label>();
  for (const list of lists) {
    for (const label of list) {
      const known = byName.get(label.name);
      if (!known || (!known.color && label.color)) byName.set(label.name, label);
    }
  }
  return [...byName.values()];
}

export interface LabelOption {
  label: Label;
  /** The name without its scope: "bug" for "type::bug". */
  short: string;
  /** Issues in the current list that carry the label. */
  count: number;
  selected: boolean;
  excluded: boolean;
}

export interface LabelGroup {
  /** Null for labels without a scope. */
  scope: string | null;
  options: LabelOption[];
}

/**
 * The label menu: scoped labels grouped by scope, then the rest. Labels on the current issues come
 * first within a group; a query keeps labels whose name contains it.
 */
export function groupLabels(
  labels: readonly Label[],
  issues: readonly { labels: readonly Label[] }[],
  selected: readonly string[],
  query = "",
  excluded: readonly string[] = [],
): LabelGroup[] {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    for (const label of issue.labels) counts.set(label.name, (counts.get(label.name) ?? 0) + 1);
  }
  const needle = query.trim().toLowerCase();
  const groups = new Map<string | null, LabelOption[]>();
  for (const label of labels) {
    if (needle && !label.name.toLowerCase().includes(needle)) continue;
    const scope = labelScope(label.name);
    const options = groups.get(scope) ?? [];
    options.push({
      label,
      short: scope === null ? label.name : label.name.slice(scope.length + 2),
      count: counts.get(label.name) ?? 0,
      selected: selected.includes(label.name),
      excluded: excluded.includes(label.name),
    });
    groups.set(scope, options);
  }
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });
  return [...groups.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : byName(a, b)))
    .map(([scope, options]) => ({
      scope,
      options: options.sort((a, b) => b.count - a.count || byName(a.short, b.short)),
    }));
}

// ---------------------------------------------------------------------------------------------
// Board

/** Column key of closed issues on every board not grouped by state. */
export const CLOSED = "__closed";
/** Column key of issues without a value: no label of the scope, unassigned, no milestone. */
export const NONE = "";

export interface DimensionOption {
  id: DimensionId;
  title: string;
  /** Dropping a card can change this value in GitLab. */
  writable: boolean;
  /** Distinct values on the current issues and labels. */
  values: number;
}

export interface BoardColumn {
  key: string;
  title: string;
  color: string | null;
  issues: Issue[];
}

/** Scopes a board offers first, in this order, when the user has not picked one. */
const PREFERRED_SCOPES = ["workflow", "status", "stage", "state", "progress"];

/**
 * Usual order of workflow stages, for labels without a GitLab priority ("My issues" has no
 * project label list). Matched against the value after "::".
 */
const STAGE_ORDER = [
  /backlog|icebox|triage|new/,
  /to ?do|planned|ready|next/,
  /doing|progress|wip|develop|active|started/,
  /review|qa|test|verif/,
  /done|complete|merged|released|deployed/,
];

function stageRank(name: string): number {
  const value = name.slice(name.lastIndexOf("::") + 2).toLowerCase();
  const index = STAGE_ORDER.findIndex((pattern) => pattern.test(value));
  return index === -1 ? STAGE_ORDER.length : index;
}

function scopeOf(id: DimensionId): string | null {
  return id.startsWith("scope:") ? id.slice("scope:".length) : null;
}

function byName(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
}

/** What a board can group by: every label scope in sight, then the issue fields. */
export function boardDimensions(
  issues: readonly Issue[],
  labels: readonly Label[],
  multiProject: boolean,
): DimensionOption[] {
  const scopes = new Map<string, Set<string>>();
  for (const label of mergeLabels(labels, ...issues.map((issue) => issue.labels))) {
    const scope = labelScope(label.name);
    if (scope === null) continue;
    const values = scopes.get(scope) ?? new Set<string>();
    values.add(label.name);
    scopes.set(scope, values);
  }
  const distinct = (read: (issue: Issue) => string | null) =>
    new Set(issues.map(read).filter((value): value is string => !!value)).size;
  const options: DimensionOption[] = [...scopes.entries()]
    .sort(([a], [b]) => {
      const rank = (scope: string) => {
        const index = PREFERRED_SCOPES.indexOf(scope.toLowerCase());
        return index === -1 ? PREFERRED_SCOPES.length : index;
      };
      return rank(a) - rank(b) || byName(a, b);
    })
    .map(([scope, values]) => ({
      id: `scope:${scope}`,
      title: `${scope}::`,
      writable: true,
      values: values.size,
    }));
  options.push(
    { id: "state", title: "State", writable: true, values: 2 },
    {
      id: "assignee",
      title: "Assignee",
      writable: true,
      values: distinct((issue) => issue.assignees[0] ?? null),
    },
    {
      id: "milestone",
      title: "Milestone",
      writable: true,
      values: distinct((issue) => issue.milestone),
    },
  );
  if (multiProject) {
    options.push({
      id: "project",
      title: "Project",
      writable: false,
      values: distinct((issue) => issue.projectPath),
    });
  }
  return options;
}

/** The saved grouping while the board still offers it, else a workflow-like scope, else state. */
export function pickColumns(options: readonly DimensionOption[], saved: DimensionId | null): DimensionId {
  if (saved && options.some((option) => option.id === saved)) return saved;
  const preferred = options.find(
    (option) =>
      option.id.startsWith("scope:") &&
      PREFERRED_SCOPES.includes(option.id.slice("scope:".length).toLowerCase()),
  );
  return preferred?.id ?? "state";
}

export function dimensionTitle(id: DimensionId): string {
  const scope = scopeOf(id);
  if (scope !== null) return `${scope}::`;
  return { state: "State", assignee: "Assignee", milestone: "Milestone", project: "Project", none: "None" }[
    id
  ] ?? id;
}

export function isWritable(id: DimensionId): boolean {
  return id !== "project" && id !== "none";
}

/** The issue's value on a dimension: a label name, username, milestone, state or project path. */
export function valueOf(id: DimensionId, issue: Issue): string {
  const scope = scopeOf(id);
  if (scope !== null) {
    return issue.labels.find((label) => labelScope(label.name) === scope)?.name ?? NONE;
  }
  switch (id) {
    case "state":
      return issue.state === "closed" ? "closed" : "opened";
    case "assignee":
      return issue.assignees[0] ?? NONE;
    case "milestone":
      return issue.milestone ?? NONE;
    case "project":
      return issue.projectPath;
    default:
      return NONE;
  }
}

function emptyTitle(id: DimensionId): string {
  const scope = scopeOf(id);
  if (scope !== null) return `No ${scope}`;
  return id === "assignee" ? "Unassigned" : id === "milestone" ? "No milestone" : "None";
}

function valueTitle(id: DimensionId, value: string): string {
  const scope = scopeOf(id);
  if (scope !== null) return value.slice(scope.length + 2);
  if (id === "assignee") return `@${value}`;
  if (id === "state") return value === "closed" ? "Closed" : "Open";
  return value;
}

/**
 * Board columns, or swimlanes when `closedColumn` is false. Every known value gets a column, also
 * without issues, so it can take a drop. Scoped labels follow GitLab label priority, then name.
 * With `closedColumn`, closed issues leave their value and gather in a last "Closed" column.
 */
export function buildColumns(
  id: DimensionId,
  issues: readonly Issue[],
  labels: readonly Label[],
  closedColumn: boolean,
): BoardColumn[] {
  const known = mergeLabels(labels, ...issues.map((issue) => issue.labels));
  const colors = new Map(known.map((label) => [label.name, label.color]));
  const scope = scopeOf(id);
  const grouped = closedColumn && id !== "state";

  let values: string[];
  if (scope !== null) {
    const priority = new Map(known.map((label) => [label.name, label.priority ?? null]));
    values = known
      .filter((label) => labelScope(label.name) === scope)
      .map((label) => label.name)
      .sort((a, b) => {
        const pa = priority.get(a) ?? Number.POSITIVE_INFINITY;
        const pb = priority.get(b) ?? Number.POSITIVE_INFINITY;
        return pa - pb || stageRank(a) - stageRank(b) || byName(a, b);
      });
  } else if (id === "state") {
    values = ["opened", "closed"];
  } else {
    values = [...new Set(issues.map((issue) => valueOf(id, issue)).filter(Boolean))].sort(byName);
  }

  const columns: BoardColumn[] = [];
  if (id !== "state" && id !== "project") {
    columns.push({ key: NONE, title: emptyTitle(id), color: null, issues: [] });
  }
  for (const value of values) {
    columns.push({
      key: value,
      title: valueTitle(id, value),
      color: scope !== null ? (colors.get(value) ?? null) : null,
      issues: [],
    });
  }
  const closed: BoardColumn = { key: CLOSED, title: "Closed", color: null, issues: [] };
  const byKey = new Map(columns.map((column) => [column.key, column]));
  for (const issue of issues) {
    if (grouped && issue.state === "closed") {
      closed.issues.push(issue);
      continue;
    }
    const key = valueOf(id, issue);
    let column = byKey.get(key);
    if (!column) {
      column = { key, title: valueTitle(id, key), color: null, issues: [] };
      byKey.set(key, column);
      columns.push(column);
    }
    column.issues.push(issue);
  }
  if (grouped) columns.push(closed);
  return columns;
}

/** Combines two changes; the second wins on conflicts. */
export function mergePatch(a: IssuePatch | null, b: IssuePatch | null): IssuePatch | null {
  if (!a) return b;
  if (!b) return a;
  const merged: IssuePatch = { ...a, ...b };
  const add = [...(a.addLabels ?? []), ...(b.addLabels ?? [])];
  const remove = [...(a.removeLabels ?? []), ...(b.removeLabels ?? [])];
  if (add.length) merged.addLabels = add;
  if (remove.length) merged.removeLabels = remove;
  return merged;
}

/**
 * The change that moves `issue` to value `to` of a dimension; null when it is already there or the
 * dimension cannot be written. `CLOSED` closes it; leaving "Closed" for another column reopens it.
 */
export function patchFor(id: DimensionId, issue: Issue, to: string): IssuePatch | null {
  if (to === CLOSED) return issue.state === "closed" ? null : { state: "closed" };
  const reopen: IssuePatch | null =
    issue.state === "closed" && id !== "state" && id !== "none" ? { state: "opened" } : null;
  const from = valueOf(id, issue);
  if (from === to || !isWritable(id)) return reopen;
  const scope = scopeOf(id);
  let change: IssuePatch;
  if (scope !== null) {
    change = {};
    if (to) change.addLabels = [to];
    if (from) change.removeLabels = [from];
  } else if (id === "state") {
    change = { state: to === "closed" ? "closed" : "opened" };
  } else if (id === "assignee") {
    change = { assignee: to || null };
  } else {
    change = { milestone: to || null };
  }
  return mergePatch(reopen, change);
}

/** The change that undoes `patch` on the issue as it was before. */
export function invertPatch(before: Issue, patch: IssuePatch): IssuePatch {
  const undo: IssuePatch = {};
  const had = new Set(before.labels.map((label) => label.name));
  const add = (patch.removeLabels ?? []).filter((name) => had.has(name));
  const remove = (patch.addLabels ?? []).filter((name) => !had.has(name));
  if (add.length) undo.addLabels = add;
  if (remove.length) undo.removeLabels = remove;
  if (patch.state) undo.state = before.state === "closed" ? "closed" : "opened";
  if (patch.assignee !== undefined) undo.assignee = before.assignees[0] ?? null;
  if (patch.milestone !== undefined) undo.milestone = before.milestone;
  return undo;
}

/** The issue as it will look after the change, shown until GitLab answers. */
export function applyPatch(
  issue: Issue,
  patch: IssuePatch,
  colors: ReadonlyMap<string, string | null> = new Map(),
): Issue {
  const removed = new Set(patch.removeLabels ?? []);
  const labels = issue.labels.filter((label) => !removed.has(label.name));
  for (const name of patch.addLabels ?? []) {
    if (!labels.some((label) => label.name === name)) {
      labels.push({ name, color: colors.get(name) ?? null });
    }
  }
  return {
    ...issue,
    labels,
    state: patch.state ?? issue.state,
    assignees:
      patch.assignee === undefined ? issue.assignees : patch.assignee === null ? [] : [patch.assignee],
    milestone: patch.milestone === undefined ? issue.milestone : patch.milestone,
  };
}

/** Keeps the label colors the list already knows; a write answer carries names only. */
export function keepLabelColors(issue: Issue, colors: ReadonlyMap<string, string | null>): Issue {
  return {
    ...issue,
    labels: issue.labels.map((label) => ({
      ...label,
      color: label.color ?? colors.get(label.name) ?? null,
    })),
  };
}

export type Priority = "critical" | "high" | "medium" | "low";

/** Priority read from a `priority::` or `severity::` label, if the project uses one. */
export function priorityOf(issue: { labels: readonly Label[] }): Priority | null {
  for (const label of issue.labels) {
    const scope = labelScope(label.name)?.toLowerCase();
    if (scope !== "priority" && scope !== "severity") continue;
    const value = label.name.slice(label.name.lastIndexOf("::") + 2).toLowerCase();
    if (/crit|blocker|^p0$|^s1$|^1$/.test(value)) return "critical";
    if (/high|urgent|^p1$|^s2$|^2$/.test(value)) return "high";
    if (/med|normal|^p2$|^s3$|^3$/.test(value)) return "medium";
    if (/low|minor|trivial|^p[34]$|^s4$|^[45]$/.test(value)) return "low";
  }
  return null;
}

/** "Moved #142 to In review" — the line of the undo bar. */
export function describeMove(issue: Issue, column: string): string {
  return `Moved #${issue.iid} to ${column}`;
}

// ---------------------------------------------------------------------------------------------
// Filters and saved views

export const EMPTY_FILTER: Filter = {
  where: null,
  assignee: "any",
  author: "any",
  labels: [],
  notLabels: [],
  state: "opened",
  search: "",
  sort: "updated",
};

/** Tabs every list has. Ids start with "builtin:" and cannot be renamed or deleted. */
export function builtinViews(inWorkspace: boolean): SavedView[] {
  const views: SavedView[] = [
    { id: "builtin:assigned", name: "Assigned to me", filter: { ...EMPTY_FILTER, assignee: "me" } },
    { id: "builtin:created", name: "Created by me", filter: { ...EMPTY_FILTER, author: "me" } },
  ];
  // Outside a workspace, "everything" needs a group: the user saves such views themselves.
  return inWorkspace
    ? [{ id: "builtin:all", name: "All issues", filter: EMPTY_FILTER }, ...views]
    : views;
}

export function isBuiltin(id: string): boolean {
  return id.startsWith("builtin:");
}

function sorted(list: readonly string[]): string[] {
  return [...list].sort();
}

/** Same filter, ignoring label order and search whitespace. */
export function sameFilter(a: Filter, b: Filter): boolean {
  return (
    (a.where?.kind ?? null) === (b.where?.kind ?? null) &&
    (a.where?.path ?? null) === (b.where?.path ?? null) &&
    a.assignee === b.assignee &&
    a.author === b.author &&
    a.state === b.state &&
    a.sort === b.sort &&
    a.search.trim() === b.search.trim() &&
    sorted(a.labels).join("\n") === sorted(b.labels).join("\n") &&
    sorted(a.notLabels).join("\n") === sorted(b.notLabels).join("\n")
  );
}

/** "Me", "Unassigned", "@petra"… for dropdowns and summaries. */
export function personTitle(person: Person, role: "assignee" | "author"): string {
  if (person === "any") return "Anyone";
  if (person === "me") return "Me";
  if (person === "none") return "Unassigned";
  if (person === "some") return role === "assignee" ? "Anyone assigned" : "Anyone";
  return person;
}

export interface PersonOption {
  username: string;
  /** Loaded issues where the person has this role. */
  count: number;
}

/** People seen as assignee or author in the loaded issues, most issues first. */
export function peopleIn(
  issues: readonly Pick<Issue, "assignees" | "author">[],
  role: "assignee" | "author",
  query = "",
): PersonOption[] {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    const names = role === "assignee" ? issue.assignees : issue.author ? [issue.author] : [];
    for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const needle = query.trim().replace(/^@/, "").toLowerCase();
  return [...counts.entries()]
    .filter(([name]) => !needle || name.toLowerCase().includes(needle))
    .map(([username, count]) => ({ username, count }))
    .sort((a, b) => b.count - a.count || a.username.localeCompare(b.username));
}

/** A typed username the person menu can offer: "@petra" or "petra" → "@petra"; else null. */
export function typedPerson(query: string): Person | null {
  const name = query.trim().replace(/^@/, "");
  return /^[\w.-]+$/.test(name) ? `@${name}` : null;
}

/** "In" dropdown title. */
export function whereTitle(where: Filter["where"], inWorkspace: boolean): string {
  if (!where) return inWorkspace ? "This project" : "All my projects";
  return where.kind === "group" ? `${where.path}/` : where.path;
}

/** Lines of the save dialog that say what a view keeps. */
export function filterSummary(filter: Filter, inWorkspace: boolean): string[] {
  const state = { opened: "Open", closed: "Closed", all: "Open and closed" }[filter.state];
  const lines = [
    `In ${whereTitle(filter.where, inWorkspace)} · ${state} · sorted by ${filter.sort}`,
    `Assignee ${personTitle(filter.assignee, "assignee")} · Author ${personTitle(filter.author, "author")}`,
  ];
  const labels = [
    ...labelChips(filter.labels).map((chip) => chip.text),
    ...filter.notLabels.map((name) => `not ${name}`),
  ];
  if (labels.length) lines.push(`Labels ${labels.join(", ")}`);
  if (filter.search.trim()) lines.push(`Search "${filter.search.trim()}"`);
  return lines;
}

/** Saved views of one list with a view added, replaced by id, renamed, moved or removed. */
export function upsertView(set: ViewSet, view: SavedView): ViewSet {
  const exists = set.views.some((entry) => entry.id === view.id);
  return {
    ...set,
    views: exists
      ? set.views.map((entry) => (entry.id === view.id ? view : entry))
      : [...set.views, view],
  };
}

export function removeView(set: ViewSet, id: string): ViewSet {
  return {
    views: set.views.filter((entry) => entry.id !== id),
    defaultId: set.defaultId === id ? null : set.defaultId,
  };
}

export function moveView(set: ViewSet, id: string, by: -1 | 1): ViewSet {
  const index = set.views.findIndex((entry) => entry.id === id);
  const target = index + by;
  if (index < 0 || target < 0 || target >= set.views.length) return set;
  const views = [...set.views];
  [views[index], views[target]] = [views[target], views[index]];
  return { ...set, views };
}

/** A unique view name: "Bugs", then "Bugs 2", "Bugs 3"… */
export function uniqueName(name: string, views: readonly SavedView[]): string {
  const base = name.trim() || "Untitled view";
  const taken = new Set(views.map((view) => view.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}
