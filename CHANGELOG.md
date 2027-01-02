# Changelog

Each release lists what calling repos must change. Versions follow CONTRACT.md §9.

## Unreleased: v1.0.0

The first contract version. Nothing to change yet: no repo calls agent-team.

- Public workflows: `pipeline.yml`, `review.yml`, `routine.yml`, `resume.yml`, `on-merge.yml`, `fix-conflicts.yml`, `issue-closed.yml`. Their inputs, secrets and permissions are in `test/golden/interfaces.txt`.
- Config schema `config.v1.json`, the Setup interface, role add-ons.
- No bot opens pin PRs: the owner moves each repo's pin. If your repo runs Dependabot for `github-actions`, add `nehoraigold/agent-team` and `nehoraigold/agent-team/*` to its `ignore` list, as agent-team's `.github/dependabot.yml` does (#40).
- The status and label protocol, with `bin/set-status` for agents.
- One `Needs human` comment may ask several numbered decisions. A decision you don't answer takes its recommendation (#2).
- Triage keeps the body of an issue from the owner or an agent that's already a spec (Problem, Proposal, Acceptance criteria) instead of rewriting it. It sets the priority label from a `Priority: Pn` or `Owner priority: Pn` line, and removes the line. Calling repos change nothing beyond moving their pin (#3).
- A reply signs off a gated stage only if its first line is exactly "approved" (any case, at most a period). Put answers and changes on the lines below it. Anything else, such as `1. A, 2. B, approved` or `Approved, but smaller` on one line, sends the work back to be revised, and you're asked again. Calling repos change nothing beyond moving their pin (#30).
- No coordinator. Its digest issue and daily run are gone; `/owner-inbox` (#36) will show what waits on the owner. In `agent-schedule.yml`, remove the coordinator's cron line and its `role` choice, and make the last routine the fallback, as the template does.
- No `@claude` mention workflow. Delete `.github/workflows/agent-mention.yml` in the PR that moves your pin past this change. For a one-off task, run `agent-schedule.yml` by hand with a `task` (#11).
- The owner's reply to a reviewer's question on a PR re-runs the waiting reviewers at once, instead of at the next sweep. If another reviewer is still running at that moment, the next sweep still does it. The retry limit never stops the re-run after an answer, but that re-run counts as an attempt, so the sweep has one retry fewer left for that review. Calling repos change nothing beyond moving their pin.
- An agent that finds mid-stage that its issue waits on another one gives it back with `set-status <N> "<role>: to do" --reason "<why>"`. `set-status` posts the reason and needs an open issue in `Depends on:`. Such a run no longer counts as unfinished. Calling repos change nothing beyond moving their pin.
- When the owner said to wait, an agent moves the issue to `on hold` itself, with `set-status <N> "on hold" --reason "<why>"`. Only the owner moves it on. Calling repos change nothing beyond moving their pin.
- An issue left in `working` by a run that died before it could send the issue back goes back to `to do` at the next sweep, once no run that could hold it is still going, and counts as an unfinished run. A developer's issue whose PR is open goes to `in review` instead. Nothing watched for this since the coordinator was removed. Calling repos change nothing beyond moving their pin.
- Every comment header reads `**[<header>] <kind>:**`, with the colon, and its kinds are data in `catalog/comments.yml`. Each agent gets a generated `team.yml` with its header and the kinds it may use. The engine's unfinished-run comment now reads `**[Automation] Unfinished run:** (n of 3) …`, and older ones still count. Its review-round-limit comment reads `**[Automation] Needs human:** The review round limit is reached …`. Calling repos change nothing beyond moving their pin.
- Each agent's `team.yml` also lists its stage and every status move it may make in the repo, with what each needs, generated from the same rules as `test/golden/transitions.*.txt`. A test holds every `set-status` command in the role files and `/platform` to those moves. Calling repos change nothing beyond moving their pin.
- No `gate: <stage> minor` label: every gated stage, design included, waits for the owner's sign-off. Agents could add `minor` to skip a gate. The labels job no longer manages `gate: … minor`, so delete it from your repo if you like.
- A design or tech plan the owner approves with changes goes on to the next stage once the role has applied them, without asking the owner again, even if the run that applies them has to run again. If the role asks the owner a question meanwhile, or starts a new round after the handoff, it needs a new approval. Calling repos change nothing beyond moving their pin (#25).
- Agents file every new issue in `pm: to do`, for triage, which sends each part of an issue the architect split back to the architect. Only the owner files straight into a later stage. Calling repos change nothing beyond moving their pin.
- In an agent's run, `set-status` refuses a move from another role's status, as the agent's `team.yml` already listed. Calling repos change nothing beyond moving their pin.
- Each agent's `team.yml` says how its stage is gated in the repo (`stage.gate`: `off`, `when-flagged` or `always`), and names the role's title under `title`, not `role`. Calling repos change nothing beyond moving their pin.
- The pipeline's sweep no longer fails in a busy repo: reading a week of workflow runs could pass Node's 1 MiB output limit. The engine now asks GitHub only for the fields it reads, and allows up to 64 MiB. Calling repos change nothing beyond moving their pin.
- New optional `protected-paths` in `config.yml`: paths agents never change, on top of `.github/` and `.claude/`. The platform engineer changes them, as for `.github/`, and each agent's `team.yml` lists them. Add the key only after your pin includes this version: an older engine rejects a config with a key it doesn't know.
