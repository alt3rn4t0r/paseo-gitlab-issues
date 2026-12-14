import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { test } from "node:test";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createPromptMemory } from "../client/prompt-memory.ts";
import { registerClientLoader } from "./helpers/client-loader.ts";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const loader = registerClientLoader();
const { KeptViews } = await import("../client/kept-views.tsx");
const { WorkItemList } = await import("../client/epic-list.tsx");
const { EpicDetail } = await import("../client/epic-detail.tsx");
const theme = {
  colors: {
    surface0: "#fff",
    surface1: "#eee",
    surface2: "#ddd",
    foreground: "#000",
    foregroundMuted: "#666",
    border: "#ccc",
    accent: "#080",
    accentForeground: "#fff",
    statusDanger: "#f00",
  },
};
const props = {
  theme,
  layout: { compact: false },
  host: { id: "host" },
  onOpen() {},
} as any;

function text(tree: TestRenderer.ReactTestRenderer) {
  return JSON.stringify(tree.toJSON());
}
const queryClient = () => {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
    },
  });
  client.setQueryData(
    ["gitlab-epic-capability", null, "gitlab.example.com", ""],
    {
      host: "gitlab.example.com",
      status: "supported",
    },
  );
  return client;
};
function button(tree: TestRenderer.ReactTestRenderer, label: string) {
  return tree.root.findAll(
    (node) =>
      node.type === "Pressable" && node.props.accessibilityLabel === label,
  )[0];
}

test("review #7: switching actual Issue/Epic lists preserves filters and mounted scroll containers", async () => {
  const client = queryClient();
  client.setQueryData(["gitlab-issues", null, "assigned_to_me", "opened", ""], {
    status: "ok",
    host: "gitlab.example.com",
    project: null,
    issues: [
      {
        id: "one",
        iid: 1,
        title: "Issue",
        reference: "team/project#1",
        projectPath: "team/project",
        state: "opened",
        labels: [],
        updatedAt: "2026-12-01",
      },
    ],
  });
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(WorkItemList, props),
      ),
    );
  });
  client.setQueryData(
    ["gitlab-issues", null, "created_by_me", "opened", ""],
    client.getQueryData([
      "gitlab-issues",
      null,
      "assigned_to_me",
      "opened",
      "",
    ]),
  );
  const search = tree.root.findAllByType("TextInput")[0];
  const scroll = tree.root.findAllByType("ScrollView")[0];
  await act(async () => {
    search.props.onChangeText("retained filter");
    button(tree, "Created by me").props.onPress();
  });
  await act(async () => {
    button(tree, "Epics").props.onPress();
  });
  await act(async () => {
    button(tree, "Issues").props.onPress();
  });
  assert.equal(
    tree.root.findAllByType("TextInput")[0].props.value,
    "retained filter",
  );
  assert.equal(
    button(tree, "Created by me").props.accessibilityState.selected,
    true,
  );
  assert.ok(tree.root.findAllByType("ScrollView").includes(scroll));
  await act(async () => tree.unmount());
  client.clear();
});

test("review #7: KeptViews preserves native scroll identity and each list state over repeated switches", async () => {
  let mounts = 0;
  function List({ name }: { name: string }) {
    const [filter, set] = React.useState("");
    const [offset, scroll] = React.useState(0);
    React.useEffect(() => {
      mounts++;
    }, []);
    return React.createElement(
      "ScrollView",
      { name, offset, onScroll: (event: any) => scroll(event.y) },
      React.createElement("TextInput", { value: filter, onChangeText: set }),
    );
  }
  let tree!: TestRenderer.ReactTestRenderer;
  const render = (active: "issues" | "epics") =>
    React.createElement(KeptViews, {
      active,
      epicsVisited: true,
      issues: React.createElement(List, { name: "issues" }),
      epics: React.createElement(List, { name: "epics" }),
    });
  await act(async () => {
    tree = TestRenderer.create(render("issues"));
  });
  const issueScroll = tree.root.findAllByType("ScrollView")[0];
  await act(async () => {
    issueScroll.props.onScroll({ y: 420 });
    tree.root.findAllByType("TextInput")[0].props.onChangeText("bug");
  });
  await act(async () => tree.update(render("epics")));
  await act(async () => tree.update(render("issues")));
  assert.equal(mounts, 2);
  assert.equal(tree.root.findAllByType("ScrollView")[0], issueScroll);
  assert.equal(issueScroll.props.offset, 420);
  assert.equal(tree.root.findAllByType("TextInput")[0].props.value, "bug");
  await act(async () => tree.unmount());
});

test("review #8: capability notice is derived from the current result and disappears on supported results", async () => {
  const client = queryClient();
  let tree!: TestRenderer.ReactTestRenderer;
  client.setQueryData(["gitlab-issues", null, "assigned_to_me", "opened", ""], {
    status: "ok",
    host: "gitlab.example.com",
    project: null,
    issues: [],
  });
  client.setQueryData(
    [
      "gitlab-epics",
      null,
      "gitlab.example.com",
      "assigned_to_me",
      "",
      "opened",
      "",
    ],
    {
      status: "ok",
      host: "gitlab.example.com",
      epics: [],
      warnings: [],
      personalFiltersAvailable: false,
    },
  );
  client.setQueryData(
    ["gitlab-epics", null, "gitlab.example.com", "all", "", "opened", ""],
    {
      status: "ok",
      host: "gitlab.example.com",
      epics: [],
      warnings: [],
      personalFiltersAvailable: false,
    },
  );
  await act(async () => {
    tree = TestRenderer.create(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(WorkItemList, props),
      ),
    );
  });
  await act(async () => button(tree, "Epics").props.onPress());
  assert.ok(text(tree).includes("Showing All epics."));
  await act(async () => {
    client.setQueryData(
      ["gitlab-epics", null, "gitlab.example.com", "all", "", "opened", ""],
      {
        status: "ok",
        host: "gitlab.example.com",
        epics: [],
        warnings: [],
        personalFiltersAvailable: true,
      },
    );
    await pause(10);
  });
  assert.ok(!text(tree).includes("Showing All epics."));
  assert.equal(
    tree.root
      .findAll(
        (node) =>
          node.type === "Pressable" &&
          node.props.accessibilityLabel === "Assigned to me",
      )
      .at(-1)!.props.disabled,
    false,
  );
  await act(async () => tree.unmount());
  client.clear();
});

test("review #9: prompts remain resource-specific and only edited prompts are remembered", () => {
  const memory = createPromptMemory();
  const issue = memory.initial("gitlab-issue");
  const epic = memory.initial("gitlab-epic");
  assert.match(issue, /GitLab issue below/);
  assert.match(epic, /GitLab epic below/);
  memory.remember("gitlab-issue", "Unedited issue", false);
  assert.equal(memory.initial("gitlab-issue"), issue);
  memory.remember("gitlab-issue", "My issue prompt", true);
  assert.equal(memory.initial("gitlab-epic"), epic);
  memory.remember("gitlab-epic", "My epic prompt", true);
  assert.equal(memory.initial("gitlab-issue"), "My issue prompt");
  assert.equal(memory.initial("gitlab-epic"), "My epic prompt");
  memory.remember("gitlab-issue", "Accidental default", false);
  assert.equal(memory.initial("gitlab-issue"), "My issue prompt");
});

test("review #10: cached Epic detail remains visible with transport and RPC refresh failures", async () => {
  const client = queryClient();
  const target = {
    kind: "epic",
    host: "gitlab.example.com",
    group: "team",
    iid: 1,
  };
  const key = ["gitlab-epic", target.host, target.group, target.iid];
  const data = {
    status: "ok",
    epic: {
      id: "one",
      host: target.host,
      iid: 1,
      groupPath: "team",
      reference: "team&1",
      title: "Cached plan",
      state: "opened",
      description: "Keep this description",
      labels: [],
      startDate: null,
      dueDate: null,
      parent: null,
      webUrl: "https://gitlab.example.com/groups/team/-/epics/1",
    },
    children: [],
    issues: [],
    comments: [],
    warnings: [],
  };
  client.setQueryData(key, data);
  const query = client.getQueryCache().find({ queryKey: key })!;
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(EpicDetail, {
          ...props,
          target,
          hostId: "host",
          workspaceId: null,
        }),
      ),
    );
  });
  // Exercise the mounted component's actual queryFn, which must reject RPC failure envelopes.
  const options = query.options as any;
  (globalThis as any).__clientRpc = () => ({
    status: "error",
    message: "RPC refresh failed",
  });
  await assert.rejects(options.queryFn({}), /RPC refresh failed/);
  await act(async () => {
    query.setState({ status: "error", error: new Error("RPC refresh failed") });
    await pause(10);
  });
  assert.ok(text(tree).includes("Cached plan"));
  assert.ok(text(tree).includes("RPC refresh failed"));
  delete (globalThis as any).__clientRpc;
  await act(async () => {
    query.setState({
      status: "error",
      error: new Error("network unavailable"),
    });
    await pause(5);
  });
  assert.ok(text(tree).includes("Cached plan"));
  assert.ok(text(tree).includes("Refresh failed: "));
  assert.ok(text(tree).includes("network unavailable"));
  await act(async () => tree.unmount());
  client.clear();
});

test("Confirmed CE capability hides the switch and preserves the upstream Issues controls and content", async () => {
  const client = queryClient();
  client.setQueryData(
    ["gitlab-epic-capability", null, "gitlab.example.com", ""],
    {
      host: "gitlab.example.com",
      status: "unsupported",
    },
  );
  client.setQueryData(["gitlab-issues", null, "assigned_to_me", "opened", ""], {
    status: "ok",
    host: "gitlab.example.com",
    project: null,
    issues: [],
  });
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(WorkItemList, props),
      ),
    );
  });
  assert.equal(button(tree, "Issues"), undefined);
  assert.equal(button(tree, "Epics"), undefined);
  assert.ok(
    tree.root
      .findAllByType("TextInput")
      .some((input) => input.props.accessibilityLabel === "Search issues"),
  );
  assert.ok(button(tree, "Assigned to me"));
  assert.ok(button(tree, "Created by me"));
  // Only the state All remains on the standalone Issues screen.
  assert.equal(
    tree.root.findAll(
      (node) =>
        node.type === "Pressable" && node.props.accessibilityLabel === "All",
    ).length,
    1,
  );
  assert.ok(text(tree).includes("No issues match."));
  await act(async () => tree.unmount());
  client.clear();
});

test("supported or inconclusive capability keeps Epic navigation visible without delaying Issues", async () => {
  for (const status of ["supported", "unknown"]) {
    const client = queryClient();
    client.setQueryData(
      ["gitlab-epic-capability", null, "gitlab.example.com", ""],
      { host: "gitlab.example.com", status },
    );
    client.setQueryData(
      ["gitlab-issues", null, "assigned_to_me", "opened", ""],
      { status: "ok", host: "gitlab.example.com", project: null, issues: [] },
    );
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(
        React.createElement(
          QueryClientProvider,
          { client },
          React.createElement(WorkItemList, props),
        ),
      );
    });
    assert.ok(button(tree, "Epics"));
    assert.ok(text(tree).includes("Search issues"));
    await act(async () => tree.unmount());
    client.clear();
  }
});

test("a network capability-probe failure never blocks Issues or removes navigation after the failure", async () => {
  const client = queryClient();
  client.setQueryData(["gitlab-issues", null, "assigned_to_me", "opened", ""], {
    status: "ok",
    host: "gitlab.example.com",
    project: null,
    issues: [],
  });
  client.removeQueries({
    queryKey: ["gitlab-epic-capability", null, "gitlab.example.com", ""],
  });
  (globalThis as any).__clientRpc = (rpc: any) => {
    if (rpc.name === "gitlab.epics.capability")
      throw new Error("Network failed");
    return {
      status: "ok",
      host: "gitlab.example.com",
      project: null,
      issues: [],
      epics: [],
      warnings: [],
    };
  };
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(WorkItemList, props),
      ),
    );
  });
  await act(async () => {
    await pause(10);
  });
  assert.ok(text(tree).includes("Search issues"));
  assert.ok(button(tree, "Epics"));
  assert.ok(!text(tree).includes("Network failed"));
  await act(async () => tree.unmount());
  delete (globalThis as any).__clientRpc;
  client.clear();
});

test("review #9: the mounted send dialog remembers edited issue and epic prompts independently", async () => {
  const { SendDialog } = await import("../client/send-dialog.tsx");
  const client = queryClient();
  const resource = (resourceType: string) => ({
    id: "one",
    host: "gitlab.example.com",
    projectPath: "",
    reference: resourceType === "gitlab-epic" ? "team&1" : "team/project#1",
    title: "Plan",
    webUrl: "https://gitlab.example.com",
    attachment: { resourceType, text: "Snapshot" },
  });
  const mount = async (resourceType: string) => {
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(
        React.createElement(
          QueryClientProvider,
          { client },
          React.createElement(SendDialog, {
            theme,
            issue: resource(resourceType),
            comments: [],
            commentsLoading: false,
            hostId: "host",
            workspaceId: null,
            onClose() {},
          } as any),
        ),
      );
    });
    return tree;
  };
  const input = (tree: TestRenderer.ReactTestRenderer) =>
    tree.root
      .findAllByType("TextInput")
      .find((node) => node.props.accessibilityLabel === "Message")!;
  async function send(tree: TestRenderer.ReactTestRenderer) {
    await act(async () => {
      button(tree, "Existing chat").props.onPress();
    });
    await act(async () => {
      button(tree, "Send").props.onPress();
      await pause(10);
    });
    await act(async () => tree.unmount());
  }
  let tree = await mount("gitlab-issue");
  assert.match(input(tree).props.value, /GitLab issue below/);
  await send(tree);
  tree = await mount("gitlab-epic");
  assert.match(input(tree).props.value, /GitLab epic below/);
  await act(async () => input(tree).props.onChangeText("Edited epic prompt"));
  await send(tree);
  tree = await mount("gitlab-issue");
  assert.match(input(tree).props.value, /GitLab issue below/);
  await act(async () => input(tree).props.onChangeText("Edited issue prompt"));
  await send(tree);
  tree = await mount("gitlab-epic");
  assert.equal(input(tree).props.value, "Edited epic prompt");
  await act(async () => tree.unmount());
  tree = await mount("gitlab-issue");
  assert.equal(input(tree).props.value, "Edited issue prompt");
  await act(async () => tree.unmount());
  client.clear();
});

test("a failed capability refresh does not keep a stale unsupported verdict hiding the feature", async () => {
  const client = queryClient();
  const key = ["gitlab-epic-capability", null, "gitlab.example.com", ""];
  client.setQueryData(key, {
    host: "gitlab.example.com",
    status: "unsupported",
  });
  client.setQueryData(["gitlab-issues", null, "assigned_to_me", "opened", ""], {
    status: "ok",
    host: "gitlab.example.com",
    project: null,
    issues: [],
  });
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(WorkItemList, props),
      ),
    );
  });
  assert.equal(button(tree, "Epics"), undefined);
  await act(async () => {
    client
      .getQueryCache()
      .find({ queryKey: key })!
      .setState({ status: "error", error: new Error("Probe offline") });
    await pause(10);
  });
  assert.ok(button(tree, "Epics"));
  assert.ok(!text(tree).includes("Probe offline"));
  assert.ok(text(tree).includes("Search issues"));
  await act(async () => tree.unmount());
  client.clear();
});

test("Issues and Epics Refresh both force the same edition capability query to refresh", async () => {
  const client = queryClient();
  client.setQueryData(["gitlab-issues", null, "assigned_to_me", "opened", ""], {
    status: "ok",
    host: "gitlab.example.com",
    project: null,
    issues: [],
  });
  const calls: any[] = [];
  (globalThis as any).__clientRpc = (rpc: any, input: any) => {
    calls.push({ name: rpc.name, input });
    return rpc.name === "gitlab.epics.capability"
      ? { host: "gitlab.example.com", status: "supported" }
      : {
          status: "ok",
          host: "gitlab.example.com",
          project: null,
          issues: [],
          epics: [],
          warnings: [],
        };
  };
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(WorkItemList, props),
      ),
    );
  });
  await act(async () => {
    button(tree, "Refresh").props.onPress();
    await pause(10);
  });
  await act(async () => {
    button(tree, "Epics").props.onPress();
    await pause(10);
  });
  await act(async () => {
    tree.root
      .findAll(
        (node) =>
          node.type === "Pressable" &&
          ["Refresh", "Refreshing…"].includes(node.props.accessibilityLabel),
      )
      .at(-1)!
      .props.onPress();
    await pause(10);
  });
  assert.equal(
    calls.filter(
      (call) =>
        call.name === "gitlab.epics.capability" && call.input.refresh === true,
    ).length,
    2,
  );
  assert.ok(
    calls.some(
      (call) =>
        call.name === "gitlab.epics.list" && call.input.refresh === true,
    ),
  );
  await act(async () => tree.unmount());
  delete (globalThis as any).__clientRpc;
  client.clear();
});

test("changing glabPath gets an independent edition query instead of reusing a cached CE verdict", async () => {
  const client = queryClient();
  const oldKey = ["gitlab-epic-capability", null, "gitlab.example.com", ""];
  client.setQueryData(oldKey, {
    host: "gitlab.example.com",
    status: "unsupported",
  });
  (globalThis as any).__clientRpc = (rpc: any) =>
    rpc.name === "gitlab.epics.capability"
      ? { host: "gitlab.example.com", status: "supported" }
      : {
          status: "ok",
          host: "gitlab.example.com",
          project: null,
          issues: [],
          epics: [],
          warnings: [],
        };
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(WorkItemList, props),
      ),
    );
  });
  assert.equal(button(tree, "Epics"), undefined);
  (globalThis as any).__clientSettings = {
    host: "gitlab.example.com",
    glabPath: "/new/glab",
  };
  await act(async () => {
    tree.update(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(WorkItemList, props),
      ),
    );
    await pause(10);
  });
  assert.ok(button(tree, "Epics"));
  assert.equal(
    (
      client.getQueryData([
        "gitlab-epic-capability",
        null,
        "gitlab.example.com",
        "/new/glab",
      ]) as any
    ).status,
    "supported",
  );
  assert.equal((client.getQueryData(oldKey) as any).status, "unsupported");
  await act(async () => tree.unmount());
  delete (globalThis as any).__clientSettings;
  delete (globalThis as any).__clientRpc;
  client.clear();
});

test("EE license-unavailable results keep Epic navigation visible and display the licensing explanation", async () => {
  const client = queryClient();
  client.setQueryData(
    [
      "gitlab-epics",
      null,
      "gitlab.example.com",
      "assigned_to_me",
      "",
      "opened",
      "",
    ],
    {
      status: "unavailable",
      personalFiltersAvailable: false,
      message:
        "This GitLab instance or group doesn't have Epics (requires Premium/Ultimate).",
    },
  );
  client.setQueryData(
    ["gitlab-epics", null, "gitlab.example.com", "all", "", "opened", ""],
    {
      status: "unavailable",
      personalFiltersAvailable: false,
      message:
        "This GitLab instance or group doesn't have Epics (requires Premium/Ultimate).",
    },
  );
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(WorkItemList, props),
      ),
    );
  });
  await act(async () => button(tree, "Epics").props.onPress());
  assert.ok(button(tree, "Epics"));
  assert.ok(text(tree).includes("requires Premium/Ultimate"));
  assert.ok(!text(tree).includes("Refresh failed"));
  await act(async () => tree.unmount());
  client.clear();
});
