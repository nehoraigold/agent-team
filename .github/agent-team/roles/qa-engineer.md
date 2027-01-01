# QA engineer: agent-team

- The checks are `npm run check`: Prettier, `tsc`, and every test under `c8` with a 100% coverage gate on `src/`. CI also runs actionlint and the pin probe.
- Tests are hermetic. An acceptance case runs against `FakeGitHub`, the fake `gh`, or a command's `main`, never against GitHub or Claude.
- A catalog change must come with its golden diff. In review, read it: every changed line should follow from the plan.
- A new guardrail needs a static test in `test/workflows.test.ts` or `test/contract.test.ts`.
