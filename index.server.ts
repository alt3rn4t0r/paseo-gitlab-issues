import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  authStatusRpc,
  getIssueRpc,
  gitlabSettings,
  listIssuesRpc,
  listPlacesRpc,
  loginRpc,
  matchProjectsRpc,
  searchAttachmentsRpc,
  updateIssueRpc,
} from "./shared/gitlab";
import { authStatus, login } from "./server/auth";
import { normalizeHost } from "./server/remote";
import {
  getIssue,
  listIssues,
  listPlaces,
  matchProjects,
  searchAttachments,
  updateIssue,
  type ResolvedSettings,
} from "./server/issues";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(gitlabSettings);

  async function current(): Promise<ResolvedSettings> {
    const state = await settings.read();
    const values = state.status === "ready" ? state.values : { host: "gitlab.com", glabPath: "" };
    return {
      host: normalizeHost(values.host) || "gitlab.com",
      glabPath: values.glabPath.trim(),
    };
  }

  server.handle(listIssuesRpc, async (input) => listIssues(input, await current()));
  server.handle(listPlacesRpc, async (input) => listPlaces(input, await current()));
  server.handle(getIssueRpc, async (input) => getIssue(input, await current()));
  server.handle(updateIssueRpc, async (input) => updateIssue(input, await current()));
  server.handle(matchProjectsRpc, matchProjects);
  server.handle(loginRpc, async (input) => login(input, (await current()).glabPath));
  server.handle(authStatusRpc, async (input) => authStatus(input, (await current()).glabPath));
  server.handle(searchAttachmentsRpc, async (input) => searchAttachments(input, await current()));
  return () => {};
}
