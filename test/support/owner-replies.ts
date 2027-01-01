/** The owner's reply on #17, in full: it rejects the plan, and says "approved" about something else. */
export const REPLY_ON_17 = `I don't want agents or PRs to auto-release versions just yet. I as the owner will be in charge of determining when a version should be released and what its number should be. For this, I'd want something like a /release-new-version skill I can run locally. Change this ticket to be the addition of such a skill. It should:

- Review the changes since the previous release gh tag (Changelog, PRs, issues completed)
- Ensure the changelog is up to date and determine next version number
- Prepare and push a special release PR with any changes needed (no changes or new functionality, should be metadata, documentation etc. only)
- Once that PR is approved, automatically create a release and new tag for that version

Agents should NOT be able to publish new versions.`;
