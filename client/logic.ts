/**
 * Pure helpers of the client: no React, React Native or Paseo client imports, so Node tests can
 * import this file directly.
 */
import type { Comment, Issue, Scope, IssueState } from "../shared/gitlab";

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


export const ISSUE_SCOPES: { value: Scope; label: string }[] = [
  { value: "assigned_to_me", label: "Assigned to me" },
  { value: "created_by_me", label: "Created by me" },
  { value: "all", label: "Everyone" },
];
export const ISSUE_STATES: { value: IssueState; label: string }[] = [
  { value: "opened", label: "Open" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
];
export function defaultIssueScope(directory?: string): Scope {
  return directory ? "all" : "assigned_to_me";
}
