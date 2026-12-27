# Privacy policy: aws-devkit

**Last updated:** 2026-12-27

**Repository:** https://github.com/mohitkale/aws-devkit

**Maintainer:** Mohit Kale

## Summary

This open source Claude Code plugin is distributed under the MIT License. It has no online service, analytics or telemetry. When you use it inside **Claude Code**, how prompts, tool use and related data are handled is governed by **Anthropic** for the Claude product and account you use.

## What this plugin is

A developer plugin for **Amazon Web Services** workflows, such as IAM and S3 reviews, Lambda, ECS, EKS, Terraform, AWS CDK and CloudWatch.

## Data this plugin collects

None. The maintainers **do not** receive your source code, AWS data or Claude conversations through this plugin. It is a set of local files that Claude Code runs on your machine.

## What runs on your machine

**Session start hook.** Reads file names, and the first part of Terraform, YAML and JSON files, in the current folder and a few common subfolders. It adds a short note to your Claude Code session.

**Approval hook.** Looks at each Bash command before it runs, and at the path of each file Claude is about to read. It stays silent unless the command would change AWS or print a credential. When a command would change AWS, the hook runs `aws sts get-caller-identity` with the profile that the command uses, and `aws configure get region`, so it can show you the target. For `kubectl` and `helm`, it reads the name of the current context.

**Follow-up hook.** Looks at a Bash command and its output after it runs, and may add a reminder.

**Audit scripts.** Run only when you use an audit skill or command. They call read-only AWS APIs through your AWS CLI. IAM policies and the credential report stay in memory and are not written to disk.

**Other agents.** Outside Claude Code, only the skills and their audit scripts run. The hooks do not. The company behind the agent you use then handles your prompts and tool results, under its own terms.

**Credentials.** The plugin never opens your AWS credentials file. The AWS CLI finds credentials by itself. The plugin does not print, store or send them.

## What reaches the AI provider

Text that a hook or script adds to your session becomes part of the conversation. In Claude Code, that goes to Anthropic. That can include account ids, role names, bucket names, policy details and log lines. If you may not share that information with the provider, do not run the audits or live diagnostics on that account.

## Third parties

- **AWS** receives the API calls you approve, and the read-only calls described above. Use is subject to your agreement with AWS.
- **GitHub** hosts this source code. Use of GitHub is subject to the [GitHub Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-privacy-statement).
- **Anthropic** provides Claude Code. Use is subject to [Anthropic's Privacy Policy](https://www.anthropic.com/legal/privacy) and any terms that apply to your workspace or organization.

## Children

This plugin is a professional developer tool and is not directed at children.

## Changes

We may update this file when distribution or behavior materially changes. The current version always lives at `PRIVACY.md` in the repository root.

## Contact

Please use the repository issue tracker for support, bug reports and privacy questions. Do not include credentials or account data in an issue.
