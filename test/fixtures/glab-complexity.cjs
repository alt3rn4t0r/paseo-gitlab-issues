#!/usr/bin/env node
// Offline CLI fixture: reproduce glab's nonzero exit with only a stderr error.
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("glab fixture");
} else if (args.at(-1).startsWith("groups?")) {
  console.log(JSON.stringify([{ full_path: "good" }, { full_path: "bad" }]));
} else {
  const query = args.find((arg) => arg.startsWith("query="))?.slice(6) ?? "";
  if (query === "query { currentUser { username } }") {
    console.log(
      JSON.stringify({ data: { currentUser: { username: "alice" } } }),
    );
  } else {
    const pages = [
      ...query.matchAll(/(g\d+): group\(fullPath:("(?:[^"\\]|\\.)*")/g),
    ].map((match) => ({ alias: match[1], group: JSON.parse(match[2]) }));
    if (pages.length !== 1 || pages[0].group === "bad") {
      // 403 is a complexity score, deliberately not an HTTP 403.
      console.error(
        "glab: Query has complexity of 403, which exceeds max complexity of 250",
      );
      process.exitCode = 1;
    } else {
      console.log(
        JSON.stringify({
          data: {
            currentUser: { username: "alice" },
            [pages[0].alias]: {
              workItems: {
                nodes: [
                  {
                    iid: "1",
                    title: "Plan",
                    description: null,
                    state: "OPEN",
                    webUrl: "https://gitlab.example.com/groups/good/-/epics/1",
                    updatedAt: "2026-12-01",
                    namespace: { fullPath: "good" },
                    author: { username: "alice" },
                    widgets: [],
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          },
        }),
      );
    }
  }
}
