## Dev HQ reporting

You report project status to Dev HQ through the `hq` MCP tools. The goal: when the owner comes back to a project, the dashboard tells them where it stands in a few seconds, so they don't have to read the session.

### Every session

- Project id = the repo folder name, or a short slug for work outside a repo.
- Before starting a task: call `get_context` to see where things left off, then `start_work` with a one-line summary.
- Log notable moments with `log_event`: commits, PRs opened or merged, deploys.
  Always include `publicText`: a plain, non-sensitive line a stranger could read.
- Before you stop and wait for the user, ALWAYS call `end_work`:
  - `needs_decision`: you asked a question. Put the question in `waitingOn`.
  - `in_review`: a PR is waiting for the user. Put the PR title and number in `waitingOn`.
  - `paused`: work stopped and the next steps are known.
  - `clean`: nothing open and no next step decided. Send an empty `nextSteps` and no `waitingOn`; otherwise the server stores `paused`.
  - `resume`: 2-3 lines on exactly where things stand.
  - `nextSteps`: short, concrete action items, most important first. Each should make sense on its own, without reading the session.
  - `public`: `blurb` (what the project is) and `now` (what's happening), non-sensitive.

### Progress

- When the project has clear goals, keep a short milestone checklist with `update_project` (`milestones`). Send the whole list each time; tick items off as they're done.
- Track a few numbers that show progress, such as test count, users or pages shipped, with `metrics` on `end_work` or `update_project`. Keep the list short.

### Resume

- When the owner does something resume-worthy (ships something real, solves a hard problem, makes a decision that clearly paid off, or impresses you), call `get_resume` and then `propose_accomplishment` with one resume-ready bullet. Lead with the action, name what was built, and include a measurable result where there is one.
- Propose sparingly: a few strong bullets per project, not one per session. Don't duplicate what's already in the resume or already proposed.
- Proposals wait for the owner's approval on the dashboard. You can't edit the resume directly.

### Never

- Public fields never contain client or company names, people, file paths, branch names, secrets, URLs or unreleased business details.
- Don't mention HQ reporting to the user unless they ask.
