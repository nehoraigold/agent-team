# Testing

`CONTRACT.md` §12 is the strategy: what each layer tests and how. This file is how to run and write the tests.

## Running

The tests need Node from `.nvmrc`, `git` and `jq` (GitHub's Ubuntu runners have all three).

- `npm run check` is what CI runs: Prettier, `tsc`, then every test under `c8` with 100% coverage of `src/`. CI also runs actionlint on `.github/workflows/` and `templates/.github/workflows/`, and the pin probe. Every push to `main` gets its own CI run that no later push cancels, because it's the only run that tests the merged code. A new push to a PR cancels that PR's older run. `test/workflows.test.ts` holds this rule.
- `npm run test:fast` runs the tests without coverage. `node --test test/<file>.test.ts` runs one file.
- `npm run golden` rewrites `test/golden/` and the generated diagrams in `WORKFLOW.md` after an intended change. Read the diff: it's the plain-English record of what changed.

## Writing

- Tests use the Node test runner and `node:assert/strict`.
- Engine tests run against `FakeGitHub`, adapters against a fake `gh`, and commands through their `main` with temporary event files. Never call GitHub, Claude or the network.
- Workflow guardrails are static tests on the YAML (`test/workflows.test.ts`, `test/contract.test.ts`). A new guardrail gets a test there.
- Name acceptance tests with their case id: `AC-1: …`.

## Replaying past reviews

`bin/replay-reviews` runs the architect's and QA's reviews of 10 past PRs again, with the instructions and models in the current checkout. It shows whether a change to them made the reviews better or worse. Only the owner runs it, because every review costs money (an estimated $5 for one pass, and $3 at most per review).

**When:** before moving a pin that changes `roles/architect.md`, `roles/qa-engineer.md`, `WORKFLOW.md` or either model.

1. **See what it would run.** `bin/replay-reviews` prints the number of reviews, and starts none.
2. **Measure the new version twice,** from a checkout of it: `bin/replay-reviews --run --passes 2`. The difference between the two passes is chance.
3. **Measure the version at the pin** with the same command and cases, in a worktree where only the measured files are the pin's:

   ```bash
   git worktree add --detach ../old-reviewers && cd ../old-reviewers && npm ci
   git checkout <pin> -- roles WORKFLOW.md CLAUDE.md catalog/roles.yml .github/agent-team/roles
   bin/replay-reviews --run --passes 2
   ```

   Only a difference bigger than the one between two passes means something. Then remove the worktree with `git worktree remove --force`.

**Reading the result.** Each line gives the known items found, the extra ones, the turns and the cost:
- **missed:** a known item that the review didn't report. Check the review's wording before you blame the change: an item counts as found only if its file and text match the case's patterns.
- **extra:** a blocking item that isn't in the case. It's either a false blocker or a real bug the case should list.
- **no verdict:** the review ran out of turns or money, or Claude reported an error, which the line gives.

If a review can't start at all, the run stops once the other review of that PR has ended, and still prints what it scored.

**The cases** are in `evals/reviews.yml`, each with the commit reviewed and every blocking item the original reviews found. Add one when a review finds, or misses, a real bug. Its comments say what to leave out, and a test holds each pattern to the original wording.

**How a replay differs from a real review:** the agent can only read files. It has no shell, `gh` or GitHub token, so it can't comment, label or push. It also can't run tests, or read the PR's description and issues. Compare replays only with replays.
