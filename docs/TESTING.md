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
