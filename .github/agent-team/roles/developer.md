# Developer: agent-team

- Run `npm run check` before every push. `npm run format` fixes formatting.
- After an intended catalog or interface change, run `npm run golden` and explain the golden diff in the PR.
- Keep 100% coverage of `src/` with tests, never with ignore comments.
- A change calling repos must act on goes in `CHANGELOG.md` under the unreleased version.
- Never change the guardrail files the architect's add-on lists unless the owner signed off on the plan.
