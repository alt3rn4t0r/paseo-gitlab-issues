import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { GitLabSettings } from "./client/settings";
import { MyIssues, WorkspaceIssues } from "./client/views";
import { issueAttachments } from "./shared/gitlab";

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
  client.addScreen({ id: "my-issues", title: "GitLab issues", Component: MyIssues });
  client.addSidebarHeaderItem({ id: "my-issues", title: "GitLab issues", Component: MyIssuesItem });
  client.addWorkspacePanel({
    id: "project-issues",
    title: "GitLab issues",
    icon: ICON,
    locations: ["explorer", "workspace"],
    Component: WorkspaceIssues,
  });
  client.addCommandCenterItem({
    id: "open-project-issues",
    title: "GitLab: project issues",
    icon: ICON,
    context: "workspace",
    onSelect({ openPanel }) {
      openPanel("project-issues");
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
