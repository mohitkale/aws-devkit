---
name: iam-audit
description: Audit AWS IAM for least privilege. Use when the user asks to review IAM policies, roles, users or access keys, find who has AdministratorAccess, check a policy JSON file for wildcards or privilege escalation, review a GitHub Actions OIDC trust policy, or prepare an AWS account for a security review. Read-only.
argument-hint: "[profile | path/to/policy.json]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/iam-audit.js" *) Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/whoami.js" *) Bash(aws accessanalyzer list-analyzers *) Bash(aws accessanalyzer list-findings-v2 *) Bash(aws accessanalyzer validate-policy *) Bash(aws iam get-service-last-accessed-details *) Read Grep Glob
---

# Audit AWS IAM

Find access that is broader than it needs to be, and say what to do about it. Never change IAM.

## Inputs

`$ARGUMENTS` is one of:

- a policy JSON file: check it offline. No AWS account is needed.
- an AWS profile name: audit that account.
- empty: audit the account the CLI points at now.

## Check a policy file

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/iam-audit.js" --policy path/to/policy.json
```

Repeat `--policy` for more files. Identity policies and role trust policies are both understood. For policies inside Terraform, CDK or CloudFormation, read the source and apply the same rules by eye.

If the user is signed in, AWS can also check the grammar and give its own warnings:

```bash
aws accessanalyzer validate-policy --policy-type IDENTITY_POLICY --policy-document file://path/to/policy.json
```

## Audit an account

1. Show the target, and stop if it is not the account the user meant:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/whoami.js" --profile <profile>
   ```

2. Run the audit:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/iam-audit.js" --profile <profile>
   ```

   The script reads the account's authorization details and the credential report. It keeps them in memory and writes nothing to disk. AWS builds the credential report on request, which changes no resource. The AWS managed policy `SecurityAudit` covers the permissions it needs.

3. Optional: see what IAM Access Analyzer already found about access from outside the account. Findings are per Region.

   ```bash
   aws accessanalyzer list-analyzers --profile <profile> --region <region>
   aws accessanalyzer list-findings-v2 --analyzer-arn <arn> --profile <profile> --region <region>
   ```

## Judge the findings

The script applies fixed rules. Add context before you report:

- **Admin roles**: a break-glass role or an IAM Identity Center admin permission set can be correct. Ask who can use it. A CI role with `AdministratorAccess` is almost never correct.
- **External accounts**: look for the vendor in the role name, tags or description. Say "unknown account" if you cannot tell. Do not guess the owner.
- **Unused roles**: tracking covers at most 400 days, and a yearly job can look unused.
- **Conditions**: the script lowers the severity when a statement has a condition. Read it, and raise the severity again if it narrows nothing.

For narrower choices, read `${CLAUDE_PLUGIN_ROOT}/reference/iam-risky-permissions.md`.

## Output

```
IAM audit: account 111122223333, read as role SecurityAudit

Critical
- role github-deployer has AdministratorAccess, and any repository in example-org can assume it.
  Risk: one compromised workflow controls the account.
  Fix: limit the trust to repo:example-org/shop:ref:refs/heads/main, then replace the policy.

High
- ...

Not checked
- SCPs, permissions boundaries and most resource policies.
```

Combine findings about the same principal, as above. Put the ones that chain together first. Give each finding a risk and a fix, and always include what was not checked.

## Rules

- Do not run a fix. Show the command or policy change, and let the user apply it.
- Do not print access key ids or secrets.
- Never call an account "secure". Say which checks found nothing.
- Suggest removing access in steps: deactivate, wait, then delete.
