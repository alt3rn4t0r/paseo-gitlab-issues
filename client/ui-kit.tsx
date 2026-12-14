import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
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
}: {
  theme: Theme;
  icon: string;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 28,
        height: 28,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Icon name={icon} size={14} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

export function Segmented<Value extends string>({
  theme,
  options,
  value,
  onChange,
}: {
  theme: Theme;
  options: { value: Value; label: string; disabled?: boolean }[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <View style={{ flexDirection: "row", flexShrink: 0, gap: 4 }}>
      {options.map((option) => (
        <Chip
          key={option.value}
          theme={theme}
          label={option.label}
          selected={option.value === value}
          disabled={option.disabled}
          onPress={() => onChange(option.value)}
        />
      ))}
    </View>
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

/** A GitLab label: tinted with its own color, text in the theme foreground so it stays readable. */
export function LabelPill({ theme, label }: { theme: Theme; label: Label }) {
  const color = label.color && HEX.test(label.color) ? label.color : null;
  return (
    <View
      style={{
        paddingHorizontal: 7,
        paddingVertical: 1,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: color ? `${color}99` : theme.colors.border,
        backgroundColor: color ? `${color}33` : theme.colors.surface2,
      }}
    >
      <Text style={{ fontSize: 11, color: theme.colors.foreground }} numberOfLines={1}>
        {label.name}
      </Text>
    </View>
  );
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export { relativeAgo, relativeTime } from "./logic";
