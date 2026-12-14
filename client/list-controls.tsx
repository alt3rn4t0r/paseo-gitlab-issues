import { TextInput } from "@getpaseo/plugin/client/ui";
import { useMemo } from "react";
import { Text, View } from "react-native";
import type { IssueState, Scope } from "../shared/gitlab";
import { ISSUE_STATES } from "./logic";
import { createListStyles } from "./list-styles";
import { Chip, Segmented, type Theme } from "./ui-kit";

interface ListControlsProps {
  theme: Theme;
  compact: boolean;
  search: string;
  onSearch: (value: string) => void;
  searchLabel: string;
  scopes: { value: Scope; label: string; disabled?: boolean }[];
  scope: Scope;
  onScope: (value: Scope) => void;
  state: IssueState;
  onState: (value: IssueState) => void;
  refreshing: boolean;
  onRefresh: () => void;
  group?: { value: string; onChange: (value: string) => void };
  notice?: string | null;
  header?: string | null;
}

/** One layout for Issues and Epics; each segmented control wraps as a whole group. */
export function ListControls({
  theme,
  compact,
  search,
  onSearch,
  searchLabel,
  scopes,
  scope,
  onScope,
  state,
  onState,
  refreshing,
  onRefresh,
  group,
  notice,
  header,
}: ListControlsProps) {
  const styles = useMemo(
    () => createListStyles(theme, compact),
    [theme, compact],
  );
  return (
    <View style={styles.controls}>
      <TextInput
        value={search}
        onChangeText={onSearch}
        placeholder={searchLabel}
        placeholderTextColor={theme.colors.foregroundMuted}
        autoCorrect={false}
        autoCapitalize="none"
        style={styles.search}
        accessibilityLabel={searchLabel}
      />
      <View style={styles.segmentRow}>
        <Segmented
          theme={theme}
          options={scopes}
          value={scope}
          onChange={onScope}
        />
        <Segmented
          theme={theme}
          options={ISSUE_STATES}
          value={state}
          onChange={onState}
        />
        <Chip
          theme={theme}
          label={refreshing ? "Refreshing…" : "Refresh"}
          onPress={onRefresh}
        />
      </View>
      {group ? (
        <TextInput
          value={group.value}
          onChangeText={group.onChange}
          placeholder="Optional group path (otherwise detected automatically)"
          placeholderTextColor={theme.colors.foregroundMuted}
          accessibilityLabel="Epic group path"
          autoCorrect={false}
          autoCapitalize="none"
          style={styles.search}
        />
      ) : null}
      {notice ? <Text style={styles.muted}>{notice}</Text> : null}
      {header ? <Text style={styles.muted}>{header}</Text> : null}
    </View>
  );
}
