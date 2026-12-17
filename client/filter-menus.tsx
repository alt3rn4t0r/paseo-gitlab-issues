import { useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  listPlacesRpc,
  type Filter,
  type Issue,
  type Label,
  type Person,
  type SavedView,
  type Where,
} from "../shared/gitlab";
import { groupLabels, isBuiltin, peopleIn, personTitle, typedPerson } from "./logic";
import type { Theme } from "./ui-kit";

export type Mark = "radio-on" | "radio-off" | "check-on" | "check-off";

export function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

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

export function MenuRow({
  theme,
  title,
  mark,
  color,
  count,
  hint,
  trailing,
  danger,
  onPress,
}: {
  theme: Theme;
  title: string;
  /** No mark: a plain action row. */
  mark?: Mark;
  color?: string | null;
  count?: number;
  /** Muted second line. */
  hint?: string;
  /** Extra control at the end, e.g. the exclude toggle of a label. */
  trailing?: ReactNode;
  danger?: boolean;
  onPress: () => void;
}) {
  const on = !!mark?.endsWith("-on");
  return (
    <Pressable
      accessibilityRole={mark ? (mark.startsWith("radio") ? "radio" : "checkbox") : "button"}
      accessibilityLabel={title}
      accessibilityState={mark ? { checked: on } : undefined}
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
      {mark ? <MarkIcon theme={theme} mark={mark} /> : null}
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
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          style={{ color: danger ? theme.colors.statusDanger : theme.colors.foreground, fontSize: 12 }}
          numberOfLines={1}
        >
          {title}
        </Text>
        {hint ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }} numberOfLines={1}>
            {hint}
          </Text>
        ) : null}
      </View>
      {count ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{count}</Text>
      ) : null}
      {trailing}
    </Pressable>
  );
}

export function MenuPanel({ theme, children }: { theme: Theme; children: ReactNode }) {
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
      {children}
    </View>
  );
}

export function MenuHeading({ theme, text }: { theme: Theme; text: string }) {
  return (
    <Text
      style={{
        color: theme.colors.foregroundMuted,
        fontSize: 11,
        paddingHorizontal: 10,
        paddingTop: 6,
        paddingBottom: 2,
      }}
    >
      {text}
    </Text>
  );
}

function SearchField({
  theme,
  value,
  onChange,
  placeholder,
}: {
  theme: Theme;
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
}) {
  const muted = theme.colors.foregroundMuted;
  return (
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
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={muted}
        autoCorrect={false}
        autoCapitalize="none"
        autoFocus
        accessibilityLabel={placeholder}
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
  );
}

function MenuFooter({ theme, children }: { theme: Theme; children: ReactNode }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
      }}
    >
      {children}
    </View>
  );
}

export function TextButton({
  theme,
  text,
  onPress,
  disabled,
  strong,
}: {
  theme: Theme;
  text: string;
  onPress: () => void;
  disabled?: boolean;
  strong?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}>
      <Text
        style={{
          color: disabled ? theme.colors.foregroundMuted : theme.colors.accent,
          fontSize: 12,
          fontWeight: strong ? "600" : "400",
        }}
      >
        {text}
      </Text>
    </Pressable>
  );
}

/** Labels grouped by scope. Click = include (labels of one scope mean either), − = exclude. */
export function LabelMenu({
  theme,
  labels,
  issues,
  filter,
  onInclude,
  onExclude,
  onClear,
  onClose,
}: {
  theme: Theme;
  labels: Label[];
  issues: Issue[];
  filter: Pick<Filter, "labels" | "notLabels">;
  onInclude: (name: string) => void;
  onExclude: (name: string) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const groups = useMemo(
    () => groupLabels(labels, issues, filter.labels, query, filter.notLabels),
    [labels, issues, filter.labels, filter.notLabels, query],
  );
  const muted = theme.colors.foregroundMuted;
  const any = filter.labels.length + filter.notLabels.length > 0;
  return (
    <MenuPanel theme={theme}>
      <SearchField theme={theme} value={query} onChange={setQuery} placeholder="Filter labels" />
      <ScrollView style={{ maxHeight: 300 }}>
        {groups.length === 0 ? (
          <Text style={{ color: muted, fontSize: 12, paddingHorizontal: 10, paddingBottom: 10 }}>
            {labels.length ? "No labels match." : "No labels on these issues yet."}
          </Text>
        ) : (
          groups.map((group) => (
            <View key={group.scope ?? ""} style={{ paddingBottom: 4 }}>
              <MenuHeading
                theme={theme}
                text={group.scope === null ? "Other" : `${group.scope} · either`}
              />
              {group.options.map((option) => (
                <MenuRow
                  key={option.label.name}
                  theme={theme}
                  title={option.excluded ? `not ${option.short}` : option.short}
                  color={option.label.color}
                  count={option.count}
                  mark={option.selected ? "check-on" : "check-off"}
                  onPress={() => onInclude(option.label.name)}
                  trailing={
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Exclude ${option.label.name}`}
                      accessibilityState={{ selected: option.excluded }}
                      onPress={() => onExclude(option.label.name)}
                      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
                        width: 22,
                        height: 18,
                        borderRadius: 4,
                        borderWidth: 1,
                        alignItems: "center",
                        justifyContent: "center",
                        borderColor: option.excluded ? theme.colors.statusDanger : theme.colors.border,
                        backgroundColor: option.excluded
                          ? `${theme.colors.statusDanger}33`
                          : hovered
                            ? theme.colors.surface2
                            : "transparent",
                      })}
                    >
                      <Icon
                        name="Minus"
                        size={11}
                        color={option.excluded ? theme.colors.statusDanger : muted}
                      />
                    </Pressable>
                  }
                />
              ))}
            </View>
          ))
        )}
      </ScrollView>
      <MenuFooter theme={theme}>
        <Text style={{ color: muted, fontSize: 11, flex: 1 }} numberOfLines={1}>
          Click = include · − = exclude
        </Text>
        <TextButton theme={theme} text="Clear" disabled={!any} onPress={onClear} />
        <TextButton theme={theme} text="Done" strong onPress={onClose} />
      </MenuFooter>
    </MenuPanel>
  );
}

/** The "In" menu: the workspace's project or all my projects, a group, or a recent project. */
export function WhereMenu({
  theme,
  directory,
  where,
  onPick,
}: {
  theme: Theme;
  directory?: string;
  where: Where | null;
  onPick: (where: Where | null) => void;
}) {
  const listPlaces = useRpc(listPlacesRpc);
  const [text, setText] = useState("");
  const search = useDebounced(text, 300);
  const places = useQuery({
    queryKey: ["gitlab-places", directory ?? null, search],
    queryFn: () => listPlaces({ directory, search }),
    staleTime: 5 * 60_000,
  });
  const muted = theme.colors.foregroundMuted;
  const is = (kind: Where["kind"], path: string) => where?.kind === kind && where.path === path;
  const data = places.data?.status === "ok" ? places.data : null;
  return (
    <MenuPanel theme={theme}>
      <SearchField theme={theme} value={text} onChange={setText} placeholder="Find group or project" />
      <ScrollView style={{ maxHeight: 320 }}>
        <MenuRow
          theme={theme}
          title={directory ? "This project" : "All my projects"}
          hint={directory ? undefined : "Needs Assignee or Author"}
          mark={where ? "radio-off" : "radio-on"}
          onPress={() => onPick(null)}
        />
        {places.isPending ? (
          <View style={{ padding: 10 }}>
            <ActivityIndicator color={muted} />
          </View>
        ) : places.data?.status === "error" ? (
          <Text style={{ color: theme.colors.statusDanger, fontSize: 12, padding: 10 }}>
            {places.data.message}
          </Text>
        ) : null}
        {data?.groups.length ? <MenuHeading theme={theme} text="Groups" /> : null}
        {data?.groups.map((group) => (
          <MenuRow
            key={`g:${group.path}`}
            theme={theme}
            title={`${group.path}/`}
            hint={group.name !== group.path ? group.name : undefined}
            mark={is("group", group.path) ? "radio-on" : "radio-off"}
            onPress={() => onPick({ kind: "group", path: group.path })}
          />
        ))}
        {data?.projects.length ? <MenuHeading theme={theme} text="Recent projects" /> : null}
        {data?.projects.map((project) => (
          <MenuRow
            key={`p:${project.path}`}
            theme={theme}
            title={project.path}
            mark={is("project", project.path) ? "radio-on" : "radio-off"}
            onPress={() => onPick({ kind: "project", path: project.path })}
          />
        ))}
        {data && !data.groups.length && !data.projects.length ? (
          <Text style={{ color: muted, fontSize: 12, padding: 10 }}>No groups or projects match.</Text>
        ) : null}
      </ScrollView>
    </MenuPanel>
  );
}

/** Assignee or Author: anyone, me, (un)assigned, or a person from the issues or typed in. */
export function PersonMenu({
  theme,
  role,
  value,
  issues,
  onPick,
}: {
  theme: Theme;
  role: "assignee" | "author";
  value: Person;
  issues: Issue[];
  onPick: (person: Person) => void;
}) {
  const [query, setQuery] = useState("");
  const people = useMemo(() => peopleIn(issues, role, query), [issues, role, query]);
  const fixed: Person[] = role === "assignee" ? ["any", "me", "none", "some"] : ["any", "me"];
  const typed = typedPerson(query);
  const listed = new Set(people.map((person) => `@${person.username}`));
  // The picked person stays visible even when the loaded issues no longer name them.
  const extra = [value, typed].filter(
    (person, index, all): person is Person =>
      !!person && person.startsWith("@") && !listed.has(person) && all.indexOf(person) === index,
  );
  return (
    <MenuPanel theme={theme}>
      <SearchField theme={theme} value={query} onChange={setQuery} placeholder="Find person or type a username" />
      <ScrollView style={{ maxHeight: 320 }}>
        {query
          ? null
          : fixed.map((person) => (
              <MenuRow
                key={person}
                theme={theme}
                title={personTitle(person, role)}
                mark={value === person ? "radio-on" : "radio-off"}
                onPress={() => onPick(person)}
              />
            ))}
        {people.length || extra.length ? <MenuHeading theme={theme} text="People" /> : null}
        {extra.map((person) => (
          <MenuRow
            key={person}
            theme={theme}
            title={person}
            hint={person === typed && person !== value ? "Use this username" : undefined}
            mark={value === person ? "radio-on" : "radio-off"}
            onPress={() => onPick(person)}
          />
        ))}
        {people.map((person) => (
          <MenuRow
            key={person.username}
            theme={theme}
            title={`@${person.username}`}
            count={person.count}
            mark={value === `@${person.username}` ? "radio-on" : "radio-off"}
            onPress={() => onPick(`@${person.username}`)}
          />
        ))}
      </ScrollView>
      <MenuFooter theme={theme}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
          People from the loaded issues; type any username.
        </Text>
      </MenuFooter>
    </MenuPanel>
  );
}

/** Saved views as tabs; the active one shows a dot when its filters were changed. */
export function ViewTabs({
  theme,
  views,
  activeId,
  defaultId,
  modified,
  onSelect,
  onMenu,
  onSave,
}: {
  theme: Theme;
  views: SavedView[];
  activeId: string;
  defaultId: string | null;
  modified: boolean;
  onSelect: (view: SavedView) => void;
  /** Opens the menu of the active tab. */
  onMenu: () => void;
  onSave: () => void;
}) {
  const muted = theme.colors.foregroundMuted;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}
      contentContainerStyle={{ paddingHorizontal: 8, alignItems: "flex-end" }}
    >
      {views.map((view) => {
        const active = view.id === activeId;
        return (
          <Pressable
            key={view.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={view.name}
            onPress={() => (active ? onMenu() : onSelect(view))}
            style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderBottomWidth: 2,
              borderBottomColor: active ? theme.colors.accent : "transparent",
              backgroundColor: hovered && !active ? theme.colors.surface1 : "transparent",
            })}
          >
            {!isBuiltin(view.id) ? <Icon name="Star" size={11} color={theme.colors.accent} /> : null}
            <Text
              style={{ color: active ? theme.colors.foreground : muted, fontSize: 12 }}
              numberOfLines={1}
            >
              {view.name}
            </Text>
            {view.id === defaultId ? <Text style={{ color: muted, fontSize: 10 }}>default</Text> : null}
            {active && modified ? (
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: theme.colors.accent }} />
            ) : null}
            {active ? <Icon name="ChevronDown" size={11} color={muted} /> : null}
          </Pressable>
        );
      })}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Save view"
        onPress={onSave}
        style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          paddingHorizontal: 10,
          paddingVertical: 8,
          borderBottomWidth: 2,
          borderBottomColor: "transparent",
          backgroundColor: hovered ? theme.colors.surface1 : "transparent",
        })}
      >
        <Icon name="Plus" size={12} color={muted} />
        <Text style={{ color: muted, fontSize: 12 }}>Save view</Text>
      </Pressable>
    </ScrollView>
  );
}

/** Name, summary and "default" for a new view. */
export function SaveViewPanel({
  theme,
  initialName,
  summary,
  onCancel,
  onSave,
}: {
  theme: Theme;
  initialName: string;
  summary: string[];
  onCancel: () => void;
  onSave: (name: string, makeDefault: boolean) => void;
}) {
  const [name, setName] = useState(initialName);
  const [makeDefault, setMakeDefault] = useState(false);
  const muted = theme.colors.foregroundMuted;
  return (
    <MenuPanel theme={theme}>
      <View style={{ padding: 10, gap: 8 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>Save view</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="View name"
          placeholderTextColor={muted}
          autoFocus
          accessibilityLabel="View name"
          onSubmitEditing={() => name.trim() && onSave(name, makeDefault)}
          style={{
            height: 30,
            paddingHorizontal: 9,
            borderWidth: 1,
            borderColor: theme.colors.accent,
            borderRadius: 6,
            color: theme.colors.foreground,
            fontSize: 12,
            outlineWidth: 0,
          }}
        />
        <View style={{ backgroundColor: theme.colors.surface0, borderRadius: 6, padding: 8, gap: 3 }}>
          {summary.map((line) => (
            <Text key={line} style={{ color: muted, fontSize: 11 }}>
              {line}
            </Text>
          ))}
        </View>
        <MenuRow
          theme={theme}
          title="Open this view by default"
          mark={makeDefault ? "check-on" : "check-off"}
          onPress={() => setMakeDefault((on) => !on)}
        />
      </View>
      <MenuFooter theme={theme}>
        <View style={{ flex: 1 }} />
        <TextButton theme={theme} text="Cancel" onPress={onCancel} />
        <TextButton
          theme={theme}
          text="Save"
          strong
          disabled={!name.trim()}
          onPress={() => onSave(name, makeDefault)}
        />
      </MenuFooter>
    </MenuPanel>
  );
}

/** Menu of the active tab. Built-in views can only become the default. */
export function ViewMenu({
  theme,
  view,
  isDefault,
  canMoveLeft,
  canMoveRight,
  onRename,
  onDuplicate,
  onToggleDefault,
  onMove,
  onDelete,
}: {
  theme: Theme;
  view: SavedView;
  isDefault: boolean;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  onRename: (name: string) => void;
  onDuplicate: () => void;
  onToggleDefault: () => void;
  onMove: (by: -1 | 1) => void;
  onDelete: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(view.name);
  const builtin = isBuiltin(view.id);
  return (
    <MenuPanel theme={theme}>
      <MenuHeading theme={theme} text={view.name} />
      {renaming ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 8 }}>
          <TextInput
            value={name}
            onChangeText={setName}
            autoFocus
            accessibilityLabel="New name"
            onSubmitEditing={() => name.trim() && onRename(name)}
            style={{
              flex: 1,
              height: 28,
              paddingHorizontal: 8,
              borderWidth: 1,
              borderColor: theme.colors.accent,
              borderRadius: 6,
              color: theme.colors.foreground,
              fontSize: 12,
              outlineWidth: 0,
            }}
          />
          <TextButton theme={theme} text="Rename" strong disabled={!name.trim()} onPress={() => onRename(name)} />
        </View>
      ) : null}
      {!builtin && !renaming ? (
        <MenuRow theme={theme} title="Rename" onPress={() => setRenaming(true)} />
      ) : null}
      <MenuRow theme={theme} title="Duplicate" onPress={onDuplicate} />
      <MenuRow
        theme={theme}
        title={isDefault ? "Stop opening by default" : "Open by default"}
        onPress={onToggleDefault}
      />
      {!builtin && canMoveLeft ? <MenuRow theme={theme} title="Move left" onPress={() => onMove(-1)} /> : null}
      {!builtin && canMoveRight ? (
        <MenuRow theme={theme} title="Move right" onPress={() => onMove(1)} />
      ) : null}
      {!builtin ? <MenuRow theme={theme} title="Delete" danger onPress={onDelete} /> : null}
    </MenuPanel>
  );
}
