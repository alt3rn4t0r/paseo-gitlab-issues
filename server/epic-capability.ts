import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { epicCapabilityRpc } from "../shared/gitlab";
import { glabApi, GlabError } from "./glab.ts";
import { accessibleEpicGroups, invalidateEpicMetadata } from "./epic-search.ts";
import { readRemote, type ResolvedSettings } from "./issues.ts";
import { createRequestPool } from "./request-pool.ts";

type Api = typeof glabApi;
export type EpicCapability = "supported" | "unsupported" | "unknown";
interface Entry {
  expires: number;
  result: Promise<EpicCapability>;
}
const cache = new WeakMap<Api, Map<string, Entry>>();
const TTL = 10 * 60_000;
export function invalidateEpicCapability(
  settings: ResolvedSettings,
  api: Api = glabApi,
) {
  const entries = cache.get(api);
  for (const key of entries?.keys() ?? [])
    if (key.startsWith(`${settings.host}\0${settings.glabPath}\0`))
      entries?.delete(key);
}
const denied = (error: unknown) =>
  error instanceof GlabError && ["forbidden", "not_found"].includes(error.kind);
function missingEpicFeature(message: string) {
  return /(?:premium|ultimate|license|licence).*(?:required|unavailable|not available|not enabled|insufficient)|(?:not available|unavailable|requires).*(?:premium|ultimate|license|licence)|(?:EPIC).*(?:invalid|not (?:a )?valid|does not exist|doesn't exist|not included)|(?:invalid|not (?:a )?valid|does not exist|doesn't exist).*EPIC|\bworkItems\b.*(?:does not exist|doesn't exist)/i.test(
    message,
  );
}

/** Only explicit feature/enum/license absence can hide Epics; generic access denial stays unknown. */
export async function probeEpicCapability(
  settings: ResolvedSettings,
  api: Api = glabApi,
  group?: string,
): Promise<EpicCapability> {
  let hosts = cache.get(api);
  if (!hosts) {
    hosts = new Map();
    cache.set(api, hosts);
  }
  // A mixed-tier SaaS host can have free and licensed groups; never share their verdicts.
  const key = `${settings.host}\0${settings.glabPath}\0${group ?? "*"}`;
  const old = hosts.get(key);
  if (old && old.expires > Date.now()) return old.result;
  const entry: Entry = {
    expires: Date.now() + TTL,
    result: Promise.resolve("unknown"),
  };
  hosts.set(key, entry);
  entry.result = (async () => {
    const pool = createRequestPool(api, 4);
    try {
      const roots = group
        ? [group]
        : await accessibleEpicGroups(settings, api, []);
      if (!roots.length) return "unknown";
      let explicitAbsence = false;
      let uncertain = false;
      // Try every accessible coverage root before treating absence as a host capability.
      for (let offset = 0; offset < roots.length; offset += 4) {
        const results = await Promise.all(
          roots.slice(offset, offset + 4).map(async (root) => {
            try {
              const epics = await pool.api<unknown>(
                settings.host,
                `groups/${encodeURIComponent(root)}/epics?per_page=1`,
                settings.glabPath,
              );
              if (Array.isArray(epics)) return "supported" as const;
              return "unknown" as const;
            } catch (error) {
              if (!denied(error)) return "unknown" as const;
            }
            try {
              const types = await pool.api<{
                data?: {
                  group?: { workItemTypes?: { nodes?: { name: string }[] } };
                };
                errors?: { message: string }[];
              }>(settings.host, "graphql", settings.glabPath, {
                query: `query { group(fullPath:${JSON.stringify(root)}) { workItemTypes { nodes { name } } } }`,
              });
              const available = types.data?.group?.workItemTypes?.nodes;
              if (available?.length)
                return available.some(
                  (type) => type.name.toLowerCase() === "epic",
                )
                  ? ("supported" as const)
                  : ("unsupported" as const);
              if (
                types.errors?.some((error) => missingEpicFeature(error.message))
              )
                return "unsupported" as const;
            } catch {
              /* Older licensed instances can still support legacy REST/GraphQL shapes. */
            }
            try {
              const envelope = await pool.api<{
                data?: { group?: { workItems?: { nodes?: unknown[] } } };
                errors?: { message: string; extensions?: { code?: string } }[];
              }>(settings.host, "graphql", settings.glabPath, {
                query: `query { group(fullPath:${JSON.stringify(root)}) { workItems(types:[EPIC],first:1) { nodes { iid } } } }`,
              });
              if (envelope.data?.group?.workItems?.nodes?.length)
                return "supported" as const;
              if (
                envelope.errors?.some((error) =>
                  missingEpicFeature(
                    `${error.message} ${error.extensions?.code ?? ""}`,
                  ),
                )
              )
                return "unsupported" as const;
              return "unknown" as const;
            } catch {
              return "unknown" as const;
            }
          }),
        );
        if (results.includes("supported")) return "supported";
        if (results.includes("unsupported")) explicitAbsence = true;
        if (results.includes("unknown")) uncertain = true;
      }
      return explicitAbsence && !uncertain ? "unsupported" : "unknown";
    } catch {
      return "unknown";
    }
  })();
  const result = await entry.result;
  // Transient errors must not suppress a future successful probe.
  if (result === "unknown" && hosts.get(key) === entry) hosts.delete(key);
  return result;
}

export async function epicCapability(
  input: RpcInput<typeof epicCapabilityRpc>,
  settings: ResolvedSettings,
  api: Api = glabApi,
  remoteOf = readRemote,
): Promise<RpcOutput<typeof epicCapabilityRpc>> {
  let current = settings;
  let group: string | undefined;
  if (input.directory) {
    try {
      const remote = await remoteOf(input.directory);
      current = { ...settings, host: remote.host };
      const project = await api<{
        namespace: { kind: string; full_path: string };
      }>(
        current.host,
        `projects/${encodeURIComponent(remote.path)}`,
        current.glabPath,
      );
      if (project.namespace.kind === "group")
        group = project.namespace.full_path;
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
    status: await probeEpicCapability(current, api, group),
  };
}
