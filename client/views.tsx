import {
  useWorkspace,
  useWorkspaceLayout,
  type PluginScreenProps,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import { IssueTargetSchema, type Issue, type IssueTarget, type View as ViewMode } from "../shared/gitlab";
import { IssueDetail } from "./issue-detail";
import { IssueList } from "./issue-list";
import { errorMessage } from "./ui-kit";

export const ISSUE_PANEL_ID = "issue";

/** Wide enough to show the list and the detail side by side. */
const SPLIT_MIN_WIDTH = 860;
/** Width of the detail beside the board. */
const BOARD_DETAIL_WIDTH = 460;

function targetOf(issue: Issue): IssueTarget {
  return { host: issue.host, project: issue.projectPath, iid: issue.iid };
}

/**
 * The issue to show in a workspace's issue tab. Paseo 0.19 rejects custom panel params, so the
 * list hands the issue over here and the tab keeps its last issue in `tab.state` across reloads.
 */
const handoff = new Map<string, Issue>();
const listeners = new Set<() => void>();

function handOver(workspaceId: string, issue: Issue) {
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
  const directory = useWorkspace(props.workspaceId, (workspace) => workspace.directory);
  const layout = useWorkspaceLayout(props.workspaceId);
  const toast = useToast();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (!directory) return null;

  function open(issue: Issue) {
    setSelectedId(issue.id);
    handOver(props.workspaceId, issue);
    try {
      layout.open({ panelId: ISSUE_PANEL_ID }, { placement: { type: "beside" } });
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return <IssueList {...props} directory={directory} onOpen={open} selectedId={selectedId} />;
}

/** Workspace panel: one issue, opened from the issue list. */
export function IssuePanel(props: PluginWorkspacePanelProps) {
  const { workspaceId, tab } = props;
  const handed = useSyncExternalStore(subscribeHandoff, () => handoff.get(workspaceId) ?? null);
  const handedTarget = handed ? targetOf(handed) : null;
  const handedKey = handedTarget ? JSON.stringify(handedTarget) : null;
  const { setState } = tab;
  useEffect(() => {
    if (handedKey) setState(JSON.parse(handedKey));
  }, [handedKey, setState]);
  const parsed = handedTarget
    ? ({ success: true, data: handedTarget } as const)
    : IssueTargetSchema.safeParse(tab.state);
  if (!parsed.success) {
    return (
      <View style={{ flex: 1, padding: 16, backgroundColor: props.theme.colors.surface0 }}>
        <Text style={{ color: props.theme.colors.statusDanger }}>
          Pick an issue in the GitLab issues panel to show it here.
        </Text>
      </View>
    );
  }
  return (
    <IssueDetail
      key={`${parsed.data.host}/${parsed.data.project}#${parsed.data.iid}`}
      theme={props.theme}
      compact={props.layout.compact}
      target={parsed.data}
      preview={handed ?? undefined}
      hostId={props.host.id}
      workspaceId={props.workspaceId}
      navigation={props.navigation}
    />
  );
}

/** Screen: the user's issues across the configured GitLab instance, list beside detail. */
export function MyIssues(props: PluginScreenProps) {
  const [selected, setSelected] = useState<Issue | null>(null);
  const [width, setWidth] = useState(0);
  const [view, setView] = useState<ViewMode>("list");
  const board = view === "board";
  const split = !props.layout.compact && width >= SPLIT_MIN_WIDTH;
  const { colors } = props.theme;

  const detail = selected ? (
    <IssueDetail
      key={selected.id}
      theme={props.theme}
      compact={props.layout.compact}
      target={targetOf(selected)}
      preview={selected}
      hostId={props.host.id}
      workspaceId={null}
      navigation={props.navigation}
      onBack={split ? undefined : () => setSelected(null)}
      onClose={split && board ? () => setSelected(null) : undefined}
    />
  ) : null;

  // Both panes keep their place in the tree so crossing the split width never remounts the detail
  // (which would reset its scroll and close an open send dialog); a narrow layout hides one instead.
  const showList = split || !selected;
  return (
    <View
      style={{ flex: 1, flexDirection: "row", backgroundColor: colors.surface0 }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <View
        style={
          !showList
            ? { display: "none" }
            : split && !board
              ? { width: Math.min(460, width * 0.4), borderRightWidth: 1, borderRightColor: colors.border }
              : { flex: 1, minWidth: 0 }
        }
      >
        <IssueList
          {...props}
          onOpen={setSelected}
          selectedId={selected?.id ?? null}
          onViewChange={setView}
        />
      </View>
      <View
        style={
          split && board
            ? selected
              ? {
                  width: Math.min(BOARD_DETAIL_WIDTH, width * 0.45),
                  borderLeftWidth: 1,
                  borderLeftColor: colors.border,
                }
              : { display: "none" }
            : split || selected
              ? { flex: 1 }
              : { display: "none" }
        }
      >
        {detail ?? (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ color: colors.foregroundMuted }}>Select an issue to see its details.</Text>
          </View>
        )}
      </View>
    </View>
  );
}
