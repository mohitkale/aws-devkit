---
description: Show which AWS account, role and Region the next command would use. Use before any operation that changes AWS, so the user can confirm the target. Read-only.
argument-hint: "[--profile name]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/whoami.cjs" *) Bash(aws configure list-profiles *)
---

# Who am I in AWS right now?

Run this, adding `--profile <name>` if `$ARGUMENTS` names one:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/whoami.cjs"
```

Show the output as it is. If the user is choosing between accounts, list the profile names too:

```bash
aws configure list-profiles
```

End with how to switch, and let the user do it: add `--profile <name>` to a command, or run `export AWS_PROFILE=<name>` in the terminal before starting Claude Code.

## Do not

- Do not switch the profile, sign in or edit the AWS configuration.
- Do not print access keys, session tokens or the contents of files in `~/.aws`.
- Do not look up the account of every profile unless the user asks. Each lookup uses that profile's credentials.
