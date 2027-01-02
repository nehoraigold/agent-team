# Architecture

`CONTRACT.md` is the design: the layout (§4.1), the interfaces (§5), the guardrails (§7) and how agent-team is tested (§12). This file holds the rules code must follow. Record history in issues and PRs, not here.

## Rules

- Logic lives in TypeScript under `src/`. A workflow step only calls a `bin/` command, except two inline steps with no copy of agent-team to trust: the one that finds the pinned commit, and the one that deletes the agent's copy.
- Every outside system (`gh`, `git`, the file system) sits behind an interface in `src/`, and code gets it through its constructor. Tests use the fakes in `test/support/`.
- Tests are hermetic: no network, no GitHub, no Claude. `src/` keeps 100% line, branch, function and statement coverage.
- A catalog change comes with its golden diff (`npm run golden`), and the PR explains what the diff means.
- A guardrail check lives in agent-team (a `bin/` command, the engine or a pinned action), never in a calling repo's files.
- Remote actions and workflows are pinned to a full commit ID with the version in a comment. agent-team's own commit IDs have 64 characters.
- agent-team's own entry points are the templates plus one pinned commit. They never call `./.github/workflows/`, which would run a branch's engine with the Claude token (why: #6).
- The review check trusts only each reviewer job's structured verdict and the owner's `review: skip`, never a label an agent can add (why: #33).
- The security review is defense in depth. Never loosen a deterministic guardrail because the security engineer reviews the change (why: #10).
- The plan that starts a PR's reviewers and the required check find them with the same function, `reviewersOf`. The check also fails if it needs a reviewer that the plan didn't start, so it can't pass because a reviewer never ran (why: #10, #133).
- Only the owner decides when agent-team is released and when a pin moves. Agents never release, tag or move a pin, and no bot opens pin PRs (why: #40).
- A version is published only by `bin/release publish`, from a docs-only release PR that the owner merged (why: #17).
- Only a reply whose first line is exactly "approved" signs off a gate; the engine reads anything else as not approved: asking again is cheaper than a skipped gate (why: #30).
- After the agent, `_agent.yml` deletes `.agent-team/` before checking it out again, and no later step runs unless that worked: checkout reuses the git state of a folder that exists (why: #80).
- Agents turn on auto-merge only through `bin/enable-auto-merge`, which never makes a call that could merge a PR at once (why: #20).
- An agent's time limit is always shorter than its job's: GitHub reports an agent the job's limit stopped as cancelled, which doesn't count as an unfinished run (why: #15).
- Labels the engine changes start no workflow, so it starts PR work by dispatching or re-running a workflow, never by adding a label (why: #59).
- Every job after `team` in a public workflow runs only if the plan asks for it, so an empty plan (`{}`) starts nothing (why: #12).
