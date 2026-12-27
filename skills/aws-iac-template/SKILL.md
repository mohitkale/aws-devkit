---
name: aws-iac-template
description: Write Terraform or AWS CDK for AWS resources with private defaults, tags, encryption and least-privilege IAM. Use when the user asks for a Terraform module, a CDK stack or construct, an S3 bucket, IAM role, Lambda, ECS, RDS or DynamoDB as code, a Terraform S3 backend with state locking, or an upgrade to AWS provider v6. Also use to review existing AWS infrastructure code.
license: MIT
compatibility: Checking the code needs Terraform, OpenTofu, or Node.js with the AWS CDK. The account check needs AWS CLI v2 and Node.js 22 or later.
allowed-tools: Read Write Edit Glob Grep Bash(terraform fmt *) Bash(terraform validate *) Bash(terraform version *) Bash(tofu fmt *) Bash(tofu validate *) Bash(cdk synth *) Bash(cdk --version *)
---

# Write Terraform or CDK for AWS

Produce code the team can review and apply. Never apply it yourself.

## Pick the tool

Use what the repository already has. `*.tf` files mean Terraform or OpenTofu, `cdk.json` means CDK. If both are missing, ask. Do not mix them for the same resource.

Read the existing code first: file layout, names, tags, module style and pinned versions. Match it, even where you would choose differently. Point out real problems separately.

## Ask first

- account id and Region
- environment, because it decides deletion protection and size
- who or what needs access to the resource
- whether anything must be public. Assume that it does not.

## Account, approval, and secrets

Writing files needs no AWS account. Before the first command that reaches AWS, check where it will go. Run this from this skill's folder, the folder that holds this file:

```bash
node scripts/whoami.cjs --profile <profile>
```

Show the user the account, identity, and Region. Stop if they meant a different one. Without Node.js, use `aws sts get-caller-identity` and `aws configure get region`.

**Ask before every change.** Before a command that creates, updates, deletes, pushes, deploys, or applies anything, show the command, account, Region, and profile, and wait for a clear yes. Do this even if the tool would run without asking. One yes covers one command. If you cannot confirm the account, do not run it.

**Keep credentials out of the conversation.** Do not read `~/.aws/credentials`, or the token caches in `~/.aws/sso/cache` and `~/.aws/login/cache`. Do not run a command that prints a secret, such as `aws secretsmanager get-secret-value`, `aws configure export-credentials`, `aws iam create-access-key`, or `aws ssm get-parameter --with-decryption`. If the user needs the value, they can run it in their own terminal.

## Terraform

Start from the files in `templates/terraform/`. It builds a private bucket and a role that can use only that bucket.

- Pin `hashicorp/aws` to `~> 6.0` and commit `.terraform.lock.hcl`. Version 6.75.0 was current on 2026-12-27.
- Set `allowed_account_ids`, so that a wrong profile fails instead of changing the wrong account.
- Set common tags once, in `default_tags`.
- Keep state in a private, versioned S3 bucket with `use_lockfile = true`. DynamoDB locking is deprecated.
- Write policies with `aws_iam_policy_document`, not JSON strings.

Provider v6 details that older examples get wrong:

| Older code | Now |
| --- | --- |
| `versioning`, `acl`, `lifecycle_rule`, `server_side_encryption_configuration` inside `aws_s3_bucket` | Separate resources, such as `aws_s3_bucket_versioning` |
| `inline_policy` and `managed_policy_arns` on `aws_iam_role` | `aws_iam_role_policy` and `aws_iam_role_policy_attachment` |
| `data.aws_region.current.name` | `data.aws_region.current.region` |
| One provider alias per Region | A `region` argument on most resources |

Check the result:

```bash
terraform fmt -recursive
terraform init -backend=false
terraform validate
```

`init` downloads providers. Then the user runs `terraform plan -out=tfplan`, reads it, and applies that exact file with `terraform apply tfplan`.

## CDK

Start from the files in `templates/cdk/`, inside a project made with `cdk init app --language typescript`.

- Set `env` with an explicit account and Region.
- Prefer L2 constructs and `grant*` methods to handwritten policies.
- Set `removalPolicy: RemovalPolicy.RETAIN` on anything that holds data.
- Set a `logGroup` with a retention period on functions. `logRetention` is the older way.
- `aws-cdk-lib` and the `aws-cdk` CLI have separate version numbers. The CLI must be recent enough for the library. On 2026-12-27 they were 2.279.0 and 2.1152.0.

Check the result:

```bash
npx tsc --noEmit
npx aws-cdk synth
npx aws-cdk diff --method=template
```

`cdk diff` creates a temporary change set in the account by default. `--method=template` does not, but it cannot say for certain which resources will be replaced.

## Defaults for every resource

- **S3**: Block Public Access on, versioning on for data, TLS required, old versions expire.
- **IAM**: named actions and ARNs. `iam:PassRole` only for exact roles, with `iam:PassedToService`. Service trust policies use `aws:SourceAccount` where the service supports it.
- **RDS**: private subnets, `storage_encrypted = true`, `manage_master_user_password = true`, deletion protection and a final snapshot in production.
- **DynamoDB**: on-demand billing, point-in-time recovery, deletion protection in production.
- **Security groups**: no `0.0.0.0/0` inbound except 80 and 443 on a public load balancer.
- **CloudWatch Logs**: always a retention period.
- **Secrets**: create the secret in code and set its value elsewhere. Terraform state and CloudFormation templates are readable by anyone with access to them.

## Reviewing a plan or diff

Look for, in this order:

1. resources to be destroyed or replaced, above all databases, buckets and load balancers
2. IAM changes that widen access
3. anything that becomes public
4. new costs that run all the time, such as NAT gateways

## Do not

- Do not run `terraform apply`, `terraform destroy`, `cdk deploy`, `cdk destroy` or `cdk bootstrap` without approval.
- Do not edit state or run `terraform state rm` to make an error go away.
- Do not write account secrets into `.tf`, `.tfvars` or `cdk.context.json`.
