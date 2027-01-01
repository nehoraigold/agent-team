# Agent team contract

**Status:** draft, contract version `1` (pre-release). Nothing has moved here yet. This document settles what the agent team provides, what a repo that uses it (a *calling repo*) must provide, and how the two talk to each other. Code follows once the owner approves this.

Decisions still open are marked **Decision:** and collected in [Open decisions](#13-open-decisions).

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
| **Pin** | The full commit SHA of agent-team that an entry point calls, with its tag in a comment |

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
| Local skills (`/status-report`, `/add-idea`, …) | the protocol facts they rely on | ✅ the skills themselves, in v1 (§10) |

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

✅ marks what's built. The rest follows once the open decisions are settled.

```
.github/workflows/            # GitHub requires reusable workflows here
  pipeline.yml  review.yml  routine.yml  resume.yml        # public
  on-merge.yml  fix-conflicts.yml  issue-closed.yml  mention.yml
  _team.yml  _agent.yml  _find-conflicts.yml               # internal
  ci.yml                      # ✅ agent-team's own CI
actions/                      # composite actions used by the engine
bin/                          # ✅ set-status, sync-labels: what workflows and agents call
src/                          # ✅ the logic, in TypeScript, behind interfaces
test/                         # ✅ hermetic tests, golden files, fixtures, a fake gh
catalog/                      # ✅ roles.yml, stages.yml, transitions.yml, labels.yml
roles/<role>.md               # base roles
schema/config.v1.json         # ✅
WORKFLOW.md  CONTRACT.md  CHANGELOG.md
templates/                    # entry points and config to start a new calling repo
```

**Logic lives in TypeScript, not in YAML or shell.** A workflow step only calls a `bin/` command. That keeps the workflows thin, and puts every decision where a test can reach it (§12).

### 4.2 Loading agent-team at the pinned commit

A reusable workflow checks out the *calling* repo, and an expression can't go in `uses:`. So the engine finds its own commit from the `job_workflow_sha` claim of the job's OIDC token. The token is already granted through `id-token: write`. `_team.yml` resolves the commit once per run and passes it on, and each job checks out agent-team at that commit into `.agent-team/` before using `./.agent-team/actions/...`.

**Decision (spike):** confirm `job_workflow_sha` gives the called workflow's commit in a nested call. The fallback is a `team_ref` input that the entry point passes, which repeats the SHA in each entry point.

**Consequence for guardrails:** a calling repo's branch can't change agent-team's files at a pinned commit. So a guardrail check may live in an agent-team script or action, not only inline in a workflow. That lets checks be DRY without making them easier to tamper with. Checks never live in the calling repo's files.

## 5. Interfaces

### 5.1 Entry points (calling repo)

Each entry point is one file that maps one set of triggers to one public workflow. The file names are part of the contract, because the engine dispatches some of them by name.

| File (fixed name) | Triggers | Calls | Repo chooses |
|---|---|---|---|
| `agent-pipeline.yml` | `issues: labeled`, `pull_request: labeled`, `pull_request_review: submitted`, `schedule`, `workflow_dispatch` | `pipeline.yml` | safety-net cron time |
| `agent-review.yml` | `pull_request: opened, synchronize, reopened, ready_for_review` | `review.yml` | — |
| `agent-schedule.yml` | `schedule`, `workflow_dispatch` (role, task) | `routine.yml` | which routines run and when |
| `agent-resume.yml` | `issue_comment: created` | `resume.yml` | — |
| `agent-on-merge.yml` | `pull_request: closed` | `on-merge.yml` | — |
| `agent-fix-conflicts.yml` | `workflow_dispatch` (pr) | `fix-conflicts.yml` | — |
| `agent-issue-closed.yml` | `issues: closed` | `issue-closed.yml` | — |
| `agent-mention.yml` | `issue_comment`, `pull_request_review_comment`, `issues`, `pull_request_review` | `mention.yml` | — |

Each entry point grants the permissions the public workflow's interface lists, and passes `CLAUDE_CODE_OAUTH_TOKEN` by name (never `secrets: inherit`). `templates/` has every entry point. Starting a new repo means copying them, and after that only the pin and the cron times change.

> A PR that bumps the pin changes entry points, and the agent reviewers skip PRs that change the workflows they run. The owner reviews pin bumps, with the changelog in the PR body (§9).

### 5.2 Public workflows (agent-team)

Each public workflow takes the event from the GitHub context, so it has few inputs. Its interface is its `workflow_call` block. An `inputs`, `secrets` or `outputs` change that isn't additive is a breaking change.

| Workflow | Inputs | Needs the token | Permissions to grant |
|---|---|---|---|
| `pipeline.yml` | — | yes | `contents: read`, `issues: write`, `pull-requests: write`, `id-token: write`, `actions: write` |
| `review.yml` | — | yes | the same as `pipeline.yml`, with `actions: read` |
| `routine.yml` | `role` (catalog role with a routine), `task` (optional) | yes | the same as `review.yml` |
| `resume.yml` | — | no | `issues: write`, `actions: write` |
| `on-merge.yml` | — | no | `contents: read`, `pull-requests: read`, `actions: write` |
| `fix-conflicts.yml` | `pr` | yes | the same as `pipeline.yml` |
| `issue-closed.yml` | — | no | `issues: write` |
| `mention.yml` | — | yes | `contents: read`, `issues: read`, `pull-requests: read`, `id-token: write`, `actions: read` |

**Decision:** do we merge the entry points that share triggers into fewer files? Today they're one per concern, which matches single responsibility and keeps each run's purpose clear in the Actions tab.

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
| [`catalog/roles.yml`](catalog/roles.yml) | Each role: its `handle` (the short name in labels and comment prefixes), its `title` in label descriptions, model, turns, timeout, whether it reviews PRs, and its routine |
| [`catalog/stages.yml`](catalog/stages.yml) | The pipeline in order: each stage's role, what it's `doing` (for label descriptions), its possible `next` stages, whether it's `optional`, and its `gate` (`always`, or `config` for the calling repo to decide) |
| [`catalog/transitions.yml`](catalog/transitions.yml) | Every status change allowed, and who may make it (§5.8) |
| [`catalog/labels.yml`](catalog/labels.yml) | Each label group's colors and description templates |

**Rules the tests enforce on the catalog:** every handle is unique, no role owns two stages, every `next` names a later stage that exists, and every transition pattern and actor is valid.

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

They're optional, one per role, read from the default branch. The engine gives the agent, in this order: the base role (agent-team, pinned), the add-on, the generic `WORKFLOW.md` (agent-team, pinned), and the repo's `CLAUDE.md`. The prompt says that **the base role and `WORKFLOW.md` win where an add-on or `CLAUDE.md` contradicts them**. That way an add-on can add rules but can't remove guardrails.

An add-on holds what only the repo knows: commands, stack, layers, domain rules. A role isn't active in a repo just because it has an add-on there.

### 5.7 Secrets

| Secret | Provided by | Used by |
|---|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | calling repo (see the decision) | only the agent step in `_agent.yml` |

The interface declares it `required: false`. A run that needs it and lacks it fails at once with a message naming the secret.

**Decision (the token's default):** you asked for the token to default to the one in agent-team unless the calling repo provides its own. **GitHub doesn't allow that.** A reusable workflow never gets secrets from its own repo, only the ones its caller passes. For repos under a personal account there are no shared secrets either. Options:
- **A, recommended for now:** each calling repo stores the secret once. The onboarding step (§11) sets it with `gh secret set`, and a token rotation is one command for each repo.
- **B:** move the repos into a GitHub organization and use an org-level secret shared with chosen repos. That's the closest to a single default, but it's a bigger change than this project.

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
| **Review** | `review: <role> approved`, `review: changes requested`, `review: asking owner`, `review: skip` | PRs | zero or more | reviewers; the owner (`review: skip`) |

**Status** starts with the role that holds the issue and ends with its state, so one label says who has it and what it's waiting for. GitHub sorts labels alphabetically, so each agent's statuses sit together.

| State | Meaning | Example |
|---|---|---|
| `backlog` | Held back until there's room under the WIP limits | `designer: backlog` |
| `to do` | The agent will pick it up, in priority order, once its `Depends on:` issues are closed. Many issues can be `to do` at once. | `architect: to do` |
| `working` | The agent is working on it now | `developer: working` |
| `asking owner` | The agent asked the owner, and it waits for the answer | `designer: asking owner` |
| `blocked` | Waiting on something outside the repo. Only a human clears it. | `developer: blocked` |

**Who sets `backlog` and `to do`:**
- **Only triage sends an issue to `backlog`.** The PM sends a new `P2` or `P3` issue to its first stage's `backlog`, and a `P0` or `P1` issue straight to `to do`.
- **The automation moves `backlog` to `to do`** when there's room. Agents never count the work themselves.
- **A handoff between stages always goes to `to do`,** never to `backlog`. When the designer finishes, it sets `architect: to do`.

The role is each role's short `handle` from the catalog, the same one its comment prefix uses: `pm`, `designer`, `architect`, `qa`, `developer` and `platform` (the platform engineer, run locally). Each stage belongs to one role, so the role also says which stage the issue is in. The catalog enforces that no role owns two stages, so a status never has two meanings. Two statuses name no role:
- **`on hold`:** the owner said to wait. The automation leaves it alone.
- **`in review`:** its PR is open. The PR's `review:` labels and checks say more. The issue closes when the PR merges.

Gate labels name what the owner approved, not who asked: `gate: design signed off` means the design is approved.

Each label's description says what the agent is doing, so hovering over `architect: working` says "The architect is writing the tech plan". The labels job generates exactly the status labels the repo's active roles need, so the backend has no `designer: *` labels.

Labels with spaces need quotes in GitHub search, for example `label:"developer: working"`. The label picker doesn't care.

**This replaces** `needs-<stage>`, `ready-for-dev`, `in-progress`, `parked:*`, `needs-platform` and issue `needs-human` with one status label each. `P0`–`P3` stay as they are. `bug`, `enhancement`, `tech-debt`, `ux`, `idea`, `platform`, the approval labels, `changes-requested` and `no-agent-review` become their grouped versions. The labels job doesn't touch labels outside these groups, such as GitHub's defaults. Deleting those is the owner's choice.

#### Changing status: `set-status`

Agents and the engine change status **only** through one agent-team command, `.agent-team/bin/set-status <issue> "<status>"`. Agents get it as an allowed tool. Who is acting comes from the `AGENT_TEAM_ACTOR` environment variable (default `agent`), which the engine sets for its own steps. It isn't a flag, so an agent's allowed command can't claim to be the engine.

- **One place for the rules:** the allowed transitions are catalog data (below), so the script checks each change against them. An agent can't skip a stage, and an issue never ends up with two statuses or none.
- **Atomic:** it replaces the old status with the new one in a single request, so the status is never missing between two edits.
- **Gates stay inline:** a status change toward a stage after a gate still needs the gate label. The engine's inline check refuses to start that stage without it, as it does for designs now.
- **Not a security boundary:** agents also have `gh`, so one could edit labels directly. `set-status` keeps honest work correct. The guardrails in §7 stop dishonest work.

A sweep in `pipeline.yml` reports any open issue whose status labels break "exactly one" and fixes what it safely can. The coordinator's digest lists the rest.

#### How an issue moves

Between stages:

```mermaid
flowchart LR
  file([Owner files an issue]) --> triage
  idea(["/add-idea"]) --> triage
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
  working --> asking: the architect asks the owner
  asking --> todo: the owner answers
  todo --> blocked: external dependency
  blocked --> todo: a human clears it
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

[`catalog/transitions.yml`](catalog/transitions.yml) lists every allowed change as a `from`, a `to` and who may make it (`by`). Patterns use `‹r›` for the current status's role, `‹next›` for a role whose stage may come next, and `‹any›` for any active role. For example:

```yaml
- { from: "‹r›: to do", to: "‹r›: working", by: [engine] } # claim
- { from: "‹r›: working", to: "‹next›: to do", by: [agent] } # handoff, never to backlog
- { from: "pm: working", to: "‹next›: backlog", by: [agent] } # triage of a new P2 or P3
- { from: "‹r›: blocked", to: "‹r›: to do", by: [owner] }
```

**The readable, complete list.** `test/golden/transitions.<repo>.txt` spells out every move the rules allow, one per line, for a repo like the app, one like the backend, and a minimal one. For example: `architect: working → qa: to do  (agent)`. The tests compare the rules against it, so any rule change shows up in the PR as a diff of plain-English moves. `test/golden/labels.<repo>.txt` does the same for every label, with its color and description.

Each stage in `stages.yml` lists its possible `next` stages, for example triage → design, tech plan or develop. A switched-off stage is removed from every `next`, so the backend's triage can't send anything to the designer.

#### Other protocol

- **Comment prefixes:** `**[<Role>] <Kind>:**`, such as `**[Architect] Needs human:**`. Kinds: `Needs human`, `Handoff`, `Applied`, `Artifact`, `Progress`.
- **Issue body lines:** `Depends on: #N`.

Priority lives only in the `P0`–`P3` label. The `Priority: Pn` body line goes, so there's one source for it.

**Decision (status shape):** one `<role>: <state>` label (proposed: an issue has exactly one, and a change is one swap), or two labels, `role: <x>` plus `state: <y>`. Two labels need only about 11 instead of about 30, but they have to be kept in step with each other.

## 6. Example files

### 6.1 agent-team: a public workflow

```yaml
# agent-team/.github/workflows/pipeline.yml
name: Pipeline

# Public. Moves issues through the active stages. Interface: no inputs, one optional secret.
on:
  workflow_call:
    secrets:
      CLAUDE_CODE_OAUTH_TOKEN:
        required: false

jobs:
  team:
    uses: ./.github/workflows/_team.yml          # resolves the pin, validates config, plans stages

  stage:
    needs: team
    if: needs.team.outputs.stages != '[]'
    strategy:
      fail-fast: false
      matrix:
        stage: ${{ fromJSON(needs.team.outputs.stages) }}   # only the stages this event should run
    uses: ./.github/workflows/_agent.yml
    secrets: inherit                                  # within agent-team only: the caller already scoped it
    with:
      team_sha: ${{ needs.team.outputs.sha }}
      role: ${{ matrix.stage.role }}
      queue_label: "${{ matrix.stage.handle }}: to do"
      task: ${{ matrix.stage.task }}
      gate: ${{ matrix.stage.gate }}
```

Inside agent-team, `uses: ./.github/...` resolves against agent-team at the same commit, so the internal workflows are always the ones that shipped with the public one.

### 6.2 agent-team: the engine resolving the team

```yaml
# agent-team/.github/workflows/_team.yml (excerpt)
on:
  workflow_call:
    outputs:
      sha:    { value: "${{ jobs.resolve.outputs.sha }}" }
      config: { value: "${{ jobs.resolve.outputs.config }}" }
      stages: { value: "${{ jobs.resolve.outputs.stages }}" }

jobs:
  resolve:
    runs-on: ubuntu-latest
    permissions: { contents: read, id-token: write }
    outputs: …
    steps:
      # Inline on purpose: it must run before agent-team is checked out. Illustrative until the §4.2 spike.
      - id: pin
        run: |
          token=$(curl -sfH "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$ACTIONS_ID_TOKEN_REQUEST_URL" | jq -r .value)
          echo "sha=$(cut -d. -f2 <<< "$token" | base64 -d 2>/dev/null | jq -r .job_workflow_sha)" >> "$GITHUB_OUTPUT"
      - uses: actions/checkout@<sha> # v7.0.1
        with: { repository: nehoraigold/agent-team, ref: "${{ steps.pin.outputs.sha }}", path: .agent-team, persist-credentials: false }
      - uses: ./.agent-team/actions/load-config      # reads config.yml from the default branch, validates, prints JSON
        id: config
      - uses: ./.agent-team/actions/plan-stages      # catalog + config + event → the stages to run
        id: plan
        with: { config: "${{ steps.config.outputs.json }}" }
```

### 6.3 scaredy-cat-backend: entry points

```yaml
# scaredy-cat-backend/.github/workflows/agent-pipeline.yml
name: Agent pipeline

on:
  issues: { types: [labeled] }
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
    - cron: "30 7 * * *"         # coordinator
  workflow_dispatch:
    inputs:
      role: { type: choice, options: [qa-engineer, architect, coordinator] }
      task: { type: string, default: "" }

permissions:
  contents: read
  issues: write
  pull-requests: write
  id-token: write
  actions: read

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
          || 'coordinator' }}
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
- Untrusted text never reaches `run:` through `${{ }}`. The secret reaches only the agent step.
- Least-privilege `permissions:` per job. Upper limits on turns and timeouts.

**Where checks live:** inline in an agent-team workflow, or in an agent-team script or action at the pinned commit (§4.2). Never in calling-repo files.

**What a calling repo can tighten:** `intake.authors: owner`, a shorter `tools` list, `gates.tech-plan: always`, stages switched off. The schema allows only values that are equal to or stricter than the defaults, except for `tools`, which must match the catalog's allowed patterns. A pattern that grants a shell (`Bash(*)`, `Bash(bash:*)`, `Bash(sh:*)`) or a network tool (`curl`, `wget`) is rejected.

**Decision:** where does the owner's delegate account (today user id `373415601`, hardcoded) belong? It's per owner, not per repo, so I propose agent-team's own config for v1, at the cost of agent-team serving only this owner until it's a setting.

## 8. What needs a human

**Always (agent-team):** merging, guardrail and platform changes, unclear requirements, disagreements between agents (escalated by the coordinator), and the review round limit.

**Per repo, as gates.** A gate is an owner checkpoint after a stage. It's enforced inline by the engine, so the issue can't move on without the owner. The design gate the app uses today becomes the general mechanism:

| `gates.<stage>` | Effect |
|---|---|
| `off` | The stage hands off by itself. |
| `when-flagged` | The role decides. If its output includes an owner decision, it posts `Needs human` and sets `<role>: asking owner`, and the issue waits for `gate: <stage> signed off`. Otherwise it hands off. |
| `always` | Every issue waits for `gate: <stage> signed off` (or `gate: <stage> minor`, which the role may use for trivial changes, as with design today). |

Sign-off comes from the owner's `approved` reply, which `resume.yml` turns into the label, as it does for designs now.

**Backend:** `tech-plan: when-flagged` matches its CLAUDE.md ("routine implementation details don't need a question"). With `always`, the owner approves every plan, even for a one-line fix. Your call, any time before the backend goes live.

## 9. Versioning and upgrades

- **Tags:** agent-team tags releases `vMAJOR.MINOR.PATCH`. **Major** is a breaking change to an entry point, a public interface, the config schema, the Setup interface or the protocol. **Minor** adds without breaking. **Patch** changes nothing that a repo relies on.
- **Pins:** entry points pin the full SHA with the tag in a comment. Dependabot (`github-actions` ecosystem) or Renovate opens the bump PRs, and the owner reviews them, since the agent reviewers skip workflow changes.
- **Contract version:** `config.yml` has `version:`. A major release that changes the schema ships `config.v2.json` and a migration note. The engine supports the current and previous version for one major release.
- **`CHANGELOG.md`:** each release lists what calling repos must change.

## 10. Local tooling

**v1:** local skills live in each calling repo. agent-team ships no local tooling, except `/platform`, which changes agent-team itself and calling repos' `.github/agent-team/`.

**The boundary, using `/status-report`:** the report mixes two kinds of facts.

| Status-report row | Kind of fact | Belongs to |
|---|---|---|
| Approve #N when CI is green and it has every review label | Protocol: which review labels exist | agent-team |
| Answer #N: quotes the last `Needs human` | Protocol: comment prefixes | agent-team |
| Run /platform for `platform: to do` | Protocol | agent-team |
| Fix main when `ci.yml` failed | Repo: its CI workflow (already in `config.ci`) | calling repo |
| Approve design #N, link the `/design` Artifact | Protocol (design gate) + repo tooling (`/design`) | split |

**The rule for v1:** a local skill may restate *its own* repo's facts. For protocol facts, it reads the protocol and the repo's config instead of hardcoding label names, so a contract change can't silently break it.

**Later:** agent-team ships the protocol part of shared skills (status, add-idea, open-issue) as a Claude Code plugin. Calling repos add their own rows or steps through a documented extension point. That waits until a second repo's skill shows what really is shared.

## 11. Onboarding a calling repo

1. Copy `templates/` into the repo: the entry points, `config.yml` and a stub `setup/action.yml`.
2. Fill in the config, the setup action and the role add-ons. Make sure the docs the roles need exist (`CLAUDE.md`, `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md`).
3. `gh secret set CLAUDE_CODE_OAUTH_TOKEN`, and install the Claude GitHub App without `workflows` permission.
4. Run the `labels` job, then run the pipeline once on a test issue. An existing repo (the app) also runs its one-time label migration: each issue's old labels become one status label plus prefixed type, priority and area labels, and the migration reports anything it can't map.
5. Update the repo's `CLAUDE.md`. For the backend, "no unattended agents" changes.

## 12. agent-team's own engineering

### Testing without Claude

An agent's *judgment* can only be tested by running it, which spends tokens. Everything *around* the agent is deterministic, and that's where a broken guardrail or lost issue would come from. So the design keeps the two apart, and tests the deterministic part hermetically: no network, no GitHub, no Claude.

| Layer | What's tested | How |
|---|---|---|
| **Rules** (catalog) | Catalog invariants; every transition and label for each kind of repo | Unit tests on the real catalog files. Golden files list **every** (status, target, actor) combination: 3,780 for a repo like the backend and 5,280 for one like the app, all checked. |
| **Logic** (`src/`) | Status parsing, transition policy, label generation, config validation, the use cases | Unit tests, with in-memory fakes for the `IssueLabels` and `RepoLabels` interfaces |
| **Adapters** (`gh`, `git`) | The exact `gh api` calls and request bodies; reading the config from `origin/<default>`, never the checkout | A fake `gh` function; a throwaway git repo whose checkout was changed to differ from `origin/main` |
| **Commands** (`bin/`) | What an agent or workflow really runs: arguments, exit codes, output | End-to-end runs of the real scripts, with a fake `gh` program first on `PATH` that keeps issues and labels in a JSON file |
| **Workflows** | Guardrails on every workflow file: SHA pins, top-level `permissions:`, no persisted credentials, no `${{ github.event.* }}` in `run:`, a timeout on every job | Static tests that parse each YAML file |

**The rule that makes this work:** a workflow step holds no logic. It calls a `bin/` command, so each decision a workflow makes has a unit test.

**Coverage:** 100% of lines, branches, functions and statements in `src/`, enforced in CI by `c8`, including code that runs in child processes. Interface-only files are checked to stay free of runtime code.

**What's left, and how it's covered:**
- **Agent judgment** (did the architect write a good plan?): the owner's review, as today. A later option is a small, opt-in, token-spending smoke suite against a sandbox repo, run by hand before a release.
- **GitHub's real behavior** (that the API matches what the fake `gh` assumes): a sandbox calling repo, whose pipeline runs against a release candidate before it's tagged.

### The rest

- **CI:** `npm run check`: Prettier, TypeScript, and every test with coverage. `actionlint` joins it once real workflows exist.
- **Changing a rule:** edit the catalog, run `UPDATE_GOLDEN=1 npm test`, and read the golden diff. It's the plain-English record of what changed.
- **Who changes it:** only the owner merges. The platform engineer works on it locally, and no agent runs on agent-team itself in v1.

## 13. Open decisions

1. **The token's default** (§5.7): A, each repo stores it (recommended), or B, a GitHub organization with an org secret.
2. **Finding the pin** (§4.2): confirm `job_workflow_sha` in a spike, or fall back to a `team_ref` input.
3. **Entry point granularity** (§5.2): one file per concern (proposed), or fewer files.
4. **The owner's delegate account** (§7): agent-team config (proposed), or a per-repo setting.
5. **Backend tech-plan gate** (§8): `when-flagged` (proposed) or `always`.
6. **Migration order:** the backend first (proposed: it's new, so the engine proves itself without risk to the app's working pipeline), then the app.
7. **Status shape** (§5.8): one `<role>: <state>` label (proposed), or a `role:` label plus a `state:` label.
