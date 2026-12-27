# Changelog

All notable changes to this plugin are documented here.

The format is based on Keep a Changelog, and this plugin uses semantic versioning.

## [1.1.0] - 2026-12-28

### Added

- The skills follow the open Agent Skills format, so Codex, Cursor and other agents can load them. They have not been tested inside those agents. Install them with `npx skills add mohitkale/aws-devkit`.
- Every skill now tells the agent to show the account and Region, ask before each change, and keep credentials out of the conversation. Before, only the Claude Code hook did this.
- The README says which protections are automatic, and in which agent.
- A portable `plugin.json` in the root folder, next to the Claude Code one.
- `tools/sync-skills.js` copies the shared scripts into each skill, and `tests/skills.test.js` checks that each skill runs when its folder is copied alone.

### Changed

- Three skills have clearer names, because some agents show only the name: `iam-audit` is now `aws-iam-audit`, `container-deploy` is `aws-container-deploy`, and `iac-template` is `aws-iac-template`. Use the new names in Claude Code too, such as `/aws-devkit:aws-iam-audit`.
- Scripts and library files end in `.cjs`, so they also run inside projects that use ES modules.
- The list of risky IAM permissions moved into `aws-iam-audit`.
- Claude Code now asks before it runs a skill's script, because the rule that allowed it worked only inside the plugin. The commands `doctor`, `whoami` and `full-audit` are still allowed as before.

## [1.0.0] - 2026-12-27

### Added

- Skill `iam-audit`: finds broad policies, privilege escalation paths, open trust policies, unused roles, old access keys and missing MFA. Also checks a single policy file offline.
- Skill `s3-public-check`: decides whether each bucket is public from its policy, ACL, access points, object ownership and Block Public Access settings.
- Skill `aws-debug`: diagnoses Lambda, ECS, EKS, load balancer and AccessDenied failures with the AWS CLI and CloudWatch.
- Skill `lambda-scaffold`: AWS SAM templates with handlers and tests for a Node.js HTTP API and a Python SQS consumer.
- Skill `container-deploy`: ECS on Fargate, ECS Express Mode and EKS, with templates.
- Skill `iac-template`: Terraform and AWS CDK templates with private defaults.
- Commands `doctor`, `whoami` and `full-audit`. All three are read-only.
- Agents `aws-forensics` (finds root causes, changes nothing) and `aws-iac-author` (writes infrastructure code, has no shell).
- PreToolUse hook that asks before a command changes AWS and shows the account, identity, Region and profile. It blocks commands that would print credentials.
- SessionStart hook that recognises Terraform, CDK, SAM, CloudFormation, ECS and EKS files.
- PostToolUse and PostToolUseFailure hook with follow-up checks and hints for common errors.
- Reference `iam-risky-permissions.md` with narrower choices for broad policies.
- Tests that run against stub CLIs, so no AWS account is needed.
- `tests/check-aws-docs.js`, which compares every AWS CLI command in the plugin with the current AWS CLI reference.
