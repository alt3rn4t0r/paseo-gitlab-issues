import {
  openExternalUrl,
  useRpc,
  type PluginHostNavigationActions,
} from "@getpaseo/plugin/client";
import { Markdown, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { ActivityIndicator, Text, View } from "react-native";
import { getEpicRpc, type EpicTarget, type WorkItem } from "../shared/gitlab";
import { SendToChat } from "./send-to-chat";
import {
  Chip,
  errorMessage,
  LabelPill,
  StateBadge,
  type Theme,
} from "./ui-kit";

interface Props {
  theme: Theme;
  target: EpicTarget;
  hostId: string;
  workspaceId: string | null;
  navigation?: PluginHostNavigationActions;
  onOpen: (item: WorkItem) => void;
  onBack?: () => void;
}

export function EpicDetail({
  theme,
  target,
  hostId,
  workspaceId,
  navigation,
  onOpen,
  onBack,
}: Props) {
  const get = useRpc(getEpicRpc);
  const result = useQuery({
    queryKey: ["gitlab-epic", target.host, target.group, target.iid],
    queryFn: async () => {
      const response = await get(target);
      if (response.status !== "ok") throw new Error(response.message);
      return response;
    },
    staleTime: 30_000,
  });
  const data = result.data ?? null;
  const text = { color: theme.colors.foregroundMuted, fontSize: 12 };
  if (!data)
    return (
      <View style={{ padding: 16, gap: 12 }}>
        {onBack ? <Chip theme={theme} label="Back" onPress={onBack} /> : null}
        {result.isPending ? (
          <ActivityIndicator color={theme.colors.foregroundMuted} />
        ) : (
          <>
            <Text style={text}>
              {result.isError ? errorMessage(result.error) : "Epic not found."}
            </Text>
            <Chip
              theme={theme}
              label="Retry"
              onPress={() => void result.refetch()}
            />
          </>
        )}
      </View>
    );
  const { epic, children, issues, comments, warnings } = data;
  function openEpic(item: (typeof children)[number]) {
    // The detail fetches the full snapshot; these fields only carry navigation identity.
    onOpen({
      ...epic,
      ...item,
      groupPath: item.groupPath,
      reference: `${item.groupPath}&${item.iid}`,
    });
  }
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {onBack ? <Chip theme={theme} label="Back" onPress={onBack} /> : null}
        <StateBadge theme={theme} state={epic.state} />
        <Text style={text}>{epic.reference}</Text>
        <Chip
          theme={theme}
          label="Open in GitLab"
          onPress={() => void openExternalUrl(epic.webUrl)}
        />
        <Chip
          theme={theme}
          label="Refresh"
          onPress={() => void result.refetch()}
        />
      </View>
      {result.isError ? (
        <Text
          accessibilityRole="alert"
          style={{ color: theme.colors.statusDanger }}
        >
          Refresh failed: {errorMessage(result.error)}
        </Text>
      ) : null}
      <Text
        selectable
        style={{
          color: theme.colors.foreground,
          fontSize: 22,
          fontWeight: "600",
        }}
      >
        {epic.title}
      </Text>
      <Text style={text}>Group: {epic.groupPath}</Text>
      <Text style={text}>
        Start: {epic.startDate ?? "Not set"} · Due: {epic.dueDate ?? "Not set"}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {epic.labels.map((label) => (
          <LabelPill key={label.name} theme={theme} label={label} />
        ))}
      </View>
      {warnings.map((warning) => (
        <Text key={warning} style={text}>
          {warning}
        </Text>
      ))}
      <SendToChat
        theme={theme}
        issue={epic}
        comments={comments}
        commentsLoading={result.isFetching}
        hostId={hostId}
        workspaceId={workspaceId}
        navigation={navigation}
      />
      <Markdown>{epic.description || "(no description)"}</Markdown>
      <Text style={text}>Parent epic</Text>
      {epic.parent ? (
        <Chip
          theme={theme}
          label={`${epic.parent.groupPath}&${epic.parent.iid}: ${epic.parent.title}`}
          onPress={() => openEpic(epic.parent!)}
        />
      ) : (
        <Text style={text}>None available</Text>
      )}
      <Text style={text}>Child epics ({children.length})</Text>
      {children.map((child) => (
        <Chip
          key={child.id}
          theme={theme}
          label={`${child.groupPath}&${child.iid}: ${child.title}`}
          onPress={() => openEpic(child)}
        />
      ))}
      <Text style={text}>Linked issues ({issues.length})</Text>
      {issues.map((issue) => (
        <Chip
          key={issue.id}
          theme={theme}
          label={`${issue.reference}: ${issue.title}`}
          onPress={() => onOpen(issue)}
        />
      ))}
      <Text style={text}>Discussion ({comments.length})</Text>
      {comments.map((comment) => (
        <View key={comment.id} style={{ gap: 6 }}>
          <Text style={text}>
            @{comment.author} · {comment.createdAt}
          </Text>
          <Markdown>{comment.body}</Markdown>
        </View>
      ))}
    </ScrollView>
  );
}
