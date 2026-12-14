import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { GitLabSettings } from "./client/settings";
import { ISSUE_PANEL_ID, IssuePanel, MyIssues, WorkspaceIssues } from "./client/views";
import { issueAttachments, epicAttachments } from "./shared/gitlab";

const ICON = "CircleDot";

function MyIssuesItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon={ICON}
      active={currentScreen?.screenId === "my-issues"}
      onPress={() => openScreen({ screenId: "my-issues" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  client.addAttachmentSource(issueAttachments);
  client.addAttachmentSource(epicAttachments);
  client.addScreen({ id: "my-issues", title: "GitLab issues", Component: MyIssues });
  client.addSidebarHeaderItem({ id: "my-issues", title: "GitLab issues", Component: MyIssuesItem });
  client.addWorkspacePanel({
    id: "project-issues",
    title: "GitLab issues",
    icon: ICON,
    locations: ["explorer", "workspace"],
    Component: WorkspaceIssues,
  });
  client.addWorkspacePanel({
    id: ISSUE_PANEL_ID,
    title: "GitLab issue",
    icon: ICON,
    locations: ["workspace"],
    Component: IssuePanel,
  });
  client.addCommandCenterItem({
    id: "open-project-issues",
    title: "GitLab: project issues",
    icon: ICON,
    context: "workspace",
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "project-issues" }, { placement: { type: "explorer" } });
      workspaceLayout.explorer.show();
    },
  });
  client.addCommandCenterItem({
    id: "open-my-issues",
    title: "GitLab: my issues",
    icon: ICON,
    context: "global",
    onSelect({ openScreen }) {
      openScreen({ screenId: "my-issues" });
    },
  });
  client.addSettingsScreen({
    id: "gitlab",
    title: "GitLab",
    icon: ICON,
    Component: GitLabSettings,
  });
  return () => {};
}
