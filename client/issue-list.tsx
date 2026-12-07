import {
  openExternalUrl,
  useRpc,
  useSettings,
  type PluginHostProps,
} from "@getpaseo/plugin/client";
import { ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  gitlabSettings,
  listIssuesRpc,
  type Issue,
  type IssueState,
  type Scope,
} from "../shared/gitlab";
import { LoginForm } from "./login-form";
import {
  Chip,
  errorMessage,
  LabelPill,
  relativeTime,
  Segmented,
  StateIcon,
  type Theme,
} from "./ui-kit";

const GLAB_INSTALL_URL = "https://gitlab.com/gitlab-org/cli#installation";

interface IssueListProps extends PluginHostProps {
  /** Workspace directory. Set: list that repository's project. Unset: the user's issues. */
  directory?: string;
  /** Called when the user picks an issue. */
  onOpen: (issue: Issue) => void;
  /** The issue shown in the detail view, highlighted in the list. */
  selectedId?: string | null;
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

export function IssueList({ theme, layout, directory, onOpen, selectedId }: IssueListProps) {
  const listIssues = useRpc(listIssuesRpc);
  const [scope, setScope] = useState<Scope>(directory ? "all" : "assigned_to_me");
  const [state, setState] = useState<IssueState>("opened");
  const [searchText, setSearchText] = useState("");
  const search = useDebounced(searchText, 350);

  const issues = useQuery({
    queryKey: ["gitlab-issues", directory ?? null, scope, state, search],
    queryFn: () => listIssues({ directory, scope, state, search }),
    staleTime: 30_000,
    // Keep the current list on screen while a new filter or search loads.
    placeholderData: keepPreviousData,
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

  // Filters mean nothing until the user can list issues.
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
          {issues.data.issues.map((issue) => (
            <IssueRow
              key={issue.id}
              theme={theme}
              issue={issue}
              showProject={!directory}
              selected={issue.id === selectedId}
              onPress={() => onOpen(issue)}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

function IssueRow({
  theme,
  issue,
  showProject,
  selected,
  onPress,
}: {
  theme: Theme;
  issue: Issue;
  showProject: boolean;
  selected: boolean;
  onPress: () => void;
}) {
  const project = issue.projectPath.split("/").pop();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${issue.reference} ${issue.title}`}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: "row",
        gap: 10,
        paddingVertical: 9,
        paddingLeft: 12,
        paddingRight: 12,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
        borderLeftWidth: 3,
        borderLeftColor: selected ? theme.colors.accent : "transparent",
        backgroundColor: selected
          ? theme.colors.surface2
          : pressed || hovered
            ? theme.colors.surface1
            : "transparent",
      })}
    >
      <View style={{ paddingTop: 2 }}>
        <StateIcon theme={theme} state={issue.state} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 13 }} numberOfLines={1}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>#{issue.iid} </Text>
          {issue.title}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, overflow: "hidden" }}>
          {showProject && project ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
              {project}
            </Text>
          ) : null}
          {issue.labels.slice(0, 3).map((label) => (
            <LabelPill key={label.name} theme={theme} label={label} />
          ))}
          {issue.labels.length > 3 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              +{issue.labels.length - 3}
            </Text>
          ) : null}
          <View style={{ flex: 1 }} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
            {relativeTime(issue.updatedAt)}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

function createStyles(theme: Theme, compact: boolean) {
  const pad = compact ? 12 : 16;
  return {
    root: { flex: 1, backgroundColor: theme.colors.surface0 },
    controls: {
      padding: pad,
      gap: 8,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.border,
    },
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
    list: { paddingBottom: pad },
    loginWrap: { padding: pad },
    muted: { color: theme.colors.foregroundMuted, fontSize: 12 },
    error: { color: theme.colors.statusDanger, textAlign: "center" as const },
    center: {
      flex: 1,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      padding: pad,
      gap: 8,
    },
  };
}
