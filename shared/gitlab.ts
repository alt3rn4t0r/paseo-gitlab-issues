import {
  defineAttachmentSource,
  defineRpc,
  defineSettings,
  PluginAttachmentItemSchema,
  PluginAttachmentSearchPayloadSchema,
} from "@getpaseo/plugin";
import { z } from "zod";

export const gitlabSettings = defineSettings({
  id: "gitlab",
  scope: "host",
  version: 1,
  schema: z.object({
    /** GitLab instance used outside a workspace, e.g. for "My issues". */
    host: z.string().default("gitlab.com"),
    /** Absolute path to glab when the daemon cannot find it on PATH. Empty = auto-detect. */
    glabPath: z.string().default(""),
  }),
});

export const ScopeSchema = z.enum(["assigned_to_me", "created_by_me", "all"]);
export type Scope = z.infer<typeof ScopeSchema>;

export const StateSchema = z.enum(["opened", "closed", "all"]);
export type IssueState = z.infer<typeof StateSchema>;

export const LabelSchema = z.object({
  name: z.string(),
  /** Background color from GitLab, e.g. "#d9534f"; null when the API returned names only. */
  color: z.string().nullable(),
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
    scope: ScopeSchema,
    state: StateSchema,
    search: z.string(),
  }),
  output: z.discriminatedUnion("status", [
    z.object({
      status: z.literal("ok"),
      host: z.string(),
      /** Project path when listing a workspace's project, null for "My issues". */
      project: z.string().nullable(),
      issues: z.array(IssueSchema),
    }),
    /** glab has no valid login for this host. */
    z.object({
      status: z.literal("needs_login"),
      host: z.string(),
      message: z.string(),
    }),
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
    z.object({
      status: z.literal("ok"),
      issue: IssueSchema,
      comments: z.array(CommentSchema),
    }),
    z.object({
      status: z.literal("needs_login"),
      host: z.string(),
      message: z.string(),
    }),
    z.object({ status: z.literal("glab_missing"), message: z.string() }),
    z.object({ status: z.literal("error"), message: z.string() }),
  ]),
});

/** Which local checkouts have the issue's GitLab project as a remote. */
export const matchProjectsRpc = defineRpc({
  name: "gitlab.projects.match",
  input: z.object({
    host: z.string(),
    project: z.string(),
    paths: z.array(z.string()),
  }),
  output: z.object({ paths: z.array(z.string()) }),
});

export const loginRpc = defineRpc({
  name: "gitlab.auth.login",
  input: z.object({ host: z.string(), token: z.string() }),
  output: z.discriminatedUnion("status", [
    z.object({
      status: z.literal("ok"),
      host: z.string(),
      username: z.string(),
    }),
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

/** Epics share the send dialog's read-only snapshot fields; they have no single project. */
export const EpicSummarySchema = z.object({
  id: z.string(),
  host: IssueTargetSchema.shape.host,
  iid: z.number(),
  groupPath: z.string(),
  title: z.string(),
  state: z.string(),
  webUrl: z.string(),
});
export type EpicSummary = z.infer<typeof EpicSummarySchema>;
export const EpicSchema = IssueSchema.extend({
  kind: z.literal("epic"),
  groupPath: z.string(),
  startDate: z.string().nullable(),
  dueDate: z.string().nullable(),
  parent: EpicSummarySchema.nullable(),
});
export type Epic = z.infer<typeof EpicSchema>;
export type WorkItem = Issue | Epic;
export const EpicTargetSchema = z.object({
  kind: z.literal("epic"),
  host: IssueTargetSchema.shape.host,
  group: z.string().min(1),
  iid: IssueTargetSchema.shape.iid,
});
export type EpicTarget = z.infer<typeof EpicTargetSchema>;
const EpicFailureSchemas = [
  z.object({
    status: z.literal("unavailable"),
    message: z.string(),
    personalFiltersAvailable: z.boolean().optional(),
  }),
  z.object({
    status: z.literal("needs_login"),
    host: z.string(),
    message: z.string(),
  }),
  z.object({ status: z.literal("glab_missing"), message: z.string() }),
  z.object({ status: z.literal("error"), message: z.string() }),
] as const;
export const listEpicsRpc = defineRpc({
  name: "gitlab.epics.list",
  input: z.object({
    directory: z.string().optional(),
    group: z.string().optional(),
    scope: ScopeSchema.optional(),
    refresh: z.boolean().optional(),
    state: StateSchema,
    search: z.string(),
  }),
  output: z.discriminatedUnion("status", [
    z.object({
      status: z.literal("ok"),
      host: z.string(),
      epics: z.array(EpicSchema),
      warnings: z.array(z.string()),
      personalFiltersAvailable: z.boolean().optional(),
    }),
    ...EpicFailureSchemas,
  ]),
});
export const getEpicRpc = defineRpc({
  name: "gitlab.epics.get",
  input: EpicTargetSchema,
  output: z.discriminatedUnion("status", [
    z.object({
      status: z.literal("ok"),
      epic: EpicSchema,
      children: z.array(EpicSummarySchema),
      issues: z.array(IssueSchema),
      comments: z.array(CommentSchema),
      warnings: z.array(z.string()),
    }),
    ...EpicFailureSchemas,
  ]),
});
export const searchEpicAttachmentsRpc = defineRpc({
  name: "gitlab.epics.search-attachments",
  input: z.object({ query: z.string() }),
  output: PluginAttachmentSearchPayloadSchema,
});
export const EPIC_ATTACHMENT_SOURCE_ID = "gitlab-epics";
export const epicAttachments = defineAttachmentSource({
  id: EPIC_ATTACHMENT_SOURCE_ID,
  title: "GitLab epic",
  icon: "Layers",
  pickerTitle: "Attach GitLab epic",
  searchPlaceholder: "Search your epics, or paste an epic URL or group&123",
  search: searchEpicAttachmentsRpc,
});

export const epicCapabilityRpc = defineRpc({
  name: "gitlab.epics.capability",
  input: z.object({
    directory: z.string().optional(),
    refresh: z.boolean().optional(),
  }),
  output: z.object({
    host: z.string(),
    status: z.enum(["supported", "unsupported", "unknown"]),
  }),
});
