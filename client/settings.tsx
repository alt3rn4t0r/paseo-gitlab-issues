import { useSettings } from "@getpaseo/plugin/client";
import {
  Loading,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsSection,
  type SettingsInputHandle,
} from "@getpaseo/plugin/client/ui";
import { useRef } from "react";
import { Text } from "react-native";
import type { PluginHostProps } from "@getpaseo/plugin/client";
import { gitlabSettings } from "../shared/gitlab";

export function GitLabSettings({ theme }: PluginHostProps) {
  const settings = useSettings(gitlabSettings);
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

  return (
    <SettingsSection title="GitLab">
      <SettingsCard>
        <SettingsInput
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
          label={settings.saveError ? `Save failed: ${String(settings.saveError)}` : "Save changes"}
          actionLabel={settings.saving ? "Saving…" : "Save"}
          disabled={settings.saving}
          onPress={() =>
            void settings.save(
              {
                host: host.current?.getText().trim() || "gitlab.com",
                glabPath: glabPath.current?.getText().trim() ?? "",
              },
              revision,
            )
          }
        />
      </SettingsCard>
    </SettingsSection>
  );
}
