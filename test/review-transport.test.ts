/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { execCommand } from "@getpaseo/plugin/server";
import { glabApi, GlabError, findGlab } from "../server/glab.ts";
import { listEpics } from "../server/epics.ts";

const host = "example.com";
const workItem = (group: string) => ({
  iid: "1",
  title: "Plan",
  state: "OPEN",
  description: null,
  updatedAt: "2026-12-01",
  webUrl: `http://${host}/groups/${group}/-/epics/1`,
  namespace: { fullPath: group },
  author: { username: "alice" },
  widgets: [],
});

test("review #1/#6: native glab exec preserves partial GraphQL envelopes and explicit HTTP statuses", async (t) => {
  let binary: string;
  try {
    binary = await findGlab("");
  } catch (error) {
    if (error instanceof GlabError && error.kind === "missing") {
      t.skip("glab is required for the real CLI integration test");
      return;
    }
    throw error;
  }
  const cache = join(homedir(), ".cache", "paseo-gitlab-issues-tests");
  await mkdir(cache, { recursive: true });
  const config = await mkdtemp(join(cache, "native-glab-"));
  let scenario = "partial";
  let httpStatus = 200;
  const seen: string[] = [];
  const diagnostics: string[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen.push(req.url ?? "");
    res.setHeader("Content-Type", "application/json");
    if (httpStatus !== 200) {
      res.statusCode = httpStatus;
      res.end(JSON.stringify({ message: `${httpStatus} rejected` }));
      return;
    }
    const url = new URL(req.url ?? "/", `http://${host}`);
    if (url.pathname.endsWith("/groups")) {
      res.end(JSON.stringify([{ full_path: "good" }, { full_path: "bad" }]));
      return;
    }
    if (url.pathname.endsWith("/api/graphql")) {
      const query = JSON.parse(body || "{}").query ?? "";
      if (!query.includes("workItems(")) {
        res.end(
          JSON.stringify({ data: { currentUser: { username: "alice" } } }),
        );
        return;
      }
      const aliases = [
        ...query.matchAll(/(g\d+): group\(fullPath:("(?:[^"\\]|\\.)*")/g),
      ].map((m) => ({ alias: m[1], group: JSON.parse(m[2]) }));
      if (scenario === "field") {
        res.end(
          JSON.stringify({
            errors: [
              {
                message: "Field 'workItems' doesn't exist on type 'Group'",
                extensions: { code: "undefinedField" },
              },
            ],
          }),
        );
        return;
      }
      if (scenario === "auth" || scenario === "auth_no_code") {
        res.end(
          JSON.stringify({
            data: null,
            errors: [
              {
                message:
                  scenario === "auth_no_code"
                    ? "401 Unauthorized"
                    : "not authenticated",
                ...(scenario === "auth_no_code"
                  ? {}
                  : { extensions: { code: "UNAUTHENTICATED" } }),
              },
            ],
          }),
        );
        return;
      }
      if (scenario === "complexity" && aliases.length > 1) {
        res.end(
          JSON.stringify({
            errors: [
              {
                message:
                  "Query has complexity of 614, which exceeds max complexity of 300",
              },
            ],
          }),
        );
        return;
      }
      const data: Record<string, unknown> = {
        currentUser: { username: "alice" },
      };
      const errors: unknown[] = [];
      for (const { alias, group } of aliases) {
        if (scenario === "partial" && group === "bad") {
          data[alias] = null;
          errors.push({
            message: "Forbidden",
            path: [alias, "workItems"],
            extensions: { code: "FORBIDDEN" },
          });
        } else
          data[alias] = {
            workItems: {
              nodes: [workItem(group)],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          };
      }
      res.end(JSON.stringify({ data, ...(errors.length ? { errors } : {}) }));
      return;
    }
    if (url.pathname.includes("/epics")) {
      const group = decodeURIComponent(
        url.pathname.split("/groups/")[1].split("/epics")[0],
      );
      res.end(
        JSON.stringify([
          {
            id: group === "good" ? 1 : 2,
            iid: 1,
            title: "Plan",
            state: "opened",
            web_url: `http://${host}/groups/${group}/-/epics/1`,
          },
        ]),
      );
      return;
    }
    res.statusCode = 404;
    res.end('{"message":"404 Not Found"}');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const overrides = {
    GLAB_API_PROTOCOL: "http",
    GITLAB_TOKEN: "offline-test-token",
    GLAB_CONFIG_DIR: config,
    HTTP_PROXY: `http://127.0.0.1:${port}`,
    HTTPS_PROXY: `http://127.0.0.1:${port}`,
    NO_PROXY: "",
    ALL_PROXY: "",
  };
  const previous = Object.fromEntries(
    Object.keys(overrides).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, overrides);
  const settings = { host, glabPath: binary };
  try {
    await t.test(
      "HTTP 200 data+errors really exits nonzero with a complete stdout envelope",
      async () => {
        const query =
          'query { currentUser { username } g0: group(fullPath:"good") { workItems(types:[EPIC]) { nodes { iid } } } g1: group(fullPath:"bad") { workItems(types:[EPIC]) { nodes { iid } } } }';
        await assert.rejects(
          execCommand(binary, [
            "api",
            "--hostname",
            host,
            "-f",
            `query=${query}`,
            "graphql",
          ]),
          (error) => {
            const e = error as {
              code?: number;
              stdout?: string;
              stderr?: string;
            };
            assert.notEqual(e.code, 0);
            const value = JSON.parse(e.stdout ?? "");
            assert.ok(value.data.g0);
            assert.equal(value.errors.length, 1);
            diagnostics.push(e.stderr ?? "");
            return true;
          },
        );
        const envelope: any = await glabApi(host, "graphql", binary, { query });
        assert.ok(envelope.data.g0);
        assert.equal(envelope.errors.length, 1);
      },
    );
    await t.test("partial success survives the entire list RPC", async () => {
      const result = await listEpics(
        { scope: "assigned_to_me", state: "all", search: "", refresh: true },
        settings,
      );
      assert.equal(result.status, "ok");
      if (result.status === "ok") {
        assert.deepEqual(
          result.epics.map((e) => e.reference),
          ["good&1"],
        );
        assert.equal(result.warnings.length, 1);
        assert.match(result.warnings[0], /bad/);
      }
    });
    await t.test(
      "missing fields downgrade instead of surfacing a CLI failure",
      async () => {
        scenario = "field";
        const result = await listEpics(
          { scope: "assigned_to_me", state: "all", search: "", refresh: true },
          settings,
        );
        assert.equal(result.status, "ok");
        if (result.status === "ok") {
          assert.equal(result.personalFiltersAvailable, false);
          assert.equal(result.epics.length, 2);
          assert.ok(result.warnings.length > 0);
        }
      },
    );
    await t.test(
      "complexity envelope from a real nonzero exit is split transparently",
      async () => {
        scenario = "complexity";
        const result = await listEpics(
          { scope: "assigned_to_me", state: "all", search: "", refresh: true },
          settings,
        );
        assert.equal(result.status, "ok");
        if (result.status === "ok") {
          assert.equal(result.epics.length, 2);
          assert.deepEqual(result.warnings, []);
        }
      },
    );
    await t.test(
      "GraphQL authentication envelopes remain needs_login",
      async () => {
        scenario = "auth";
        const result = await listEpics(
          { scope: "assigned_to_me", state: "all", search: "", refresh: true },
          settings,
        );
        assert.equal(result.status, "needs_login");
      },
    );
    await t.test(
      "GraphQL authentication envelopes without extension codes remain needs_login",
      async () => {
        scenario = "auth_no_code";
        const result = await listEpics(
          { scope: "assigned_to_me", state: "all", search: "", refresh: true },
          settings,
        );
        assert.equal(result.status, "needs_login");
      },
    );
    await t.test(
      "native HTTP 401/403/404 stderr maps to the expected error kind for REST",
      async () => {
        for (const [code, kind] of [
          [401, "auth"],
          [403, "forbidden"],
          [404, "not_found"],
        ] as const) {
          httpStatus = code;
          await assert.rejects(
            glabApi(host, "projects/test", binary),
            (error) => {
              assert.equal((error as GlabError).kind, kind);
              return true;
            },
          );
          try {
            await execCommand(binary, [
              "api",
              "--hostname",
              host,
              "projects/test",
            ]);
          } catch (error) {
            diagnostics.push((error as { stderr: string }).stderr);
          }
        }
        httpStatus = 200;
      },
    );
    await writeFile(
      join(config, "stderr-evidence.json"),
      JSON.stringify(diagnostics, null, 2),
    );
    assert.ok(seen.some((url) => url.includes("/api/graphql")));
  } finally {
    for (const [key, value] of Object.entries(previous))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(config, { recursive: true, force: true });
  }
});

test("review #6: digits in URL paths and ports are not HTTP statuses", async () => {
  const cache = join(homedir(), ".cache", "paseo-gitlab-issues-tests");
  await mkdir(cache, { recursive: true });
  const dir = await mkdtemp(join(cache, "stderr-"));
  const script = join(dir, "glab.cjs");
  await writeFile(
    script,
    "#!/usr/bin/env node\nif(process.argv.includes('--version'))console.log('fixture');else{console.error('glab: request failed https://example.com:403/api/v4/groups/404?retry=401: connection refused');process.exitCode=1;}\n",
    { mode: 0o700 },
  );
  try {
    await assert.rejects(
      glabApi(host, "projects/test", script),
      (error) => (error as GlabError).kind === "other",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
