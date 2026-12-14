import {
  useRpc,
  useSettings,
  type PluginHostProps,
} from "@getpaseo/plugin/client";
import { ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  listEpicsRpc,
  gitlabSettings,
  type Scope,
  type Epic,
  type IssueState,
  type WorkItem,
} from "../shared/gitlab";
import { IssueList } from "./issue-list";
import { Chip, errorMessage, LabelPill, Segmented, StateIcon } from "./ui-kit";

import { ISSUE_SCOPES, ISSUE_STATES, defaultIssueScope } from "./logic";

interface Props extends PluginHostProps {
  directory?: string;
  onOpen: (item: WorkItem) => void;
  selectedId?: string | null;
}

/** Keep issue and epic data separate: an unsupported Epic API cannot break the issue list. */
export function WorkItemList(props: Props) {
  const [view, setView] = useState<"issues" | "epics">("issues");
  return (
    <View style={{ flex: 1, backgroundColor: props.theme.colors.surface0 }}>
      <View style={{ padding: 12 }}>
        <Segmented
          theme={props.theme}
          options={[
            { value: "issues", label: "Issues" },
            { value: "epics", label: "Epics" },
          ]}
          value={view}
          onChange={setView}
        />
      </View>
      {view === "issues" ? <IssueList {...props} /> : <EpicList {...props} />}
    </View>
  );
}

function EpicList({ theme, directory, onOpen, selectedId }: Props) {
  const list = useRpc(listEpicsRpc);
  const settings = useSettings(gitlabSettings);
  const [scope, setScope] = useState<Scope>(defaultIssueScope(directory));
  const [notice, setNotice] = useState<string | null>(null);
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
  const result = useQuery({
    queryKey: [
      "gitlab-epics",
      directory ?? null,
      settings.status === "ready" ? settings.values.host : null,
      scope,
      filters.group,
      state,
      filters.search,
    ],
    queryFn: () =>
      list({
        directory,
        scope,
        group: filters.group,
        state,
        search: filters.search,
      }),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
  const capabilities =
    result.data && "personalFiltersAvailable" in result.data
      ? result.data.personalFiltersAvailable
      : undefined;
  useEffect(() => {
    if (capabilities === false && scope !== "all") {
      setNotice(
        "Assigned to me and Created by me are unavailable on this GitLab version. Showing All epics.",
      );
      setScope("all");
    }
  }, [capabilities, scope]);
  const inputStyle = {
    color: theme.colors.foreground,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: 6,
    padding: 8,
    backgroundColor: theme.colors.surface2,
  };
  const data = result.data;
  const message = result.isError
    ? errorMessage(result.error)
    : data && data.status !== "ok"
      ? data.message
      : null;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ padding: 12, gap: 8 }}>
        <Segmented
          theme={theme}
          options={ISSUE_SCOPES.map((option) => ({
            ...option,
            disabled: capabilities === false && option.value !== "all",
          }))}
          value={scope}
          onChange={setScope}
        />
        {notice ? (
          <Text style={{ color: theme.colors.foregroundMuted }}>{notice}</Text>
        ) : null}
        {scope === "all" ? (
          <TextInput
            value={group}
            onChangeText={setGroup}
            placeholder="Optional group path (otherwise detected automatically)"
            accessibilityLabel="Epic group path"
            autoCapitalize="none"
            autoCorrect={false}
            style={inputStyle}
          />
        ) : null}
        <TextInput
          value={searchText}
          onChangeText={setSearchText}
          placeholder="Search epics"
          accessibilityLabel="Search epics"
          autoCapitalize="none"
          autoCorrect={false}
          style={inputStyle}
        />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Segmented
            theme={theme}
            options={ISSUE_STATES}
            value={state}
            onChange={setState}
          />
          <Chip
            theme={theme}
            label={result.isFetching ? "Refreshing…" : "Refresh"}
            onPress={() => void result.refetch()}
          />
        </View>
      </View>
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
