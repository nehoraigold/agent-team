# Agent team contract

**Status:** contract version `1`, not released yet. agent-team runs its own team (#6), and `scaredy-cat-backend` is onboarding. This document settles what the agent team provides, what a repo that uses it (a *calling repo*) must provide, and how the two talk to each other.

Each design decision is marked **Decision:** where it applies, and collected with how to reverse it in [Decisions](#13-decisions).

## 1. Principles

1. **SOLID, DRY and interface-first, everywhere.** This applies to the team's own YAML, scripts and config as much as to app code. Every workflow, script and file has one reason to change. The interfaces (§5) are written before the implementations, and both sides depend only on them.
2. **One boundary rule.** agent-team owns *how the team works*. The calling repo owns *what the team works on* (§3).
3. **Guardrails only tighten.** A calling repo can make the team stricter, never looser (§7).
4. **Open for extension, closed for modification.** In v1, roles and stages are defined here and a repo can only switch optional stages, and the security review, on or off. The config schema reserves room for a repo's own roles and stages, so adding them later is a minor release, not a breaking change (§5.4).
5. **Extract only what the backend needs.** A setting exists only because a repo really needs a different value. Everything else stays fixed here until a repo needs it.
6. **Trusted sources only.** Agents read their instructions from agent-team at the pinned commit, and from the calling repo's default branch. They never read them from a branch under review.

## 2. Terms

| Term | Meaning |
|---|---|
| **agent-team** | This repo: the engine, the role and stage catalog, the protocol and the guardrails |
| **Calling repo** | A repo whose issues and PRs the team works on, such as `scaredy-cat` or `scaredy-cat-backend` |
| **Entry point** | A workflow in the calling repo that declares triggers and calls one public workflow |
| **Public workflow** | A reusable workflow in agent-team that calling repos may call. Its inputs, secrets and outputs are a versioned interface. |
| **Internal workflow** | A reusable workflow that only agent-team's own workflows call (file name starts with `_`). It may change in any release. |
| **Catalog** | Data files in agent-team that define roles and stages |
| **Protocol** | What the team leaves behind in GitHub: labels, comment prefixes, handoffs, escalations. Tools on both sides read it. |
| **Pin** | The full commit ID of agent-team that an entry point calls, with its tag in a comment. agent-team is a SHA-256 repository, so the ID has 64 characters, not the 40 of a SHA-1 one. |

## 3. Who owns what

**The rule:**
- If the change would happen because the repo switched stacks (Flutter → TypeScript), the repo owns it.
- If it would happen because we changed how agents hand off work, agent-team owns it.
- If both, split it: agent-team defines an interface and the repo implements it.

| Concern | agent-team | Calling repo |
|---|---|---|
| Stages, their order, handoff rules | ✅ catalog | switches optional stages, and the security review, on or off |
| Roles: responsibilities, models, turns, timeouts | ✅ catalog and base role files | role add-ons: stack, commands, domain rules |
| Labels and their meaning | ✅ derived from the catalog | — |
| Guardrails: actor checks, protected paths, trusted loading, never merge | ✅ fixed | may only tighten them |
| What always needs a human | ✅ | adds its own approval gates |
| Toolchain setup, the tools agents may run | defines the **Setup** interface | ✅ implements it |
| Triggers and schedules | defines which entry points exist | ✅ declares the events and cron times |
| CI, builds, deploys (`ci.yml`, `ios-build.yml`) | only the name of the check reviewers wait for | ✅ |
| Product, design, architecture and testing docs | lists the docs a repo must have | ✅ writes them |
| The team rules (`WORKFLOW.md`) | ✅ generic rules | `CLAUDE.md` for repo rules |
| The Claude token | defines the secret's name | ✅ provides it (see §5.7) |
| Local skills (`/owner-inbox`, `/open-issue`, …) | ✅ the owner's shared skills (§10) | ✅ skills only it needs, such as `/design` |

## 4. Architecture

```
calling repo                                   agent-team @ <pinned sha>
─────────────────────────                      ──────────────────────────────────────────
.github/workflows/agent-*.yml  ── uses: ──▶    .github/workflows/<public>.yml
  (entry points: triggers only)                    │
                                                   ├─▶ _team.yml   resolve pin, load + validate config
.github/agent-team/                                ├─▶ _agent.yml  run one agent (gates, claim, guardrails)
  config.yml      ◀── read from default branch ──  │
  setup/action.yml ◀── Setup interface ──────────  │
  roles/<role>.md  ◀── role add-ons ─────────────  │
CLAUDE.md, docs/   ◀── repo rules ───────────────  catalog/ roles.yml, stages.yml
                                                   roles/<role>.md   base role files
                                                   WORKFLOW.md       generic team rules
                                                   schema/config.v1.json
```

**Layers, in order of dependency:**
1. **Entry points** (calling repo): only triggers, permissions and the secret. No logic.
2. **Public workflows** (agent-team): one per concern. Each turns an event into stages or roles to run.
3. **Engine** (agent-team, internal): `_team.yml` loads the team, and `_agent.yml` runs one agent safely.
4. **Catalog and protocol** (agent-team): data, not code. Adding a stage is a catalog entry, not a workflow change.
5. **Extension points** (calling repo): config, Setup, role add-ons. The engine depends only on their interfaces.

**Why every repo-owned file lives in `.github/agent-team/`:** one folder is the repo's whole implementation of the contract, and it sits under `.github/`, which the protected-path checks already cover. An agent can't change its own config, setup or role add-ons.

### 4.1 Layout of agent-team

```
.github/workflows/
  pipeline.yml  review.yml  routine.yml  resume.yml        # public: calling repos call these
  on-merge.yml  fix-conflicts.yml  issue-closed.yml
  _team.yml     # internal: finds the pinned commit, plans the run (engine plan)
  _agent.yml    # internal: the only place that runs Claude; claims, checks, finishes
  _engine.yml   # internal: runs one engine command; inherits its caller's permissions
  ci.yml        # agent-team's own CI: checks, actionlint, the pin probe
actions/prepare-engine/       # installs the pinned Node and the engine's dependencies
bin/                          # set-status (agents and engine), enable-auto-merge (agents), sync-labels, engine (workflows only), owner-inbox, release and replay-reviews (the owner, locally)
src/                          # the logic, in TypeScript, behind interfaces
test/                         # hermetic tests, golden files, fixtures, a fake gh and a fake GitHub
catalog/                      # roles, stages, transitions, comments, labels, limits, trust, tools
roles/<role>.md               # base roles
schema/config.v1.json
WORKFLOW.md  CONTRACT.md  CHANGELOG.md
templates/.github/            # entry points, config and a Setup stub to start a calling repo
```

**Logic lives in TypeScript, not in YAML or shell.** A workflow step only calls a `bin/` command. That keeps the workflows thin, and puts every decision where a test can reach it (§12).

### 4.2 Loading agent-team at the pinned commit

A reusable workflow checks out the *calling* repo, and an expression can't go in `uses:`. So the engine finds its own commit from the `job_workflow_sha` claim of the job's OIDC token. The token is already granted through `id-token: write`. `_team.yml` resolves the commit once per run and passes it on, and each job checks out agent-team at that commit into `.agent-team/` before using `./.agent-team/actions/...`.

**Decision:** `job_workflow_sha` it is, with `job_workflow_ref` giving the repository. agent-team's CI calls `_team.yml` as a nested reusable workflow on every change and checks that the commit it resolves is the one the run checked out. What no CI here can show is a call from *another* repo, so the first backend run is the real confirmation. If it fails, the fallback is a `team_ref` input that every entry point passes, which repeats the SHA in each file.

**Consequence for guardrails:** a calling repo's branch can't change agent-team's files at a pinned commit. So a guardrail check may live in an agent-team script or action, not only inline in a workflow. That lets checks be DRY without making them easier to tamper with. Checks never live in the calling repo's files.

## 5. Interfaces

### 5.1 Entry points (calling repo)

Each entry point is one file that maps one set of triggers to one public workflow. The file names are part of the contract, because the engine dispatches some of them by name.

| File (fixed name) | Triggers | Calls | Repo chooses |
|---|---|---|---|
| `agent-pipeline.yml` | `issues: opened, labeled`, `pull_request: labeled`, `pull_request_review: submitted`, `schedule`, `workflow_dispatch` | `pipeline.yml` | safety-net cron time |
| `agent-review.yml` | `pull_request: opened, synchronize, reopened, ready_for_review` | `review.yml` | — |
| `agent-schedule.yml` | `schedule`, `workflow_dispatch` (role, task) | `routine.yml` | which routines run and when |
| `agent-resume.yml` | `issue_comment: created` | `resume.yml` | — |
| `agent-on-merge.yml` | `pull_request: closed` | `on-merge.yml` | — |
| `agent-fix-conflicts.yml` | `workflow_dispatch` (pr), with `run-name: "Agent fix conflicts: PR #<pr>"` | `fix-conflicts.yml` | — |
| `agent-issue-closed.yml` | `issues: closed` | `issue-closed.yml` | — |

Each entry point grants exactly the permissions the public workflow's interface lists, and passes `CLAUDE_CODE_OAUTH_TOKEN` by name (never `secrets: inherit`). `templates/.github/workflows/` has every entry point, and the contract tests hold each one to its public workflow. Starting a new repo means copying them, and after that only the pin and the cron times change. The engine reads the PR number of a conflict fix from `agent-fix-conflicts.yml`'s `run-name`, so that line is part of the contract.

> A PR that bumps the pin changes entry points. Agents never build on a PR that changes a protected path, such as `.github/`, and review it only if the owner opened it with `area: platform` (§7). The owner opens and reviews pin bumps, with the changelog in the PR body (§9).

### 5.2 Public workflows (agent-team)

Each public workflow takes the event from the GitHub context, so it has few inputs. Its interface is its `workflow_call` block. An `inputs`, `secrets` or `outputs` change that isn't additive is a breaking change.

| Workflow | Inputs | Needs the token | Permissions to grant |
|---|---|---|---|
| `pipeline.yml`, `review.yml`, `fix-conflicts.yml` | — (`fix-conflicts.yml`: `pr`) | yes | the **agent permissions**: `contents: read`, `issues: write`, `pull-requests: write`, `id-token: write`, `actions: write` |
| `routine.yml` | `role` (a catalog role with a routine), `task` (optional) | yes | the agent permissions |
| `resume.yml` | — | no | the agent permissions (it moves issues, clears PR questions, starts a PR's builder or re-runs its reviewers, whoever asked, and starts the pipeline) |
| `on-merge.yml` | — | no | `contents: read`, `pull-requests: read`, `id-token: write`, `actions: write` |
| `issue-closed.yml` | — | no | `contents: read`, `issues: write`, `pull-requests: read`, `id-token: write`, `actions: write` |

Every workflow needs `id-token: write`, because `_team.yml` finds the pinned commit from the job's OIDC token (§4.2). Every workflow that runs an agent needs the same set, because `_agent.yml`'s jobs declare one set of permissions and a caller can't grant less than a called job asks for.

**The list is generated, not maintained.** `test/golden/interfaces.txt` lists each public workflow's inputs, secrets and permissions, computed from the workflow files, and each entry point's triggers. A change to any of them shows up in the PR as a diff of that file.

**Decision:** one entry point per concern. It matches single responsibility, keeps each run's purpose clear in the Actions tab, and lets each file grant only what its workflow needs.

### 5.3 Team config: `.github/agent-team/config.yml`

It's read from the calling repo's **default branch**, validated against `schema/config.v1.json` by `_team.yml`, and the run fails with a clear message if it's invalid. If the default branch has no config, the repo isn't set up yet: the plan is empty and every later job skips. v1 has only the settings the backend needs to differ:

```yaml
version: 1                       # contract version; the engine refuses one it doesn't support

stages:
  design: false                  # optional catalog stages, on or off. Required stages can't be listed.

reviews:
  security-engineer: true        # optional: false switches the security review off. No other review can be listed.

limits:
  weekly-tech-debt: 3            # optional, 0 to 10: issues the architect's weekly sweep may file, not counting upgrades

gates:
  tech-plan: when-flagged        # off | when-flagged | always (§8)

intake:
  authors: owner                 # owner | anyone: whose issues the team may take (anyone = the PM triages them as untrusted data)

ci:
  workflow: ci.yml               # the check reviewers and the status report wait for

tools:                           # added to every role's base tools; must match the catalog's allowed patterns
  - "Bash(npm ci)"
  - "Bash(npm run check)"
  - "Bash(npm test:*)"

protected-paths:                 # optional: paths agents never change, on top of .github/ and .claude/
  - "db/migrations/"             # from the repo's root, with no leading / or ./
```

If the developer should add dependencies or regenerate the lockfile, `tools` must include the command that does it, such as `Bash(npm install:*)`, because `npm ci` does neither. That command can run package code: `ignore-scripts=true` in `.npmrc` is only a default, which a flag overrides.

`design: true` needs `design.paths`, the paths whose changes call the designer to review, because the UI layout is the repo's own:

```yaml
stages:
  design: true
design:
  paths: ["lib/ui/", "lib/screens/", "lib/components/", "test/**/goldens/"]
```

**Path patterns,** in both `design.paths` and `protected-paths`, match the start of a path from the repo's root, so `lib/ui/` covers everything under it:

| In a pattern | Matches |
|---|---|
| `*` | Any characters within one folder's or file's name |
| `**/` at the start or after a `/` | Any number of folders, including none: `**/*.sql` matches `schema.sql` and `db/schema.sql` |
| Any other `**`, such as in `docs/**` | Any characters, across folders |

### 5.4 Catalog (agent-team): roles and stages

Roles and stages are data. Each public workflow builds its jobs from the catalog plus the config, so adding a stage changes no workflow. The files themselves are the reference, each commented at the top:

| File | Defines |
|---|---|
| [`catalog/roles.yml`](catalog/roles.yml) | Each role: its `handle` (the short name in labels), its `header` (the name in comment prefixes), its `title` in label descriptions, model, turns, timeout, whether it reviews PRs, even ones with `review: skip` (`unskippable`), and its routine |
| [`catalog/stages.yml`](catalog/stages.yml) | The pipeline in order: each stage's role, what it's `doing` (for label descriptions), its possible `next` stages, whether it's `optional`, its `gate` (`always`, or `config` for the calling repo to decide), and what the pipeline diagram says on the `arrows` to its next stages |
| [`catalog/transitions.yml`](catalog/transitions.yml) | Every status change allowed, and who may make it (§5.8) |
| [`catalog/comments.yml`](catalog/comments.yml) | Every kind of comment header, who posts it and what for. Each agent's `team.yml` lists its own |
| [`catalog/labels.yml`](catalog/labels.yml) | Each label group's colors and description templates |

**Rules the tests enforce on the catalog:** every handle and every header is unique, no role owns two stages, every `next` names a later stage that exists, and every transition pattern and actor is valid.

A role is active when a stage that uses it is on, or when no stage uses it, as for the security engineer. That role only reviews PRs and runs its routine, so it has no statuses. `reviews: { security-engineer: false }` removes its review and its approval label, not its routine, whose switch is its cron line. A switched-off stage takes its role's reviews and labels with it, so the backend has no designer, no `designer: *` statuses and no `review: designer approved`.

**Room to grow:** the schema reserves a `roles:` key, and `stages:` accepts only the catalog's optional stages, so custom roles and stages are rejected today. Supporting them later adds a new kind of entry and changes no existing one.

### 5.5 Setup interface: `.github/agent-team/setup/action.yml`

It's a composite action that the calling repo implements. The engine runs it before any role whose catalog entry has `setup: true`.

- **Inputs:** none. **Secrets:** none, so it can't leak one.
- **Must:** install the toolchain at the repo's pinned version, plus the dependencies, so that the commands in `config.tools` work.
- **Must not:** start services, reach production, or need network access beyond package registries.
- **Absent:** allowed. Roles run without setup.

It runs from the checked-out branch, like today's `setup-flutter`, so it gets no secrets and runs before the agent starts.

### 5.6 Role add-ons: `.github/agent-team/roles/<role>.md`

They're optional, one per role, read from the default branch. The engine gives the agent, in this order: the base role (agent-team, pinned), the add-on, the generic `WORKFLOW.md` (agent-team, pinned), `team.yml` (generated for the run from the catalog and the repo's config: the role's comment header and kinds, its stage and how that stage is gated here, the repo's PR reviewers, and every status move it may make, from the same code as the golden transition files), and the repo's `CLAUDE.md`. Where they disagree, the start of `WORKFLOW.md` says which one wins, and the prompt points there: **an add-on or `CLAUDE.md` never wins over the base role, `WORKFLOW.md` or `team.yml`**. That way an add-on can add rules but can't remove guardrails.

An add-on holds what only the repo knows: commands, stack, layers, domain rules. A role isn't active in a repo just because it has an add-on there.

### 5.7 Secrets

| Secret | Provided by | Used by |
|---|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | calling repo (see the decision) | only the agent step in `_agent.yml` |

The interface declares it `required: false`. A run that needs it and lacks it fails at once with a message naming the secret.

**Decision: each calling repo stores the secret once.** The owner wanted the token to default to agent-team's own unless a calling repo provides one. **GitHub doesn't allow that:** a reusable workflow never gets secrets from its own repo, only the ones its caller passes, and repos under a personal account share none. The onboarding step (§11) sets it with `gh secret set`, and a rotation is one command per repo. The alternative is to move the repos into a GitHub organization and share an org-level secret, which is closest to a single default but a bigger change than this project.

### 5.8 Protocol

The protocol is what the team leaves in GitHub, and what tools on either side may rely on. It's versioned with the contract.

#### Labels

Every label belongs to one group and reads as plain English: `<group>: <value>`, with a colon and a space. **What the issue is** (type, priority, area) is separate from **where it is now** (status). Each group has its own color family, except that each type has its own color, so the list is easy to scan and an issue's type shows at a glance.

| Group | Labels | On | How many | Set by |
|---|---|---|---|---|
| **Status** | `<role>: <state>`, plus `on hold` and `in review` | issues | **exactly one** while open | the engine and agents, only through `set-status` |
| **Type** | `type: feature`, `type: bug`, `type: tech debt`, `type: ux`, `type: docs`, `type: idea` | issues | exactly one | whoever files it; the PM at triage |
| **Priority** | `P0`, `P1`, `P2`, `P3` (kept short, with no group) | issues | exactly one after triage | the PM |
| **Area** | `area: platform` | issues, PRs | zero or one | the PM or architect; the platform engineer on its PRs |
| **Gate** | `gate: <stage> signed off`, `gate: <stage> signed off with changes` | issues | zero or more | the owner or `resume.yml` |
| **Review** | `review: <role> approved`, `review: changes requested`, `review: asking owner`, `review: skip` | PRs | zero or more | reviewers, for display and to start the builder (the review check reads verdicts, §6.2); the builder and the engine (`review: asking owner`); the owner (`review: skip`, which counts only from the owner) |

**Status** reads `<role>: <state>`: the role that holds the issue, by its catalog `handle`, and what that role is doing. Each stage belongs to one role, and no role owns two, so a status never has two meanings. Two statuses name no role: `on hold` and `in review`. What each state means, and who may set it, is the agent protocol in `WORKFLOW.md` ("Where an issue is"); every allowed move is catalog data (below).

Gate labels name what the owner approved, not who asked: `gate: design signed off` means the design is approved.

Each label's description says what the agent is doing, so hovering over `architect: working` says "The architect is writing the tech plan". The labels job generates exactly the status labels the repo's active roles need, so the backend has no `designer: *` labels. It leaves labels outside these groups alone, such as GitHub's defaults: deleting those is the owner's choice.

Labels with spaces need quotes in GitHub search, for example `label:"developer: working"`. The label picker doesn't care.

#### Changing status: `set-status`

Agents and the engine change status **only** through one agent-team command, `.agent-team/bin/set-status <issue> "<status>" [--reason "<why>"]`. Agents get it as an allowed tool. Who is acting comes from the `AGENT_TEAM_ACTOR` environment variable (default `agent`), which the engine sets for its own steps. It isn't a flag, so an agent's allowed command can't claim to be the engine.

- **One place for the rules:** the allowed transitions are catalog data (below), so the script checks each change against them. An agent can't skip a stage, and an issue never ends up with two statuses or none.
- **Role-scoped:** in an agent's run, `_agent.yml` sets `AGENT_TEAM_ROLE` for the agent step, and `set-status` refuses an agent's move that doesn't start from that role's own status or from no status. It's the same rule that decides which moves the agent's `team.yml` lists.
- **Atomic:** it replaces the old status with the new one in a single request, so the status is never missing between two edits.
- **Some moves have requirements:** a rule can require a reason, an open dependency or both (`requires`, below). `set-status` refuses such a move without `--reason`, or when no `Depends on:` line in the issue's body names an open issue or PR. It posts the reason as `**[<Role>] Waiting:** <why>` before it changes the label, so the reason is on record even if the change fails. It refuses a `--reason` on a move that requires none.
- **Gates stay inline:** a status change toward a stage after a gate still needs the gate label. The engine's inline check refuses to start that stage without it, as it does for designs now.
- **Not a security boundary:** agents also have `gh`, so one could edit labels directly. `set-status` keeps honest work correct. The guardrails in §7 stop dishonest work.

A sweep in `pipeline.yml` reports any open issue whose status labels break "exactly one" and fixes what it safely can: an issue with none gets `in review` if a PR closes it, or else `pm: to do` if the intake allows its author. Two or more are reported, never guessed at. An issue that still waits for triage or planning goes to `in review` once the owner or an agent has a PR open for it, such as one from `/platform`, and no stage claims it meanwhile. For an issue that waits for the developer, only an `area: platform` PR counts, because the developer's own is expected there. An issue left `in review` after its PR closed without merging goes to `pm: asking owner`, with a question about what to do next, unless another open PR is for it or the PR that closed last was merged. `on-merge.yml` runs the pipeline when one of the repo's own PRs closes, so this happens at once. A fork's PR gets no write access, so its issue waits for the next sweep. A closed issue loses its status, and the pipeline runs if another issue waited only for it (`issue-closed.yml`).

#### How an issue moves

`WORKFLOW.md` ("The pipeline") describes the stages an issue goes through, and the golden files below list every move the rules allow.

#### Transitions as data

[`catalog/transitions.yml`](catalog/transitions.yml) lists every allowed change as a `from`, a `to`, who may make it (`by`) and, for some, what `set-status` checks first (`requires`: `reason`, `open dependency`). Each also names the diagrams in `WORKFLOW.md` that show the move (`draw`) and what its arrow says there (`text`), or why none does (`undrawn`). Where several rules allow a move, the one that requires least applies. Patterns use `‹r›` for the current status's role, `‹next›` for a role whose stage may come next, and `‹any›` for any active role. For example:

```yaml
- { from: "‹r›: working", to: "‹next›: to do", by: [agent], draw: [stage], text: "handoff" }
- {
    from: "‹r›: working",
    to: "‹r›: backlog",
    by: [agent],
    requires: [reason, open dependency],
    draw: [stage],
    text: "waits on another issue",
  }
- { from: "platform: to do", to: "platform: working", by: [platform], undrawn: "every role's move" }
```

**The readable, complete list.** `test/golden/transitions.<repo>.txt` spells out every move the rules allow, one per line, for a repo like the app, one like the backend, and a minimal one. For example: `architect: working → qa: to do  (agent)`. The tests compare the rules against it, so any rule change shows up in the PR as a diff of plain-English moves. `test/golden/labels.<repo>.txt` does the same for every label, with its color and description.

Each stage in `stages.yml` lists its possible `next` stages, for example triage → design, tech plan or develop. A switched-off stage is removed from every `next`, so the backend's triage can't send anything to the designer.

#### Other protocol

- **Comment prefixes:** `**[<Role>] <Kind>:**`, such as `**[Architect] Needs human:**`. `<Role>` is the role's `header` from the catalog (`QA`, not `qa`), or `Automation` for the engine. The kinds, who posts each and what for, are data in [`catalog/comments.yml`](catalog/comments.yml). Each agent's generated `team.yml` lists its own, and a test holds every doc and the engine to the list. On a PR, the engine also reads who posted `Needs human`, to know whether the builder or a reviewer waits for the owner's answer.
- **Issue body lines:** `Depends on: #N`.

Priority lives only in the `P0`–`P3` label. How triage reads a priority line and keeps a spec as written is the PM's role (`roles/product-manager.md`).

**Decision:** one `<role>: <state>` label: an issue has exactly one, and a change is one swap. Two labels (`role: <x>` plus `state: <y>`) would need only about 11 labels instead of about 30, but would have to be kept in step with each other.

## 6. How a run works, and the calling repos

### 6.1 agent-team: the public and internal workflows

The real files are the reference: [`pipeline.yml`](.github/workflows/pipeline.yml), [`_team.yml`](.github/workflows/_team.yml), [`_agent.yml`](.github/workflows/_agent.yml) and [`_engine.yml`](.github/workflows/_engine.yml).

Inside agent-team, `uses: ./.github/...` resolves against agent-team at the same commit, so the internal workflows are always the ones that shipped with the public one. Every check in them runs from `.agent-team/` at the pinned commit. After the agent, `_agent.yml` deletes `.agent-team/` and checks it out again before any check, because the agent could have changed those files while it worked. If the deletion fails, no check runs.

### 6.2 What a run does

1. **`_team.yml`** reads `job_workflow_ref` and `job_workflow_sha` from the job's OIDC token, checks out agent-team at that commit, and runs `engine plan`, which reads the event, the catalog and the repo's config and decides what to run.
2. **`_agent.yml` / prepare** computes the role's settings (`engine agent-settings`), then either claims an issue (`engine claim <stage>`: the event's issue or the queue's next, checking the intake, dependencies, the WIP and PR limits and earlier gates) or clears the reviewer's earlier approval (`engine start-review`).
3. **`_agent.yml` / run** requires the token, stops a role that may not touch the PR's paths (`engine check-paths`), gathers the trusted instructions (`engine instructions`), runs the Setup action, then the agent.
4. **After the agent**, `engine summarize-run` records the run in the job's summary, failed ones too: role, model, pin, outcome, turns, cost and denied tool calls. The summary can be public, so it shows at most a denied command's first two words, and it never fails the job. `engine finish` sends an unfinished issue back and retries or asks the owner, or after a finished run starts the pipeline if the stage has another ready issue, and `engine check-verdict` fails a reviewer's job unless its verdict is `approved`. A run whose agent never started isn't counted or retried at once.

**The review check.** Every agent can add any label, so the required check ignores labels. It trusts each reviewer job's result, which only that reviewer's own structured output (`claude --json-schema`) decides:

```mermaid
flowchart TD
  C[New commit on a PR] --> J[Each reviewer's job, in parallel]
  J --> A[Agent reviews, comments and labels.<br/>Labels show the verdict and start the developer.]
  A --> V[Agent ends with its verdict as structured output]
  V --> T{check-verdict:<br/>verdict is approved?}
  T -- yes --> P[Job passes]
  T -- "no, or none" --> F[Job fails]
  P --> G{require-reviews:<br/>every reviewer job passed,<br/>or the PR needs none?}
  F --> G
  G -- yes --> OK[Check passes. The owner reviews.]
  G -- no --> RED[Check fails]
```

### 6.3 The calling repos

Every calling repo copies the entry points in `templates/.github/workflows/` as they are, with its own pin and cron times, and implements config, Setup and add-ons in `.github/agent-team/`. agent-team's own `.github/agent-team/` is a complete, tested example. The two calling repos differ only there:
- **`scaredy-cat-backend`** (onboarding in its PR #28): no design stage, `tech-plan: when-flagged` (§8), and only the owner's issues. Its add-ons keep every architecture, infrastructure and API decision with the owner, and keep the developer away from the data pipeline and movie data.
- **`scaredy-cat`** (the app, after its label migration, §11): design on, with `design.paths` for its UI folders, `tech-plan: off` because the design gate is its owner checkpoint, issues from anyone, and Flutter's tools. Its `ios-build.yml`, `ci.yml` and its own skills stay in the app.

## 7. Guardrails

**Fixed in agent-team, the same for every repo:**
- Owner-or-bot actor checks on every job that uses the token, plus the owner's delegate rule for answers to a `Needs human` question.
- Protected paths: no agent writes `.github/`, `.claude/` or a path in the repo's `protected-paths`. A builder never works on a PR that changes one, and reviewers review it only if the owner opened it with `area: platform`. Each agent's `team.yml` lists them.
- Trusted loading as in §5.6. Instructions never come from the branch under review.
- Agents never merge or approve, never push to `main`, and never force-push.
- Agents turn on auto-merge only with `bin/enable-auto-merge <PR>`. It refuses unless the base branch's rulesets require an approval and the check `review / require-reviews / run`.
- Only the owner's approval merges a PR: `.github/CODEOWNERS` names the owner, and the ruleset requires a code owner's review.
- The review check trusts each reviewer's structured verdict from its own job, and `review: skip` only from the owner. It never trusts labels an agent can add (§6.2). On an agent's PR, `review: skip` doesn't skip the security engineer. That review is defense in depth, not a boundary: a model that reads what an agent wrote can be misled by it.
- Untrusted text never reaches `run:` through `${{ }}`. The secret reaches only the agent step.
- Least-privilege `permissions:` per job. Upper limits on turns and timeouts: each agent stops at its own limit, always before its job's, so that a timeout counts as an unfinished run.

**Where checks live:** inline in an agent-team workflow, or in an agent-team script or action at the pinned commit (§4.2). Never in calling-repo files.

**What a calling repo can tighten:** `intake.authors: owner`, a shorter `tools` list, `gates.tech-plan: always`, stages switched off, more `protected-paths`. The schema allows only values that are equal to or stricter than the defaults, with three exceptions: `tools`, which must match the catalog's allowed patterns, and two that aren't guardrails: `reviews`, which can switch off the security review, and `limits`, which can raise how many issues a sweep files. A pattern that grants a shell (`Bash(*)`, `Bash(bash:*)`, `Bash(sh:*)`) or a network tool (`curl`, `wget`) is rejected.

**Decision:** the owner's delegate account lives in agent-team's [`catalog/trust.yml`](catalog/trust.yml), matched by user id. It's per owner, not per repo, at the cost of agent-team serving only this owner until it's a setting. `resume.yml` is the only place that reads it.

**Tools:** the schema accepts only `Bash(<fixed command>)` entries. It rejects shells and network tools in any form, bare interpreters (`Bash(node:*)`, `Bash(npx:*)`; `Bash(npx vitest:*)` is fine), and any character that could break the quoting of claude's `--allowedTools` (quotes, backslashes, `$`, backticks, commas, newlines).

**What the tool list protects, and what it doesn't.** The allowed tools keep an honest agent from running commands it has no reason to run. They don't contain a hostile or misled agent. An agent can write files and run the repo's own commands, so it can run any code: a test command runs tests it wrote, a commit runs a git hook it wrote, and `gh` reaches GitHub's whole API. The tool list is therefore not narrowed per subcommand. What contains an agent is in the list at the top of this section, within these limits:
- **Merging and pushing:** only a repo's ruleset enforces these rules. The owner's approval and the `require-reviews` check block a merge only where it requires a code owner's review and that check, and a push to `main` or a force-push is stopped only on branches where it blocks them. agent-team's own ruleset covers `main`, not other branches. `bin/enable-auto-merge` checks for an approval and that check, but not whose approval counts, and an agent could still merge with `gh` wherever the ruleset allows it.
- **Protected paths:** they are checked before an agent works on a PR, not when an agent pushes.
- **Tokens:** a job's `permissions:` limit its `github.token`, not the Claude GitHub App's token, which agents push with. Whether that token can write workflows is unconfirmed (#77).
- **Checks after the agent:** `.agent-team/` is deleted and checked out again once the agent ends, so the checks run from the pinned commit's files. If it can't be deleted, they don't run: a review counts as not approved, and a later sweep sends an issue back. This doesn't undo code the agent left running or other changes to the same machine. `require-reviews` runs in a separate job.

## 8. What needs a human

**Always (agent-team):** merging, releasing, moving pins, guardrail and platform changes, unclear requirements, disagreements between agents (after one round), and the review round limit.

**Per repo, as gates.** A gate is an owner checkpoint after a stage. The engine enforces it inline, so the issue can't move on without the owner:

| `gates.<stage>` | Effect |
|---|---|
| `off` | The stage hands off by itself. |
| `when-flagged` | The role decides. If its output includes an owner decision, it posts `Needs human` and sets `<role>: asking owner`, and the issue waits for `gate: <stage> signed off`. Otherwise it hands off. The engine can't tell a decision from a clarifying question, so **any** question the role asked the owner at that stage makes the issue need a sign-off before the next stage starts. |
| `always` | Every issue waits for `gate: <stage> signed off`, however small the change. |

How the owner signs off, and what each kind of reply does, is the agent protocol in `WORKFLOW.md` ("Owner sign-off: gates"). `resume.yml` turns a signing reply into the label.

**Decision, backend:** `tech-plan: when-flagged` matches its CLAUDE.md ("routine implementation details don't need a question"). With `always`, the owner approves every plan, even for a one-line fix. It's one line in the backend's config, so it can change any time.

## 9. Versioning and upgrades

- **Tags:** only the owner releases, with the local `/release-new-version` (#17): they decide when and which number. It opens a release PR that changes only documentation, and once the owner merges that, `bin/release publish` tags the merge commit and creates the release. A tag ruleset lets only the owner create, move or delete tags, and `bin/release` refuses to run without one. Releases are tagged `vMAJOR.MINOR.PATCH`. **Major** is a breaking change to an entry point, a public interface, the config schema, the Setup interface or the protocol. **Minor** adds without breaking. **Patch** changes nothing that a repo relies on.
- **Pins:** entry points pin the full SHA with the tag in a comment. Only the owner moves a pin, with the local `/update-agent-team` (#38), and reviews that PR (§7 says when agents review one). No bot opens pin PRs, so a repo that runs Dependabot or Renovate on its actions ignores `nehoraigold/agent-team`. Before the first release, a pin is a commit on `main`.
- **Contract version:** `config.yml` has `version:`. A major release that changes the schema ships `config.v2.json` and a migration note. The engine supports the current and previous version for one major release.
- **`CHANGELOG.md`:** each release lists what calling repos must change.

## 10. How changes travel, and the owner's skills

agent-team is a personal tool with one user, the owner. Changes travel in three flows:

1. **Changing agent-team** goes through the pipeline: PM, architect, QA, developer, review. Agents can't write `.github/`: it's a protected path, and the Claude GitHub App has no `workflows` permission. The public workflows have to live there, and the self-hosting test keeps agent-team's entry points equal to `templates/.github/workflows/`. So a change to either ends with a `**[Developer] Needs platform:**` patch, which the owner applies locally with `/platform`.
2. **Moving agent-team's own team** takes two steps, both the owner's: release a version (`/release-new-version`, #17), then adopt it (`/update-agent-team`, #38). Until then the team runs at its old pin, so a merged change to the engine, the catalog, the roles or `WORKFLOW.md` waits. What agent-team owns as a calling repo takes effect at the merge: its entry points, `.github/agent-team/`, `CLAUDE.md` and `docs/`.
3. **Moving a calling repo** works the same way: the owner runs `/update-agent-team` in that repo. No bot opens pin PRs.

Agents never release, tag or move a pin.

**The skills** run on the owner's machine, with the owner's credentials:

| Skill | Does | Runs in |
|---|---|---|
| `/platform` (#41) | The platform engineer's three jobs (below) | every repo with a team |
| `/update-agent-team` (#38) | Moves a repo's pin and makes the changes the new version requires | every repo with a team |
| `/owner-inbox` (#36) | Lists what waits on the owner | every repo with a team |
| `/open-issue` (#37) | Files the owner's idea as a spec | every repo with a team |
| `/release-new-version` (#17) | Releases a version | agent-team only |

**`/platform` has three jobs:** applying a `Needs platform` patch; any other change to a repo's protected paths: its own team under `.github/` or `.claude/` (config, role add-ons, the setup action, CI, Dependabot, CODEOWNERS) and its `protected-paths`; and fixing review feedback on a platform PR, which the developer never works on.

**How they ship (#39):** the skills for every repo will be one Claude Code plugin from agent-team, installed once at user scope on the owner's machine. Nothing is copied into a calling repo. Until the plugin exists, a skill that's built lives in agent-team's `.claude/skills/` and runs only there. Where a skill doesn't exist yet or can't run, the owner does its job by hand, under the same rules.

**The rule for every skill:** it reads protocol facts (labels, comment prefixes, allowed status moves) from agent-team at the repo's pin, and repo facts (such as its CI workflow) from the repo's config. It never hardcodes them, so a contract change can't silently break it. A calling repo keeps the skills only it needs, and they follow the same rule.

## 11. Onboarding a calling repo

1. Copy `templates/.github/` into the repo: the entry points, `config.yml` and a stub `setup/action.yml`. Replace each pin with a release's full commit SHA and tag.
2. Fill in the config, the setup action and the role add-ons. Make sure the docs the roles need exist (`CLAUDE.md`, `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md`).
3. `gh secret set CLAUDE_CODE_OAUTH_TOKEN`, and install the Claude GitHub App without `workflows` permission.
4. Protect the default branch before an agent opens a PR:
   - **Use two active rulesets on it, not one.** You can't approve your own PRs, `/platform` ones included, so you merge those by bypass. A bypass skips every rule in its ruleset, so the checks need a ruleset without one. Agents can't read classic branch protection, so with that they'd leave auto-merge off.
   - **The approval ruleset** requires a pull request with 1 approval and a code owner's review, and dismisses approvals when new commits are pushed. Its bypass list has only Repository admin, "for pull requests only". Name yourself the owner of `*` in `.github/CODEOWNERS`.
   - **The checks ruleset** has an empty bypass list. It blocks deletions and force-pushes, and requires the checks `review / require-reviews / run` (exactly that name, from GitHub Actions) and each of the repo's own CI checks. Create it only once the PR that adds these files has merged: the review check never arrives on that PR, so it couldn't merge.
   - **To merge past the agent reviewers,** such as on a pin PR, add `review: skip` and re-run all jobs of the PR's "Agent review" run, because adding a label starts nothing. The review check then passes, except that on an agent's PR the security engineer still has to approve (§7).
   - **If the run's `team` job fails,** such as on a broken pin, the review check never arrives and the label can't help. Fix the cause. If only merging that PR can fix it, take the review check out of the ruleset, merge, and put it back.
   - **In the repo's settings,** allow auto-merge and squash merging.
5. Run the pipeline by hand once (`gh workflow run agent-pipeline.yml`): its sweep creates the labels. Then file a test issue. An existing repo (the app) also needs a one-time label migration: each issue's old labels become one status label plus prefixed type, priority and area labels. That migration isn't built yet.
6. Update the repo's `CLAUDE.md`. For the backend, "no unattended agents" changes. agent-team itself went through these steps first (#6).

The PR that adds these files runs no agents. The team reads its config only from the default branch, so until that PR merges, its `team` job says the repo isn't set up yet and every later job skips.

## 12. agent-team's own engineering

### Testing without Claude

An agent's *judgment* can only be tested by running it, which spends tokens. Everything *around* the agent is deterministic, and that's where a broken guardrail or lost issue would come from. So the design keeps the two apart, and tests the deterministic part hermetically: no network, no GitHub, no Claude.

| Layer | What's tested | How |
|---|---|---|
| **Rules** (catalog) | Catalog invariants; every transition and label for each kind of repo | Unit tests on the real catalog files. Golden files list **every** (status, target, actor) combination: 3,510 for a repo like the backend and 4,960 for one like the app, all checked, plus invariants over the whole space (only an open dependency puts an issue in backlog; the engine moves work between roles only back to a gate the issue skipped, or to the PM after a PR closed unmerged; resume moves it on only for a sign-off; no dead ends). |
| **Engine** (`src/engine/`) | Claiming, gates, resuming, finishing, the WIP limits, sorting by dependencies, the status sweep, asking about closed PRs and failed conflict fixes, releasing stale `working` issues, review rounds, protected paths, conflicts, retries of failed runs, plans, settings, trusted instructions | Unit tests against `FakeGitHub`, one in-memory GitHub behind every interface, whose label changes land on a timeline, so the gate and round rules see what really happened |
| **Logic** (`src/`) | Status parsing, transition policy, label generation, config validation | Unit tests, with in-memory fakes |
| **Adapters** (`gh`, `git`) | The exact `gh api` and GraphQL calls and their parsing; reading files from `origin/<default>`, never the checkout | A fake `gh` function; a throwaway git repo whose checkout differs from `origin/main` |
| **Commands** (`bin/`) | What a workflow or agent really runs: arguments, outputs, exit codes | Every engine command through its `main`, with temporary event files; the real scripts end to end with a fake `gh` program first on `PATH` |
| **Workflows** | Guardrails: SHA pins, permissions, no persisted credentials, no event text in `run:`, timeouts, no `secrets: inherit`, the token only in the agent step, Claude run only by `_agent.yml`, agent-team checked out only at the pin, and deleted and checked out again after the agent, every `run:` step calling `bin/engine` except the one that finds the pin and the one that deletes the agent's copy, bot names matching `catalog/trust.yml` | Static tests on each YAML file, and `actionlint` with shellcheck in CI |
| **Contract** | Every call's inputs, secrets and permissions against the called workflow's interface; each template against its public workflow, granting exactly what it needs; the generated interface list | `test/contract.test.ts` and `test/golden/interfaces.txt` |
| **The pin** | `_team.yml` resolves the commit it was called at | A CI job that calls it and compares |

**The rule that makes this work:** a workflow step holds no logic. It calls a `bin/` command, so each decision a workflow makes has a unit test.

**Coverage:** 100% of lines, branches, functions and statements in `src/`, enforced in CI by `c8`, including code that runs in child processes. Interface-only files are checked to stay free of runtime code.

**What's left, and how it's covered:**
- **Agent judgment** (did the architect write a good plan?): the owner's review. For the two PR reviewers, `bin/replay-reviews` also runs past reviews again and scores them. It costs money, so the owner runs it by hand, before moving a pin that changes `roles/`, `WORKFLOW.md` or a model (`docs/TESTING.md`).
- **GitHub's real behavior** (that the API matches what the fake `gh` assumes): a sandbox calling repo, whose pipeline runs against a release candidate before it's tagged.

### The rest

- **CI:** `npm run check` (Prettier, TypeScript, and every test with coverage), `actionlint` on the workflows and templates, and the pin probe.
- **Changing a rule:** edit the catalog, run `npm run golden`, which also redraws `WORKFLOW.md`'s generated diagrams, and read the golden diff. It's the plain-English record of what changed.
- **Who changes it:** only the owner merges. agent-team runs its own team as a calling repo (#6): its entry points are the templates pinned to one of its own commits, and `.github/agent-team/` describes it. How changes reach that team is in §10.

## 13. Decisions

Each decision, what was chosen, and how to reverse it.

| # | Decision | Adopted | To reverse |
|---|---|---|---|
| 1 | The token's default (§5.7) | Each calling repo stores it | Move the repos into an organization and share an org secret |
| 2 | Finding the pin (§4.2) | `job_workflow_sha` from the OIDC token, probed in CI | Add a `team_ref` input to every public workflow and template |
| 3 | Entry point granularity (§5.2) | One file per concern. The `@claude` mention workflow was removed (#11): it ran Claude outside `_agent.yml` and almost never did work | Merge templates that share triggers. To bring mentions back, restore `mention.yml` and its template in a minor release; a test requires it to run Claude through `_agent.yml` |
| 4 | The owner's delegate account (§7) | `catalog/trust.yml` in agent-team | Move it to `config.yml` with a schema entry |
| 5 | Backend tech-plan gate (§8) | `when-flagged` | One line in the backend's config |
| 6 | Migration order | The backend first, then the app | — |
| 7 | Status shape (§5.8) | One `<role>: <state>` label | Reshape the catalog's label groups and transitions |
| 8 | agent-team's own team (§12) | A calling repo of itself, pinned to its own commit; a test keeps its entry points equal to the templates | Remove its entry points and `.github/agent-team/` |
| 9 | Where the review check reads verdicts (§6.2) | Each reviewer job's result, set by the reviewer's structured output. Labels stay the agents' display and triggers | Labels set only by a trusted step, with the builder started by dispatch |
| 10 | A decision that a signing reply doesn't answer (§8, #2) | It takes the role's recommendation, and the question says so | Change the wording in `WORKFLOW.md` |
| 11 | Specs and priority lines at triage (§5.8, #3) | In issues from the owner or an agent, a body that's already a spec is kept and a priority line sets the label; the line is removed from every issue | Change the wording in `roles/product-manager.md` |
| 12 | Who releases versions and moves pins (§9, §10, #40) | Only the owner, with local skills (§10). No bot opens pin PRs. | Reopen #9 (automatic releases) and #18 (pin PRs from a bot), and give the skills another way to ship |
| 13 | Which replies sign off a gated stage (§8, #30) | Only one whose first line is exactly "approved" (any case, at most a period). Lines after it are the changes. Replaced #49's rule, which read many forms of "starts by approving", for one the owner can't get wrong and the engine can't misread | Change `src/engine/reply.ts` and "Owner sign-off: gates" in `WORKFLOW.md` |
| 14 | Who watches the pipeline | No coordinator agent: it only reported, and its claims ("released stale work") weren't backed by any status move it could make. The owner's `/owner-inbox` (#36) shows what waits on them | Restore `roles/coordinator.md`, its catalog entry and its schedule line |
| 15 | How an agent gives an issue back (§5.8) | `‹r›: working → ‹r›: backlog` by an agent, only with a reason that `set-status` posts and an open issue or PR in `Depends on:`. The engine moves it to `to do` once that closes (#101). Any other unfinished run counts against the limit | Remove the rule from `catalog/transitions.yml` |
| 16 | Who may set `on hold` (§5.8) | The owner, or an agent from its own `working` status with a reason, when the owner said to wait. The status keeps its name: a rename to `owner: to do` was built and dropped, because the owner has no other state and the name needed special cases | Remove the agent rule from `catalog/transitions.yml` |
| 17 | Where comment headers are defined (§5.6, §5.8) | Every kind, who posts it and what for, is data in `catalog/comments.yml`, in one format, `**[<header>] <kind>:**`. Each agent gets its own kinds, its stage and its allowed status moves in a generated `team.yml`, which wins over add-ons like the base role and `WORKFLOW.md`, and a test holds the docs and the engine to the list | List the kinds in `WORKFLOW.md` and drop `team.yml` from `engine instructions` and `_agent.yml`'s prompt |
| 18 | Small changes at a gated stage | No `gate: <stage> minor` label: every gated stage waits for the owner's sign-off, however small the change. The engine never checked who added `minor`, so any agent could skip a gate with it | Restore the label in `catalog/labels.yml` and `gate-state.ts`, accepted only from the owner or only at design |
| 19 | Where a new issue starts (#101) | Always in `pm: to do`, the owner's included, so triage routes it. The owner could file straight into a later stage before, and never did | Give `owner` back a `none → ‹any›: to do` rule in `catalog/transitions.yml` |
| 20 | Which moves an agent may make (§5.8) | Only moves from its own role's statuses, or from no status: `set-status` checks the role `_agent.yml` passes in `AGENT_TEAM_ROLE`, not just the actor | Drop the check in `src/commands/set-status.ts` and the env line in `_agent.yml` |
| 21 | Which files agents never change (§5.3, §7) | `.github/`, `.claude/` and the repo's `protected-paths`, all handled by the platform engineer. agent-team lists its rules and their enforcement there | Remove `protected-paths` from the schema, in a major release |
| 22 | Whether to narrow the base tools per subcommand (§7) | No: agents can run any code through files they write and the repo's own commands, so narrowing `gh` and `git` would stall runs without containing anyone. §7 says what does contain an agent | List `gh` and `git` subcommands in `catalog/tools.yml` |
| 23 | Where the checks after an agent run (§7, #80) | In the same job, from a copy of agent-team made after the agent ended. A job of its own would also rule out code the agent left running, but adds a machine start to every run, and a reviewer that misbehaves could just say it approves | Move the steps after the agent in `_agent.yml` to their own job |
| 24 | How agents turn on auto-merge (§7, #20) | Only with `bin/enable-auto-merge`, which refuses where the base branch doesn't require an approval and the review check. Agent PRs had merged seconds after opening, before CI or any review. Denying `gh pr merge` as well was declined (#27): only the ruleset can really stop a merge | Remove the command and its line in `catalog/tools.yml`, and put `gh pr merge --auto --squash` back in the roles and `WORKFLOW.md` |
| 25 | What `**/` matches in path patterns (§5.3, #79) | Any number of folders, including none, as in most glob tools. The old rule needed at least one, which left a file at the repo's root unprotected without saying so | Change `matchesPattern` in `src/engine/paths.ts` |
| 26 | What happens to an issue whose PR closes without merging (§5.8, #100) | The automation moves it to `pm: asking owner` and asks the owner what next. `on hold` would ask nothing, and `blocked` is for things outside the repo | Remove the rule from `catalog/transitions.yml` and `src/engine/ask-after-closed-pr.ts` |
| 27 | What `backlog` means, and where the WIP limits apply (§5.8, #101) | `backlog`: an issue on the `Depends on:` line is open, set and cleared only by the engine, except that an agent may send its own issue there. `to do`: ready, whatever its priority. The limits apply when a stage claims a new issue. Before, triage chose between the two by priority, so neither said whether an issue could start | Restore `route-backlog.ts`, `ready_minimum` and the triage rule to `backlog` |
| 28 | When the pipeline looks for more work (§5.2, #88) | Also right after a run that finished, if its stage has another ready issue, and when an issue closes that another waited only for. `issue-closed.yml` needs `actions: write` for the second. The 4-hour schedule is only the safety net | Drop the checks in `engine finish` and `engine issue-closed`, and the permission |
| 29 | How the owner's comment restarts the builder on a PR (#59, #61) | `resume` dispatches `agent-fix-conflicts.yml`, which already starts the builder on a PR by number, if the builder or the round limit asked. At the limit, any comment of the owner's is a ruling. Re-running the stopped pipeline run would fail after 30 days, and a new input on `pipeline.yml` would change every entry point | Drop the builder branch in `Resume`, and the ruling from the round-limit comment |
| 30 | How many rulesets protect the default branch (§11, #91) | Two: the approval, which the owner may bypass for their own PRs, and the required checks, which nobody may. With one, every bypass skipped the checks too: #81 merged before its `check` job had finished | Put the required checks back in the approval ruleset |
| 31 | Who reviews security (§5.4, #10) | A security engineer on Opus reviews every PR and sweeps weekly. It's on by default, a repo can switch the review off, and `review: skip` doesn't skip it on an agent's PR. The sweep reads GitHub's public advisory database, so no repo has to add a tool | Remove `security-engineer` from the catalog, its role file and its cron line |
| 32 | How the architect and the security engineer divide the work (#5) | One owner per topic. The architect covers structure, code quality and upgrades. The security engineer covers vulnerabilities, secrets, access and advisories. Where a repo switches the security review off, the architect covers security too. They don't review each other's sweeps, because both review the PRs that follow. A repo sets the architect's weekly cap, 0 to 10 | Restore the security lines in `roles/architect.md`, and remove `limits` from the schema in a new major version |
| 33 | What publishes a release (§9, #17) | The skill, on the owner's machine, after the owner merges the release PR. A workflow would publish with the computer off, but GitHub's automation would then need the right to create tags | Publish from a workflow on the merge, and exempt GitHub Actions from the tag ruleset |

**Not built yet:** the app's one-time label migration (§11). `/platform` (§10) lives in agent-team's `.claude/skills/platform/`; until it ships as a plugin (#39), it runs only in agent-team.
