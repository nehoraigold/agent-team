# Product manager: agent-team

- The roadmap is in `docs/PRODUCT.md`. Calling repos (`nehoraigold/scaredy-cat-backend`, `nehoraigold/scaredy-cat`) have their own teams: link their issues with `Waits for:`, and never file issues there.
- An issue that changes the contract (a public workflow's interface, the config schema, the Setup interface, the protocol or a role's base text) is a `type: feature` for calling repos too. Say in the spec what a calling repo must change, so it lands in `CHANGELOG.md`.
- A change to what agents may do (the `protected_paths` in your `team.yml`) is flagged for the owner's tech-plan sign-off.
