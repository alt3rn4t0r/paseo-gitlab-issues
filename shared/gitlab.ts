import {
  defineAttachmentSource,
  defineRpc,
  defineSettings,
  PluginAttachmentItemSchema,
  PluginAttachmentSearchPayloadSchema,
} from "@getpaseo/plugin";
import { z } from "zod";

export const ViewSchema = z.enum(["list", "board"]);
export type View = z.infer<typeof ViewSchema>;

/**
 * What a board groups by. "scope:<name>" = a scoped label ("scope:workflow" → workflow::*), else
 * one of the issue fields. "none" only applies to swimlanes.
 */
export const DimensionIdSchema = z.string().regex(/^(scope:.+|state|assignee|milestone|project|none)$/);
export type DimensionId = z.infer<typeof DimensionIdSchema>;

export const BoardPrefsSchema = z.object({
  view: ViewSchema.default("list"),
  columns: DimensionIdSchema.nullable().default(null),
  lanes: DimensionIdSchema.default("none"),
});
export type BoardPrefs = z.infer<typeof BoardPrefsSchema>;

export const StateSchema = z.enum(["opened", "closed", "all"]);
export type IssueState = z.infer<typeof StateSchema>;

/** Where issues come from. Null = the workspace's project, or "All my projects" outside one. */
export const WhereSchema = z.object({
  kind: z.enum(["group", "project"]),
  /** Full path, e.g. "acme" or "acme/web". */
  path: z.string().min(1),
});
export type Where = z.infer<typeof WhereSchema>;

/**
 * A person filter. "any" = no filter, "me" = the logged-in user, "@name" = that user.
 * Assignee only: "none" = unassigned, "some" = anyone assigned.
 */
export const PersonSchema = z.string().regex(/^(any|me|none|some|@[\w.-]+)$/);
export type Person = z.infer<typeof PersonSchema>;

export const SortSchema = z.enum(["updated", "created"]);
export type Sort = z.infer<typeof SortSchema>;

/** Everything above the list. Saved views store one of these. */
export const FilterSchema = z.object({
  where: WhereSchema.nullable().default(null),
  assignee: PersonSchema.default("any"),
  author: PersonSchema.default("any"),
  /** Issues carry all of them; two labels of one scope mean either. */
  labels: z.array(z.string()).default([]),
  /** Issues carry none of them. */
  notLabels: z.array(z.string()).default([]),
  state: StateSchema.default("opened"),
  search: z.string().default(""),
  sort: SortSchema.default("updated"),
});
export type Filter = z.infer<typeof FilterSchema>;

export const SavedViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  filter: FilterSchema,
  /** List or board, columns and lanes when the view was saved. */
  board: BoardPrefsSchema.optional(),
});
export type SavedView = z.infer<typeof SavedViewSchema>;

export const ViewSetSchema = z.object({
  views: z.array(SavedViewSchema).default([]),
  /** View opened first: a saved view's id or a built-in one ("builtin:…"). */
  defaultId: z.string().nullable().default(null),
});
export type ViewSet = z.infer<typeof ViewSetSchema>;

export const gitlabSettings = defineSettings({
  id: "gitlab",
  scope: "host",
  version: 1,
  schema: z.object({
    /** GitLab instance used outside a workspace, e.g. for "My issues". */
    host: z.string().default("gitlab.com"),
    /** Absolute path to glab when the daemon cannot find it on PATH. Empty = auto-detect. */
    glabPath: z.string().default(""),
    /** Board choices per list ("my" or "host/project"): view, column grouping and swimlanes. */
    board: z.record(z.string(), BoardPrefsSchema).default({}),
    /** Saved views per list, keyed like `board`. */
    views: z.record(z.string(), ViewSetSchema).default({}),
  }),
});

export const LabelSchema = z.object({
  name: z.string(),
  /** Background color from GitLab, e.g. "#d9534f"; null when the API returned names only. */
  color: z.string().nullable(),
  /** GitLab label priority, lower first; orders board columns. Missing when unknown. */
  priority: z.number().nullable().optional(),
});
export type Label = z.infer<typeof LabelSchema>;

export const IssueSchema = z.object({
  id: z.string(),
  /** GitLab instance the issue lives on. */
  host: z.string(),
  iid: z.number(),
  reference: z.string(),
  projectPath: z.string(),
  title: z.string(),
  state: z.string(),
  labels: z.array(LabelSchema),
  milestone: z.string().nullable(),
  author: z.string().nullable(),
  assignees: z.array(z.string()),
  updatedAt: z.string(),
  createdAt: z.string().default(""),
  /** Number of user comments. */
  comments: z.number().default(0),
  webUrl: z.string(),
  description: z.string(),
  /** Snapshot sent to the agent when the issue is attached to a chat. */
  attachment: PluginAttachmentItemSchema,
});
export type Issue = z.infer<typeof IssueSchema>;

export const listIssuesRpc = defineRpc({
  name: "gitlab.issues.list",
  input: z.object({
    /** Workspace directory. When set, issues come from that repository's GitLab project. */
    directory: z.string().optional(),
    filter: FilterSchema,
    /** Page size; the board asks for more than the list. GitLab caps it at 100. */
    perPage: z.number().int().min(1).max(100).optional(),
  }),
  output: z.discriminatedUnion("status", [
    z.object({
      status: z.literal("ok"),
      host: z.string(),
      /** Project path when the list is one project, else null. */
      project: z.string().nullable(),
      /** Group path when the list is a group, else null. */
      group: z.string().nullable().default(null),
      /** "host/path" of the workspace's own project; null outside a workspace. Keys saved views. */
      home: z.string().nullable().default(null),
      issues: z.array(IssueSchema),
      /** The project's or group's labels for the filter; empty for "All my projects". */
      labels: z.array(LabelSchema),
    }),
    /** "All my projects" without a person filter would list the whole instance. */
    z.object({ status: z.literal("needs_scope"), host: z.string(), message: z.string() }),
    /** glab has no valid login for this host. */
    z.object({ status: z.literal("needs_login"), host: z.string(), message: z.string() }),
    /** glab is not installed or not found. */
    z.object({ status: z.literal("glab_missing"), message: z.string() }),
    z.object({ status: z.literal("error"), message: z.string() }),
  ]),
});

export const CommentSchema = z.object({
  id: z.number(),
  author: z.string(),
  body: z.string(),
  createdAt: z.string(),
});
export type Comment = z.infer<typeof CommentSchema>;

/** Where an issue lives. Also the params of the issue panel. */
export const IssueTargetSchema = z.object({
  // Passed to `glab api --hostname`; a leading "-" would read as a flag.
  host: z.string().regex(/^[a-z0-9][a-z0-9.-]*(:\d+)?$/i),
  project: z.string().min(1),
  iid: z.number().int().positive(),
});
export type IssueTarget = z.infer<typeof IssueTargetSchema>;

export const getIssueRpc = defineRpc({
  name: "gitlab.issues.get",
  input: IssueTargetSchema,
  output: z.discriminatedUnion("status", [
    z.object({ status: z.literal("ok"), issue: IssueSchema, comments: z.array(CommentSchema) }),
    z.object({ status: z.literal("needs_login"), host: z.string(), message: z.string() }),
    z.object({ status: z.literal("glab_missing"), message: z.string() }),
    z.object({ status: z.literal("error"), message: z.string() }),
  ]),
});

/**
 * One change to an issue. Labels are names; assignee is a username (null = unassign), milestone a
 * title (null = remove). Omitted fields stay as they are.
 */
export const IssuePatchSchema = z.object({
  addLabels: z.array(z.string()).optional(),
  removeLabels: z.array(z.string()).optional(),
  state: z.enum(["opened", "closed"]).optional(),
  assignee: z.string().nullable().optional(),
  milestone: z.string().nullable().optional(),
});
export type IssuePatch = z.infer<typeof IssuePatchSchema>;

export const updateIssueRpc = defineRpc({
  name: "gitlab.issues.update",
  input: z.object({ target: IssueTargetSchema, patch: IssuePatchSchema }),
  output: z.discriminatedUnion("status", [
    z.object({ status: z.literal("ok"), issue: IssueSchema }),
    z.object({ status: z.literal("needs_login"), host: z.string(), message: z.string() }),
    /** The token can read but not write, or the user lacks the role to edit the issue. */
    z.object({ status: z.literal("forbidden"), host: z.string(), message: z.string() }),
    z.object({ status: z.literal("glab_missing"), message: z.string() }),
    z.object({ status: z.literal("error"), message: z.string() }),
  ]),
});

/** Which local checkouts have the issue's GitLab project as a remote. */
export const matchProjectsRpc = defineRpc({
  name: "gitlab.projects.match",
  input: z.object({ host: z.string(), project: z.string(), paths: z.array(z.string()) }),
  output: z.object({ paths: z.array(z.string()) }),
});

export const loginRpc = defineRpc({
  name: "gitlab.auth.login",
  input: z.object({ host: z.string(), token: z.string() }),
  output: z.discriminatedUnion("status", [
    z.object({ status: z.literal("ok"), host: z.string(), username: z.string() }),
    z.object({ status: z.literal("error"), message: z.string() }),
  ]),
});

export const authStatusRpc = defineRpc({
  name: "gitlab.auth.status",
  input: z.object({ host: z.string() }),
  output: z.object({
    host: z.string(),
    status: z.enum(["logged_in", "logged_out", "glab_missing", "error"]),
    username: z.string().nullable(),
    message: z.string().nullable(),
  }),
});

export const searchAttachmentsRpc = defineRpc({
  name: "gitlab.issues.search-attachments",
  input: z.object({ query: z.string() }),
  output: PluginAttachmentSearchPayloadSchema,
});

export const ATTACHMENT_SOURCE_ID = "gitlab-issues";

export const issueAttachments = defineAttachmentSource({
  id: ATTACHMENT_SOURCE_ID,
  title: "GitLab issue",
  icon: "CircleDot",
  pickerTitle: "Attach GitLab issue",
  searchPlaceholder: "Search your issues, or paste an issue URL",
  search: searchAttachmentsRpc,
});

/** Groups and recent projects for the "In" menu. */
export const listPlacesRpc = defineRpc({
  name: "gitlab.places.list",
  input: z.object({ directory: z.string().optional(), search: z.string() }),
  output: z.discriminatedUnion("status", [
    z.object({
      status: z.literal("ok"),
      groups: z.array(z.object({ path: z.string(), name: z.string() })),
      projects: z.array(z.object({ path: z.string(), name: z.string() })),
    }),
    z.object({ status: z.literal("error"), message: z.string() }),
  ]),
});
