import type { PluginServerContext } from "@getpaseo/plugin/server";
import { gitlabSettings, listIssuesRpc, searchAttachmentsRpc } from "./shared/gitlab";
import { listIssues, searchAttachments, type ResolvedSettings } from "./server/issues";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(gitlabSettings);

  async function current(): Promise<ResolvedSettings> {
    const state = await settings.read();
    const values = state.status === "ready" ? state.values : { host: "gitlab.com", glabPath: "" };
    return {
      host:
        values.host
          .trim()
          .replace(/^https?:\/\//, "")
          .replace(/\/+$/, "") || "gitlab.com",
      glabPath: values.glabPath.trim(),
    };
  }

  server.handle(listIssuesRpc, async (input) => listIssues(input, await current()));
  server.handle(searchAttachmentsRpc, async (input) => searchAttachments(input, await current()));
  return () => {};
}
