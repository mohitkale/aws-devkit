---
description: Run the full read-only AWS audit in one command. Combines doctor, whoami, the IAM audit and the S3 public-access check into a single report. Use before a release, a handover or a security review, and only when explicitly asked.
argument-hint: "[--profile name]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/doctor.cjs" *) Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/whoami.cjs" *) Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/iam-audit.cjs" *) Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/s3-public-check.cjs" *) Read
---

# Full AWS audit

One account, read-only, one report. If `$ARGUMENTS` names a profile, add `--profile <name>` to every command.

## Steps

1. Check the tools and the target. If the CLI is missing or signed out, stop here and say so.

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/doctor.cjs"
   node "${CLAUDE_PLUGIN_ROOT}/scripts/whoami.cjs"
   ```

2. Tell the user which account you are about to audit.

3. Run both audits. They do not depend on each other, so run them at the same time. If one fails, note why and carry on with the other.

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/iam-audit.cjs"
   node "${CLAUDE_PLUGIN_ROOT}/scripts/s3-public-check.cjs"
   ```

4. Combine the results. For narrower IAM choices, read `${CLAUDE_PLUGIN_ROOT}/skills/aws-iam-audit/references/iam-risky-permissions.md`.

## Output format

```
AWS full audit
==============
Account: 111122223333 (example-prod)     Read as: role SecurityAudit
Region:  eu-west-1                       AWS CLI: 2.44.8

Fix first
---------
1. [critical] role github-deployer has AdministratorAccess, and any repository in example-org can assume it.
   Fix: name the repository and branch in the trust policy, then replace the policy.
2. [high] bucket site-assets is public through its bucket policy (s3:GetObject).
   Fix: confirm that this is intended. If not, turn on Block Public Access.

Other findings
--------------
IAM: 1 high, 4 medium, 2 low
S3:  1 bucket not fully checked (AccessDenied on the policy status)

Not covered
-----------
SCPs, permissions boundaries, object ACLs, and every service other than IAM and S3.
```

Keep the report under 80 lines. Put at most five items under "Fix first", ordered by real risk. If nothing was found, say which checks ran and found nothing. Do not say that the account is secure.

## Do not

- Do not run any command that changes AWS, even to fix a finding. Offer the fixes afterwards.
- Do not switch profiles or audit more than one account.
- Do not save the report to a file unless the user asks. It describes the account's weak points.
