# AWS DevKit for Claude Code

A Claude Code plugin for AWS. It audits IAM and S3, debugs Lambda, ECS and EKS with CloudWatch, and writes Terraform, AWS CDK, Lambda and container deployment files with private, least-privilege defaults.

It is read-only by default. Before Claude runs a command that changes AWS, you see the account, role and Region it would hit, and you decide:

```text
AWS DevKit: this command changes something. Confirm the account and Region first.

Action:  aws s3api put-public-access-block
Account: 111122223333 as role PlatformAdmin
Region:  eu-west-1 (from profile setting)
Profile: prod
```

## Install

You need [Claude Code](https://code.claude.com/docs/en/setup), [Node.js](https://nodejs.org) 22 or later, and [AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html).

1. In Claude Code, run:

   ```text
   /plugin marketplace add mohitkale/aws-devkit
   /plugin install aws-devkit@aws-devkit-marketplace
   /reload-plugins
   ```

2. Sign in to AWS in your own terminal, with `aws login` or `aws sso login`.
3. Check the setup:

   ```text
   /aws-devkit:doctor
   ```

To try a local copy for one session without installing it:

```bash
claude --plugin-dir /path/to/aws-devkit
```

You can write templates and check policy files without an AWS account.

## What you can ask

| You want to | Run |
| --- | --- |
| Find risky IAM roles, users and policies | `/aws-devkit:iam-audit` |
| Know whether an S3 bucket is public | `/aws-devkit:s3-public-check my-bucket` |
| Find out why something fails | `/aws-devkit:aws-debug lambda create-order eu-west-1` |
| Create a Lambda function | `/aws-devkit:lambda-scaffold python sqs process-orders` |
| Deploy a container to ECS or EKS | `/aws-devkit:container-deploy ecs my-api` |
| Write Terraform or CDK | `/aws-devkit:iac-template terraform private S3 bucket and role` |
| Check the tools and sign-in | `/aws-devkit:doctor` |
| See the account, role and Region | `/aws-devkit:whoami` |
| Run every read-only check | `/aws-devkit:full-audit` |

You can also ask in plain words, such as "why does my ECS service keep restarting?"

## Examples

The outputs for the two audits come from the test fixtures in this repository. The accounts are not real.

### IAM audit

Check one policy file. This works offline:

```text
/aws-devkit:iam-audit ci-deployer.json
```

```text
Critical (1)
- [privilege-escalation] ci-deployer.json: statement Deploy allows iam:PutRolePolicy on every resource, which lets the principal grant itself more access.
  Fix: Scope Resource to named roles or users, or require a permissions boundary.

High (1)
- [pass-role] ci-deployer.json: statement Deploy allows iam:PassRole for every role, so the principal can hand a stronger role to a service it controls.
  Fix: Set Resource to the exact role ARNs and add an iam:PassedToService condition.

Medium (1)
- [broad-data-read] ci-deployer.json: statement Secrets allows secretsmanager:GetSecretValue on every resource.
  Fix: Scope Resource to the secrets, keys or buckets it needs.
```

Without a file, it audits the whole account: policies, trust relationships, GitHub Actions OIDC roles, unused roles, access key age and MFA.

### S3 public-access check

```text
/aws-devkit:s3-public-check
```

```text
Account Block Public Access: off
Buckets: 5 checked, 2 public, 0 with possible public objects, 1 not fully checked, 2 not public

PUBLIC                site-assets (eu-west-1)
PUBLIC                old-uploads (us-east-1)
UNKNOWN               partner-share (us-east-1)

Critical (1)
- [public-acl] old-uploads: the bucket ACL grants WRITE to everyone on the internet.
```

A bucket that could not be read is reported as UNKNOWN, never as safe.

### AWS CLI and CloudWatch debugging

```text
/aws-devkit:aws-debug ecs web in cluster shop, eu-west-1. Deployments keep rolling back.
```

Claude confirms the account, then reads the service events, the stopped tasks and the last log lines:

```bash
aws ecs list-tasks --cluster shop --service-name web --desired-status STOPPED
aws ecs describe-tasks --cluster shop --tasks <task-id> --query 'tasks[].{stopCode:stopCode,reason:stoppedReason,containers:containers[].{name:name,exit:exitCode,reason:reason}}'
aws logs tail /ecs/web --since 30m
```

You get a cause, the evidence for it, one fix and one command that proves the fix worked.

### Lambda scaffold

```text
/aws-devkit:lambda-scaffold python sqs process-orders
```

This writes `template.yaml`, `src/app.py` and `tests/test_app.py`: an SQS queue with a dead-letter queue and an alarm, and a handler that returns only the failed messages to the queue. Test it without AWS:

```bash
python3 -m unittest discover -s tests
```

There is also a Node.js HTTP API template that requires IAM authorization by default.

### ECS or EKS deployment

```text
/aws-devkit:container-deploy eks my-api behind an internal load balancer, reads one S3 bucket
```

This writes a Deployment, Service, Ingress, PodDisruptionBudget, HorizontalPodAutoscaler and a ServiceAccount, plus the IAM role that EKS Pod Identity needs. For ECS, it writes a Fargate task definition and a service that rolls back a failed deployment. Claude shows the deployment commands and waits for your approval.

### Terraform or CDK template

```text
/aws-devkit:iac-template terraform private S3 bucket and a role for one ECS task
```

The generated provider block refuses to run in the wrong account:

```hcl
provider "aws" {
  region              = var.region
  allowed_account_ids = [var.account_id]
}
```

The bucket has Block Public Access, versioning and a TLS-only policy. The role can use only that bucket. You run the plan and apply.

## Agents

| Agent | Use it for | Limits |
| --- | --- | --- |
| `aws-devkit:aws-forensics` | A longer investigation of a failing workload | Told to read only. The approval hook covers its commands too. |
| `aws-devkit:aws-iac-author` | Writing or reviewing Terraform, CDK, SAM or CloudFormation | Has no shell, so it cannot deploy. |

## How it keeps you safe

A hook looks at each command before it runs:

| Command | What happens |
| --- | --- |
| Reads AWS, such as `describe`, `list` or `aws logs tail` | Normal Claude Code permissions apply |
| Changes AWS, such as `aws s3 rm`, `terraform apply`, `cdk deploy` or `kubectl delete` on EKS | Asks you first, with account, role, Region and profile |
| Is not recognised | Treated as a change, so it asks |
| Would print a credential, such as `aws secretsmanager get-secret-value` or reading `~/.aws/credentials` | Blocked, with the reason |

It understands pipes, loops, `bash -c`, inline variables such as `AWS_PROFILE=prod`, and wrappers such as `npx` and `sudo`.

**What it cannot do.** The hook reads command text, so it is a guard rail and not a security boundary. It does not see AWS calls made inside a script, a Makefile, an SDK or an MCP server. Use a least-privilege or read-only role for anything that matters.

The audits check fixed rules. They do not evaluate SCPs, permissions boundaries or every resource policy, and a clean result does not prove that an account is secure.

See [PRIVACY.md](PRIVACY.md) for what runs locally and what becomes part of your Claude conversation.

## Permissions for the audits

The AWS managed policy `SecurityAudit` is a good fit for the role that runs the audits. If a call is denied, the report says which part was not checked.

## Development

The tests use stub versions of `aws` and `kubectl` and a temporary home folder, so they never touch a real account:

```bash
node --test
claude plugin validate .
```

After changing a command, compare it with the live AWS CLI reference. This needs a network connection, but no AWS account:

```bash
node tests/check-aws-docs.js
```

See [docs/release-checklist.md](docs/release-checklist.md) before a release.

Please report problems in the issue tracker. Do not include credentials, account ids or production logs.

## License

MIT. See [LICENSE](LICENSE). This is an independent project and is not affiliated with Amazon Web Services.
