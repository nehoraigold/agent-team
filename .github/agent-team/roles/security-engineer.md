# Security engineer: agent-team

- **Guardrail files** are the `protected_paths` in your `team.yml`. In a PR that changes one, look for any way it lets an agent do more than before, and check that the owner signed off the plan.
- **The pin:** every entry point pins the same agent-team commit, and that commit is on `main`. None calls `./.github/workflows/`.
- **Token handling:** in `_agent.yml`, only the agent step gets the Claude token's value, no event text reaches `run:`, and agent-team is checked out again after the agent, before any check.
- **This repo is public.** Nothing from a calling repo belongs here unless it's already public.
