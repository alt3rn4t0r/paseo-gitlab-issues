import { openExternalUrl, useRpc, type PluginHostProps } from "@getpaseo/plugin/client";
import { TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { loginRpc } from "../shared/gitlab";

type Theme = PluginHostProps["theme"];

interface LoginFormProps {
  theme: Theme;
  /** Host to log in to. */
  host: string;
  /** Let the user change the host. Off for a workspace, whose host comes from its Git remote. */
  hostEditable: boolean;
  /** Short reason shown above the form. */
  reason?: string;
  onLoggedIn: (result: { host: string; username: string }) => void | Promise<void>;
}

function tokenUrl(host: string): string {
  const params = "name=Paseo%20GitLab%20issues&scopes=read_api";
  return `https://${host}/-/user_settings/personal_access_tokens?${params}`;
}

/** Collects a personal access token and stores it through `glab auth login` on the daemon. */
export function LoginForm({
  theme,
  host: initialHost,
  hostEditable,
  reason,
  onLoggedIn,
}: LoginFormProps) {
  const loginCall = useRpc(loginRpc);
  const toast = useToast();
  const [host, setHost] = useState(initialHost);
  const [token, setToken] = useState("");
  const login = useMutation({
    mutationFn: loginCall,
    onSuccess: async (result) => {
      if (result.status !== "ok") return;
      setToken("");
      toast.show(`Logged in to ${result.host} as @${result.username}`, { variant: "success" });
      await onLoggedIn(result);
    },
  });

  const styles = useMemo(() => createStyles(theme), [theme]);
  const cleanHost =
    host
      .trim()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "") || "gitlab.com";
  const failure =
    login.data?.status === "error"
      ? login.data.message
      : login.error
        ? login.error instanceof Error
          ? login.error.message
          : String(login.error)
        : null;
  const busy = login.isPending;

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Log in to GitLab</Text>
      {reason ? <Text style={styles.muted}>{reason}</Text> : null}

      <Text style={styles.label}>GitLab host</Text>
      <TextInput
        value={host}
        onChangeText={setHost}
        editable={hostEditable && !busy}
        placeholder="gitlab.com"
        placeholderTextColor={theme.colors.foregroundMuted}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="GitLab host"
        style={[styles.input, !hostEditable && styles.readOnly]}
      />

      <Text style={styles.label}>Personal access token</Text>
      <TextInput
        value={token}
        onChangeText={setToken}
        editable={!busy}
        secureTextEntry
        placeholder="glpat-…"
        placeholderTextColor={theme.colors.foregroundMuted}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Personal access token"
        onSubmitEditing={() => token.trim() && login.mutate({ host: cleanHost, token })}
        style={styles.input}
      />
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Create a token on ${cleanHost}`}
        onPress={() => void openExternalUrl(tokenUrl(cleanHost))}
      >
        <Text style={styles.link}>Create a token on {cleanHost} (scope read_api)</Text>
      </Pressable>

      {failure ? <Text style={styles.error}>{failure}</Text> : null}

      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Log in"
          accessibilityState={{ disabled: busy || !token.trim() }}
          disabled={busy || !token.trim()}
          onPress={() => login.mutate({ host: cleanHost, token })}
          style={[styles.button, (busy || !token.trim()) && styles.disabled]}
        >
          {busy ? (
            <ActivityIndicator color={theme.colors.accentForeground} />
          ) : (
            <Text style={styles.buttonText}>Log in</Text>
          )}
        </Pressable>
      </View>

      <Text style={styles.muted}>
        The token is checked with {cleanHost}, then saved by the GitLab CLI (glab) on the daemon
        machine, in the system keychain when one is available. The plugin does not store it.
      </Text>
    </View>
  );
}

function createStyles(theme: Theme) {
  return {
    card: {
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface1,
      borderRadius: 8,
      padding: 16,
      gap: 8,
      width: "100%" as const,
      maxWidth: 480,
      alignSelf: "center" as const,
    },
    title: { color: theme.colors.foreground, fontSize: 16, fontWeight: "600" as const },
    label: { color: theme.colors.foregroundMuted, fontSize: 12, marginTop: 4 },
    muted: { color: theme.colors.foregroundMuted, fontSize: 12 },
    input: {
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface2,
      color: theme.colors.foreground,
      borderRadius: 6,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    readOnly: { opacity: 0.7 },
    link: { color: theme.colors.accent, fontSize: 12 },
    error: { color: theme.colors.statusDanger, fontSize: 12 },
    row: { flexDirection: "row" as const, gap: 8 },
    button: {
      backgroundColor: theme.colors.accent,
      borderRadius: 6,
      paddingHorizontal: 14,
      paddingVertical: 7,
      minWidth: 80,
      alignItems: "center" as const,
    },
    disabled: { opacity: 0.5 },
    buttonText: { color: theme.colors.accentForeground, fontSize: 13 },
  };
}
