import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { epicCapabilityRpc } from "../shared/gitlab";
import { glabApi, GlabError } from "./glab.ts";
import { invalidateEpicMetadata } from "./epic-search.ts";
import { readRemote, type ResolvedSettings } from "./issues.ts";

type Api = typeof glabApi;
/** supported means EE/display, not proof of a group license. Only explicit CE evidence hides. */
export type EpicCapability = "supported" | "unsupported" | "unknown";
interface Entry {
  expires: number;
  result: Promise<EpicCapability>;
}
const cache = new WeakMap<Api, Map<string, Entry>>();
const TTL = 10 * 60_000;
const keyOf = (settings: ResolvedSettings) =>
  `${settings.host.toLowerCase()}\0${settings.glabPath}`;
export function invalidateEpicCapability(
  settings: ResolvedSettings,
  api: Api = glabApi,
) {
  cache.get(api)?.delete(keyOf(settings));
}

export async function probeEpicCapability(
  settings: ResolvedSettings,
  api: Api = glabApi,
): Promise<EpicCapability> {
  let hosts = cache.get(api);
  if (!hosts) {
    hosts = new Map();
    cache.set(api, hosts);
  }
  const key = keyOf(settings),
    old = hosts.get(key);
  if (old && old.expires > Date.now()) return old.result;
  const result = (async (): Promise<EpicCapability> => {
    try {
      const metadata = await api<{ enterprise?: unknown }>(
        settings.host,
        "metadata",
        settings.glabPath,
      );
      if (metadata.enterprise === false) return "unsupported";
      if (metadata.enterprise === true) return "supported";
      // Older responses may not expose enterprise; only a well-formed version is evidence.
      const version = await api<{ version?: unknown }>(
        settings.host,
        "version",
        settings.glabPath,
      );
      if (
        typeof version.version !== "string" ||
        !/^\d+\.\d+\.\d+(?:[-+].*)?$/.test(version.version)
      )
        return "unknown";
      return /-ee(?:[.+-]|$)/i.test(version.version)
        ? "supported"
        : "unsupported";
    } catch {
      return "unknown";
    }
  })();
  hosts.set(key, { expires: Date.now() + TTL, result });
  return result;
}

export async function epicCapability(
  input: RpcInput<typeof epicCapabilityRpc>,
  settings: ResolvedSettings,
  api: Api = glabApi,
  remoteOf = readRemote,
): Promise<RpcOutput<typeof epicCapabilityRpc>> {
  let current = settings;
  if (input.directory) {
    try {
      const remote = await remoteOf(input.directory);
      current = { ...settings, host: remote.host };
    } catch (error) {
      if (!(error instanceof GlabError) || error.kind !== "not_gitlab")
        return { host: settings.host, status: "unknown" };
    }
  }
  if (input.refresh) {
    invalidateEpicCapability(current, api);
    invalidateEpicMetadata(current, api);
  }
  return {
    host: current.host,
    status: await probeEpicCapability(current, api),
  };
}
