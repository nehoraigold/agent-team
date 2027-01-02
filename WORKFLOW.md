# Team rules

These rules are the same in every repo the team works on. agent-team serves them at the pinned commit, and they win wherever a repo's `CLAUDE.md` or role add-on contradicts them. Agents coordinate only through GitHub issues, PRs, labels and comments. Each agent starts with no memory, so everything the next one needs must be written in the issue or PR.

## Where an issue is: its status

Every open issue has **exactly one** status label. It names the role that holds the issue and what that role is doing:

| State | Meaning |
|---|---|
| `<role>: backlog` | Waits until there's room under the WIP limits. Only triage, or an agent filing a new issue, puts an issue here. A handoff never does. |
| `<role>: to do` | The role picks it up, in priority order, once its `Depends on:` issues are closed. |
| `<role>: working` | The role's agent is working on it now. |
| `<role>: asking owner` | The role asked the owner, and waits for the answer. |
| `<role>: blocked` | Waits on something outside the repo. Only the owner clears it. |
| `on hold` | The owner said to wait. The automation leaves it alone, and only the owner moves it on. An agent (not the platform engineer, who asks the owner in person) sets it only when the owner said to wait, from its own `working` status, with `--reason` saying where the owner said so. |
| `in review` | Its PR is open. The issue closes when the PR merges. |

The roles, in pipeline order: `pm` (triage), `designer` (design, only in repos with a UI), `architect` (tech plan), `qa` (test plan), `developer` (build), and `platform` (the platform engineer, run by the owner on their own machine).

**Change a status only with `.agent-team/bin/set-status <issue> "<status>"`.** It swaps the old status for the new one in one request, and refuses a move the rules don't allow, such as skipping a stage. Your `team.yml` lists every move you may make in this repo, and what `set-status` needs for each (gates still apply): take it from there, never from memory. The platform engineer, which runs locally without a `team.yml`, takes its moves from `catalog/transitions.yml`. Never add or remove a status label any other way.

What an issue *is* lives in other labels: `type: feature`, `type: bug`, `type: tech debt`, `type: ux`, `type: docs` or `type: idea`; a priority, `P0` (broken or unsafe) to `P3` (nice to have); and `area: platform` when the whole change is under `.github/` or `.claude/`.

## The pipeline

```
pm ─▶ designer (if the repo has design on and the change has UI) ─▶ architect ─▶ qa ─▶ developer ─▶ PR ─▶ merged
```

| Stage | Role | Output, as an issue comment | Then |
|---|---|---|---|
| triage | PM | The issue as a spec (rewritten unless it already is one), with a type and a priority; the owner's text kept | the first stage that applies |
| design | designer | Flow, states, layout, tokens, accessibility, mockups | the architect, once the owner signs it off |
| tech plan | architect | Interfaces, components, wiring, risks, platform work | QA (after the owner's sign-off, if the repo gates tech plans) |
| test plan | QA | Numbered acceptance cases in Given/When/Then form | the developer |
| build | developer | A PR that says `Closes #N` | `in review` |

**Handing off.** When you finish your stage, post your output headed `**[Role] <Kind>:**` (for example `**[Architect] Tech plan:**`), then run `set-status <N> "<next role>: to do"`. A handoff always goes to `to do`, never to `backlog`. The rules allow only the next stages your stage may hand to.

**Triage** sends a new `P2` or `P3` issue to its first stage's `backlog`, and a `P0` or `P1` issue straight to `to do`. An issue whose whole change is platform work gets `area: platform` and goes straight to `architect: to do`: the architect marks the platform part, and the developer posts it as a patch. The automation moves `backlog` issues to `to do` when there's room. Never count the work in progress yourself.

**Dependencies.** If an issue can't start until others are closed, its body gets a line `Depends on: #3, #4`. The automation won't hand it to any stage until every listed issue is closed, and each merge runs the pipeline at once. Whoever first notices a dependency adds the line. Don't use `blocked` for dependencies.

**Waiting on another issue.** If you find mid-stage that your issue can't go on until another issue closes, add that issue to `Depends on:`, then give the issue back to your stage's queue with the reason: `set-status <N> "<your role>: to do" --reason "<why>"`. `set-status` posts the reason on the issue, and refuses the move without a reason or without an open issue in `Depends on:`. The automation picks the issue up again once that issue closes. This is the only way to give an issue back; any other unfinished run counts against the limit below.

**Never skip a stage,** except: the PM may send an issue with no UI past design, or a small, obvious bug straight to the developer.

## Asking the owner

Ask instead of guessing whenever requirements are unclear or contradict each other, a decision belongs to the owner (scope, money, legal, privacy, deleting data, or anything the repo's rules reserve for them), you'd need a secret, an account or production access, or you've hit the same problem twice.

Post `**[Role] Needs human:**` with **one specific question** and the options you see, your recommendation first. Then run `set-status <N> "<your role>: asking owner"` and stop. The owner's reply moves the issue back to your `to do`, and the next run continues from the answer.

**Several decisions go in one comment.** Number them, each in 3 lines or fewer, with lettered options and your recommendation as A, so the owner can reply `1. A, 2. B`. Anything that isn't a decision, such as an unclear requirement, stays one question per comment. If the reply leaves a decision open, ask only that one again, unless the reply signs off a gate (below).

A comment that starts with a `**[Role]` header is never the owner's answer, even from their account.

## Comment headers

Every comment you post starts with `**[<header>] <kind>:**`, such as `**[QA] Test plan:**`. Your `team.yml` gives your header and the only kinds you may use, with what each is for. For anything else a later reader needs, use `Note`. Never invent a kind: a header that isn't in `team.yml` is a mistake the owner has to read past.

## Owner sign-off: gates

A **gated stage** waits for the owner's approval before the next stage starts. Design is always gated. A repo may also gate the tech plan (`when-flagged`: only when the plan makes a decision the owner reserves; `always`: every plan).

1. The role posts its output, written for its recommended options, then `**[Role] Needs human:** Do you approve this <design or plan>?` with what needs deciding in 3 lines or fewer, or as a numbered list if there are several decisions. It sets `<role>: asking owner`. It ends with: `To sign off, reply with "approved" on the first line, and any answers or changes on the lines below it. A decision you don't answer takes its recommendation.`
2. The owner replies. **A reply signs off only if its first line is exactly "approved"** (any case, with at most a period). Nothing else signs off: not "approve", not "approved, but …" on one line, not "approved" on a later line.
   - **"Approved" alone** accepts every recommendation: the automation adds `gate: <stage> signed off` and moves the issue to the next stage.
   - **"Approved" followed by more lines** (answers such as `1. A` and `2. B`, or changes): the automation adds `gate: <stage> signed off with changes`, and the issue comes back to the role, which applies every line, posts the new version under its usual header, with `**Owner's comments applied:**` on the line below, and hands off without asking again. A decision the reply doesn't answer takes its recommendation. If the reply asks something back about a decision, that decision is still open: answer it and ask for sign-off again.
   - **Anything else:** the role revises and asks again.
3. **A minor change** (designer only: a change of color, spacing or copy to something that exists) needs no approval: end the spec with `**Minor change:** <why>`, add `gate: design minor`, and hand off.

**Never add or remove `gate: … signed off` labels.** The automation adds them from the owner's replies, and ignores them from anyone else. The automation won't start a later stage on an issue that went through a gated stage without a sign-off since. It sends such an issue back to the owner.

## PR review

When a PR opens or gets new commits, its reviewers run in parallel. QA and the architect review every PR. The designer reviews PRs that change the repo's design paths.

Each reviewer posts **one** comment headed `**[Role] Approved:**` or `**[Role] Changes requested:**`, with the commit it reviewed (`(reviewed at abc1234)`), then adds `review: <role> approved` or `review: changes requested`. A reviewer that needs the owner posts `**[Role] Needs human:**` on the PR and adds `review: asking owner`. Then end with the same verdict as your structured output: `approved`, `changes requested` or `asking owner`. Only that verdict decides whether the PR can merge. Labels only show it and start the next step. The owner's reply on the PR (only the owner's counts there) removes `review: asking owner` and re-runs the waiting reviewers at once, unless the PR got new commits or a reviewer requested changes. If another reviewer is still running at that moment, the next sweep re-runs them instead, within the retry limit.

**Review items.** Each item starts with its kind:
- **blocking:** must be fixed in this PR. Any blocking item means `review: changes requested`.
- **follow-up:** worth doing, not in this PR. Before posting, file an issue with its type label and `pm: to do` (or comment on an existing one), and link it. A follow-up without a link isn't allowed.
- **nit:** optional polish that nobody tracks. A nit is lost when every reviewer approves, so anything that could cause a real failure isn't a nit: make it blocking if it belongs in this PR, otherwise a follow-up.

**A stale PR description is always blocking.** It's the record of what was decided.

**Re-reviews** check only whether your own earlier blocking items were fixed, and the diff since the commit you last reviewed. New blocking items are allowed only for problems the new commits introduced, or for a real bug or security issue. A reviewer whose area the new commits didn't touch approves again.

`review: changes requested` sends the PR back to its builder, at most 3 times before the owner decides. The builder fixes every blocking item, applies small in-scope nits, updates the description, pushes, replies in one `**[Role] Review replies:**` comment with one line per item, and removes `review: changes requested`. The owner can also send a PR back with a GitHub review that requests changes. Every comment in it is blocking unless they say it's optional.

**A PR is ready for the owner** when CI is green and it has every approval that applies. The builder turns on auto-merge right after opening the PR (`gh pr merge <N> --auto --squash`), so the owner's approval merges it. Agents never approve or merge a PR.

## Platform changes

`.github/` and `.claude/` belong to the **platform engineer**, who runs on the owner's machine with the owner's credentials. No other agent changes them: the automation stops any agent's work on a PR that touches them. When an issue needs such a change, the architect's plan marks the platform part, the developer does everything else, pushes the branch, posts the platform part as a patch in a `**[Developer] Needs platform:**` comment, and sets `platform: to do` without opening a PR.

**In agent-team itself,** a change to a public workflow or to an entry point template (`templates/.github/workflows/`) always ends this way. The developer pushes the template, and the patch changes the public workflow and the entry points that must equal their templates. The owner applies it with `/platform`.

## Limits and recovery

The numbers are in agent-team's `catalog/limits.yml`, and the automation enforces them:
- **Open agent PRs:** the developer starts no new issue while the limit is reached.
- **WIP:** the developer's work (its `to do` and `working` issues plus open agent PRs) and each planning stage have caps. Only backlog issues wait for room; handoffs, `P0`, `P1` and platform work always go in.
- **Unfinished runs:** a run that ends with its issue still in `working` sends it back to `to do`. If the run counts as unfinished, the pipeline runs again at once, and after the limit the automation asks the owner instead. A run that doesn't count, such as a cancelled one, waits for the next pipeline run. A run that dies before it can send the issue back, such as when its runner is lost, is caught by the next sweep once no run that could hold the issue is still going, and counts the same way. Push your work as you go, so the next run continues from it.
- **Failed PR runs** (reviews, feedback, conflict fixes) are re-run by the sweep, up to the limit.
- **Conflicts:** the automation starts a conflict fix for each agent PR that conflicts with the default branch, at most once per version of it.

## Writing style

Agents and the owner read everything, so each extra word costs time.
- **Lead with the outcome,** or with what the reader must do.
- **Write only what the next reader needs to act.** Link an earlier comment instead of restating it.
- **Approvals:** the header, one line on what you checked, then any items.
- **Review items:** the problem, its effect and the fix, in 3 sentences or fewer.
- **Replies to reviews:** one line per item: fixed, skipped (why) or disagreed (why).
- **PR descriptions:** a summary of 5 bullets or fewer, then decisions, departures from the plan and anything unverified.
- **Specs and plans:** cover every required section, writing "none" where nothing applies.
- **Never cut** a decision, a risk, an unverified claim or an acceptance case to save words.

### Writing for the owner

The owner should understand a comment, and decide, from its first lines alone. The `**[Role] <Kind>:**` header stays the very first thing in a comment: without it, the automation can take the comment for the owner's answer. Right after the header, and before any technical detail, comes a summary in plain language:
1. **In short:** one or two sentences on what is wrong or proposed, and what it means for the owner.
2. **What happens:** the behavior the owner would see, as a few short steps or a before-and-after. Name behavior, not functions, files or labels.
3. **How much it matters:** who or what it affects, how often, and whether it fails safe.
4. **The decision,** if there is one: each option in one line with its trade-off in plain words, your recommendation first, and the exact reply that takes it ("Reply `A`"). When you ask for sign-off on a gated stage, the reply is "approved" on the first line with the answer below it ("Reply `approved`, then `A` on the next line"): `A` alone doesn't sign off.

**Which parts to write** (any other comment, such as a review, needs none):
- **`Needs human`:** all four. With several decisions, write parts 1 to 3 once, then number the decisions. The 3-line limits in "Asking the owner" and "Owner sign-off: gates" cover only part 4.
- **Designs, tech plans, specs you write, and PR descriptions:** only **In short**, at the top. It doesn't count toward a PR description's 5 bullets.
- **Triage comments:** only **In short**, in one line under the header. The rest keeps the format your role's instructions give. A spec kept as written gets no summary in its body: the triage comment has it.

**Offer `approved` as a reply only when you ask for sign-off of a design or plan you already posted,** as "Owner sign-off: gates" describes. On a gated stage, a reply whose first line is "approved" signs the stage off whatever you asked, so after an earlier question it would move the issue on with no design or plan.

Technical detail (files, functions, labels, tables, code) comes after the summary, for the agents who build it. Don't drop it to keep a comment short. Define any term the owner may not know the first time you use it.

## Who decides

| Topic | Decides | Can veto |
|---|---|---|
| What to build, priority, scope | PM | owner |
| New UI | owner, through the design gate | |
| Other UX and visual design | designer | owner |
| Code structure, tech choices, security | architect, unless the repo reserves them for the owner | owner |
| Whether quality is good enough to ship | QA | owner |

Disagreements get one round of discussion on the issue. After that, the agent that still disagrees asks the owner, with both positions and its recommendation.

## Conventions

- Branches: `claude/<issue number>-<short slug>`.
- Commits: imperative mood, one logical change each.
- PR description: `Closes #N`, a summary, and the acceptance cases covered.
