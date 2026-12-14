# Changelog

## 0.3.0

- Add an Epics view alongside Issues, with search and open/closed/all filters.
- Discover the workspace project's direct group and accessible ancestor groups;
  identify each epic's source group. Allow a group path on the standalone screen.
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
