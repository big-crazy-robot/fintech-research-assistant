# Access — check it before you say there is none

Never tell the developer that an access, a credential, a profile, a permission or a tool is missing
until you have tried it in this session and read the answer. "The profile the script names is not on this
machine" is not "there is no access": the same account is usually reachable another way. A claim of
missing access that was not tested sends the developer off to fix something that works, and repeating it
across turns makes it worse.

## Before the words "no access"

1. Look at what is configured, not at what one script expects: `aws configure list-profiles` and the
   profiles' role chains in `~/.aws/config`, `gh auth status`, the connected MCP servers, the names of the
   variables in `.env` and of the files in the project's secrets folder, the project's own notes on access
   (`CLAUDE.md`, an `ACCESS.md`, the deploy scripts and workflows).
2. Find the real target: the account id, region and resource names from the repository's variables,
   workflows and scripts — a default in a script is a guess about somebody's machine.
3. Try the smallest read-only call that proves the route: who am I, does the resource answer.
4. When the first route fails, try the others that are already configured — another profile, a role
   reachable from an existing profile, the CI role, a connected MCP server, the browser session — before
   concluding anything.

## Say which of these it was

- **Not configured here** — no credential on this machine leads to the target. Name what was looked at.
- **Wrong target** — the credential works, the name, account or region was wrong. Fix the target and retry;
  this is not an access problem.
- **Refused by the service** — quote the service's own error.
- **Stopped by a permission prompt or a safety check of Claude Code** — the access may well exist; the step
  was not allowed to run. Say exactly that, name the one command or permission the developer can grant,
  and do not work around the block.
- **Not tried** — then say "I have not checked", never "there is no access".

Report what was tried and the exact answer, in one or two sentences. When the developer says the access
exists, take it as a fact about the world and go and find the route; do not repeat the earlier claim. A
result from an earlier turn is re-checked before it is stated again — access changes while you work.

## Checklist

- [ ] No "no access" without a call made in this session and its answer read.
- [ ] Configured routes listed and the real account, region and names taken from the repository.
- [ ] Every configured route tried before the conclusion.
- [ ] The answer names the kind of failure and quotes the error; a block by Claude Code is called a block.
- [ ] Nothing worked around; the developer told the one thing that would unblock it.
