# Changelog

## 0.3.0

- Preserve GraphQL partial results from nonzero glab exits and distinguish HTTP
  status errors from numbers in URLs, ports or complexity scores.
- Include workspace ancestor epics and discover accessible subgroup-only roots;
  report no accessible groups and retain remote-instance authentication errors.
- Resolve epic and work-item URLs with deployment prefixes; never guess a child
  epic's source group when its URL is unrecognized.
- Preserve both list views' filters and scroll containers, clear stale capability
  notices, isolate edited send prompts by resource type, and show refresh errors
  alongside cached Epic details.
- Hide Epic navigation only on explicit CE metadata/version evidence. Keep EE
  (including free groups) and unknown editions visible; show a Premium/Ultimate
  explanation for unavailable Epic APIs without affecting Issues.
- Cache edition by host and glab path and refresh it from both Issues and Epics.
  Remove group/GraphQL/permission-based hiding; prioritize member groups in
  bounded discovery and warn on truncation independently of edition.
- Add real glab/HTTP integration and React component regressions. Document the
  legacy REST Epics API deprecation and keep Issues behavior compatible with 0.2.0.

- Fix cold-start complexity handling for glab's nonzero CLI exits as well as
  GraphQL JSON errors. Start with four aliases, recursively bisect over-budget
  batches, and warn only when a single alias still exceeds the server budget.

- Keep the upstream scope labels Assigned to me / Created by me / All and the
  state segments Open / Closed / All in the shared Issues/Epics header. Preserve
  the upstream Issues rule that hides All outside a workspace.

- Batch Epic group queries with aliases and bounded concurrency; adapt batches to
  server complexity limits while preserving successful aliases on partial errors.
- Cache username and accessible group discovery for ten minutes; Refresh clears
  this metadata without adding a server-side Epic result cache.
- Fetch independent detail relations concurrently and cancel queued/running
  requests promptly on authentication failures.

- Share the Issues/Epics header layout: search first, then scope, state and refresh
  in one wrapping row. Keep optional group input and notices below the filters.

- Add Assigned to me, Created by me and All Epic scopes with the same defaults and
  filters as Issues. Use GraphQL work items for personal filtering, and include
  descendants and ancestors of workspace groups, or accessible group coverage in All.
- Browse assigned epics directly in composer attachments, or search assigned and
  authored epics by keyword, capped at 20 results.
- Explicitly disable unsupported personal filters and fall back to REST All on
  GitLab versions without GraphQL Epic support.

- Add an Epics view alongside Issues, with search and open/closed/all filters.
- Discover workspace groups, descendants and ancestors, or accessible group coverage for
  instance-wide browsing; show each epic's source group. Keep an optional group
  path for narrowing All.
- Show epic descriptions, labels, dates, parent and child epics, linked issues and
  available discussion. Open linked issues in the existing issue detail view.
- Follow parent API links across groups, retaining ancestor lookup when links
  are missing or inaccessible.
- Reuse the send dialog and composer attachment workflow for epics, including
  child epic and linked issue summaries in the snapshot sent to the agent.
- Keep issues usable when GitLab does not expose epics or returns 403/404; label
  unavailable optional endpoints and bounded pagination explicitly.
- Add unit tests for discovery, conversion, pagination, relationships and errors.

## 0.2.0

- Upstream issue browsing, detail panels, attachments and send-to-agent workflow.
