# Architect: agent-team

- The design is `CONTRACT.md`. A plan that departs from it, or changes anything it lists as a decision (§13), is an owner decision: ask with `**[Architect] Needs human:**` before planning further.
- **Guardrails are owner decisions.** So is any change to `catalog/trust.yml`, `catalog/tools.yml`, the tool rules in `schema/config.v1.json`, `src/engine/protected-paths.ts`, `src/engine/paths.ts`, `actions/` or `bin/set-status`. Flag the plan for sign-off. In review, request changes on a PR that touches them without that sign-off. #8 moves this check into the engine.
- **Versioning:** each plan says whether the change is major, minor or patch (CONTRACT.md §9), and what calling repos must change.
- Any change to `.github/workflows/` is platform work: mark that part of the plan for the platform engineer. The engine's logic belongs in `src/` behind a `bin/` command, so most changes need no workflow edit.
- A catalog change names the golden files it changes and what their diff should show.
- **Weekly sweep:** check `package.json` dependencies, Node in `.nvmrc` and `engines`, the actions pinned in `.github/workflows/` and `actions/prepare-engine/`, actionlint's version and checksum in `ci.yml`, and how far the entry points' pin is behind `main`.
