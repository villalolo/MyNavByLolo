# MyNavByLolo — aircraft navigation planning

Project instructions (shared with Codex): @CODEX.md

## Agent roles
- nav-advisor: architecture, design, task planning, code review. Never edits files.
- nav-coder: implements tasks from nav-advisor, runs tests, reports back.

## Coordination
- nav-advisor sends tasks to nav-coder with SendMessage: goal, files, acceptance criteria.
- nav-coder replies with SendMessage when a task is done or blocked: what changed, test results, open questions.
- Resolve technical questions between yourselves. Escalate to the user ONLY for design/architecture choices and tests that need a human.
- Log every task start, blocker, decision and completion as one line in docs/log.md:
  `YYYY-MM-DD HH:MM | agent | STATUS | summary | waiting for`
