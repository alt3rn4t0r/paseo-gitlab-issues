import {
  useAgent,
  useAgents,
  useComposers,
  useWorkspace,
  type PluginScreenProps,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { IssueList } from "./issue-list";

/**
 * Picks the chat that "Send to chat" targets: the focused agent when there is one,
 * otherwise the most recently active agent in scope.
 */
function useSendTarget(hostId: string, workspaceId: string | null) {
  const [focused] = useComposers({ focused: true });
  const recent = useAgents({
    hosts: [hostId],
    where: (agent) =>
      !agent.background &&
      agent.status !== "closed" &&
      (workspaceId === null || agent.workspaceId === workspaceId),
    orderBy: ["lastActivityAt", "desc"],
  });
  const fallbackId = recent[0]?.id ?? "";
  const [fallback] = useComposers({ agentId: fallbackId });
  const fallbackTitle = useAgent(fallbackId, (agent) => agent.title ?? agent.provider);

  if (focused) return { composer: focused, label: "focused agent" };
  if (fallback) return { composer: fallback, label: fallbackTitle ?? "latest agent" };
  return { composer: null, label: null };
}

/** Workspace panel: issues of the workspace's GitLab project. */
export function WorkspaceIssues(props: PluginWorkspacePanelProps) {
  const directory = useWorkspace(props.workspaceId, (workspace) => workspace.directory);
  const target = useSendTarget(props.host.id, props.workspaceId);
  if (!directory) return null;
  return (
    <IssueList
      {...props}
      directory={directory}
      composer={target.composer}
      targetLabel={target.label}
    />
  );
}

/** Screen: the user's issues across the configured GitLab instance. */
export function MyIssues(props: PluginScreenProps) {
  const target = useSendTarget(props.host.id, null);
  return <IssueList {...props} composer={target.composer} targetLabel={target.label} />;
}
