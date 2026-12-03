import {
  openExternalUrl,
  useRpc,
  useSettings,
  type PluginComposer,
  type PluginHostProps,
} from "@getpaseo/plugin/client";
import { copyText, Markdown, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  ATTACHMENT_SOURCE_ID,
  gitlabSettings,
  listIssuesRpc,
  type Issue,
  type IssueState,
  type Scope,
} from "../shared/gitlab";
import { LoginForm } from "./login-form";

const GLAB_INSTALL_URL = "https://gitlab.com/gitlab-org/cli#installation";

type Theme = PluginHostProps["theme"];

interface IssueListProps extends PluginHostProps {
  /** Workspace directory. Set: list that repository's project. Unset: the user's issues. */
  directory?: string;
  /** Composer that "Send to chat" attaches to, or null when no agent chat is available. */
  composer: PluginComposer | null;
  /** Name of the target chat, shown above the list. */
  targetLabel: string | null;
}

const SCOPES: { value: Scope; label: string }[] = [
  { value: "assigned_to_me", label: "Assigned to me" },
  { value: "created_by_me", label: "Created by me" },
  { value: "all", label: "All" },
];

const STATES: { value: IssueState; label: string }[] = [
  { value: "opened", label: "Open" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
];

function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export function IssueList({ theme, layout, directory, composer, targetLabel }: IssueListProps) {
  const listIssues = useRpc(listIssuesRpc);
  const toast = useToast();
  const [scope, setScope] = useState<Scope>(directory ? "all" : "assigned_to_me");
  const [state, setState] = useState<IssueState>("opened");
  const [searchText, setSearchText] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const search = useDebounced(searchText, 350);

  const issues = useQuery({
    queryKey: ["gitlab-issues", directory ?? null, scope, state, search],
    queryFn: () => listIssues({ directory, scope, state, search }),
    staleTime: 30_000,
  });

  const queryClient = useQueryClient();
  const settings = useSettings(gitlabSettings);

  async function afterLogin({ host }: { host: string }) {
    // The screen lists issues on the configured host; remember the one the user logged in to.
    if (!directory && settings.status === "ready" && settings.values.host !== host) {
      await settings.save({ ...settings.values, host }, settings.revision);
    }
    await queryClient.invalidateQueries({ queryKey: ["gitlab-issues"] });
  }

  const styles = useMemo(() => createStyles(theme, layout.compact), [theme, layout.compact]);
  const scopes = directory ? SCOPES : SCOPES.filter((option) => option.value !== "all");

  async function send(issue: Issue) {
    if (!composer) {
      toast.error("Open an agent chat first.");
      return;
    }
    composer.addAttachment({ sourceId: ATTACHMENT_SOURCE_ID, item: issue.attachment });
    await composer.focus();
    toast.show(`Attached ${issue.reference}`, { variant: "success" });
  }

  async function copy(issue: Issue) {
    await copyText(issue.webUrl);
    toast.show("Link copied");
  }

  // Filters and the send target mean nothing until the user can list issues.
  const showControls =
    issues.data?.status !== "needs_login" && issues.data?.status !== "glab_missing";

  const header =
    issues.data?.status === "ok"
      ? issues.data.project
        ? `${issues.data.project} on ${issues.data.host}`
        : `My issues on ${issues.data.host}`
      : null;

  return (
    <View style={styles.root}>
      {showControls ? (
        <View style={styles.controls}>
          <TextInput
            value={searchText}
            onChangeText={setSearchText}
            placeholder="Search issues"
            placeholderTextColor={theme.colors.foregroundMuted}
            autoCorrect={false}
            autoCapitalize="none"
            style={styles.search}
            accessibilityLabel="Search issues"
          />
          <View style={styles.segmentRow}>
            <Segmented theme={theme} options={scopes} value={scope} onChange={setScope} />
            <Segmented theme={theme} options={STATES} value={state} onChange={setState} />
            <Chip
              theme={theme}
              label={issues.isFetching ? "Refreshing…" : "Refresh"}
              onPress={() => void issues.refetch()}
            />
          </View>
          {header ? <Text style={styles.muted}>{header}</Text> : null}
          <Text style={styles.muted}>
            {composer
              ? `Send to chat: ${targetLabel ?? "current agent"}`
              : "Open an agent chat to send issues to it."}
          </Text>
        </View>
      ) : null}

      {issues.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.foregroundMuted} />
        </View>
      ) : issues.isError ? (
        <View style={styles.center}>
          <Text style={styles.error}>{errorMessage(issues.error)}</Text>
        </View>
      ) : issues.data.status === "needs_login" ? (
        <ScrollView contentContainerStyle={styles.loginWrap}>
          <LoginForm
            theme={theme}
            host={issues.data.host}
            hostEditable={!directory}
            reason={
              directory
                ? `This workspace's project is on ${issues.data.host}. Log in to see its issues.`
                : `Log in to see your issues. You can change the host.`
            }
            onLoggedIn={afterLogin}
          />
        </ScrollView>
      ) : issues.data.status === "glab_missing" ? (
        <View style={styles.center}>
          <Text style={styles.error}>{issues.data.message}</Text>
          <Text style={styles.muted}>
            This plugin uses the GitLab CLI. Install it on the daemon machine, or set its path in
            the plugin settings.
          </Text>
          <Chip
            theme={theme}
            label="GitLab CLI installation"
            onPress={() => void openExternalUrl(GLAB_INSTALL_URL)}
          />
        </View>
      ) : issues.data.status === "error" ? (
        <View style={styles.center}>
          <Text style={styles.error}>{issues.data.message}</Text>
        </View>
      ) : issues.data.issues.length === 0 ? (
        <View style={styles.center}>
          <Text style={styles.muted}>No issues match.</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.list}>
          {issues.data.issues.map((issue) => {
            const open = expanded === issue.id;
            return (
              <View key={issue.id} style={styles.card}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${issue.reference} ${issue.title}. ${open ? "Collapse" : "Expand"} description`}
                  onPress={() => setExpanded(open ? null : issue.id)}
                >
                  <Text style={styles.title}>
                    <Text style={styles.muted}>#{issue.iid} </Text>
                    {issue.title}
                  </Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {[
                      directory ? null : issue.projectPath,
                      issue.state === "closed" ? "closed" : null,
                      issue.labels.join(", ") || null,
                      formatDate(issue.updatedAt),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </Pressable>
                {open ? (
                  <View style={styles.description}>
                    <Markdown>{issue.description || "_No description_"}</Markdown>
                  </View>
                ) : null}
                <View style={styles.actions}>
                  <Chip
                    theme={theme}
                    primary
                    label="Send to chat"
                    disabled={!composer}
                    onPress={() => void send(issue)}
                  />
                  <Chip
                    theme={theme}
                    label="Open"
                    onPress={() => void openExternalUrl(issue.webUrl)}
                  />
                  <Chip theme={theme} label="Copy link" onPress={() => void copy(issue)} />
                </View>
              </View>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

function Segmented<Value extends string>({
  theme,
  options,
  value,
  onChange,
}: {
  theme: Theme;
  options: { value: Value; label: string }[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <View style={{ flexDirection: "row", gap: 4 }}>
      {options.map((option) => (
        <Chip
          key={option.value}
          theme={theme}
          label={option.label}
          selected={option.value === value}
          onPress={() => onChange(option.value)}
        />
      ))}
    </View>
  );
}

function Chip({
  theme,
  label,
  onPress,
  selected,
  primary,
  disabled,
}: {
  theme: Theme;
  label: string;
  onPress: () => void;
  selected?: boolean;
  primary?: boolean;
  disabled?: boolean;
}) {
  const filled = (primary || selected) && !disabled;
  const accent = theme.colors.accent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!selected, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: filled ? accent : theme.colors.border,
        backgroundColor: filled ? accent : theme.colors.surface2,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text
        style={{
          fontSize: 12,
          color: filled ? theme.colors.accentForeground : theme.colors.foreground,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
}

function createStyles(theme: Theme, compact: boolean) {
  const pad = compact ? 12 : 16;
  return {
    root: { flex: 1, backgroundColor: theme.colors.surface0 },
    controls: { padding: pad, gap: 8 },
    segmentRow: {
      flexDirection: "row" as const,
      flexWrap: "wrap" as const,
      columnGap: 16,
      rowGap: 8,
    },
    search: {
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface2,
      color: theme.colors.foreground,
      borderRadius: 6,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    list: { paddingHorizontal: pad, paddingBottom: pad, gap: 8 },
    loginWrap: { padding: pad },
    card: {
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface1,
      borderRadius: 8,
      padding: compact ? 10 : 12,
      gap: 6,
    },
    title: { color: theme.colors.foreground, fontSize: 14 },
    meta: { color: theme.colors.foregroundMuted, fontSize: 12 },
    muted: { color: theme.colors.foregroundMuted, fontSize: 12 },
    error: { color: theme.colors.statusDanger, textAlign: "center" as const },
    description: { paddingVertical: 4 },
    actions: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 6 },
    center: {
      flex: 1,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      padding: pad,
      gap: 8,
    },
  };
}
