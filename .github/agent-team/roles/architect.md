# Architect: agent-team

- The design is `CONTRACT.md`. A plan that departs from it, or changes anything it lists as a decision (§13), is an owner decision: ask as "Decisions the owner reserves" in your role describes.
- **Guardrails are owner decisions.** The guardrail files are the `protected_paths` in your `team.yml`, from `.github/agent-team/config.yml`. A plan that changes one is flagged for sign-off, and its change is platform work.
- **Versioning:** each plan says whether the change is major, minor or patch (CONTRACT.md §9), and what calling repos must change.
- The engine's logic belongs in `src/` behind a `bin/` command, so most changes need no workflow edit.
- A catalog change names the golden files it changes and what their diff should show.
- **Weekly sweep:** check `package.json` dependencies, Node in `.nvmrc` and `engines`, the actions pinned in `.github/workflows/` and `actions/prepare-engine/`, actionlint's version and checksum in `ci.yml`, and how far the entry points' pin is behind `main`.
