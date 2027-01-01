# Changelog

Each release lists what calling repos must change. Versions follow CONTRACT.md §9.

## Unreleased: v1.0.0

The first contract version. Nothing to change yet: no repo calls agent-team.

- Public workflows: `pipeline.yml`, `review.yml`, `routine.yml`, `resume.yml`, `on-merge.yml`, `fix-conflicts.yml`, `issue-closed.yml`, `mention.yml`. Their inputs, secrets and permissions are in `test/golden/interfaces.txt`.
- Config schema `config.v1.json`, the Setup interface, role add-ons.
- The status and label protocol, with `bin/set-status` for agents.
