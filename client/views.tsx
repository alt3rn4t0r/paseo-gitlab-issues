import {
  useWorkspace,
  useWorkspaceLayout,
  type PluginScreenProps,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import {
  IssueTargetSchema,
  EpicTargetSchema,
  type WorkItem,
  type IssueTarget,
  type EpicTarget,
} from "../shared/gitlab";
import { IssueDetail } from "./issue-detail";
import { WorkItemList } from "./epic-list";
import { EpicDetail } from "./epic-detail";
import { errorMessage } from "./ui-kit";

export const ISSUE_PANEL_ID = "issue";

/** Wide enough to show the list and the detail side by side. */
const SPLIT_MIN_WIDTH = 860;

function targetOf(issue: WorkItem): IssueTarget | EpicTarget {
  if ("groupPath" in issue)
    return {
      kind: "epic",
      host: issue.host,
      group: issue.groupPath,
      iid: issue.iid,
    };
  return { host: issue.host, project: issue.projectPath, iid: issue.iid };
}

/**
 * The issue to show in a workspace's issue tab. Paseo 0.19 rejects custom panel params, so the
 * list hands the issue over here and the tab keeps its last issue in `tab.state` across reloads.
 */
const handoff = new Map<string, WorkItem>();
const listeners = new Set<() => void>();

function handOver(workspaceId: string, issue: WorkItem) {
  handoff.set(workspaceId, issue);
  for (const listener of listeners) listener();
}

function subscribeHandoff(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Workspace panel: issues of the workspace's GitLab project. Picking one opens its detail as a
 * tab beside the chat.
 */
export function WorkspaceIssues(props: PluginWorkspacePanelProps) {
  const directory = useWorkspace(
    props.workspaceId,
    (workspace) => workspace.directory,
  );
  const layout = useWorkspaceLayout(props.workspaceId);
  const toast = useToast();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (!directory) return null;

  function open(issue: WorkItem) {
    setSelectedId(issue.id);
    handOver(props.workspaceId, issue);
    try {
      layout.open(
        { panelId: ISSUE_PANEL_ID },
        { placement: { type: "beside" } },
      );
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <WorkItemList
      {...props}
      directory={directory}
      onOpen={open}
      selectedId={selectedId}
    />
  );
}

/** Workspace panel: one issue, opened from the issue list. */
export function IssuePanel(props: PluginWorkspacePanelProps) {
  const { workspaceId, tab } = props;
  const handed = useSyncExternalStore(
    subscribeHandoff,
    () => handoff.get(workspaceId) ?? null,
  );
  const handedTarget = handed ? targetOf(handed) : null;
  const handedKey = handedTarget ? JSON.stringify(handedTarget) : null;
  const { setState } = tab;
  useEffect(() => {
    if (handedKey) setState(JSON.parse(handedKey));
  }, [handedKey, setState]);
  const parsed = handedTarget
    ? ({ success: true, data: handedTarget } as const)
    : IssueTargetSchema.or(EpicTargetSchema).safeParse(tab.state);
  if (!parsed.success) {
    return (
      <View
        style={{
          flex: 1,
          padding: 16,
          backgroundColor: props.theme.colors.surface0,
        }}
      >
        <Text style={{ color: props.theme.colors.statusDanger }}>
          Pick an issue or epic in the GitLab panel to show it here.
        </Text>
      </View>
    );
  }
  if ("kind" in parsed.data)
    return (
      <EpicDetail
        key={`${parsed.data.host}/${parsed.data.group}&${parsed.data.iid}`}
        theme={props.theme}
        target={parsed.data}
        hostId={props.host.id}
        workspaceId={workspaceId}
        navigation={props.navigation}
        onOpen={(item) => handOver(workspaceId, item)}
      />
    );
  return (
    <IssueDetail
      key={`${parsed.data.host}/${parsed.data.project}#${parsed.data.iid}`}
      theme={props.theme}
      compact={props.layout.compact}
      target={parsed.data}
      preview={handed && !("groupPath" in handed) ? handed : undefined}
      hostId={props.host.id}
      workspaceId={props.workspaceId}
      navigation={props.navigation}
    />
  );
}

/** Screen: the user's issues across the configured GitLab instance, list beside detail. */
export function MyIssues(props: PluginScreenProps) {
  const [selected, setSelected] = useState<WorkItem | null>(null);
  const [width, setWidth] = useState(0);
  const split = !props.layout.compact && width >= SPLIT_MIN_WIDTH;
  const { colors } = props.theme;

  const selectedTarget = selected ? targetOf(selected) : null;
  const detail =
    selected && selectedTarget ? (
      "kind" in selectedTarget ? (
        <EpicDetail
          key={selected.id}
          theme={props.theme}
          target={selectedTarget}
          hostId={props.host.id}
          workspaceId={null}
          navigation={props.navigation}
          onOpen={setSelected}
          onBack={split ? undefined : () => setSelected(null)}
        />
      ) : (
        <IssueDetail
          key={selected.id}
          theme={props.theme}
          compact={props.layout.compact}
          target={selectedTarget}
          preview={selected}
          hostId={props.host.id}
          workspaceId={null}
          navigation={props.navigation}
          onBack={split ? undefined : () => setSelected(null)}
        />
      )
    ) : null;

  // Both panes keep their place in the tree so crossing the split width never remounts the detail
  // (which would reset its scroll and close an open send dialog); a narrow layout hides one instead.
  const showList = split || !selected;
  return (
    <View
      style={{
        flex: 1,
        flexDirection: "row",
        backgroundColor: colors.surface0,
      }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <View
        style={
          !showList
            ? { display: "none" }
            : split
              ? {
                  width: Math.min(460, width * 0.4),
                  borderRightWidth: 1,
                  borderRightColor: colors.border,
                }
              : { flex: 1 }
        }
      >
        <WorkItemList
          {...props}
          onOpen={setSelected}
          selectedId={selected?.id ?? null}
        />
      </View>
      <View style={split || selected ? { flex: 1 } : { display: "none" }}>
        {detail ?? (
          <View
            style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
          >
            <Text style={{ color: colors.foregroundMuted }}>
              Select an issue or epic to see its details.
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}
