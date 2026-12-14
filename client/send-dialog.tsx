import {
  useAgents,
  usePaseo,
  useRpc,
  useWorkspace,
  type PluginHostNavigationActions,
} from "@getpaseo/plugin/client";
import {
  Icon,
  Modal,
  ScrollView,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { matchProjectsRpc, type Comment, type Issue } from "../shared/gitlab";
import { AgentChoice, AgentTitle, ChoiceRow } from "./chat-choices";
import {
  issueContext,
  matchesQuery,
  readProviders,
  resolve,
  type Configuration,
  type ProviderEntry,
} from "./logic";
import { Chip, errorMessage, Segmented, type Theme } from "./ui-kit";

type Target = "existing" | "new";
type Isolation = "this" | "local" | "worktree";

type Paseo = ReturnType<typeof usePaseo>;
type WorkspaceHandle = ReturnType<Paseo["workspaces"]["ref"]>;

function isChat(agent: { background: boolean; status: string }): boolean {
  return !agent.background && agent.status !== "closed";
}

/** What the dialog launched with last, offered again next time while the host still has it. */
let lastConfiguration: Configuration | null = null;

import { promptMemory } from "./prompt-memory";

function issueAttachment(issue: Issue, comments: readonly Comment[] | null) {
  return {
    type: "text" as const,
    mimeType: "text/plain" as const,
    title: `${issue.reference}: ${issue.title}`,
    text: issueContext(issue, comments),
    externalResource: {
      provider: "gitlab",
      providerLabel: "GitLab",
      resourceType:
        issue.attachment.resourceType === "gitlab-epic" ? "epic" : "issue",
      id: issue.id,
      identifier: issue.reference,
      title: issue.title,
      url: issue.webUrl,
    },
  };
}

interface SendDialogProps {
  theme: Theme;
  issue: Issue;
  comments: readonly Comment[] | null;
  /** The comments are still loading; sending waits so the agent gets them. */
  commentsLoading: boolean;
  hostId: string;
  /** The workspace the issue is shown in, or null on the issues screen. */
  workspaceId: string | null;
  navigation?: PluginHostNavigationActions;
  onClose: () => void;
}

/**
 * Sends an issue to an agent: as a message to an open chat, or as the first message of a new agent
 * with its own project, workspace, model, thinking and permission mode.
 */
export function SendDialog({
  theme,
  issue,
  comments,
  commentsLoading,
  hostId,
  workspaceId,
  navigation,
  onClose,
}: SendDialogProps) {
  const isEpic = issue.attachment.resourceType === "gitlab-epic";
  const paseo = usePaseo();
  const toast = useToast();
  const matchProjects = useRpc(matchProjectsRpc);
  const [target, setTarget] = useState<Target>("new");
  const [picker, setPicker] = useState<string | null>(null);
  const [prompt, setPrompt] = useState(() =>
    promptMemory.initial(issue.attachment.resourceType),
  );
  const promptEdited = useRef(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modelQuery, setModelQuery] = useState("");

  // Existing chats, this workspace's first.
  const here = useAgents({
    hosts: [hostId],
    where: (agent) => isChat(agent) && agent.workspaceId === workspaceId,
    orderBy: ["lastActivityAt", "desc"],
  });
  const elsewhere = useAgents({
    hosts: [hostId],
    where: (agent) => isChat(agent) && agent.workspaceId !== workspaceId,
    orderBy: ["lastActivityAt", "desc"],
  });
  const chats = useMemo(
    () => [...here, ...elsewhere].slice(0, 12),
    [here, elsewhere],
  );
  const [agentId, setAgentId] = useState<string | null>(null);
  const chosenAgentId = agentId ?? chats[0]?.id ?? null;

  // Projects, with the ones whose remote is the issue's project first.
  const workspaceProjectId = useWorkspace(
    workspaceId ?? "",
    (workspace) => workspace.project.id,
  );
  const projects = useQuery({
    queryKey: ["gitlab-send-projects", hostId, issue.host, issue.projectPath],
    queryFn: async () => {
      const { projects: list } = await paseo.projects.list();
      const choices = list.map((project) => ({
        id: project.projectId,
        label: project.projectDisplayName,
        description: project.projectRootPath,
        rootPath: project.projectRootPath,
        git: project.projectKind === "git",
      }));
      // The match only ranks projects; without it the user still picks one by hand.
      const { paths } = issue.projectPath
        ? await matchProjects({
            host: issue.host,
            project: issue.projectPath,
            paths: choices.map((choice) => choice.rootPath),
          }).catch(() => ({ paths: [] as string[] }))
        : { paths: [] as string[] };
      const matched = new Set(paths);
      return [
        ...choices
          .filter((choice) => matched.has(choice.rootPath))
          .map((c) => ({ ...c, matched: true })),
        ...choices
          .filter((choice) => !matched.has(choice.rootPath))
          .map((c) => ({ ...c, matched: false })),
      ];
    },
    staleTime: 60_000,
  });
  const [projectId, setProjectId] = useState<string | null>(null);
  // Only a project whose remote is the issue's is picked for the user; any other must be chosen.
  const project =
    projects.data?.find((entry) => entry.id === projectId) ??
    projects.data?.find(
      (entry) => entry.matched && entry.id === workspaceProjectId,
    ) ??
    projects.data?.find((entry) => entry.matched) ??
    null;
  const noMatch =
    projects.data !== undefined &&
    !projects.data.some((entry) => entry.matched);

  const canUseThisWorkspace =
    workspaceId !== null && project?.id === workspaceProjectId;
  const [isolation, setIsolation] = useState<Isolation>(
    workspaceId ? "this" : "worktree",
  );
  const effectiveIsolation: Isolation =
    isolation === "this" && !canUseThisWorkspace
      ? "worktree"
      : isolation === "worktree" && project && !project.git
        ? "local"
        : isolation;

  // Providers and their models, read for the chosen project's checkout.
  const cwd = project?.rootPath ?? null;
  const [entries, setEntries] = useState<readonly ProviderEntry[] | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  useEffect(() => {
    setEntries(null);
    setProviderError(null);
    if (!cwd) return undefined;
    let cancelled = false;
    paseo.providers
      .snapshot({ cwd })
      .then((snapshot) => {
        if (!cancelled) setEntries(snapshot.entries);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setProviderError(errorMessage(cause));
      });
    const unsubscribe = paseo.providers.subscribe((update) => {
      if (cancelled || (update.cwd !== undefined && update.cwd !== cwd)) return;
      setEntries(update.entries);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [cwd, paseo]);
  const providers = useMemo(
    () => (entries ? readProviders(entries) : null),
    [entries],
  );
  const [wanted, setWanted] = useState<Partial<Configuration> | null>(
    lastConfiguration,
  );
  const configuration = useMemo(
    () => (providers ? resolve(providers, wanted) : null),
    [providers, wanted],
  );
  const provider =
    providers?.find((entry) => entry.id === configuration?.provider) ?? null;
  const modelCount = useMemo(() => {
    const all = (providers ?? []).flatMap((entry) =>
      entry.models.map((option) => ({ entry, option })),
    );
    return {
      total: all.length,
      matched: all.filter(({ entry, option }) =>
        matchesQuery(modelQuery, entry, option),
      ).length,
    };
  }, [providers, modelQuery]);
  const model =
    provider?.models.find((entry) => entry.id === configuration?.model) ?? null;

  const ready =
    prompt.trim() !== "" &&
    !sending &&
    !commentsLoading &&
    (target === "existing"
      ? chosenAgentId !== null
      : configuration !== null && project !== null);

  const created = useRef<{ place: string; handle: WorkspaceHandle } | null>(
    null,
  );
  const close = () => {
    if (!sending) onClose();
  };

  async function send() {
    if (!ready) return;
    setSending(true);
    setError(null);
    promptMemory.remember(
      issue.attachment.resourceType,
      prompt,
      promptEdited.current,
    );
    const attachments = [issueAttachment(issue, comments)];
    try {
      if (target === "existing" && chosenAgentId) {
        await paseo.agents.ref(chosenAgentId).send(prompt, {
          attachments,
          // Never cut off a turn the agent is in the middle of.
          activeTurnBehavior: "queue",
        });
        toast.show(`Sent ${issue.reference} to the chat`, {
          variant: "success",
        });
        navigation?.openAgent({ agentId: chosenAgentId, serverId: hostId });
      } else if (configuration && project) {
        const config = {
          provider: `${configuration.provider}/${configuration.model}`,
          ...(configuration.mode ? { modeId: configuration.mode } : {}),
          ...(configuration.thinking
            ? { thinkingOptionId: configuration.thinking }
            : {}),
        };
        const title = `${issue.reference}: ${issue.title}`.slice(0, 200);
        const place = `${project.id}:${effectiveIsolation}`;
        let workspaceHandle;
        if (effectiveIsolation === "this" && workspaceId) {
          workspaceHandle = paseo.workspaces.ref(workspaceId);
        } else if (created.current?.place === place) {
          // A retry after the agent failed to start reuses the workspace instead of cutting another.
          workspaceHandle = created.current.handle;
        } else {
          workspaceHandle = await paseo.workspaces.create({
            title,
            // Only feeds the workspace's name and branch.
            firstAgentContext: { prompt },
            source:
              effectiveIsolation === "worktree"
                ? {
                    kind: "worktree",
                    cwd: project.rootPath,
                    projectId: project.id,
                  }
                : {
                    kind: "directory",
                    path: project.rootPath,
                    projectId: project.id,
                  },
          });
          created.current = { place, handle: workspaceHandle };
        }
        const agent = await workspaceHandle.agents.create({
          config,
          prompt,
          attachments,
          title,
        });
        created.current = null;
        lastConfiguration = configuration;
        toast.show(`Started an agent on ${issue.reference}`, {
          variant: "success",
        });
        navigation?.openAgent({ agentId: agent.id, serverId: hostId });
      }
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSending(false);
    }
  }

  const toggle = (id: string) =>
    setPicker((current) => (current === id ? null : id));
  const muted = theme.colors.foregroundMuted;

  return (
    <Modal
      title={isEpic ? "Send epic to an agent" : "Send issue to an agent"}
      open
      onOpenChange={(open) => !open && close()}
    >
      <Modal.Content contentContainerStyle={{ padding: 20, gap: 12 }}>
        <Text style={{ color: muted, fontSize: 12 }} numberOfLines={2}>
          {issue.reference} — {issue.title}
        </Text>

        <Segmented
          theme={theme}
          options={[
            { value: "new", label: "New agent" },
            { value: "existing", label: "Existing chat" },
          ]}
          value={target}
          onChange={(value) => {
            setTarget(value);
            setPicker(null);
          }}
        />

        {target === "existing" ? (
          <Field
            theme={theme}
            id="chat"
            open={picker === "chat"}
            onToggle={toggle}
            label={<AgentLabel theme={theme} agentId={chosenAgentId} />}
          >
            {chats.length ? (
              chats.map((ref) => (
                <AgentChoice
                  key={ref.id}
                  theme={theme}
                  agentId={ref.id}
                  currentWorkspaceId={workspaceId}
                  selected={ref.id === chosenAgentId}
                  onPress={() => {
                    setAgentId(ref.id);
                    setPicker(null);
                  }}
                />
              ))
            ) : (
              <Text style={{ color: muted, fontSize: 12, padding: 10 }}>
                No open chats.
              </Text>
            )}
          </Field>
        ) : (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Field
              theme={theme}
              id="project"
              open={picker === "project"}
              onToggle={toggle}
              label={
                project
                  ? project.label
                  : projects.isPending
                    ? "Loading projects…"
                    : "Choose project"
              }
            >
              {(projects.data ?? []).map((entry) => (
                <ChoiceRow
                  key={entry.id}
                  theme={theme}
                  title={entry.label}
                  subtitle={
                    entry.matched
                      ? `${issue.projectPath} · ${entry.rootPath}`
                      : entry.rootPath
                  }
                  selected={entry.id === project?.id}
                  onPress={() => {
                    setProjectId(entry.id);
                    setPicker(null);
                  }}
                />
              ))}
            </Field>
            <Field
              theme={theme}
              id="isolation"
              open={picker === "isolation"}
              onToggle={toggle}
              label={ISOLATION_LABELS[effectiveIsolation]}
            >
              {(["this", "worktree", "local"] as const)
                .filter((option) => option !== "this" || canUseThisWorkspace)
                .filter(
                  (option) => option !== "worktree" || project?.git !== false,
                )
                .map((option) => (
                  <ChoiceRow
                    key={option}
                    theme={theme}
                    title={ISOLATION_LABELS[option]}
                    subtitle={ISOLATION_HINTS[option]}
                    selected={option === effectiveIsolation}
                    onPress={() => {
                      setIsolation(option);
                      setPicker(null);
                    }}
                  />
                ))}
            </Field>
          </View>
        )}

        {target === "new" && noMatch && !project ? (
          <Text style={{ color: theme.colors.statusWarning, fontSize: 12 }}>
            {isEpic
              ? "An epic can span several projects. Choose the project the agent should work in."
              : `No local project has ${issue.projectPath} as a Git remote. Choose the project the agent should work in.`}
          </Text>
        ) : null}
        {target === "new" && projects.isError ? (
          <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>
            {errorMessage(projects.error)}
          </Text>
        ) : null}

        <TextInput
          value={prompt}
          onChangeText={(value) => {
            promptEdited.current = true;
            setPrompt(value);
          }}
          multiline
          placeholder={`What should the agent do with this ${isEpic ? "epic" : "issue"}?`}
          placeholderTextColor={muted}
          accessibilityLabel="Message"
          style={{
            minHeight: 110,
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: 8,
            padding: 10,
            color: theme.colors.foreground,
            backgroundColor: theme.colors.surface1,
            textAlignVertical: "top",
          }}
        />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon name="Paperclip" size={12} color={muted} />
          <Text style={{ color: muted, fontSize: 12 }} numberOfLines={1}>
            Attached: {issue.reference}, description
            {isEpic ? ", child epics and linked issues" : ""}
            {commentsLoading
              ? " (loading comments…)"
              : comments?.length
                ? ` and ${comments.length} comment${comments.length === 1 ? "" : "s"}`
                : ""}
          </Text>
        </View>

        {target === "new" ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Field
              theme={theme}
              id="model"
              open={picker === "model"}
              onToggle={(id) => {
                setModelQuery("");
                toggle(id);
              }}
              header={
                <View style={{ gap: 4 }}>
                  <TextInput
                    value={modelQuery}
                    onChangeText={setModelQuery}
                    autoFocus
                    autoCorrect={false}
                    autoCapitalize="none"
                    placeholder="Search models"
                    placeholderTextColor={muted}
                    accessibilityLabel="Search models"
                    style={{
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      borderRadius: 6,
                      paddingHorizontal: 8,
                      paddingVertical: 5,
                      fontSize: 12,
                      color: theme.colors.foreground,
                      backgroundColor: theme.colors.surface2,
                    }}
                  />
                  {modelQuery.trim() ? (
                    <Text style={{ color: muted, fontSize: 11 }}>
                      {modelCount.matched} of {modelCount.total} models
                    </Text>
                  ) : null}
                </View>
              }
              label={
                provider && model
                  ? `${provider.label} · ${model.label}`
                  : !project
                    ? "Choose a project first"
                    : providers === null
                      ? "Loading agents…"
                      : "No agent available"
              }
            >
              {(providers ?? []).flatMap((entry) =>
                entry.models
                  .filter((option) => matchesQuery(modelQuery, entry, option))
                  .map((option) => (
                    <ChoiceRow
                      key={`${entry.id}/${option.id}`}
                      theme={theme}
                      title={`${entry.label} · ${option.label}`}
                      subtitle={option.description ?? ""}
                      selected={
                        entry.id === provider?.id && option.id === model?.id
                      }
                      onPress={() => {
                        setWanted({
                          ...configuration,
                          provider: entry.id,
                          model: option.id,
                        });
                        setPicker(null);
                      }}
                    />
                  )),
              )}
              {providers && modelCount.matched === 0 ? (
                <Text style={{ color: muted, fontSize: 12, padding: 10 }}>
                  No model matches.
                </Text>
              ) : null}
            </Field>
            {model && model.thinking.length ? (
              <Field
                theme={theme}
                id="thinking"
                open={picker === "thinking"}
                onToggle={toggle}
                label={
                  model.thinking.find(
                    (option) => option.id === configuration?.thinking,
                  )?.label ?? "Thinking"
                }
              >
                {model.thinking.map((option) => (
                  <ChoiceRow
                    key={option.id}
                    theme={theme}
                    title={option.label}
                    subtitle=""
                    selected={option.id === configuration?.thinking}
                    onPress={() => {
                      setWanted({ ...configuration, thinking: option.id });
                      setPicker(null);
                    }}
                  />
                ))}
              </Field>
            ) : null}
            {provider && provider.modes.length ? (
              <Field
                theme={theme}
                id="mode"
                open={picker === "mode"}
                onToggle={toggle}
                label={
                  provider.modes.find(
                    (option) => option.id === configuration?.mode,
                  )?.label ?? "Mode"
                }
              >
                {provider.modes.map((option) => (
                  <ChoiceRow
                    key={option.id}
                    theme={theme}
                    title={option.label}
                    subtitle={option.description ?? ""}
                    selected={option.id === configuration?.mode}
                    onPress={() => {
                      setWanted({ ...configuration, mode: option.id });
                      setPicker(null);
                    }}
                  />
                ))}
              </Field>
            ) : null}
          </View>
        ) : null}

        {providerError && target === "new" ? (
          <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>
            {providerError}
          </Text>
        ) : null}
        {error ? (
          <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>
            {error}
          </Text>
        ) : null}

        <View
          style={{
            flexDirection: "row",
            justifyContent: "flex-end",
            alignItems: "center",
            gap: 8,
          }}
        >
          {sending ? <ActivityIndicator size="small" color={muted} /> : null}
          <Chip
            theme={theme}
            label="Cancel"
            disabled={sending}
            onPress={close}
          />
          <Chip
            theme={theme}
            primary
            icon="SendHorizontal"
            label={target === "existing" ? "Send" : "Start agent"}
            disabled={!ready}
            onPress={() => void send()}
          />
        </View>
      </Modal.Content>
    </Modal>
  );
}

const ISOLATION_LABELS: Record<Isolation, string> = {
  this: "This workspace",
  worktree: "New worktree",
  local: "Local checkout",
};

const ISOLATION_HINTS: Record<Isolation, string> = {
  this: "A new chat next to the current one",
  worktree: "A new workspace on its own branch",
  local: "A new workspace in the project folder",
};

function AgentLabel({
  theme,
  agentId,
}: {
  theme: Theme;
  agentId: string | null;
}) {
  if (!agentId)
    return (
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
        No open chats
      </Text>
    );
  return <AgentTitle theme={theme} agentId={agentId} />;
}

/** A dropdown: a button with the current value, and its options below it when open. */
function Field({
  theme,
  id,
  open,
  onToggle,
  label,
  header,
  children,
}: {
  theme: Theme;
  id: string;
  open: boolean;
  onToggle: (id: string) => void;
  label: ReactNode;
  /** Rendered above the options while open, e.g. a search field. */
  header?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View
      style={{
        gap: 4,
        maxWidth: "100%",
        flexShrink: 1,
        alignSelf: open ? "stretch" : "auto",
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => onToggle(id)}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          alignSelf: "flex-start",
          maxWidth: "100%",
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: pressed
            ? theme.colors.surface1
            : theme.colors.surface2,
        })}
      >
        {typeof label === "string" ? (
          <Text
            style={{
              color: theme.colors.foreground,
              fontSize: 12,
              flexShrink: 1,
            }}
            numberOfLines={1}
          >
            {label}
          </Text>
        ) : (
          label
        )}
        <Icon
          name={open ? "ChevronUp" : "ChevronDown"}
          size={12}
          color={theme.colors.foregroundMuted}
        />
      </Pressable>
      {open && header ? header : null}
      {open ? (
        <ScrollView
          style={{
            maxHeight: 260,
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: 8,
            backgroundColor: theme.colors.surface1,
          }}
        >
          {children}
        </ScrollView>
      ) : null}
    </View>
  );
}
