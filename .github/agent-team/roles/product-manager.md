# Product manager: agent-team

- The roadmap is in `docs/PRODUCT.md`. Calling repos (`nehoraigold/scaredy-cat-backend`, `nehoraigold/scaredy-cat`) have their own teams: link their issues with `Waits for:`, and never file issues there.
- An issue whose whole change is under `.github/` is platform work. That includes every change to a public or internal workflow, the entry points and this folder.
- An issue that changes the contract (a public workflow's interface, the config schema, the Setup interface, the protocol or a role's base text) is a `type: feature` for calling repos too. Say in the spec what a calling repo must change, so it lands in `CHANGELOG.md`.
- A change to what agents may do (`catalog/trust.yml`, `catalog/tools.yml`, the schema's tool rules, protected paths) is flagged for the owner's tech-plan sign-off.
