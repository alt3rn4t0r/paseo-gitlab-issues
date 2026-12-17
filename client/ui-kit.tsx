import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import type { Label } from "../shared/gitlab";

export type Theme = PluginHostProps["theme"];

export function Chip({
  theme,
  label,
  onPress,
  selected,
  primary,
  disabled,
  icon,
}: {
  theme: Theme;
  label: string;
  onPress: () => void;
  selected?: boolean;
  primary?: boolean;
  disabled?: boolean;
  icon?: string;
}) {
  const filled = (primary || selected) && !disabled;
  const accent = theme.colors.accent;
  const color = filled ? theme.colors.accentForeground : theme.colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!selected, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: filled ? accent : theme.colors.border,
        backgroundColor: filled ? accent : theme.colors.surface2,
        opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
      })}
    >
      {icon ? <Icon name={icon} size={13} color={color} /> : null}
      <Text style={{ fontSize: 12, color, fontWeight: primary ? "600" : "400" }}>{label}</Text>
    </Pressable>
  );
}

export function IconButton({
  theme,
  icon,
  label,
  onPress,
  busy,
  size = 28,
}: {
  theme: Theme;
  icon: string;
  label: string;
  onPress: () => void;
  /** Shows a spinner in place of the icon, at the same size, so nothing around it moves. */
  busy?: boolean;
  size?: number;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: !!busy }}
      onPress={onPress}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.7 : 1,
      })}
    >
      {busy ? (
        <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
      ) : (
        <Icon name={icon} size={14} color={theme.colors.foregroundMuted} />
      )}
    </Pressable>
  );
}

/** Options of one choice as a single joined control, so it reads as one group. */
export function Segmented<Value extends string>({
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
    <View
      accessibilityRole="radiogroup"
      style={{
        flexDirection: "row",
        alignSelf: "flex-start",
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 6,
        overflow: "hidden",
        backgroundColor: theme.colors.surface2,
      }}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ selected, checked: selected }}
            onPress={() => onChange(option.value)}
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderLeftWidth: index === 0 ? 0 : 1,
              borderLeftColor: theme.colors.border,
              backgroundColor: selected
                ? theme.colors.accent
                : pressed || hovered
                  ? theme.colors.surface1
                  : "transparent",
            })}
          >
            <Text
              style={{
                fontSize: 12,
                color: selected ? theme.colors.accentForeground : theme.colors.foreground,
              }}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * The button of a dropdown: the current value and a chevron. The caller renders the options,
 * since Paseo has no popover for plugins. `count` marks a filter in use.
 */
export function DropdownButton({
  theme,
  label,
  open,
  onPress,
  count,
  set,
}: {
  theme: Theme;
  label: ReactNode;
  open: boolean;
  onPress: () => void;
  count?: number;
  /** Highlights a filter that differs from its default. */
  set?: boolean;
}) {
  const active = !!count || !!set;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={typeof label === "string" ? label : undefined}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "flex-start",
        maxWidth: "100%",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: active || open ? theme.colors.accent : theme.colors.border,
        backgroundColor: pressed || hovered ? theme.colors.surface1 : theme.colors.surface2,
      })}
    >
      {typeof label === "string" ? (
        <Text
          style={{ color: theme.colors.foreground, fontSize: 12, flexShrink: 1 }}
          numberOfLines={1}
        >
          {label}
        </Text>
      ) : (
        label
      )}
      {count ? (
        <View
          style={{
            minWidth: 16,
            paddingHorizontal: 5,
            borderRadius: 999,
            backgroundColor: theme.colors.accent,
            alignItems: "center",
          }}
        >
          <Text style={{ color: theme.colors.accentForeground, fontSize: 11 }}>{count}</Text>
        </View>
      ) : null}
      <Icon
        name={open ? "ChevronUp" : "ChevronDown"}
        size={12}
        color={theme.colors.foregroundMuted}
      />
    </Pressable>
  );
}

/** Open issues get a filled ring in the success color, closed ones a hollow muted ring. */
export function StateIcon({ theme, state, size = 14 }: { theme: Theme; state: string; size?: number }) {
  const closed = state === "closed";
  return (
    <Icon
      name={closed ? "CircleCheck" : "CircleDot"}
      size={size}
      color={closed ? theme.colors.foregroundMuted : theme.colors.statusSuccess}
    />
  );
}

export function StateBadge({ theme, state }: { theme: Theme; state: string }) {
  const closed = state === "closed";
  const color = closed ? theme.colors.foregroundMuted : theme.colors.statusSuccess;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: color,
      }}
    >
      <StateIcon theme={theme} state={state} size={12} />
      <Text style={{ fontSize: 12, color }}>{closed ? "Closed" : "Open"}</Text>
    </View>
  );
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * A GitLab label: tinted with its own color, text in the theme foreground so it stays readable.
 * `onPress` makes it a button (e.g. filter by it); `onRemove` adds an × for an active filter.
 */
export function LabelPill({
  theme,
  label,
  onPress,
  onRemove,
}: {
  theme: Theme;
  label: Label;
  onPress?: () => void;
  onRemove?: () => void;
}) {
  const color = label.color && HEX.test(label.color) ? label.color : null;
  const body = (hovered: boolean) => ({
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 1,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: color ? (hovered ? color : `${color}99`) : theme.colors.border,
    backgroundColor: color ? (hovered ? `${color}55` : `${color}33`) : theme.colors.surface2,
  });
  const text = (
    <Text style={{ fontSize: 11, color: theme.colors.foreground }} numberOfLines={1}>
      {label.name}
    </Text>
  );
  const press = onRemove ?? onPress;
  if (!press) return <View style={body(false)}>{text}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={onRemove ? `Remove filter ${label.name}` : `Filter by ${label.name}`}
      onPress={press}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => body(!!hovered)}
    >
      {text}
      {onRemove ? <Icon name="X" size={11} color={theme.colors.foregroundMuted} /> : null}
    </Pressable>
  );
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export { relativeAgo, relativeTime } from "./logic";
