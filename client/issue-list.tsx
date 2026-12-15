import {
  openExternalUrl,
  useRpc,
  useSettings,
  type PluginHostProps,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  gitlabSettings,
  listIssuesRpc,
  type Issue,
  type IssueState,
  type Label,
  type Scope,
} from "../shared/gitlab";
import { groupLabels, mergeLabels, toggleLabel } from "./logic";
import { LoginForm } from "./login-form";
import {
  Chip,
  DropdownButton,
  errorMessage,
  IconButton,
  LabelPill,
  relativeTime,
  Segmented,
  StateIcon,
  type Theme,
} from "./ui-kit";

/** Page size of the list RPC; a full page means there may be more. */
const PAGE_SIZE = 50;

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
  // Not just "All": it sits next to the Open / Closed / All switch.
  { value: "all", label: "All issues" },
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
  const [labels, setLabels] = useState<string[]>([]);
  const [menu, setMenu] = useState<"scope" | "labels" | null>(null);

  const issues = useQuery({
    queryKey: ["gitlab-issues", directory ?? null, scope, state, search, labels],
    queryFn: () => listIssues({ directory, scope, state, search, labels }),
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

  // "My issues" spans projects and has no label list of its own: offer every label seen so far,
  // so narrowing the list does not hide the labels the user may want next.
  const [seenLabels, setSeenLabels] = useState<Label[]>([]);
  const data = issues.data?.status === "ok" ? issues.data : null;
  useEffect(() => {
    if (!data) return;
    setSeenLabels((seen) => mergeLabels(seen, data.labels, ...data.issues.map((issue) => issue.labels)));
  }, [data]);
  const labelColors = useMemo(
    () => new Map(seenLabels.map((label) => [label.name, label.color])),
    [seenLabels],
  );

  const styles = useMemo(() => createStyles(theme, layout.compact), [theme, layout.compact]);
  const scopes = directory ? SCOPES : SCOPES.filter((option) => option.value !== "all");
  const toggleMenu = (name: "scope" | "labels") => setMenu((open) => (open === name ? null : name));
  const pickLabel = (name: string) => setLabels((selected) => toggleLabel(selected, name));

  // Filters mean nothing until the user can list issues.
  const showControls =
    issues.data?.status !== "needs_login" && issues.data?.status !== "glab_missing";

  const count = data ? (data.issues.length >= PAGE_SIZE ? `${PAGE_SIZE}+` : data.issues.length) : null;
  const header = data
    ? `${data.project ? `${data.project} on ${data.host}` : `My issues on ${data.host}`} · ${count}`
    : null;

  return (
    <View style={styles.root}>
      {showControls ? (
        <View style={styles.controls}>
          <View style={styles.row}>
            <View style={styles.search}>
              <Icon name="Search" size={14} color={theme.colors.foregroundMuted} />
              <TextInput
                value={searchText}
                onChangeText={setSearchText}
                placeholder="Search issues"
                placeholderTextColor={theme.colors.foregroundMuted}
                autoCorrect={false}
                autoCapitalize="none"
                style={styles.searchInput}
                accessibilityLabel="Search issues"
              />
              {searchText ? (
                <Pressable accessibilityLabel="Clear search" onPress={() => setSearchText("")}>
                  <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
                </Pressable>
              ) : null}
            </View>
            <IconButton
              theme={theme}
              icon="RefreshCw"
              label="Refresh"
              size={32}
              busy={issues.isFetching}
              onPress={() => void issues.refetch()}
            />
          </View>
          <View style={styles.filterRow}>
            <Segmented theme={theme} options={STATES} value={state} onChange={setState} />
            <DropdownButton
              theme={theme}
              label={scopes.find((option) => option.value === scope)?.label ?? "Scope"}
              open={menu === "scope"}
              onPress={() => toggleMenu("scope")}
            />
            <DropdownButton
              theme={theme}
              label="Labels"
              count={labels.length}
              open={menu === "labels"}
              onPress={() => toggleMenu("labels")}
            />
          </View>
          {menu === "scope" ? (
            <View style={styles.menu}>
              {scopes.map((option) => (
                <MenuRow
                  key={option.value}
                  theme={theme}
                  title={option.label}
                  mark={option.value === scope ? "radio-on" : "radio-off"}
                  onPress={() => {
                    setScope(option.value);
                    setMenu(null);
                  }}
                />
              ))}
            </View>
          ) : null}
          {menu === "labels" ? (
            <LabelMenu
              theme={theme}
              labels={mergeLabels(
                seenLabels,
                labels.map((name) => ({ name, color: labelColors.get(name) ?? null })),
              )}
              issues={data?.issues ?? []}
              selected={labels}
              onToggle={pickLabel}
              onClear={() => setLabels([])}
              onClose={() => setMenu(null)}
            />
          ) : labels.length ? (
            <View style={styles.activeRow}>
              {labels.map((name) => (
                <LabelPill
                  key={name}
                  theme={theme}
                  label={{ name, color: labelColors.get(name) ?? null }}
                  onRemove={() => pickLabel(name)}
                />
              ))}
              <Pressable accessibilityRole="button" onPress={() => setLabels([])}>
                <Text style={styles.link}>Clear</Text>
              </Pressable>
            </View>
          ) : null}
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
          {labels.length || searchText ? (
            <Chip
              theme={theme}
              label="Clear filters"
              onPress={() => {
                setLabels([]);
                setSearchText("");
              }}
            />
          ) : null}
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
              onLabel={pickLabel}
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
  onLabel,
}: {
  theme: Theme;
  issue: Issue;
  showProject: boolean;
  selected: boolean;
  onPress: () => void;
  /** Filters the list by a label clicked in the row. */
  onLabel: (name: string) => void;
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
            <LabelPill
              key={label.name}
              theme={theme}
              label={label}
              onPress={() => onLabel(label.name)}
            />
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
    row: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6 },
    filterRow: {
      flexDirection: "row" as const,
      flexWrap: "wrap" as const,
      alignItems: "center" as const,
      gap: 6,
    },
    activeRow: {
      flexDirection: "row" as const,
      flexWrap: "wrap" as const,
      alignItems: "center" as const,
      gap: 6,
    },
    search: {
      flex: 1,
      minWidth: 0,
      height: 32,
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 6,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface2,
      borderRadius: 6,
      paddingHorizontal: 9,
    },
    searchInput: {
      flex: 1,
      minWidth: 0,
      color: theme.colors.foreground,
      paddingVertical: 0,
      borderWidth: 0,
      outlineWidth: 0,
    },
    menu: {
      borderWidth: 1,
      borderColor: theme.colors.border,
      borderRadius: 8,
      backgroundColor: theme.colors.surface1,
      overflow: "hidden" as const,
    },
    link: { color: theme.colors.accent, fontSize: 12 },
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

type Mark = "radio-on" | "radio-off" | "check-on" | "check-off";

/** A radio dot for one-of choices, a checkbox for any-of choices. */
function MarkIcon({ theme, mark }: { theme: Theme; mark: Mark }) {
  const on = mark.endsWith("-on");
  const radio = mark.startsWith("radio");
  return (
    <View
      style={{
        width: 14,
        height: 14,
        borderRadius: radio ? 7 : 3,
        borderWidth: 1,
        borderColor: on ? theme.colors.accent : theme.colors.border,
        backgroundColor: on && !radio ? theme.colors.accent : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {on && radio ? (
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: theme.colors.accent }} />
      ) : null}
      {on && !radio ? <Icon name="Check" size={10} color={theme.colors.accentForeground} /> : null}
    </View>
  );
}

function MenuRow({
  theme,
  title,
  mark,
  color,
  count,
  onPress,
}: {
  theme: Theme;
  title: string;
  mark: Mark;
  color?: string | null;
  count?: number;
  onPress: () => void;
}) {
  const on = mark.endsWith("-on");
  return (
    <Pressable
      accessibilityRole={mark.startsWith("radio") ? "radio" : "checkbox"}
      accessibilityLabel={title}
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 6,
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
      })}
    >
      <MarkIcon theme={theme} mark={mark} />
      {color !== undefined ? (
        <View
          style={{
            width: 9,
            height: 9,
            borderRadius: 5,
            backgroundColor: color && /^#[0-9a-f]{6}$/i.test(color) ? color : theme.colors.border,
          }}
        />
      ) : null}
      <Text
        style={{ flex: 1, color: theme.colors.foreground, fontSize: 12 }}
        numberOfLines={1}
      >
        {title}
      </Text>
      {count ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{count}</Text>
      ) : null}
    </Pressable>
  );
}

/** Labels grouped by scope; one label per scope, any number of unscoped ones. */
function LabelMenu({
  theme,
  labels,
  issues,
  selected,
  onToggle,
  onClear,
  onClose,
}: {
  theme: Theme;
  labels: Label[];
  issues: Issue[];
  selected: string[];
  onToggle: (name: string) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const groups = useMemo(
    () => groupLabels(labels, issues, selected, query),
    [labels, issues, selected, query],
  );
  const muted = theme.colors.foregroundMuted;
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          margin: 8,
          height: 28,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 8,
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderRadius: 6,
          backgroundColor: theme.colors.surface2,
        }}
      >
        <Icon name="Search" size={12} color={muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Filter labels"
          placeholderTextColor={muted}
          autoCorrect={false}
          autoCapitalize="none"
          autoFocus
          accessibilityLabel="Filter labels"
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 12,
            color: theme.colors.foreground,
            paddingVertical: 0,
            borderWidth: 0,
            outlineWidth: 0,
          }}
        />
      </View>
      <ScrollView style={{ maxHeight: 280 }}>
        {groups.length === 0 ? (
          <Text style={{ color: muted, fontSize: 12, paddingHorizontal: 10, paddingBottom: 10 }}>
            {labels.length ? "No labels match." : "No labels on these issues yet."}
          </Text>
        ) : (
          groups.map((group) => (
            <View key={group.scope ?? ""} style={{ paddingBottom: 4 }}>
              <Text
                style={{
                  color: muted,
                  fontSize: 11,
                  paddingHorizontal: 10,
                  paddingTop: 6,
                  paddingBottom: 2,
                }}
              >
                {group.scope === null ? "Other" : `${group.scope} · one of`}
              </Text>
              {group.options.map((option) => (
                <MenuRow
                  key={option.label.name}
                  theme={theme}
                  title={option.short}
                  color={option.label.color}
                  count={option.count}
                  mark={
                    group.scope === null
                      ? option.selected
                        ? "check-on"
                        : "check-off"
                      : option.selected
                        ? "radio-on"
                        : "radio-off"
                  }
                  onPress={() => onToggle(option.label.name)}
                />
              ))}
            </View>
          ))
        )}
      </ScrollView>
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          paddingHorizontal: 10,
          paddingVertical: 7,
          borderTopWidth: 1,
          borderTopColor: theme.colors.border,
        }}
      >
        <Pressable accessibilityRole="button" disabled={!selected.length} onPress={onClear}>
          <Text style={{ color: selected.length ? theme.colors.foreground : muted, fontSize: 12 }}>
            Clear
          </Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={onClose}>
          <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "600" }}>Done</Text>
        </Pressable>
      </View>
    </View>
  );
}
