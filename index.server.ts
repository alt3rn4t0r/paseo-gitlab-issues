import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  epicCapabilityRpc,
  getEpicRpc,
  listEpicsRpc,
  searchEpicAttachmentsRpc,
  authStatusRpc,
  getIssueRpc,
  gitlabSettings,
  listIssuesRpc,
  loginRpc,
  matchProjectsRpc,
  searchAttachmentsRpc,
} from "./shared/gitlab";
import { authStatus, login } from "./server/auth";
import { normalizeHost } from "./server/remote";
import {
  getIssue,
  listIssues,
  matchProjects,
  searchAttachments,
  type ResolvedSettings,
} from "./server/issues";

import {
  getEpic,
  listEpics,
  searchAvailableEpicAttachments,
} from "./server/epics";

import { epicCapability } from "./server/epic-capability";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(gitlabSettings);

  async function current(): Promise<ResolvedSettings> {
    const state = await settings.read();
    const values =
      state.status === "ready"
        ? state.values
        : { host: "gitlab.com", glabPath: "" };
    return {
      host: normalizeHost(values.host) || "gitlab.com",
      glabPath: values.glabPath.trim(),
    };
  }

  server.handle(epicCapabilityRpc, async (input) =>
    epicCapability(input, await current()),
  );
  server.handle(listEpicsRpc, async (input) =>
    listEpics(input, await current()),
  );
  server.handle(getEpicRpc, async (input) => getEpic(input, await current()));
  server.handle(searchEpicAttachmentsRpc, async (input) =>
    searchAvailableEpicAttachments(input, await current()),
  );
  server.handle(listIssuesRpc, async (input) =>
    listIssues(input, await current()),
  );
  server.handle(getIssueRpc, async (input) => getIssue(input, await current()));
  server.handle(matchProjectsRpc, matchProjects);
  server.handle(loginRpc, async (input) =>
    login(input, (await current()).glabPath),
  );
  server.handle(authStatusRpc, async (input) =>
    authStatus(input, (await current()).glabPath),
  );
  server.handle(searchAttachmentsRpc, async (input) =>
    searchAttachments(input, await current()),
  );
  return () => {};
}
