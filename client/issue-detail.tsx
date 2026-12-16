import { openExternalUrl, useRpc, type PluginHostNavigationActions } from "@getpaseo/plugin/client";
import { copyText, Icon, Markdown, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import {
  getIssueRpc,
  updateIssueRpc,
  type Issue,
  type IssueTarget,
} from "../shared/gitlab";
import {
  Chip,
  errorMessage,
  IconButton,
  LabelPill,
  relativeAgo,
  relativeTime,
  StateBadge,
  type Theme,
} from "./ui-kit";
import { SendToChat } from "./send-to-chat";

interface IssueDetailProps {
  theme: Theme;
  compact: boolean;
  target: IssueTarget;
  /** The issue from the list, shown while the full issue and comments load. */
  preview?: Issue;
  hostId: string;
  /** The workspace the detail is shown in; its chats are offered first. */
  workspaceId: string | null;
  navigation?: PluginHostNavigationActions;
  /** Shown as a back arrow on compact layouts, where the detail replaces the list. */
  onBack?: () => void;
  /** Shown as an × when the detail sits beside the board. */
  onClose?: () => void;
}

export function issueQueryKey(target: IssueTarget) {
  return ["gitlab-issue", target.host, target.project, target.iid] as const;
}

export function IssueDetail({
  theme,
  compact,
  target,
  preview,
  hostId,
  workspaceId,
  navigation,
  onBack,
  onClose,
}: IssueDetailProps) {
  const getIssue = useRpc(getIssueRpc);
  const updateIssue = useRpc(updateIssueRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const toggleState = useMutation({
    mutationFn: async (state: "opened" | "closed") => {
      const result = await updateIssue({ target, patch: { state } });
      if (result.status !== "ok") throw new Error(result.message);
      return result.issue;
    },
    onSuccess: async (changed) => {
      toast.show(changed.state === "closed" ? `Closed #${changed.iid}` : `Reopened #${changed.iid}`, {
        variant: "success",
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: issueQueryKey(target) }),
        queryClient.invalidateQueries({ queryKey: ["gitlab-issues"] }),
      ]);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const detail = useQuery({
    queryKey: issueQueryKey(target),
    queryFn: () => getIssue(target),
    staleTime: 30_000,
  });

  const loaded = detail.data?.status === "ok" ? detail.data : null;
  // GitLab's single-issue endpoint returns label names only; keep the colors the list fetched.
  const issue = useMemo(() => {
    if (!loaded) return preview ?? null;
    if (!preview) return loaded.issue;
    const colors = new Map(preview.labels.map((label) => [label.name, label.color]));
    return {
      ...loaded.issue,
      labels: loaded.issue.labels.map((label) => ({
        ...label,
        color: label.color ?? colors.get(label.name) ?? null,
      })),
    };
  }, [loaded, preview]);
  const styles = useMemo(() => createStyles(theme, compact), [theme, compact]);

  async function copy() {
    if (!issue) return;
    await copyText(issue.webUrl);
    toast.show("Link copied");
  }

  if (!issue) {
    if (detail.isPending) {
      return (
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.foregroundMuted} />
        </View>
      );
    }
    const message = detail.isError
      ? errorMessage(detail.error)
      : detail.data && "message" in detail.data
        ? detail.data.message
        : "Issue not found.";
    return (
      <View style={styles.center}>
        <Text style={styles.error}>{message}</Text>
        <Chip theme={theme} label="Retry" onPress={() => void detail.refetch()} />
      </View>
    );
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        {onBack ? (
          <IconButton theme={theme} icon="ArrowLeft" label="Back to issues" onPress={onBack} />
        ) : null}
        <StateBadge theme={theme} state={issue.state} />
        <Text style={styles.muted} numberOfLines={1}>
          {issue.reference}
        </Text>
        <View style={{ flex: 1 }} />
        <Chip
          theme={theme}
          icon={issue.state === "closed" ? "RotateCcw" : "CircleCheck"}
          label={
            toggleState.isPending ? "Saving…" : issue.state === "closed" ? "Reopen" : "Close issue"
          }
          disabled={toggleState.isPending}
          onPress={() => toggleState.mutate(issue.state === "closed" ? "opened" : "closed")}
        />
        <IconButton theme={theme} icon="Copy" label="Copy link" onPress={() => void copy()} />
        <IconButton
          theme={theme}
          icon="ExternalLink"
          label="Open in GitLab"
          onPress={() => void openExternalUrl(issue.webUrl)}
        />
        {onClose ? <IconButton theme={theme} icon="X" label="Close detail" onPress={onClose} /> : null}
      </View>

      <Text style={styles.title} selectable>
        {issue.title}
      </Text>

      <View style={styles.metaRow}>
        {issue.assignees.length ? (
          <View style={styles.metaItem}>
            <Icon name="User" size={13} color={theme.colors.foregroundMuted} />
            <Text style={styles.metaText}>{issue.assignees.map((name) => `@${name}`).join(", ")}</Text>
          </View>
        ) : null}
        {issue.milestone ? (
          <View style={styles.metaItem}>
            <Icon name="Milestone" size={13} color={theme.colors.foregroundMuted} />
            <Text style={styles.metaText}>{issue.milestone}</Text>
          </View>
        ) : null}
        {issue.labels.map((label) => (
          <LabelPill key={label.name} theme={theme} label={label} />
        ))}
        <Text style={styles.muted}>updated {relativeAgo(issue.updatedAt)}</Text>
      </View>

      <View style={styles.actions}>
        <SendToChat
          theme={theme}
          issue={issue}
          comments={loaded?.comments ?? null}
          commentsLoading={detail.isPending}
          hostId={hostId}
          workspaceId={workspaceId}
          navigation={navigation}
        />
      </View>

      <View style={styles.divider} />

      <Markdown>{issue.description || "_No description_"}</Markdown>

      <View style={styles.divider} />

      <View style={styles.commentsHeader}>
        <Text style={styles.sectionTitle}>Comments</Text>
        {loaded ? <Text style={styles.muted}>{loaded.comments.length}</Text> : null}
        {detail.isFetching ? <ActivityIndicator size="small" color={theme.colors.foregroundMuted} /> : null}
      </View>
      {loaded ? (
        loaded.comments.length ? (
          loaded.comments.map((comment) => (
            <View key={comment.id} style={styles.comment}>
              <Text style={styles.commentAuthor}>
                @{comment.author} <Text style={styles.muted}>· {relativeTime(comment.createdAt)}</Text>
              </Text>
              <Markdown>{comment.body}</Markdown>
            </View>
          ))
        ) : (
          <Text style={styles.muted}>No comments yet.</Text>
        )
      ) : detail.isError || (detail.data && detail.data.status !== "ok") ? (
        // The list preview is still shown above; say why the rest is missing and offer a retry.
        <View style={{ alignItems: "flex-start", gap: 6 }}>
          <Text style={[styles.error, { textAlign: "left" as const }]}>
            {detail.isError
              ? errorMessage(detail.error)
              : detail.data && "message" in detail.data
                ? detail.data.message
                : "Could not load the issue."}
          </Text>
          <Chip theme={theme} label="Retry" onPress={() => void detail.refetch()} />
        </View>
      ) : null}
    </ScrollView>
  );
}

function createStyles(theme: Theme, compact: boolean) {
  const pad = compact ? 14 : 24;
  return {
    root: { flex: 1, backgroundColor: theme.colors.surface0 },
    content: { padding: pad, gap: 12 },
    headerRow: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8 },
    title: {
      color: theme.colors.foreground,
      fontSize: compact ? 17 : 20,
      fontWeight: "600" as const,
      lineHeight: compact ? 23 : 27,
    },
    metaRow: {
      flexDirection: "row" as const,
      flexWrap: "wrap" as const,
      alignItems: "center" as const,
      gap: 8,
    },
    metaItem: { flexDirection: "row" as const, alignItems: "center" as const, gap: 4 },
    metaText: { color: theme.colors.foreground, fontSize: 12 },
    muted: { color: theme.colors.foregroundMuted, fontSize: 12 },
    actions: {
      flexDirection: "row" as const,
      flexWrap: "wrap" as const,
      alignItems: "center" as const,
      gap: 8,
      paddingTop: 4,
    },
    divider: { height: 1, backgroundColor: theme.colors.border, marginVertical: 4 },
    commentsHeader: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6 },
    sectionTitle: { color: theme.colors.foreground, fontSize: 13, fontWeight: "600" as const },
    comment: {
      borderLeftWidth: 2,
      borderLeftColor: theme.colors.border,
      paddingLeft: 10,
      gap: 2,
    },
    commentAuthor: { color: theme.colors.foreground, fontSize: 12, fontWeight: "600" as const },
    error: { color: theme.colors.statusDanger, textAlign: "center" as const },
    center: {
      flex: 1,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      padding: pad,
      gap: 8,
      backgroundColor: theme.colors.surface0,
    },
  };
}
