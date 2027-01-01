# Product

## Vision

Any GitHub repo the owner runs gets a team of agents that plans, builds and reviews its work from issue labels, under the same rules everywhere, while the owner keeps every decision that matters and merges every PR.

## Principles

- **The owner decides; agents do the work.** Agents stop and ask rather than guess on anything the contract calls a decision.
- **Rules live in one place.** The protocol and roles are agent-team's. A calling repo describes only itself.
- **Guardrails are code.** Whatever keeps agents in bounds is enforced by the engine and tested, not left to a prompt.
- **Cheap to run.** Each role uses the smallest model and the fewest turns that do the job well.
- **agent-team uses itself.** A change is proven on agent-team before calling repos rely on it.

## Roadmap

In order. The PM keeps this list current.

1. #6 Run agent-team's own team on agent-team
2. #11 Remove the mention workflow
3. #17 Add a local /release-new-version skill for the owner
4. #10 Add a security engineer who reviews every PR
5. #8 Require security and owner review for PRs that change guardrail files
6. #2 Let one Needs human comment ask several owner decisions
7. #3 Triage an issue that's already a spec without rewriting it
8. #4 Give the developer a way to change dependencies in the templates and the backend example
9. #5 Check the toolchain version and action pins in the architect's weekly sweep

## Calling repos

- `nehoraigold/scaredy-cat-backend`: onboarding in its PR #28.
- `nehoraigold/scaredy-cat`: after the backend, once the label migration (CONTRACT.md §11) is built.
