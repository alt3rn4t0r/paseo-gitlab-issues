import {
  useRpc,
  useSettings,
  type PluginHostProps,
} from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo, useState, useRef } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  listEpicsRpc,
  epicCapabilityRpc,
  gitlabSettings,
  type Scope,
  type Epic,
  type IssueState,
  type WorkItem,
} from "../shared/gitlab";
import { IssueList } from "./issue-list";
import { Chip, errorMessage, LabelPill, Segmented, StateIcon } from "./ui-kit";

import { ISSUE_SCOPES, defaultIssueScope } from "./logic";

import { ListControls } from "./list-controls";
import { createListStyles } from "./list-styles";
import { KeptViews } from "./kept-views";

interface Props extends PluginHostProps {
  directory?: string;
  onOpen: (item: WorkItem) => void;
  selectedId?: string | null;
  onRefreshMetadata?: () => void;
}

/** Keep issue and epic data separate: an unsupported Epic API cannot break the issue list. */
export function WorkItemList(props: Props) {
  const [view, setView] = useState<"issues" | "epics">("issues");
  const [epicsVisited, setEpicsVisited] = useState(false);
  const settings = useSettings(gitlabSettings);
  const probe = useRpc(epicCapabilityRpc);
  const capabilityClient = useQueryClient();
  const refreshCapability = useRef(false);
  const capabilityKey = [
    "gitlab-epic-capability",
    props.directory ?? null,
    settings.status === "ready" ? settings.values.host : null,
    settings.status === "ready" ? settings.values.glabPath : null,
  ];
  const capability = useQuery({
    queryKey: capabilityKey,
    queryFn: () => {
      const refresh = refreshCapability.current;
      refreshCapability.current = false;
      return probe({ directory: props.directory, refresh });
    },
    staleTime: 10 * 60_000,
    retry: false,
  });
  const supported =
    capability.isError || capability.data?.status !== "unsupported";
  const active = supported ? view : "issues";
  function reprobe() {
    refreshCapability.current = true;
    void capabilityClient
      .cancelQueries({ queryKey: capabilityKey, exact: true })
      .then(() => capability.refetch())
      .catch(() => {});
  }
  return (
    <View style={{ flex: 1, backgroundColor: props.theme.colors.surface0 }}>
      {supported ? (
        <View style={{ padding: 12 }}>
          <Segmented
            theme={props.theme}
            options={[
              { value: "issues", label: "Issues" },
              { value: "epics", label: "Epics" },
            ]}
            value={view}
            onChange={(value) => {
              if (value === "epics") setEpicsVisited(true);
              setView(value);
            }}
          />
        </View>
      ) : null}
      <KeptViews
        active={active}
        epicsVisited={supported && epicsVisited}
        issues={<IssueList {...props} onRefreshMetadata={reprobe} />}
        epics={<EpicList {...props} onRefreshMetadata={reprobe} />}
      />
    </View>
  );
}

function EpicList({
  theme,
  layout,
  directory,
  onOpen,
  selectedId,
  onRefreshMetadata,
}: Props) {
  const list = useRpc(listEpicsRpc);
  const queryClient = useQueryClient();
  const refreshNext = useRef(false);
  const settings = useSettings(gitlabSettings);
  const [scope, setScope] = useState<Scope>(defaultIssueScope(directory));

  const [group, setGroup] = useState("");
  const [searchText, setSearchText] = useState("");
  const [state, setState] = useState<IssueState>("opened");
  const [filters, setFilters] = useState({ group, search: searchText });
  useEffect(() => {
    const timer = setTimeout(
      () => setFilters({ group: group.trim(), search: searchText.trim() }),
      350,
    );
    return () => clearTimeout(timer);
  }, [group, searchText]);
  const queryKey = [
    "gitlab-epics",
    directory ?? null,
    settings.status === "ready" ? settings.values.host : null,
    scope,
    filters.group,
    state,
    filters.search,
  ];
  const result = useQuery({
    queryKey,
    queryFn: () => {
      const refresh = refreshNext.current;
      refreshNext.current = false;
      return list({
        directory,
        scope,
        group: filters.group,
        state,
        search: filters.search,
        refresh,
      });
    },
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
  const capabilities =
    result.data && "personalFiltersAvailable" in result.data
      ? result.data.personalFiltersAvailable
      : undefined;
  useEffect(() => {
    if (capabilities === false && scope !== "all") setScope("all");
  }, [capabilities, scope]);
  const notice =
    capabilities === false
      ? "Assigned to me and Created by me are unavailable on this GitLab version. Showing All epics."
      : null;
  const styles = useMemo(
    () => createListStyles(theme, layout.compact),
    [theme, layout.compact],
  );
  const data = result.data;
  const message = result.isError
    ? errorMessage(result.error)
    : data && data.status !== "ok"
      ? data.message
      : null;
  return (
    <View style={styles.root}>
      <ListControls
        theme={theme}
        compact={layout.compact}
        search={searchText}
        onSearch={setSearchText}
        searchLabel="Search epics"
        scopes={ISSUE_SCOPES.map((option) => ({
          ...option,
          disabled: capabilities === false && option.value !== "all",
        }))}
        scope={scope}
        onScope={setScope}
        state={state}
        onState={setState}
        refreshing={result.isFetching}
        onRefresh={() => {
          onRefreshMetadata?.();
          refreshNext.current = true;
          void queryClient
            .cancelQueries({ queryKey, exact: true })
            .then(() => result.refetch());
        }}
        group={
          scope === "all" ? { value: group, onChange: setGroup } : undefined
        }
        notice={notice}
      />
      {result.isPending ? (
        <ActivityIndicator color={theme.colors.foregroundMuted} />
      ) : null}
      {message ? (
        <View style={{ padding: 12, gap: 8 }}>
          <Text style={{ color: theme.colors.foregroundMuted }}>{message}</Text>
          {data?.status === "needs_login" ? (
            <Text style={{ color: theme.colors.foregroundMuted }}>
              Use your existing glab login or the GitLab settings to sign in.
            </Text>
          ) : null}
          <Chip
            theme={theme}
            label="Retry"
            onPress={() => void result.refetch()}
          />
        </View>
      ) : null}
      {data?.status === "ok" ? (
        <ScrollView contentContainerStyle={{ paddingBottom: 16 }}>
          {data.warnings.map((warning) => (
            <Text
              key={warning}
              style={{ color: theme.colors.foregroundMuted, padding: 12 }}
            >
              {warning}
            </Text>
          ))}
          {!data.epics.length ? (
            <Text style={{ color: theme.colors.foregroundMuted, padding: 12 }}>
              No epics match.
            </Text>
          ) : null}
          {data.epics.map((epic: Epic) => (
            <Pressable
              key={epic.id}
              accessibilityRole="button"
              accessibilityLabel={`${epic.reference} ${epic.title}`}
              accessibilityState={{ selected: epic.id === selectedId }}
              onPress={() => onOpen(epic)}
              style={{
                padding: 12,
                gap: 6,
                borderBottomWidth: 1,
                borderBottomColor: theme.colors.border,
                backgroundColor:
                  epic.id === selectedId
                    ? theme.colors.surface2
                    : theme.colors.surface0,
              }}
            >
              <View style={{ flexDirection: "row", gap: 8 }}>
                <StateIcon theme={theme} state={epic.state} />
                <Text style={{ color: theme.colors.foreground, flex: 1 }}>
                  {epic.title}
                </Text>
              </View>
              <Text
                style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}
              >
                {epic.reference}
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {epic.labels.slice(0, 3).map((label) => (
                  <LabelPill key={label.name} theme={theme} label={label} />
                ))}
              </View>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}
