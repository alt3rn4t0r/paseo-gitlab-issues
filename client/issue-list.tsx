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
  type Filter,
  type Issue,
  type IssuePatch,
  type IssueState,
  type Label,
  type SavedView,
  type Sort,
  type View as ViewMode,
  type ViewSet,
} from "../shared/gitlab";
import { Board, type BoardMove } from "./board";
import { issueQueryKey } from "./issue-detail";
import {
  LabelMenu,
  MenuPanel,
  MenuRow,
  PersonMenu,
  SaveViewPanel,
  TextButton,
  useDebounced,
  ViewMenu,
  ViewTabs,
  WhereMenu,
} from "./filter-menus";
import {
  applyPatch,
  boardDimensions,
  builtinViews,
  dimensionTitle,
  filterSummary,
  invertPatch,
  isBuiltin,
  keepLabelColors,
  labelChips,
  mergeLabels,
  moveView,
  personTitle,
  pickColumns,
  removeView,
  sameFilter,
  toggleExcluded,
  toggleLabel,
  uniqueName,
  upsertView,
  whereTitle,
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

type Menu =
  | "where"
  | "assignee"
  | "author"
  | "labels"
  | "sort"
  | "columns"
  | "lanes"
  | "save"
  | "view";

interface Undo {
  text: string;
  /** The issue after the move, and the change that puts it back. */
  issue: Issue;
  patch: IssuePatch;
}

const STATES: { value: IssueState; label: string }[] = [
  { value: "opened", label: "Open" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
];

const SORTS: { value: Sort; label: string }[] = [
  { value: "updated", label: "Updated" },
  { value: "created", label: "Created" },
];

const EMPTY_SET: ViewSet = { views: [], defaultId: null };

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
  const builtins = useMemo(() => builtinViews(!!directory), [directory]);
  const [activeId, setActiveId] = useState(builtins[0].id);
  // Search is typed here and debounced into the query; the rest of the filter applies at once.
  const [filter, setFilter] = useState<Omit<Filter, "search">>(builtins[0].filter);
  const [searchText, setSearchText] = useState("");
  const search = useDebounced(searchText, 350);
  const [menu, setMenu] = useState<Menu | null>(null);
  const update = (change: Partial<Filter>) => setFilter((current) => ({ ...current, ...change }));
  const current: Filter = useMemo(() => ({ ...filter, search: searchText }), [filter, searchText]);
  const labels = filter.labels;
  const state = filter.state;

  const request: Filter = useMemo(() => ({ ...filter, search }), [filter, search]);
  const queryKey = useMemo(
    () => ["gitlab-issues", directory ?? null, request] as const,
    [directory, request],
  );
  const issues = useQuery({
    queryKey,
    queryFn: () => listIssues({ directory, filter: request, perPage: PAGE_SIZE }),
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

  // ---- board choices and saved views, per project ("my" for My issues) -----------------------
  const [home, setHome] = useState<string | null>(null);
  useEffect(() => {
    if (data?.home) setHome(data.home);
  }, [data?.home]);
  const prefsKey = directory ? home : "my";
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

  const [localViews, setLocalViews] = useState<{ key: string | null; set: ViewSet } | null>(null);
  const savedViews =
    settings.status === "ready" && prefsKey ? settings.values.views[prefsKey] : undefined;
  const viewSet =
    localViews && localViews.key === prefsKey ? localViews.set : (savedViews ?? EMPTY_SET);
  const allViews = useMemo(() => [...builtins, ...viewSet.views], [builtins, viewSet.views]);
  const activeView = allViews.find((entry) => entry.id === activeId) ?? builtins[0];
  const modified = !sameFilter(current, activeView.filter);
  const saveViews = (next: ViewSet) => {
    setLocalViews({ key: prefsKey, set: next });
    if (settings.status === "ready" && prefsKey) {
      void settings
        .save(
          { ...settings.values, views: { ...settings.values.views, [prefsKey]: next } },
          settings.revision,
        )
        .catch(() => toast.error("The view was not saved."));
    }
  };
  const openView = (entry: SavedView) => {
    setActiveId(entry.id);
    const { search: viewSearch, ...rest } = entry.filter;
    setFilter(rest);
    setSearchText(viewSearch);
    if (entry.board) setPrefs(entry.board);
    setMenu(null);
  };
  // Open the default view once, as soon as the list knows its key and settings are loaded.
  const openedDefault = useRef(false);
  useEffect(() => {
    if (openedDefault.current || settings.status !== "ready" || !prefsKey) return;
    openedDefault.current = true;
    const id = settings.values.views[prefsKey]?.defaultId;
    const entry = id ? allViews.find((candidate) => candidate.id === id) : undefined;
    if (entry && entry.id !== activeId) openView(entry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.status, prefsKey]);

  const saveNewView = (name: string, makeDefault: boolean) => {
    const entry: SavedView = {
      id: `v${Date.now().toString(36)}`,
      name: uniqueName(name, allViews),
      filter: current,
      board: prefs,
    };
    const next = upsertView(viewSet, entry);
    saveViews(makeDefault ? { ...next, defaultId: entry.id } : next);
    setActiveId(entry.id);
    setMenu(null);
  };
  const overwriteView = () => {
    if (isBuiltin(activeView.id)) return;
    saveViews(upsertView(viewSet, { ...activeView, filter: current, board: prefs }));
  };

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
  const toggleMenu = (name: Menu) => setMenu((open) => (open === name ? null : name));
  const pickLabel = (name: string) => setFilter((f) => ({ ...f, ...toggleLabel(f, name) }));
  const excludeLabel = (name: string) => setFilter((f) => ({ ...f, ...toggleExcluded(f, name) }));
  const clearLabels = () => update({ labels: [], notLabels: [] });

  // Filters mean nothing until the user can list issues.
  const showControls =
    issues.data?.status !== "needs_login" && issues.data?.status !== "glab_missing";

  const count = data ? (data.issues.length >= PAGE_SIZE ? `${PAGE_SIZE}+` : data.issues.length) : null;
  const header = data
    ? `${data.project ?? (data.group ? `${data.group}/` : "All my projects")} on ${data.host} · ${count}`
    : null;
  const viewIndex = viewSet.views.findIndex((entry) => entry.id === activeView.id);

  return (
    <View style={styles.root}>
      {showControls ? (
        <ViewTabs
          theme={theme}
          views={allViews}
          activeId={activeView.id}
          defaultId={viewSet.defaultId}
          modified={modified}
          onSelect={openView}
          onMenu={() => toggleMenu("view")}
          onSave={() => toggleMenu("save")}
        />
      ) : null}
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
            <Segmented
              theme={theme}
              options={STATES}
              value={state}
              onChange={(next: IssueState) => update({ state: next })}
            />
            <DropdownButton
              theme={theme}
              label={<Labeled theme={theme} name="In" value={whereTitle(filter.where, !!directory)} />}
              set={!!filter.where}
              open={menu === "where"}
              onPress={() => toggleMenu("where")}
            />
            <DropdownButton
              theme={theme}
              label={
                <Labeled theme={theme} name="Assignee" value={personTitle(filter.assignee, "assignee")} />
              }
              set={filter.assignee !== "any"}
              open={menu === "assignee"}
              onPress={() => toggleMenu("assignee")}
            />
            <DropdownButton
              theme={theme}
              label={<Labeled theme={theme} name="Author" value={personTitle(filter.author, "author")} />}
              set={filter.author !== "any"}
              open={menu === "author"}
              onPress={() => toggleMenu("author")}
            />
            <DropdownButton
              theme={theme}
              label="Labels"
              count={labels.length + filter.notLabels.length}
              open={menu === "labels"}
              onPress={() => toggleMenu("labels")}
            />
            <DropdownButton
              theme={theme}
              label={
                <Labeled
                  theme={theme}
                  name="Sort"
                  value={SORTS.find((option) => option.value === filter.sort)?.label ?? "Updated"}
                />
              }
              open={menu === "sort"}
              onPress={() => toggleMenu("sort")}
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
          {menu === "where" ? (
            <WhereMenu
              theme={theme}
              directory={directory}
              where={filter.where}
              onPick={(where) => {
                update({ where });
                setMenu(null);
              }}
            />
          ) : null}
          {menu === "assignee" || menu === "author" ? (
            <PersonMenu
              key={menu}
              theme={theme}
              role={menu}
              value={filter[menu]}
              issues={data?.issues ?? []}
              onPick={(person) => {
                update({ [menu]: person });
                setMenu(null);
              }}
            />
          ) : null}
          {menu === "sort" ? (
            <MenuPanel theme={theme}>
              {SORTS.map((option) => (
                <MenuRow
                  key={option.value}
                  theme={theme}
                  title={`${option.label}, newest first`}
                  mark={option.value === filter.sort ? "radio-on" : "radio-off"}
                  onPress={() => {
                    update({ sort: option.value });
                    setMenu(null);
                  }}
                />
              ))}
            </MenuPanel>
          ) : null}
          {menu === "save" ? (
            <SaveViewPanel
              theme={theme}
              initialName={isBuiltin(activeView.id) ? "" : `${activeView.name} copy`}
              summary={filterSummary(current, !!directory)}
              onCancel={() => setMenu(null)}
              onSave={saveNewView}
            />
          ) : null}
          {menu === "view" ? (
            <ViewMenu
              key={activeView.id}
              theme={theme}
              view={activeView}
              isDefault={viewSet.defaultId === activeView.id}
              canMoveLeft={viewIndex > 0}
              canMoveRight={viewIndex >= 0 && viewIndex < viewSet.views.length - 1}
              onRename={(name) => {
                saveViews(
                  upsertView(viewSet, {
                    ...activeView,
                    name: uniqueName(name, allViews.filter((entry) => entry.id !== activeView.id)),
                  }),
                );
                setMenu(null);
              }}
              onDuplicate={() => saveNewView(`${activeView.name} copy`, false)}
              onToggleDefault={() => {
                saveViews({
                  ...viewSet,
                  defaultId: viewSet.defaultId === activeView.id ? null : activeView.id,
                });
                setMenu(null);
              }}
              onMove={(by) => saveViews(moveView(viewSet, activeView.id, by))}
              onDelete={() => {
                saveViews(removeView(viewSet, activeView.id));
                openView(builtins[0]);
              }}
            />
          ) : null}
          {menu === "labels" ? (
            <LabelMenu
              theme={theme}
              labels={mergeLabels(
                allLabels,
                [...labels, ...filter.notLabels].map((name) => ({
                  name,
                  color: labelColors.get(name) ?? null,
                })),
              )}
              issues={data?.issues ?? []}
              filter={filter}
              onInclude={pickLabel}
              onExclude={excludeLabel}
              onClear={clearLabels}
              onClose={() => setMenu(null)}
            />
          ) : null}
          {(labels.length || filter.notLabels.length || modified) && menu !== "labels" ? (
            <View style={styles.activeRow}>
              {labelChips(labels).map((chip) => (
                <LabelPill
                  key={chip.text}
                  theme={theme}
                  label={{ name: chip.text, color: labelColors.get(chip.names[0]) ?? null }}
                  onRemove={() =>
                    update({ labels: labels.filter((name) => !chip.names.includes(name)) })
                  }
                />
              ))}
              {filter.notLabels.map((name) => (
                <LabelPill
                  key={`not:${name}`}
                  theme={theme}
                  label={{ name: `not ${name}`, color: null }}
                  onRemove={() => excludeLabel(name)}
                />
              ))}
              {labels.length || filter.notLabels.length ? (
                <TextButton theme={theme} text="Clear" onPress={clearLabels} />
              ) : null}
              {modified ? (
                <>
                  <View style={{ flex: 1 }} />
                  <Text style={styles.muted}>Changed</Text>
                  <TextButton theme={theme} text="Reset" onPress={() => openView(activeView)} />
                  <TextButton theme={theme} text="Save as new" onPress={() => setMenu("save")} />
                  {isBuiltin(activeView.id) ? null : (
                    <TextButton theme={theme} text="Save" strong onPress={overwriteView} />
                  )}
                </>
              ) : null}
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
      ) : issues.data.status === "needs_scope" ? (
        <View style={styles.center}>
          <Text style={styles.muted}>{issues.data.message}</Text>
          <Chip theme={theme} label="Pick a group or project" onPress={() => setMenu("where")} />
        </View>
      ) : issues.data.status === "error" ? (
        <View style={styles.center}>
          <Text style={styles.error}>{issues.data.message}</Text>
        </View>
      ) : issues.data.issues.length === 0 ? (
        <View style={styles.center}>
          <Text style={styles.muted}>No issues match.</Text>
          {labels.length || filter.notLabels.length || searchText ? (
            <Chip
              theme={theme}
              label="Clear filters"
              onPress={() => {
                clearLabels();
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
            multiProject={!data?.project}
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
              showProject={!data?.project}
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

/** "Assignee Me": muted name, then the value. */
function Labeled({ theme, name, value }: { theme: Theme; name: string; value: string }) {
  return (
    <Text style={{ color: theme.colors.foreground, fontSize: 12, flexShrink: 1 }} numberOfLines={1}>
      <Text style={{ color: theme.colors.foregroundMuted }}>{name} </Text>
      {value}
    </Text>
  );
}
