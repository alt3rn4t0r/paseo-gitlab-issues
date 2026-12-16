import {
  openExternalUrl,
  useRpc,
  useSettings,
  type PluginHostNavigationActions,
  type PluginHostProps,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  gitlabSettings,
  listIssuesRpc,
  updateIssueRpc,
  type BoardPrefs,
  type DimensionId,
  type Issue,
  type IssuePatch,
  type IssueState,
  type Label,
  type Scope,
  type View as ViewMode,
} from "../shared/gitlab";
import { Board, type BoardMove } from "./board";
import { issueQueryKey } from "./issue-detail";
import {
  applyPatch,
  boardDimensions,
  dimensionTitle,
  groupLabels,
  invertPatch,
  keepLabelColors,
  mergeLabels,
  pickColumns,
  toggleLabel,
} from "./logic";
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
const PAGE_SIZE = 100;
/** How long the undo bar stays after a move. */
const UNDO_MS = 6_000;

const VIEWS: { value: ViewMode; label: string }[] = [
  { value: "list", label: "List" },
  { value: "board", label: "Board" },
];

const DEFAULT_PREFS: BoardPrefs = { view: "list", columns: null, lanes: "none" };

const GLAB_INSTALL_URL = "https://gitlab.com/gitlab-org/cli#installation";

interface IssueListProps extends PluginHostProps {
  /** Workspace directory. Set: list that repository's project. Unset: the user's issues. */
  directory?: string;
  /** Called when the user picks an issue. */
  onOpen: (issue: Issue) => void;
  /** The issue shown in the detail view, highlighted in the list. */
  selectedId?: string | null;
  navigation?: PluginHostNavigationActions;
  /** Tells the parent when the user switches between list and board, to lay out the detail. */
  onViewChange?: (view: ViewMode) => void;
}

type Menu = "scope" | "labels" | "columns" | "lanes";

interface Undo {
  text: string;
  /** The issue after the move, and the change that puts it back. */
  issue: Issue;
  patch: IssuePatch;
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

export function IssueList({
  theme,
  layout,
  host,
  directory,
  onOpen,
  selectedId,
  navigation,
  onViewChange,
}: IssueListProps) {
  const listIssues = useRpc(listIssuesRpc);
  const updateIssue = useRpc(updateIssueRpc);
  const toast = useToast();
  const [scope, setScope] = useState<Scope>(directory ? "all" : "assigned_to_me");
  const [state, setState] = useState<IssueState>("opened");
  const [searchText, setSearchText] = useState("");
  const search = useDebounced(searchText, 350);
  const [labels, setLabels] = useState<string[]>([]);
  const [menu, setMenu] = useState<Menu | null>(null);

  const queryKey = useMemo(
    () => ["gitlab-issues", directory ?? null, scope, state, search, labels] as const,
    [directory, scope, state, search, labels],
  );
  const issues = useQuery({
    queryKey,
    queryFn: () => listIssues({ directory, scope, state, search, labels, perPage: PAGE_SIZE }),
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

  // ---- board choices, saved per project ("my" for My issues) ---------------------------------
  const prefsKey = directory ? (data?.project ? `${data.host}/${data.project}` : null) : "my";
  const saved =
    settings.status === "ready" && prefsKey ? settings.values.board[prefsKey] : undefined;
  const [localPrefs, setLocalPrefs] = useState<{ key: string | null; prefs: BoardPrefs } | null>(
    null,
  );
  const prefs =
    localPrefs && localPrefs.key === prefsKey ? localPrefs.prefs : (saved ?? DEFAULT_PREFS);
  const view = prefs.view;
  const setPrefs = (change: Partial<BoardPrefs>) => {
    const next = { ...prefs, ...change };
    setLocalPrefs({ key: prefsKey, prefs: next });
    if (settings.status === "ready" && prefsKey) {
      void settings
        .save(
          { ...settings.values, board: { ...settings.values.board, [prefsKey]: next } },
          settings.revision,
        )
        .catch(() => {});
    }
  };
  useEffect(() => {
    onViewChange?.(view);
  }, [view, onViewChange]);

  const allLabels = useMemo(
    () => mergeLabels(data?.labels ?? [], seenLabels),
    [data?.labels, seenLabels],
  );
  const dimensions = useMemo(
    () => boardDimensions(data?.issues ?? [], allLabels, !directory),
    [data?.issues, allLabels, directory],
  );
  const columnsBy: DimensionId = pickColumns(dimensions, prefs.columns);
  const lanesBy: DimensionId =
    prefs.lanes !== columnsBy && (prefs.lanes === "none" || dimensions.some((d) => d.id === prefs.lanes))
      ? prefs.lanes
      : "none";

  // ---- moving issues: optimistic, with undo ---------------------------------------------------
  const [undo, setUndo] = useState<Undo | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
  }, []);

  const replaceIssue = useCallback(
    (next: Issue) =>
      queryClient.setQueryData(queryKey, (current: typeof issues.data) =>
        current?.status === "ok"
          ? { ...current, issues: current.issues.map((entry) => (entry.id === next.id ? next : entry)) }
          : current,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queryClient, queryKey],
  );

  const write = useCallback(
    async (issue: Issue, patch: IssuePatch): Promise<Issue | null> => {
      const colors = new Map(allLabels.map((label) => [label.name, label.color]));
      replaceIssue(applyPatch(issue, patch, colors));
      try {
        const result = await updateIssue({
          target: { host: issue.host, project: issue.projectPath, iid: issue.iid },
          patch,
        });
        if (result.status !== "ok") throw new Error(result.message);
        const saved = keepLabelColors(result.issue, colors);
        replaceIssue(saved);
        void queryClient.invalidateQueries({
          queryKey: issueQueryKey({ host: issue.host, project: issue.projectPath, iid: issue.iid }),
        });
        // Other filters may now include or drop the issue; refetch them when shown.
        void queryClient.invalidateQueries({ queryKey: ["gitlab-issues"], refetchType: "none" });
        return saved;
      } catch (error) {
        replaceIssue(issue);
        toast.error(`#${issue.iid} was not changed: ${errorMessage(error)}`);
        return null;
      }
    },
    [allLabels, replaceIssue, updateIssue, queryClient, toast],
  );

  const move = useCallback(
    async ({ issue, patch, destination }: BoardMove) => {
      const saved = await write(issue, patch);
      if (!saved) return;
      if (undoTimer.current) clearTimeout(undoTimer.current);
      setUndo({ text: `Moved #${issue.iid} to ${destination}`, issue: saved, patch: invertPatch(issue, patch) });
      undoTimer.current = setTimeout(() => setUndo(null), UNDO_MS);
    },
    [write],
  );

  const undoMove = () => {
    if (!undo) return;
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndo(null);
    void write(undo.issue, undo.patch);
  };

  const styles = useMemo(() => createStyles(theme, layout.compact), [theme, layout.compact]);
  const scopes = directory ? SCOPES : SCOPES.filter((option) => option.value !== "all");
  const toggleMenu = (name: Menu) => setMenu((open) => (open === name ? null : name));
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
            <Segmented
              theme={theme}
              options={VIEWS}
              value={view}
              onChange={(next) => {
                setMenu(null);
                setPrefs({ view: next });
              }}
            />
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
            {view === "board" ? (
              <>
                <DropdownButton
                  theme={theme}
                  label={`Columns: ${dimensionTitle(columnsBy)}`}
                  open={menu === "columns"}
                  onPress={() => toggleMenu("columns")}
                />
                <DropdownButton
                  theme={theme}
                  label={`Lanes: ${dimensionTitle(lanesBy)}`}
                  open={menu === "lanes"}
                  onPress={() => toggleMenu("lanes")}
                />
              </>
            ) : null}
          </View>
          {menu === "columns" || menu === "lanes" ? (
            <View style={styles.menu}>
              <Text style={styles.menuTitle}>
                {menu === "columns" ? "Group columns by" : "Swimlanes"}
              </Text>
              {(menu === "lanes"
                ? [{ id: "none", title: "None", writable: true, values: 0 }, ...dimensions]
                : dimensions
              )
                .filter((option) => (menu === "lanes" ? option.id !== columnsBy && option.id !== "state" : true))
                .map((option) => (
                  <MenuRow
                    key={option.id}
                    theme={theme}
                    title={option.writable ? option.title : `${option.title} (read-only)`}
                    count={option.values || undefined}
                    mark={
                      option.id === (menu === "columns" ? columnsBy : lanesBy) ? "radio-on" : "radio-off"
                    }
                    onPress={() => {
                      setPrefs(menu === "columns" ? { columns: option.id } : { lanes: option.id });
                      setMenu(null);
                    }}
                  />
                ))}
              <Text style={styles.menuHint}>
                {menu === "columns"
                  ? "Scoped labels come from this project and the loaded issues. Dragging a card changes the value in GitLab."
                  : "Dropping into another lane changes that value too."}
              </Text>
            </View>
          ) : null}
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
      ) : view === "board" ? (
        <View style={{ flex: 1, minHeight: 0 }}>
          <Board
            theme={theme}
            compact={layout.compact}
            issues={issues.data.issues}
            labels={allLabels}
            columns={columnsBy}
            lanes={lanesBy}
            multiProject={!directory}
            selectedId={selectedId ?? null}
            hostId={host.id}
            navigation={navigation}
            onOpen={onOpen}
            onMove={(entry) => void move(entry)}
            onLabel={pickLabel}
          />
          {undo ? (
            <View style={styles.undoBar}>
              <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>{undo.text}</Text>
              <Pressable accessibilityRole="button" onPress={undoMove}>
                <Text style={[styles.link, { fontWeight: "600" }]}>Undo</Text>
              </Pressable>
            </View>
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
    menuTitle: {
      color: theme.colors.foregroundMuted,
      fontSize: 11,
      paddingHorizontal: 10,
      paddingTop: 8,
      paddingBottom: 2,
    },
    menuHint: {
      color: theme.colors.foregroundMuted,
      fontSize: 11,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderTopWidth: 1,
      borderTopColor: theme.colors.border,
      marginTop: 4,
    },
    undoBar: {
      position: "absolute" as const,
      bottom: 16,
      alignSelf: "center" as const,
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 14,
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface2,
      shadowColor: "#000",
      shadowOpacity: 0.35,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 8 },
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
