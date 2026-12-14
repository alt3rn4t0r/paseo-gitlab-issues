/** Pure Epic conversion and reference parsing, also used by Node tests. */
import type { Epic, EpicSummary, Issue } from "../shared/gitlab";

export interface GitLabEpic {
  id: number;
  iid: number;
  title: string;
  state: string;
  web_url: string;
  description?: string | null;
  labels?: (string | { name: string; color?: string | null })[];
  author?: { username: string } | null;
  updated_at?: string;
  start_date?: string | null;
  end_date?: string | null;
  start_date_is_fixed?: boolean;
  start_date_fixed?: string | null;
  start_date_from_inherited_source?: string | null;
  due_date_is_fixed?: boolean;
  due_date_fixed?: string | null;
  due_date_from_inherited_source?: string | null;
  parent_id?: number | null;
  _links?: { parent?: string | null } | null;
  references?: { full?: string };
  group?: { full_path?: string };
}

export function parseEpicReference(
  text: string,
): { host?: string; group: string; iid: number } | null {
  const reference = /^([\w.-]+(?:\/[\w.-]+)*)&([1-9]\d*)$/.exec(text.trim());
  if (reference) return { group: reference[1], iid: Number(reference[2]) };
  try {
    const url = new URL(text.trim());
    if (
      !["http:", "https:"].includes(url.protocol) ||
      !/^[a-z0-9][a-z0-9.-]*(:\d+)?$/i.test(url.host)
    )
      return null;
    const match =
      /(?:^|\/)groups\/(.+?)\/-\/(?:epics|work_items)\/([1-9]\d*)\/?$/.exec(
        url.pathname,
      );
    return match
      ? { host: url.host.toLowerCase(), group: match[1], iid: Number(match[2]) }
      : null;
  } catch {
    return null;
  }
}

export function epicSummary(
  host: string,
  raw: GitLabEpic,
  fallbackGroup: string,
): EpicSummary {
  const groupPath =
    parseEpicReference(raw.web_url)?.group ??
    raw.group?.full_path ??
    (raw.references?.full
      ? parseEpicReference(raw.references.full)?.group
      : undefined) ??
    fallbackGroup;
  if (!groupPath)
    throw new Error(`Cannot resolve the source group of epic ${raw.iid}.`);
  return {
    id: `${host}/epic/${raw.id}`,
    host,
    iid: raw.iid,
    groupPath,
    title: raw.title,
    state: raw.state,
    webUrl: raw.web_url,
  };
}

export function toEpic(host: string, raw: GitLabEpic, group: string): Epic {
  const summary = epicSummary(host, raw, group);
  const reference = `${summary.groupPath}&${raw.iid}`;
  const description = (raw.description ?? "").slice(0, 20_000);
  const labels = (raw.labels ?? []).map((label) =>
    typeof label === "string"
      ? { name: label, color: null }
      : { name: label.name, color: label.color ?? null },
  );
  const startDate =
    raw.start_date ??
    (raw.start_date_is_fixed
      ? raw.start_date_fixed
      : raw.start_date_from_inherited_source) ??
    null;
  const dueDate =
    raw.end_date ??
    (raw.due_date_is_fixed
      ? raw.due_date_fixed
      : raw.due_date_from_inherited_source) ??
    null;
  const lines = [
    `GitLab epic ${reference}: ${raw.title}`,
    `URL: ${raw.web_url}`,
    `Group: ${summary.groupPath}`,
    `State: ${raw.state}`,
  ];
  if (labels.length)
    lines.push(`Labels: ${labels.map((label) => label.name).join(", ")}`);
  if (startDate) lines.push(`Start date: ${startDate}`);
  if (dueDate) lines.push(`Due date: ${dueDate}`);
  lines.push("", description || "(no description)");
  if ((raw.description ?? "").length > 20_000)
    lines.push("", "(description truncated)");
  return {
    ...summary,
    kind: "epic",
    reference,
    projectPath: "",
    description,
    labels,
    milestone: null,
    author: raw.author?.username ?? null,
    assignees: [],
    updatedAt: raw.updated_at ?? "",
    startDate,
    dueDate,
    parent: null,
    attachment: {
      id: summary.id,
      identifier: reference,
      title: raw.title,
      subtitle: summary.groupPath,
      url: raw.web_url,
      text: lines.join("\n"),
      resourceType: "gitlab-epic",
    },
  };
}

export function withEpicRelations(
  epic: Epic,
  children: EpicSummary[],
  issues: Issue[],
  warnings: string[],
): Epic {
  const lines = [epic.attachment.text];
  if (epic.parent)
    lines.push(
      "",
      `Parent epic: ${epic.parent.groupPath}&${epic.parent.iid}: ${epic.parent.title} (${epic.parent.webUrl})`,
    );
  lines.push(
    "",
    `Child epics (${children.length}):`,
    ...children.map(
      (item) =>
        `- ${item.groupPath}&${item.iid}: ${item.title} [${item.state}] (${item.webUrl})`,
    ),
  );
  lines.push(
    "",
    `Linked issues (${issues.length}):`,
    ...issues.map(
      (item) =>
        `- ${item.reference}: ${item.title} [${item.state}] (${item.webUrl})`,
    ),
  );
  if (warnings.length)
    lines.push(
      "",
      "Incomplete data:",
      ...warnings.map((warning) => `- ${warning}`),
    );
  return {
    ...epic,
    attachment: { ...epic.attachment, text: lines.join("\n") },
  };
}
