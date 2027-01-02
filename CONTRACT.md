# Agent team contract

**Status:** contract version `1`, pre-release. The engine is built and tested; no repo uses it yet. This document settles what the agent team provides, what a repo that uses it (a *calling repo*) must provide, and how the two talk to each other.

The decisions this needed were taken as proposed so the engine could be built. Each is marked **Decision (adopted):** and collected, with how to reverse it, in [Decisions](#13-decisions).

## 1. Principles

1. **SOLID, DRY and interface-first, everywhere.** This applies to the team's own YAML, scripts and config as much as to app code. Every workflow, script and file has one reason to change. The interfaces (§5) are written before the implementations, and both sides depend only on them.
2. **One boundary rule.** agent-team owns *how the team works*. The calling repo owns *what the team works on* (§3).
3. **Guardrails only tighten.** A calling repo can make the team stricter, never looser (§7).
4. **Open for extension, closed for modification.** In v1, roles and stages are defined here and a repo can only switch optional stages on or off. The config schema reserves room for a repo's own roles and stages, so adding them later is a minor release, not a breaking change (§5.4).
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
| Stages, their order, handoff rules | ✅ catalog | switches optional stages on or off |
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
bin/                          # set-status (agents and engine), sync-labels, engine (workflows only)
src/                          # the logic, in TypeScript, behind interfaces
test/                         # hermetic tests, golden files, fixtures, a fake gh and a fake GitHub
catalog/                      # roles, stages, transitions, labels, limits, trust, tools
roles/<role>.md               # base roles
schema/config.v1.json
WORKFLOW.md  CONTRACT.md  CHANGELOG.md
templates/.github/            # entry points, config and a Setup stub to start a calling repo
```

**Logic lives in TypeScript, not in YAML or shell.** A workflow step only calls a `bin/` command. That keeps the workflows thin, and puts every decision where a test can reach it (§12).

### 4.2 Loading agent-team at the pinned commit

A reusable workflow checks out the *calling* repo, and an expression can't go in `uses:`. So the engine finds its own commit from the `job_workflow_sha` claim of the job's OIDC token. The token is already granted through `id-token: write`. `_team.yml` resolves the commit once per run and passes it on, and each job checks out agent-team at that commit into `.agent-team/` before using `./.agent-team/actions/...`.

**Decision (adopted):** `job_workflow_sha` it is, with `job_workflow_ref` giving the repository. agent-team's CI calls `_team.yml` as a nested reusable workflow on every change and checks that the commit it resolves is the one the run checked out. What no CI here can show is a call from *another* repo, so the first backend run is the real confirmation. If it fails, the fallback is a `team_ref` input that every entry point passes, which repeats the SHA in each file.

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

> A PR that bumps the pin changes entry points, and the agent reviewers skip PRs that change the workflows they run. The owner reviews pin bumps, with the changelog in the PR body (§9).

### 5.2 Public workflows (agent-team)

Each public workflow takes the event from the GitHub context, so it has few inputs. Its interface is its `workflow_call` block. An `inputs`, `secrets` or `outputs` change that isn't additive is a breaking change.

| Workflow | Inputs | Needs the token | Permissions to grant |
|---|---|---|---|
| `pipeline.yml`, `review.yml`, `fix-conflicts.yml` | — (`fix-conflicts.yml`: `pr`) | yes | the **agent permissions**: `contents: read`, `issues: write`, `pull-requests: write`, `id-token: write`, `actions: write` |
| `routine.yml` | `role` (a catalog role with a routine), `task` (optional) | yes | the agent permissions |
| `resume.yml` | — | no | the agent permissions (it moves issues, clears PR questions, re-runs the reviewers who asked and starts the pipeline) |
| `on-merge.yml` | — | no | `contents: read`, `pull-requests: read`, `id-token: write`, `actions: write` |
| `issue-closed.yml` | — | no | `contents: read`, `issues: write`, `pull-requests: read`, `id-token: write` |

Every workflow needs `id-token: write`, because `_team.yml` finds the pinned commit from the job's OIDC token (§4.2). Every workflow that runs an agent needs the same set, because `_agent.yml`'s jobs declare one set of permissions and a caller can't grant less than a called job asks for.

**The list is generated, not maintained.** `test/golden/interfaces.txt` lists each public workflow's inputs, secrets and permissions, computed from the workflow files, and each entry point's triggers. A change to any of them shows up in the PR as a diff of that file.

**Decision (adopted):** one entry point per concern. It matches single responsibility, keeps each run's purpose clear in the Actions tab, and lets each file grant only what its workflow needs.

### 5.3 Team config: `.github/agent-team/config.yml`

It's read from the calling repo's **default branch**, validated against `schema/config.v1.json` by `_team.yml`, and the run fails with a clear message if it's invalid. v1 has only the settings the backend needs to differ:

```yaml
version: 1                       # contract version; the engine refuses one it doesn't support

stages:
  design: false                  # optional catalog stages, on or off. Required stages can't be listed.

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
```

`design: true` needs `design.paths`, the paths whose changes call the designer to review, because the UI layout is the repo's own:

```yaml
stages:
  design: true
design:
  paths: ["lib/ui/", "lib/screens/", "lib/components/", "test/**/goldens/"]
```

### 5.4 Catalog (agent-team): roles and stages

Roles and stages are data. Each public workflow builds its jobs from the catalog plus the config, so adding a stage changes no workflow. The files themselves are the reference, each commented at the top:

| File | Defines |
|---|---|
| [`catalog/roles.yml`](catalog/roles.yml) | Each role: its `handle` (the short name in labels), its `header` (the name in comment prefixes), its `title` in label descriptions, model, turns, timeout, whether it reviews PRs, and its routine |
| [`catalog/stages.yml`](catalog/stages.yml) | The pipeline in order: each stage's role, what it's `doing` (for label descriptions), its possible `next` stages, whether it's `optional`, and its `gate` (`always`, or `config` for the calling repo to decide) |
| [`catalog/transitions.yml`](catalog/transitions.yml) | Every status change allowed, and who may make it (§5.8) |
| [`catalog/comments.yml`](catalog/comments.yml) | Every kind of comment header, who posts it and what for. Each agent's `team.yml` lists its own |
| [`catalog/labels.yml`](catalog/labels.yml) | Each label group's colors and description templates |

**Rules the tests enforce on the catalog:** every handle and every header is unique, no role owns two stages, every `next` names a later stage that exists, and every transition pattern and actor is valid.

A role is active when a stage that uses it is on, or when it has a routine. A switched-off stage takes its role's reviews and labels with it, so the backend has no designer, no `designer: *` statuses and no `review: designer approved`.

**Room to grow:** the schema reserves a `roles:` key, and `stages:` accepts only the catalog's optional stages, so custom roles and stages are rejected today. Supporting them later adds a new kind of entry and changes no existing one.

### 5.5 Setup interface: `.github/agent-team/setup/action.yml`

It's a composite action that the calling repo implements. The engine runs it before any role whose catalog entry has `setup: true`.

- **Inputs:** none. **Secrets:** none, so it can't leak one.
- **Must:** install the toolchain at the repo's pinned version, plus the dependencies, so that the commands in `config.tools` work.
- **Must not:** start services, reach production, or need network access beyond package registries.
- **Absent:** allowed. Roles run without setup.

It runs from the checked-out branch, like today's `setup-flutter`, so it gets no secrets and runs before the agent starts.

### 5.6 Role add-ons: `.github/agent-team/roles/<role>.md`

They're optional, one per role, read from the default branch. The engine gives the agent, in this order: the base role (agent-team, pinned), the add-on, the generic `WORKFLOW.md` (agent-team, pinned), `team.yml` (generated for the run from the catalog and the repo's config: the role's comment header and kinds, its stage, and every status move it may make, from the same code as the golden transition files), and the repo's `CLAUDE.md`. The prompt says that **the base role, `WORKFLOW.md` and `team.yml` win where an add-on or `CLAUDE.md` contradicts them**. That way an add-on can add rules but can't remove guardrails.

An add-on holds what only the repo knows: commands, stack, layers, domain rules. A role isn't active in a repo just because it has an add-on there.

### 5.7 Secrets

| Secret | Provided by | Used by |
|---|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | calling repo (see the decision) | only the agent step in `_agent.yml` |

The interface declares it `required: false`. A run that needs it and lacks it fails at once with a message naming the secret.

**Decision (adopted): A, each calling repo stores the secret once.** You asked for the token to default to the one in agent-team unless the calling repo provides its own. **GitHub doesn't allow that:** a reusable workflow never gets secrets from its own repo, only the ones its caller passes, and repos under a personal account share none. The onboarding step (§11) sets it with `gh secret set`, and a rotation is one command per repo. The alternative is to move the repos into a GitHub organization and share an org-level secret, which is closest to a single default but a bigger change than this project.

### 5.8 Protocol

The protocol is what the team leaves in GitHub, and what tools on either side may rely on. It's versioned with the contract.

#### Labels

Every label belongs to one group and reads as plain English: `<group>: <value>`, with a colon and a space. **What the issue is** (type, priority, area) is separate from **where it is now** (status). Each group has its own color family, so the list is easy to scan.

| Group | Labels | On | How many | Set by |
|---|---|---|---|---|
| **Status** | `<role>: <state>`, plus `on hold` and `in review` (below) | issues | **exactly one** while open | the engine and agents, only through `set-status` |
| **Type** | `type: feature`, `type: bug`, `type: tech debt`, `type: ux`, `type: docs`, `type: idea` | issues | exactly one | whoever files it; the PM at triage |
| **Priority** | `P0`, `P1`, `P2`, `P3` (kept short, with no group) | issues | exactly one after triage | the PM |
| **Area** | `area: platform` | issues, PRs | zero or one | the PM or architect; the platform engineer on its PRs |
| **Gate** | `gate: <stage> signed off`, `gate: <stage> signed off with changes`, `gate: <stage> minor` | issues | zero or more | the owner or `resume.yml` (sign-offs); the role (`minor`) |
| **Review** | `review: <role> approved`, `review: changes requested`, `review: asking owner`, `review: skip` | PRs | zero or more | reviewers, for display and to start the builder (the review check reads verdicts, §6.2); the owner (`review: skip`, which counts only from the owner) |

**Status** starts with the role that holds the issue and ends with its state, so one label says who has it and what it's waiting for. GitHub sorts labels alphabetically, so each agent's statuses sit together.

| State | Meaning | Example |
|---|---|---|
| `backlog` | Held back until there's room under the WIP limits | `designer: backlog` |
| `to do` | The agent will pick it up, in priority order, once its `Depends on:` issues are closed. Many issues can be `to do` at once. | `architect: to do` |
| `working` | The agent is working on it now | `developer: working` |
| `asking owner` | The agent asked the owner, and it waits for the answer | `designer: asking owner` |
| `blocked` | Waiting on something outside the repo. Only the owner clears it. | `developer: blocked` |

**Who sets `backlog` and `to do`:**
- **Only triage, or an agent filing a new issue, puts an issue in `backlog`.** The PM sends a new `P2` or `P3` issue to its first stage's `backlog`, and a `P0` or `P1` issue straight to `to do`.
- **The automation moves `backlog` to `to do`** when there's room. Agents never count the work themselves.
- **A handoff between stages always goes to `to do`,** never to `backlog`. When the designer finishes, it sets `architect: to do`.

The role is each role's short `handle` from the catalog: `pm`, `designer`, `architect`, `qa`, `developer` and `platform` (the platform engineer, run locally). Each stage belongs to one role, so the role also says which stage the issue is in. The catalog enforces that no role owns two stages, so a status never has two meanings. Two statuses name no role:
- **`on hold`:** the owner said to wait. The automation leaves it alone, and only the owner moves it on. An agent may set it from its own `working` status, with a reason.
- **`in review`:** its PR is open. The PR's `review:` labels and checks say more. The issue closes when the PR merges.

Gate labels name what the owner approved, not who asked: `gate: design signed off` means the design is approved.

Each label's description says what the agent is doing, so hovering over `architect: working` says "The architect is writing the tech plan". The labels job generates exactly the status labels the repo's active roles need, so the backend has no `designer: *` labels.

Labels with spaces need quotes in GitHub search, for example `label:"developer: working"`. The label picker doesn't care.

**This replaces** `needs-<stage>`, `ready-for-dev`, `in-progress`, `parked:*`, `needs-platform` and issue `needs-human` with one status label each. `P0`–`P3` stay as they are. `bug`, `enhancement`, `tech-debt`, `ux`, `idea`, `platform`, the approval labels, `changes-requested` and `no-agent-review` become their grouped versions. The labels job doesn't touch labels outside these groups, such as GitHub's defaults. Deleting those is the owner's choice.

#### Changing status: `set-status`

Agents and the engine change status **only** through one agent-team command, `.agent-team/bin/set-status <issue> "<status>" [--reason "<why>"]`. Agents get it as an allowed tool. Who is acting comes from the `AGENT_TEAM_ACTOR` environment variable (default `agent`), which the engine sets for its own steps. It isn't a flag, so an agent's allowed command can't claim to be the engine.

- **One place for the rules:** the allowed transitions are catalog data (below), so the script checks each change against them. An agent can't skip a stage, and an issue never ends up with two statuses or none.
- **Atomic:** it replaces the old status with the new one in a single request, so the status is never missing between two edits.
- **Some moves have requirements:** a rule can require a reason, an open dependency or both (`requires`, below). `set-status` refuses such a move without `--reason`, or when no `Depends on:` line in the issue's body names an open issue or PR. It posts the reason as `**[<Role>] Waiting:** <why>` before it changes the label, so the reason is on record even if the change fails. It refuses a `--reason` on a move that requires none.
- **Gates stay inline:** a status change toward a stage after a gate still needs the gate label. The engine's inline check refuses to start that stage without it, as it does for designs now.
- **Not a security boundary:** agents also have `gh`, so one could edit labels directly. `set-status` keeps honest work correct. The guardrails in §7 stop dishonest work.

A sweep in `pipeline.yml` reports any open issue whose status labels break "exactly one" and fixes what it safely can: an issue with none gets `in review` if a PR closes it, or else `pm: to do` if the intake allows its author. Two or more are reported, never guessed at. A closed issue loses its status (`issue-closed.yml`).

#### How an issue moves

Between stages:

```mermaid
flowchart LR
  file([Owner files an issue]) --> triage
  idea(["/open-issue"]) --> triage
  triage["triage · PM"] -->|UI change, design on| design
  triage -->|no UI| techplan
  triage -->|small, obvious bug| develop
  triage -->|owner says wait| hold(["on hold"])
  design["design · Designer"] -->|owner signs off| techplan
  techplan["tech plan · Architect"] -->|gate passes| testplan
  testplan["test plan · QA"] --> develop
  develop["develop · Developer"] -->|opens PR| review(["in review"])
  develop -.->|needs a .github/ or .claude/ change| platform["platform · Platform engineer, local"]
  platform -.->|opens PR| review
  review -->|owner merges| closed([closed])
```

Inside each stage, for example the architect's:

```mermaid
stateDiagram-v2
  state "architect: backlog" as backlog
  state "architect: to do" as todo
  state "architect: working" as working
  state "architect: asking owner" as asking
  state "architect: blocked" as blocked

  [*] --> backlog: triage, for a new P2 or P3 issue
  [*] --> todo: triage for P0 or P1, or a handoff from the previous stage
  backlog --> todo: room under the WIP limits
  todo --> working: the architect claims it
  working --> todo: run failed, so the sweep retries
  working --> todo: waits on another issue (the architect, with a reason)
  working --> asking: the architect asks the owner
  asking --> todo: the owner answers
  todo --> blocked: external dependency
  blocked --> todo: the owner clears it
  working --> [*]: handoff to "qa: to do"
```

**Example:** a `P2` feature with UI in the app.

| Step | Labels |
|---|---|
| Owner files it | `type: feature` `pm: to do` |
| PM triages it | `type: feature` `P2` `designer: backlog` |
| Room opens up | `designer: to do` |
| Designer picks it up | `designer: working` |
| Designer asks for approval | `designer: asking owner` |
| Owner replies "approved" | `gate: design signed off` `architect: to do` |
| Architect picks it up | `architect: working` |
| … through QA and the developer … | |
| Developer opens the PR | `in review` (the PR collects `review: qa approved` …) |

#### Transitions as data

[`catalog/transitions.yml`](catalog/transitions.yml) lists every allowed change as a `from`, a `to`, who may make it (`by`) and, for some, what `set-status` checks first (`requires`: `reason`, `open dependency`). Where several rules allow a move, the one that requires least applies. Patterns use `‹r›` for the current status's role, `‹next›` for a role whose stage may come next, and `‹any›` for any active role. For example:

```yaml
- { from: "‹r›: to do", to: "‹r›: working", by: [engine] } # claim
- { from: "‹r›: working", to: "‹next›: to do", by: [agent] } # handoff, never to backlog
- { from: "‹r›: working", to: "‹r›: to do", by: [agent], requires: [reason, open dependency] } # waits on another issue
- { from: "pm: working", to: "‹next›: backlog", by: [agent] } # triage of a new P2 or P3
- { from: "‹r›: blocked", to: "‹r›: to do", by: [owner] }
```

**The readable, complete list.** `test/golden/transitions.<repo>.txt` spells out every move the rules allow, one per line, for a repo like the app, one like the backend, and a minimal one. For example: `architect: working → qa: to do  (agent)`. The tests compare the rules against it, so any rule change shows up in the PR as a diff of plain-English moves. `test/golden/labels.<repo>.txt` does the same for every label, with its color and description.

Each stage in `stages.yml` lists its possible `next` stages, for example triage → design, tech plan or develop. A switched-off stage is removed from every `next`, so the backend's triage can't send anything to the designer.

#### Other protocol

- **Comment prefixes:** `**[<Role>] <Kind>:**`, such as `**[Architect] Needs human:**`. `<Role>` is the role's `header` from the catalog (`QA`, not `qa`), or `Automation` for the engine. The kinds, who posts each and what for, are data in [`catalog/comments.yml`](catalog/comments.yml). Each agent's generated `team.yml` lists its own, and a test holds every doc and the engine to the list.
- **Issue body lines:** `Depends on: #N`.

Priority lives only in the `P0`–`P3` label. A `Priority: Pn` or `Owner priority: Pn` line in a new issue from the owner or an agent is the owner's priority: triage sets the label from it. Triage removes the line from every issue, so there's one source.

Triage keeps the body of an issue from the owner or an agent that's already a spec (Problem, Proposal, Acceptance criteria), and rewrites any other.

**Decision (adopted):** one `<role>: <state>` label: an issue has exactly one, and a change is one swap. Two labels (`role: <x>` plus `state: <y>`) would need only about 11 labels instead of about 30, but would have to be kept in step with each other.

## 6. Example files

### 6.1 agent-team: the public and internal workflows

The real files are the reference: [`pipeline.yml`](.github/workflows/pipeline.yml), [`_team.yml`](.github/workflows/_team.yml), [`_agent.yml`](.github/workflows/_agent.yml) and [`_engine.yml`](.github/workflows/_engine.yml). The shape of every public workflow:

```yaml
# agent-team/.github/workflows/pipeline.yml (excerpt)
jobs:
  team:                                   # finds the pinned commit and plans the run
    uses: ./.github/workflows/_team.yml
    with: { plan: pipeline }

  stage:                                  # one agent per stage the plan names
    needs: team
    if: fromJSON(needs.team.outputs.plan).stages[0] != null
    strategy:
      matrix:
        job: ${{ fromJSON(needs.team.outputs.plan).stages }}
    uses: ./.github/workflows/_agent.yml
    secrets:
      CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
    with:
      team_repo: ${{ needs.team.outputs.repo }}
      team_sha: ${{ needs.team.outputs.sha }}
      role: ${{ matrix.job.role }}
      stage: ${{ matrix.job.stage }}

  housekeeping:                           # no Claude: one engine command
    needs: team
    if: fromJSON(needs.team.outputs.plan).housekeeping
    uses: ./.github/workflows/_engine.yml
    permissions: { contents: read, issues: write, pull-requests: read, actions: write }
    with: { team_repo: …, team_sha: …, command: housekeeping, lock: agent-housekeeping }
```

Inside agent-team, `uses: ./.github/...` resolves against agent-team at the same commit, so the internal workflows are always the ones that shipped with the public one. Every check in them runs from `.agent-team/` at the pinned commit. `_agent.yml` checks agent-team out again after the agent runs, before any check, because the agent could have changed those files while it worked.

### 6.2 What a run does

1. **`_team.yml`** reads `job_workflow_ref` and `job_workflow_sha` from the job's OIDC token, checks out agent-team at that commit, and runs `engine plan`, which reads the event, the catalog and the repo's config and decides what to run.
2. **`_agent.yml` / prepare** computes the role's settings (`engine agent-settings`), then either claims an issue (`engine claim <stage>`: the event's issue or the queue's next, checking the intake, dependencies, the PR limit and earlier gates) or clears the reviewer's earlier approval (`engine start-review`).
3. **`_agent.yml` / run** requires the token, stops a role that may not touch the PR's paths (`engine check-paths`), gathers the trusted instructions (`engine instructions`), runs the Setup action, then the agent.
4. **After the agent**, `engine finish` sends an unfinished issue back and retries or asks the owner, and `engine check-verdict` fails a reviewer's job unless its verdict is `approved`.

**The review check.** Every agent can add any label, so the required check ignores labels. It trusts each reviewer job's result, which only that reviewer's own structured output (`claude --json-schema`) decides:

```mermaid
flowchart TD
  C[New commit on a PR] --> J[Each reviewer's job, in parallel]
  J --> A[Agent reviews, comments and labels.<br/>Labels show the verdict and start the developer.]
  A --> V[Agent ends with its verdict as structured output]
  V --> T{check-verdict:<br/>verdict is approved?}
  T -- yes --> P[Job passes]
  T -- "no, or none" --> F[Job fails]
  P --> G{require-reviews:<br/>every reviewer job passed,<br/>or the owner added review: skip?}
  F --> G
  G -- yes --> OK[Check passes. The owner reviews.]
  G -- no --> RED[Check fails]
```

### 6.3 scaredy-cat-backend: entry points

The templates in `templates/.github/workflows/` are these files. Two of them, as the backend would use them:

```yaml
# scaredy-cat-backend/.github/workflows/agent-pipeline.yml
name: Agent pipeline

on:
  issues: { types: [opened, labeled] }
  pull_request: { types: [labeled] }
  pull_request_review: { types: [submitted] }
  schedule:
    - cron: "17 */4 * * *"       # safety net for missed events
  workflow_dispatch:

permissions:
  contents: read
  issues: write
  pull-requests: write
  id-token: write
  actions: write

jobs:
  pipeline:
    uses: nehoraigold/agent-team/.github/workflows/pipeline.yml@<sha> # v1.0.0
    secrets:
      CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
```

```yaml
# scaredy-cat-backend/.github/workflows/agent-schedule.yml
name: Agent schedule

# The repo chooses which routines run and when (UTC). The routines themselves are in agent-team's catalog.
on:
  schedule:
    - cron: "0 4 * * *"          # qa-engineer
    - cron: "0 6 * * 1"          # architect, Mondays
    - cron: "30 7 * * *"         # product-manager
  workflow_dispatch:
    inputs:
      role: { type: choice, options: [qa-engineer, architect, product-manager] }
      task: { type: string, default: "" }

permissions:
  contents: read
  issues: write
  pull-requests: write
  id-token: write
  actions: write

jobs:
  routine:
    uses: nehoraigold/agent-team/.github/workflows/routine.yml@<sha> # v1.0.0
    secrets:
      CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
    with:
      role: >-
        ${{ inputs.role
          || (github.event.schedule == '0 4 * * *' && 'qa-engineer')
          || (github.event.schedule == '0 6 * * 1' && 'architect')
          || 'product-manager' }}
      task: ${{ inputs.task }}
```

### 6.4 scaredy-cat-backend: its implementation of the contract

```yaml
# scaredy-cat-backend/.github/agent-team/config.yml
version: 1
stages:
  design: false
gates:
  tech-plan: when-flagged        # or always: see §8
intake:
  authors: owner                 # public repo: only the owner's issues
ci:
  workflow: ci.yml
tools:
  - "Bash(npm ci)"
  - "Bash(npm run check)"
  - "Bash(npm run format)"
  - "Bash(npx vitest:*)"         # not "npm run *": that would include pipeline and import
```

```yaml
# scaredy-cat-backend/.github/agent-team/setup/action.yml
name: Agent setup
description: Implements the agent-team Setup interface for Node.
runs:
  using: composite
  steps:
    - uses: actions/setup-node@<sha> # vX.Y.Z
      with: { node-version-file: .nvmrc, cache: npm }
    - run: npm ci
      shell: bash
```

```markdown
<!-- scaredy-cat-backend/.github/agent-team/roles/architect.md -->
# Architect in scaredy-cat-backend

- Every architecture, infrastructure or API decision is the owner's. Present the options, trade-offs and a
  recommendation as `**[Architect] Needs human:**`, set the status to `architect: asking owner`, and stop. Routine implementation details
  aren't decisions.
- When a decision creates a lasting rule, add one line to `docs/ARCHITECTURE.md` ending with `(why: #N)`.
```

```markdown
<!-- scaredy-cat-backend/.github/agent-team/roles/developer.md -->
# Developer in scaredy-cat-backend

- Build pipeline stages and their tests. Never run `npm run pipeline` or `npm run import`. CI has no database
  or data credentials for them anyway.
- Never put movie data in a comment, PR, commit message or log, and never store wheresthejump descriptions.
- Run `npm run check` before you push.
```

### 6.5 scaredy-cat (app), after migrating

Its entry points are the same files with its own cron times. It differs only in config, setup and add-ons:

```yaml
# scaredy-cat/.github/agent-team/config.yml
version: 1
stages:
  design: true
design:
  paths: ["lib/ui/", "lib/screens/", "lib/components/", "test/**/goldens/"]
gates:
  tech-plan: off                 # the design gate is the app's owner checkpoint
intake:
  authors: anyone                # the PM triages outsider issues as untrusted data
ci:
  workflow: ci.yml
tools: ["Bash(flutter:*)", "Bash(dart:*)"]
```

`setup/action.yml` wraps today's `setup-flutter` and `flutter pub get`. `ios-build.yml`, `ci.yml` and the `/design`, `/deploy-ios` and `/add-movie-data` skills stay in the app and aren't part of the team.

## 7. Guardrails

**Fixed in agent-team, the same for every repo:**
- Owner-or-bot actor checks on every job that uses the token, plus the owner's delegate rule for answers to a `Needs human` question.
- Protected paths: no agent writes `.github/` or `.claude/`, and agents review platform PRs only as reviewers.
- Trusted loading as in §5.6. Instructions never come from the branch under review.
- Agents never merge or approve, never push to `main`, and never force-push.
- Only the owner's approval merges a PR: `.github/CODEOWNERS` names the owner, and the ruleset requires a code owner's review.
- The review check trusts each reviewer's structured verdict from its own job, and `review: skip` only from the owner. It never trusts labels an agent can add (§6.2).
- Untrusted text never reaches `run:` through `${{ }}`. The secret reaches only the agent step.
- Least-privilege `permissions:` per job. Upper limits on turns and timeouts.

**Where checks live:** inline in an agent-team workflow, or in an agent-team script or action at the pinned commit (§4.2). Never in calling-repo files.

**What a calling repo can tighten:** `intake.authors: owner`, a shorter `tools` list, `gates.tech-plan: always`, stages switched off. The schema allows only values that are equal to or stricter than the defaults, except for `tools`, which must match the catalog's allowed patterns. A pattern that grants a shell (`Bash(*)`, `Bash(bash:*)`, `Bash(sh:*)`) or a network tool (`curl`, `wget`) is rejected.

**Decision (adopted):** the owner's delegate account lives in agent-team's [`catalog/trust.yml`](catalog/trust.yml), matched by user id. It's per owner, not per repo, at the cost of agent-team serving only this owner until it's a setting. `resume.yml` is the only place that reads it.

**Tools:** the schema accepts only `Bash(<fixed command>)` entries. It rejects shells and network tools in any form, bare interpreters (`Bash(node:*)`, `Bash(npx:*)`; `Bash(npx vitest:*)` is fine), and any character that could break the quoting of claude's `--allowedTools` (quotes, backslashes, `$`, backticks, commas, newlines).

## 8. What needs a human

**Always (agent-team):** merging, releasing, moving pins, guardrail and platform changes, unclear requirements, disagreements between agents (after one round), and the review round limit.

**Per repo, as gates.** A gate is an owner checkpoint after a stage. It's enforced inline by the engine, so the issue can't move on without the owner. The design gate the app uses today becomes the general mechanism:

| `gates.<stage>` | Effect |
|---|---|
| `off` | The stage hands off by itself. |
| `when-flagged` | The role decides. If its output includes an owner decision, it posts `Needs human` and sets `<role>: asking owner`, and the issue waits for `gate: <stage> signed off`. Otherwise it hands off. The engine can't tell a decision from a clarifying question, so **any** question the role asked the owner at that stage makes the issue need a sign-off before the next stage starts. |
| `always` | Every issue waits for `gate: <stage> signed off` (or `gate: <stage> minor`, which the role may use for trivial changes, as with design today). |

Sign-off comes from an owner's reply whose first line is exactly "approved", which `resume.yml` turns into the label, as it does for designs now. One question may list several numbered decisions, and any decision the signing reply doesn't answer takes the role's recommendation.

**Decision (adopted), backend:** `tech-plan: when-flagged` matches its CLAUDE.md ("routine implementation details don't need a question"). With `always`, the owner approves every plan, even for a one-line fix. It's one line in the backend's config, so it can change any time.

## 9. Versioning and upgrades

- **Tags:** only the owner releases, with the local `/release-new-version` (#17): they decide when and which number, and nothing is tagged before they approve the release PR. Releases are tagged `vMAJOR.MINOR.PATCH`. **Major** is a breaking change to an entry point, a public interface, the config schema, the Setup interface or the protocol. **Minor** adds without breaking. **Patch** changes nothing that a repo relies on.
- **Pins:** entry points pin the full SHA with the tag in a comment. Only the owner moves a pin, with the local `/update-agent-team` (#38), and reviews that PR, since the agent reviewers skip workflow changes. No bot opens pin PRs, so a repo that runs Dependabot or Renovate on its actions ignores `nehoraigold/agent-team`. Before the first release, a pin is a commit on `main`.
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
| `/platform` (#41) | The platform engineer's two jobs (below) | every repo with a team |
| `/update-agent-team` (#38) | Moves a repo's pin and makes the changes the new version requires | every repo with a team |
| `/owner-inbox` (#36) | Lists what waits on the owner | every repo with a team |
| `/open-issue` (#37) | Files the owner's idea as a spec | every repo with a team |
| `/release-new-version` (#17) | Releases a version | agent-team only |

**`/platform` has two jobs:** applying a `Needs platform` patch, and any other change to a repo's own team under `.github/` or `.claude/`: config, role add-ons, the setup action, CI, Dependabot, CODEOWNERS.

**How they ship (#39):** the skills for every repo will be one Claude Code plugin from agent-team, installed once at user scope on the owner's machine. Nothing is copied into a calling repo. Until the plugin exists, a skill that's built lives in agent-team's `.claude/skills/` and runs only there. Where a skill doesn't exist yet or can't run, the owner does its job by hand, under the same rules.

**The rule for every skill:** it reads protocol facts (labels, comment prefixes, allowed status moves) from agent-team at the repo's pin, and repo facts (such as its CI workflow) from the repo's config. It never hardcodes them, so a contract change can't silently break it. A calling repo keeps the skills only it needs, and they follow the same rule.

## 11. Onboarding a calling repo

1. Copy `templates/.github/` into the repo: the entry points, `config.yml` and a stub `setup/action.yml`. Replace each pin with a release's full commit SHA and tag.
2. Fill in the config, the setup action and the role add-ons. Make sure the docs the roles need exist (`CLAUDE.md`, `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md`).
3. `gh secret set CLAUDE_CODE_OAUTH_TOKEN`, and install the Claude GitHub App without `workflows` permission.
4. Run the pipeline by hand once (`gh workflow run agent-pipeline.yml`): its sweep creates the labels. Then file a test issue. Make `review / require-reviews` a required check on the default branch. An existing repo (the app) also needs a one-time label migration: each issue's old labels become one status label plus prefixed type, priority and area labels. That migration isn't built yet.
5. Update the repo's `CLAUDE.md`. For the backend, "no unattended agents" changes. agent-team itself went through these steps first (#6).

## 12. agent-team's own engineering

### Testing without Claude

An agent's *judgment* can only be tested by running it, which spends tokens. Everything *around* the agent is deterministic, and that's where a broken guardrail or lost issue would come from. So the design keeps the two apart, and tests the deterministic part hermetically: no network, no GitHub, no Claude.

| Layer | What's tested | How |
|---|---|---|
| **Rules** (catalog) | Catalog invariants; every transition and label for each kind of repo | Unit tests on the real catalog files. Golden files list **every** (status, target, actor) combination: 3,780 for a repo like the backend and 5,280 for one like the app, all checked, plus invariants over the whole space (only triage moves an issue that has a status to backlog; the engine moves work between roles only back to a gate the issue skipped; resume moves it on only for a sign-off; no dead ends). |
| **Engine** (`src/engine/`) | Claiming, gates, resuming, finishing, WIP routing, the status sweep, releasing stale `working` issues, review rounds, protected paths, conflicts, retries of failed runs, plans, settings, trusted instructions | Unit tests against `FakeGitHub`, one in-memory GitHub behind every interface, whose label changes land on a timeline, so the gate and round rules see what really happened |
| **Logic** (`src/`) | Status parsing, transition policy, label generation, config validation | Unit tests, with in-memory fakes |
| **Adapters** (`gh`, `git`) | The exact `gh api` and GraphQL calls and their parsing; reading files from `origin/<default>`, never the checkout | A fake `gh` function; a throwaway git repo whose checkout differs from `origin/main` |
| **Commands** (`bin/`) | What a workflow or agent really runs: arguments, outputs, exit codes | Every engine command through its `main`, with temporary event files; the real scripts end to end with a fake `gh` program first on `PATH` |
| **Workflows** | Guardrails: SHA pins, permissions, no persisted credentials, no event text in `run:`, timeouts, no `secrets: inherit`, the token only in the agent step, Claude run only by `_agent.yml`, agent-team checked out only at the pin and again after the agent, every `run:` step calling `bin/engine` except the one that finds the pin, bot names matching `catalog/trust.yml` | Static tests on each YAML file, and `actionlint` with shellcheck in CI |
| **Contract** | Every call's inputs, secrets and permissions against the called workflow's interface; each template against its public workflow, granting exactly what it needs; the generated interface list | `test/contract.test.ts` and `test/golden/interfaces.txt` |
| **The pin** | `_team.yml` resolves the commit it was called at | A CI job that calls it and compares |

**The rule that makes this work:** a workflow step holds no logic. It calls a `bin/` command, so each decision a workflow makes has a unit test.

**Coverage:** 100% of lines, branches, functions and statements in `src/`, enforced in CI by `c8`, including code that runs in child processes. Interface-only files are checked to stay free of runtime code.

**What's left, and how it's covered:**
- **Agent judgment** (did the architect write a good plan?): the owner's review, as today. A later option is a small, opt-in, token-spending smoke suite against a sandbox repo, run by hand before a release.
- **GitHub's real behavior** (that the API matches what the fake `gh` assumes): a sandbox calling repo, whose pipeline runs against a release candidate before it's tagged.

### The rest

- **CI:** `npm run check` (Prettier, TypeScript, and every test with coverage), `actionlint` on the workflows and templates, and the pin probe.
- **Changing a rule:** edit the catalog, run `UPDATE_GOLDEN=1 npm test`, and read the golden diff. It's the plain-English record of what changed.
- **Who changes it:** only the owner merges. agent-team runs its own team as a calling repo (#6): its entry points are the templates pinned to one of its own commits, and `.github/agent-team/` describes it. How changes reach that team is in §10.

## 13. Decisions

Taken as proposed so the engine could be built. Each is cheap to reverse before the first repo migrates.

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
| 9 | A decision that a signing reply doesn't answer (§8, #2) | It takes the role's recommendation, and the question says so | Change the wording in `WORKFLOW.md` |
| 10 | Specs and priority lines at triage (§5.8, #3) | In issues from the owner or an agent, a body that's already a spec is kept and a priority line sets the label; the line is removed from every issue | Change the wording in `roles/product-manager.md` and `WORKFLOW.md` |
| 11 | Who releases versions and moves pins (§9, §10, #40) | Only the owner, with local skills (§10). No bot opens pin PRs. | Reopen #9 (automatic releases) and #18 (pin PRs from a bot), and give the skills another way to ship |
| 12 | Which replies sign off a gated stage (§8, #30) | Only one whose first line is exactly "approved" (any case, at most a period). Lines after it are the changes. Replaced #49's rule, which read many forms of "starts by approving", for one the owner can't get wrong and the engine can't misread | Change `src/engine/reply.ts` and "Owner sign-off: gates" in `WORKFLOW.md` |
| 13 | Who watches the pipeline | No coordinator agent: it only reported, and its claims ("released stale work") weren't backed by any status move it could make. The owner's `/owner-inbox` (#36) shows what waits on them | Restore `roles/coordinator.md`, its catalog entry and its schedule line |
| 14 | How an agent gives an issue back (§5.8) | `‹r›: working → ‹r›: to do` by an agent, only with a reason that `set-status` posts and an open issue in `Depends on:`, so the engine doesn't claim it again at once. Any other unfinished run counts against the limit | Remove the rule from `catalog/transitions.yml` |
| 15 | Who may set `on hold` (§5.8) | The owner, or an agent from its own `working` status with a reason, when the owner said to wait. The status keeps its name: a rename to `owner: to do` was built and dropped, because the owner has no other state and the name needed special cases | Remove the agent rule from `catalog/transitions.yml` |
| 16 | Where comment headers are defined (§5.6, §5.8) | Every kind, who posts it and what for, is data in `catalog/comments.yml`, in one format, `**[<header>] <kind>:**`. Each agent gets its own kinds, its stage and its allowed status moves in a generated `team.yml`, which wins over add-ons like the base role and `WORKFLOW.md`, and a test holds the docs and the engine to the list | List the kinds in `WORKFLOW.md` and drop `team.yml` from `engine instructions` and `_agent.yml`'s prompt |

**Not built yet:** the app's one-time label migration (§11). `/platform` (§10) lives in agent-team's `.claude/skills/platform/`; until it ships as a plugin (#39), it runs only in agent-team.
