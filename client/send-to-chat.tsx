import {
  useAgents,
  useComposers,
  type PluginHostNavigationActions,
} from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { View } from "react-native";
import {
  ATTACHMENT_SOURCE_ID,
  EPIC_ATTACHMENT_SOURCE_ID,
  type Comment,
  type Issue,
} from "../shared/gitlab";
import { SendDialog } from "./send-dialog";
import { Chip, type Theme } from "./ui-kit";

interface SendToChatProps {
  theme: Theme;
  issue: Issue;
  comments: readonly Comment[] | null;
  commentsLoading: boolean;
  hostId: string;
  workspaceId: string | null;
  navigation?: PluginHostNavigationActions;
}

/**
 * "Send to agent…" opens the send dialog. "Attach to chat" only adds the issue to the composer of
 * the focused chat, or the most recently active one, for the user to finish the message.
 */
export function SendToChat({
  theme,
  issue,
  comments,
  commentsLoading,
  hostId,
  workspaceId,
  navigation,
}: SendToChatProps) {
  const toast = useToast();
  const [dialog, setDialog] = useState(false);
  const recent = useAgents({
    hosts: [hostId],
    where: (agent) =>
      !agent.background &&
      agent.status !== "closed" &&
      (workspaceId === null || agent.workspaceId === workspaceId),
    orderBy: ["lastActivityAt", "desc"],
  });
  const [focused] = useComposers({ focused: true });
  const [fallback] = useComposers({ agentId: recent[0]?.id ?? "" });
  const composer = focused ?? fallback ?? null;

  async function attach() {
    if (!composer) {
      toast.error("Open an agent chat first.");
      return;
    }
    composer.addAttachment({
      sourceId:
        issue.attachment.resourceType === "gitlab-epic"
          ? EPIC_ATTACHMENT_SOURCE_ID
          : ATTACHMENT_SOURCE_ID,
      item: issue.attachment,
    });
    await composer.focus();
    toast.show(`Attached ${issue.reference}`, { variant: "success" });
  }

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      <Chip
        theme={theme}
        primary
        icon="SendHorizontal"
        label="Send to agent…"
        onPress={() => setDialog(true)}
      />
      <Chip
        theme={theme}
        icon="Paperclip"
        label="Attach to chat"
        disabled={!composer}
        onPress={() => void attach()}
      />
      {dialog ? (
        <SendDialog
          theme={theme}
          issue={issue}
          comments={comments}
          commentsLoading={commentsLoading}
          hostId={hostId}
          workspaceId={workspaceId}
          navigation={navigation}
          onClose={() => setDialog(false)}
        />
      ) : null}
    </View>
  );
}
