import { useAgent, useWorkspace } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { relativeTime, type Theme } from "./ui-kit";

export function agentTitle(agent: { title: string | null; provider: string }): string {
  return agent.title?.trim() || agent.provider;
}


export function AgentChoice({
  theme,
  agentId,
  currentWorkspaceId,
  selected,
  onPress,
}: {
  theme: Theme;
  agentId: string;
  currentWorkspaceId: string | null;
  selected: boolean;
  onPress: () => void;
}) {
  const agent = useAgent(agentId);
  const workspaceName = useWorkspace(agent?.workspaceId ?? "", (workspace) => workspace.name);
  if (!agent) return null;
  const here = currentWorkspaceId !== null && agent.workspaceId === currentWorkspaceId;
  const parts = [
    here ? "this workspace" : workspaceName,
    agent.status === "running" ? "running" : null,
    relativeTime(agent.lastActivityAt),
  ].filter(Boolean);
  return (
    <ChoiceRow
      theme={theme}
      title={agentTitle(agent)}
      subtitle={parts.join(" · ")}
      selected={selected}
      onPress={onPress}
    />
  );
}

export function ChoiceRow({
  theme,
  title,
  subtitle,
  selected,
  onPress,
}: {
  theme: Theme;
  title: string;
  subtitle: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
      })}
    >
      <View style={{ width: 14 }}>
        {selected ? <Icon name="Check" size={14} color={theme.colors.accent} /> : null}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 13 }} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** An agent's title on one line, for a dropdown button. */
export function AgentTitle({ theme, agentId }: { theme: Theme; agentId: string }) {
  const title = useAgent(agentId, agentTitle);
  return (
    <Text style={{ color: theme.colors.foreground, fontSize: 12, flexShrink: 1 }} numberOfLines={1}>
      {title ?? "Chat"}
    </Text>
  );
}
