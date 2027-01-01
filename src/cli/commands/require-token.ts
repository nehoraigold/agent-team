import type { Command } from "./command.ts";
import { expectArgs } from "./command.ts";

/**
 * engine require-token: fails the run at once, with the fix, when the entry point didn't pass
 * CLAUDE_CODE_OAUTH_TOKEN. It reads only HAS_TOKEN ("true" or "false"), never the token itself.
 */
export const requireToken: Command = async (args, io) => {
  expectArgs(args, [], "require-token");
  if (io.env.HAS_TOKEN === "true") return;
  io.err(
    "::error::The entry point didn't pass CLAUDE_CODE_OAUTH_TOKEN. Set it with: gh secret set CLAUDE_CODE_OAUTH_TOKEN",
  );
  return 1;
};
