import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeHost, parseIssueReference, parseIssueUrl, parseRemoteUrl } from "../server/remote.ts";

test("parses scp-style SSH remotes", () => {
  assert.deepEqual(parseRemoteUrl("git@gitlab.com:group/sub/project.git"), {
    host: "gitlab.com",
    path: "group/sub/project",
  });
});

test("parses ssh:// remotes and drops the SSH port", () => {
  assert.deepEqual(parseRemoteUrl("ssh://git@gitlab.example.com:2222/group/project.git"), {
    host: "gitlab.example.com",
    path: "group/project",
  });
});

test("parses HTTPS remotes with credentials and port", () => {
  assert.deepEqual(
    parseRemoteUrl("https://oauth2:token@gitlab.example.com:8443/group/project.git/"),
    {
      host: "gitlab.example.com:8443",
      path: "group/project",
    },
  );
});

test("rejects remotes without a namespace or with local paths", () => {
  assert.equal(parseRemoteUrl("git@gitlab.com:project.git"), null);
  assert.equal(parseRemoteUrl("/srv/git/project.git"), null);
  assert.equal(parseRemoteUrl("file:///srv/git/group/project.git"), null);
  assert.equal(parseRemoteUrl(""), null);
});

test("parses issue and work item URLs", () => {
  assert.deepEqual(parseIssueUrl("https://gitlab.com/group/sub/project/-/issues/42"), {
    host: "gitlab.com",
    path: "group/sub/project",
    iid: 42,
  });
  assert.deepEqual(parseIssueUrl("https://gitlab.com/group/project/-/work_items/7/"), {
    host: "gitlab.com",
    path: "group/project",
    iid: 7,
  });
  assert.equal(parseIssueUrl("https://gitlab.com/group/project/-/merge_requests/7"), null);
  assert.equal(parseIssueUrl("not a url"), null);
});

test("parses full issue references", () => {
  assert.deepEqual(parseIssueReference("group/project#12"), { path: "group/project", iid: 12 });
  assert.equal(parseIssueReference("#12"), null);
  assert.equal(parseIssueReference("fix login"), null);
});

test("self-managed host remotes in ssh, https and scp form", () => {
  const expected = { host: "git.example.com", path: "team/sub/app" };
  assert.deepEqual(parseRemoteUrl("git@git.example.com:team/sub/app.git"), expected);
  assert.deepEqual(parseRemoteUrl("ssh://git@git.example.com/team/sub/app.git"), expected);
  assert.deepEqual(parseRemoteUrl("ssh://git@git.example.com:2222/team/sub/app.git"), expected);
  assert.deepEqual(parseRemoteUrl("https://git.example.com/team/sub/app.git"), expected);
  assert.deepEqual(parseRemoteUrl("https://oauth2:tok@Git.Example.com/team/sub/app"), expected);
  assert.deepEqual(parseRemoteUrl("  git@git.example.com:team/sub/app.git\n"), expected);
});

test("normalizeHost", () => {
  assert.equal(normalizeHost(" https://Git.Example.com/ "), "git.example.com");
  assert.equal(normalizeHost("gitlab.example.com:8443/x"), "gitlab.example.com:8443");
});
