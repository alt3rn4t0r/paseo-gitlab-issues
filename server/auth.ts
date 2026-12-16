/// <reference types="node" />
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { spawnProcess } from "@getpaseo/plugin/server";
import type { authStatusRpc, loginRpc } from "../shared/gitlab";
import { findGlab, GlabError, glabApi } from "./glab";
import { normalizeHost } from "./remote";

interface GitLabUser {
  username: string;
}

/** Checks the token against GitLab before glab stores it; glab saves rejected tokens too. */
async function verifyToken(host: string, token: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`https://${host}/api/v4/user`, {
      headers: { "PRIVATE-TOKEN": token },
      // React Native typings declare their own AbortSignal; the daemon runs on Node.
      signal: AbortSignal.timeout(15_000) as unknown as RequestInit["signal"],
    });
  } catch (error) {
    throw new GlabError("other", `Cannot reach https://${host}: ${errorText(error)}`, host);
  }
  if (response.status === 401 || response.status === 403) {
    throw new GlabError(
      "auth",
      `${host} rejected the token. Check that it is valid and has the api scope (read_api is enough for reading only).`,
      host,
    );
  }
  if (!response.ok) {
    throw new GlabError(
      "other",
      `${host} answered ${response.status} when checking the token.`,
      host,
    );
  }
  const user = (await response.json()) as GitLabUser;
  return user.username;
}

/** Stores the token with `glab auth login`, reading it from stdin so it never appears in argv. */
async function storeToken(glab: string, host: string, token: string): Promise<void> {
  const child = spawnProcess(
    glab,
    [
      "auth",
      "login",
      "--hostname",
      host,
      "--stdin",
      "--git-protocol",
      "https",
      "--api-protocol",
      "https",
    ],
    { stdio: "pipe" },
  );
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += String(chunk)));
  child.stdout.resume();
  const exit = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  child.stdin.end(`${token}\n`);
  const timer = setTimeout(() => child.kill(), 30_000);
  try {
    const code = await exit;
    if (code !== 0) {
      const line = stderr
        .split("\n")
        .find((value) => value.trim() && !/update available/i.test(value));
      throw new GlabError(
        "other",
        `glab could not save the login: ${line ?? `exit code ${code}`}`,
        host,
      );
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function login(
  input: RpcInput<typeof loginRpc>,
  glabPath: string,
): Promise<RpcOutput<typeof loginRpc>> {
  const host = normalizeHost(input.host);
  const token = input.token.trim();
  if (!host) return { status: "error", message: "Enter a GitLab host, such as gitlab.com." };
  if (!token) return { status: "error", message: "Paste a personal access token." };
  try {
    const glab = await findGlab(glabPath);
    const username = await verifyToken(host, token);
    await storeToken(glab, host, token);
    const user = await glabApi<GitLabUser>(host, "user", glabPath);
    console.log(`Logged in to ${host} as ${user.username ?? username}`);
    return { status: "ok", host, username: user.username ?? username };
  } catch (error) {
    return { status: "error", message: errorText(error) };
  }
}

export async function authStatus(
  input: RpcInput<typeof authStatusRpc>,
  glabPath: string,
): Promise<RpcOutput<typeof authStatusRpc>> {
  const host = normalizeHost(input.host) || "gitlab.com";
  try {
    const user = await glabApi<GitLabUser>(host, "user", glabPath);
    return { host, status: "logged_in", username: user.username, message: null };
  } catch (error) {
    if (error instanceof GlabError && error.kind === "auth") {
      return { host, status: "logged_out", username: null, message: null };
    }
    if (error instanceof GlabError && error.kind === "missing") {
      return { host, status: "glab_missing", username: null, message: error.message };
    }
    return { host, status: "error", username: null, message: errorText(error) };
  }
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause;
    return cause instanceof Error ? `${error.message} (${cause.message})` : error.message;
  }
  return String(error);
}
