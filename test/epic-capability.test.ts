import assert from "node:assert/strict";
import { test } from "node:test";
import {
  probeEpicCapability,
  epicCapability,
} from "../server/epic-capability.ts";
import { searchAvailableEpicAttachments } from "../server/epics.ts";
import { GlabError, type glabApi } from "../server/glab.ts";
const settings = { host: "gitlab.example.com", glabPath: "" };
function fake(
  handler: (endpoint: string, query: string) => unknown,
): typeof glabApi {
  return async <T>(_host, endpoint, _path, fields = {}): Promise<T> =>
    handler(endpoint, fields.query ?? "") as T;
}

test("Free/CE with denied REST and missing GraphQL EPIC type is cached unsupported and attachments stay silent", async () => {
  let calls = 0;
  const api = fake((endpoint) => {
    calls++;
    if (endpoint.startsWith("groups?")) return [{ full_path: "team" }];
    if (endpoint.includes("/epics?"))
      throw new GlabError("forbidden", "HTTP 403");
    return {
      errors: [
        {
          message:
            "Argument types has an invalid value EPIC. Expected WorkItemType.",
        },
      ],
    };
  });
  assert.equal(await probeEpicCapability(settings, api), "unsupported");
  const before = calls;
  assert.equal(await probeEpicCapability(settings, api), "unsupported");
  assert.equal(calls, before);
  assert.deepEqual(
    await searchAvailableEpicAttachments({ query: "" }, settings, api),
    { items: [] },
  );
  assert.deepEqual(
    await searchAvailableEpicAttachments({ query: "team&1" }, settings, api),
    { items: [] },
  );
  const afterDirect = calls;
  assert.deepEqual(
    await searchAvailableEpicAttachments({ query: "team&1" }, settings, api),
    { items: [] },
  );
  assert.equal(calls, afterDirect);
});

test("Free with REST 404 and unavailable fields is unsupported, while older licensed REST instances stay supported", async () => {
  for (const kind of ["forbidden", "not_found"] as const) {
    const unsupported = fake((endpoint) => {
      if (endpoint.startsWith("groups?")) return [{ full_path: "team" }];
      if (endpoint.includes("/epics?"))
        throw new GlabError(kind, "HTTP status");
      return {
        errors: [
          {
            message: "Field 'workItems' doesn't exist on type 'Group'",
            extensions: { code: "undefinedField" },
          },
        ],
      };
    });
    assert.equal(
      await probeEpicCapability(settings, unsupported),
      "unsupported",
    );
  }
  const supported = fake((endpoint) =>
    endpoint.startsWith("groups?") ? [{ full_path: "team" }] : [],
  );
  assert.equal(await probeEpicCapability(settings, supported), "supported");
});

test("one denied group never hides supported epics in another accessible group", async () => {
  const api = fake((endpoint) => {
    if (endpoint.startsWith("groups?"))
      return [{ full_path: "denied" }, { full_path: "allowed" }];
    if (endpoint.startsWith("groups/allowed/epics")) return [];
    throw new GlabError("forbidden", "HTTP 403");
  });
  assert.equal(await probeEpicCapability(settings, api), "supported");
});

test("generic group denial, ambiguous empty GraphQL, and network failures remain unknown", async () => {
  for (const mode of ["denied", "empty", "network"]) {
    const api = fake((endpoint) => {
      if (endpoint.startsWith("groups?")) return [{ full_path: "team" }];
      if (endpoint.includes("/epics?"))
        throw new GlabError(
          mode === "network" ? "other" : "forbidden",
          "request failed",
        );
      if (mode === "empty")
        return { data: { group: { workItems: { nodes: [] } } } };
      return { errors: [{ message: "Forbidden", path: ["group"] }] };
    });
    assert.equal(await probeEpicCapability(settings, api), "unknown");
  }
});

test("Refresh reprobes the host and can reveal newly enabled licensing without changing other hosts", async () => {
  let enabled = false,
    calls = 0;
  const api = fake((endpoint) => {
    calls++;
    if (endpoint.startsWith("groups?")) return [{ full_path: "team" }];
    if (endpoint.includes("/epics?")) {
      if (enabled) return [];
      throw new GlabError("forbidden", "HTTP 403");
    }
    return { errors: [{ message: "EPIC requires Premium license" }] };
  });
  assert.equal(await probeEpicCapability(settings, api), "unsupported");
  enabled = true;
  assert.equal(await probeEpicCapability(settings, api), "unsupported");
  const count = calls;
  const refresh = await epicCapability({ refresh: true }, settings, api);
  assert.equal(refresh.status, "supported");
  assert.ok(calls > count);
  assert.equal(
    await probeEpicCapability({ ...settings, host: "other.example.com" }, api),
    "supported",
  );
});

test("no accessible group is inconclusive, never a host-level absence verdict", async () => {
  assert.equal(
    await probeEpicCapability(
      settings,
      fake(() => []),
    ),
    "unknown",
  );
});

test("free SaaS groups with empty Epic search are hidden when available work-item types exclude Epic", async () => {
  const api = fake((endpoint, query) => {
    if (endpoint.startsWith("groups?")) return [{ full_path: "free" }];
    if (endpoint.includes("/epics?"))
      throw new GlabError("forbidden", "HTTP 403");
    if (query.includes("workItemTypes"))
      return {
        data: {
          group: {
            workItemTypes: { nodes: [{ name: "Issue" }, { name: "Task" }] },
          },
        },
      };
    return { data: { group: { workItems: { nodes: [] } } } };
  });
  assert.equal(await probeEpicCapability(settings, api), "unsupported");
});

test("group type information preserves an empty but licensed Epic namespace despite denied REST", async () => {
  const api = fake((endpoint, query) => {
    if (endpoint.startsWith("groups?")) return [{ full_path: "licensed" }];
    if (endpoint.includes("/epics?"))
      throw new GlabError("forbidden", "HTTP 403");
    if (query.includes("workItemTypes"))
      return {
        data: {
          group: {
            workItemTypes: { nodes: [{ name: "Epic" }, { name: "Issue" }] },
          },
        },
      };
    return { data: { group: { workItems: { nodes: [] } } } };
  });
  assert.equal(await probeEpicCapability(settings, api), "supported");
});

test("mixed-tier host caches free and licensed workspace verdicts separately without hiding the paid group", async () => {
  const api = fake((endpoint, query) => {
    if (endpoint.startsWith("projects/"))
      return {
        namespace: {
          kind: "group",
          full_path: endpoint.includes("free") ? "free" : "paid",
        },
      };
    if (endpoint.startsWith("groups/free/epics"))
      throw new GlabError("forbidden", "HTTP 403");
    if (endpoint.startsWith("groups/paid/epics")) return [];
    if (query.includes("workItemTypes"))
      return {
        data: {
          group: {
            workItemTypes: { nodes: [{ name: "Issue" }, { name: "Task" }] },
          },
        },
      };
    return { data: { group: { workItems: { nodes: [] } } } };
  });
  const remote = (path: string) => async () => ({ host: settings.host, path });
  assert.equal(
    (
      await epicCapability(
        { directory: "/free" },
        settings,
        api,
        remote("free/project"),
      )
    ).status,
    "unsupported",
  );
  assert.equal(
    (
      await epicCapability(
        { directory: "/paid" },
        settings,
        api,
        remote("paid/project"),
      )
    ).status,
    "supported",
  );
  assert.deepEqual(
    await searchAvailableEpicAttachments({ query: "free&1" }, settings, api),
    { items: [] },
  );
});
