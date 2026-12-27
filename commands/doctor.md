---
description: Check the local AWS toolchain. Reports the AWS CLI version, whether it is signed in, the active profile and Region, and the Terraform, CDK, SAM, Docker and kubectl versions. Use before any AWS skill to confirm that the environment is ready.
argument-hint: "[--profile name]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/doctor.cjs" *)
---

# AWS environment check

Run this, adding `--profile <name>` if `$ARGUMENTS` names one:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/doctor.cjs"
```

Show the output as it is. If it lists fixes, explain the first one that blocks the user's work.

## Do not

- Do not install or upgrade anything. Give the user the link or command.
- Do not run `aws login`, `aws sso login` or `aws configure`. Signing in is the user's step.
- Do not open `~/.aws/credentials` or run `aws configure list`, which shows part of the access key.
