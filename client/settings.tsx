import { useRpc, useSettings } from "@getpaseo/plugin/client";
import {
  Loading,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsSection,
  type SettingsInputHandle,
} from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { Text, View } from "react-native";
import type { PluginHostProps } from "@getpaseo/plugin/client";
import { authStatusRpc, gitlabSettings } from "../shared/gitlab";
import { LoginForm } from "./login-form";

export function GitLabSettings({ theme }: PluginHostProps) {
  const settings = useSettings(gitlabSettings);
  const statusCall = useRpc(authStatusRpc);
  const queryClient = useQueryClient();
  const configuredHost = settings.status === "ready" ? settings.values.host : null;
  const status = useQuery({
    queryKey: ["gitlab-auth-status", configuredHost],
    queryFn: () => statusCall({ host: configuredHost ?? "gitlab.com" }),
    enabled: configuredHost !== null,
  });
  const host = useRef<SettingsInputHandle>(null);
  const glabPath = useRef<SettingsInputHandle>(null);

  if (settings.status === "loading") return <Loading />;
  if (settings.status !== "ready") {
    return (
      <Text style={{ color: theme.colors.statusDanger }}>
        Settings could not be read: {String(settings.error)}
      </Text>
    );
  }

  const values = settings.values;
  const revision = settings.revision;

  const account = status.data;
  const accountText = status.isPending
    ? "Checking…"
    : account?.status === "logged_in"
      ? `Logged in to ${account.host} as @${account.username}`
      : account?.status === "logged_out"
        ? `Not logged in to ${account.host}`
        : (account?.message ?? (status.error ? String(status.error) : ""));

  return (
    <View style={{ gap: 16 }}>
      <SettingsSection title="Account">
        <SettingsCard>
          <SettingsAction
            label={accountText}
            actionLabel="Check again"
            onPress={() => void status.refetch()}
          />
        </SettingsCard>
        {account && account.status !== "logged_in" && account.status !== "glab_missing" ? (
          <LoginForm
            key={account.host}
            theme={theme}
            host={account.host}
            hostEditable
            onLoggedIn={async ({ host: loggedInHost }) => {
              if (loggedInHost !== values.host) {
                await settings.save({ ...values, host: loggedInHost }, revision);
              }
              await queryClient.invalidateQueries({ queryKey: ["gitlab-auth-status"] });
              await queryClient.invalidateQueries({ queryKey: ["gitlab-issues"] });
            }}
          />
        ) : null}
      </SettingsSection>
      <SettingsSection title="GitLab">
        <SettingsCard>
          <SettingsInput
            key={values.host}
            ref={host}
            label="GitLab host"
            hint="Used for My issues and the attachment picker. Workspaces use their own remote's host."
            initialValue={values.host}
            placeholder="gitlab.com"
            onChangeText={() => {}}
          />
          <SettingsInput
            ref={glabPath}
            label="glab path"
            hint="Leave empty to find glab automatically."
            initialValue={values.glabPath}
            placeholder="/opt/homebrew/bin/glab"
            onChangeText={() => {}}
          />
          <SettingsAction
            label={
              settings.saveError ? `Save failed: ${String(settings.saveError)}` : "Save changes"
            }
            actionLabel={settings.saving ? "Saving…" : "Save"}
            disabled={settings.saving}
            onPress={() =>
              void settings.save(
                {
                  ...settings.values,
                  host: host.current?.getText().trim() || "gitlab.com",
                  glabPath: glabPath.current?.getText().trim() ?? "",
                },
                revision,
              )
            }
          />
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}
