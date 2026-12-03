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

export const IssueSchema = z.object({
  id: z.string(),
  iid: z.number(),
  reference: z.string(),
  projectPath: z.string(),
  title: z.string(),
  state: z.string(),
  labels: z.array(z.string()),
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
    z.object({ status: z.literal("needs_login"), host: z.string(), message: z.string() }),
    /** glab is not installed or not found. */
    z.object({ status: z.literal("glab_missing"), message: z.string() }),
    z.object({ status: z.literal("error"), message: z.string() }),
  ]),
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
