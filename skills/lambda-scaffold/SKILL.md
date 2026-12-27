---
name: lambda-scaffold
description: Scaffold an AWS Lambda function with an AWS SAM template, handler, tests, log retention and least-privilege permissions. Use when the user asks to create a Lambda function, add an HTTP API, SQS, S3 or scheduled trigger, choose a Lambda runtime, or upgrade a function from a deprecated runtime. Node.js and Python templates included.
license: MIT
compatibility: Tests need Node.js 22 or later, or Python 3. Building and deploying need the AWS SAM CLI.
allowed-tools: Read Write Edit Glob Grep Bash(sam validate *) Bash(sam build *) Bash(node --test *) Bash(python3 -m unittest *)
---

# Scaffold a Lambda function

Write a function that runs, has tests, and can be deployed without fixing the security first.

## Inputs

The user gives the language and the trigger, and may give a name. Examples: `node http create-order`, `python sqs process-orders`. Ask for whatever is missing.

## Steps

1. Look at the project first. If it already uses SAM, CDK, Terraform or another framework, add to that. Do not create a second way to deploy. For CDK and Terraform, use this skill for the handler, and the `aws-iac-template` skill for the infrastructure if it is installed.
2. Pick the runtime from the table below.
3. Copy the closest template and rename things to fit:
   - `templates/node-http/`: HTTP API with IAM authorization
   - `templates/python-sqs/`: SQS queue, dead-letter queue, partial batch failures and an alarm
4. List the files you will write, then write them.
5. Run the tests, then the checks that are available:

   ```bash
   node --test
   python3 -m unittest discover -s tests
   sam validate --lint
   sam build
   ```

   `node --test` is for the Node.js template and `python3` for the Python one. Run `sam validate --lint` only on a project the user trusts. It loads the `.cfnlintrc` file in the folder, which can run code.
6. Tell the user how to deploy. Do not deploy unless they ask: `sam deploy --guided`.

## Account, approval, and secrets

Writing files needs no AWS account. Before the first command that reaches AWS, check where it will go. Run this from this skill's folder, the folder that holds this file:

```bash
node scripts/whoami.cjs --profile <profile>
```

Show the user the account, identity, and Region. Stop if they meant a different one. Without Node.js, use `aws sts get-caller-identity` and `aws configure get region`.

**Ask before every change.** Before a command that creates, updates, deletes, pushes, deploys, or applies anything, show the command, account, Region, and profile, and wait for a clear yes. Do this even if the tool would run without asking. One yes covers one command. If you cannot confirm the account, do not run it.

**Keep credentials out of the conversation.** Do not read `~/.aws/credentials`, or the token caches in `~/.aws/sso/cache` and `~/.aws/login/cache`. Do not run a command that prints a secret, such as `aws secretsmanager get-secret-value`, `aws configure export-credentials`, `aws iam create-access-key`, or `aws ssm get-parameter --with-decryption`. If the user needs the value, they can run it in their own terminal.

## Runtimes

Checked against the AWS documentation on 2026-12-27. Dates move, so check https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html before relying on one.

| Runtime | Use it for | Deprecation date |
| --- | --- | --- |
| `nodejs26.x` | New Node.js functions, once your dependencies support it | Apr 30, 2029 |
| `nodejs24.x` | Default for Node.js here | Apr 30, 2028 |
| `nodejs22.x` | Existing functions. Plan the upgrade now | May 30, 2027 |
| `python3.15` | New Python functions, once your dependencies have wheels for it | Jun 30, 2029 |
| `python3.14` | Default for Python here | Jun 30, 2029 |
| `java25`, `dotnet10`, `ruby4.0` | Current choices for those languages | 2028 to 2029 |
| `provided.al2023` | Go, Rust and other compiled languages | Jun 30, 2029 |

All of these run on `arm64` and `x86_64`. The templates use `arm64`. Switch to `x86_64` if a native dependency has no ARM build.

**Upgrading to Node.js 24 or later**: callback handlers are not supported. Change `(event, context, callback) => {}` to an `async` function that returns its result.

## Triggers

| Trigger | SAM event | Get this right |
| --- | --- | --- |
| HTTP | `HttpApi` | An HTTP API is open to the internet unless you set an authorizer. The template uses IAM. Use a JWT authorizer for user sign-in. Set `Authorizer: NONE` only when the user says that the route is public. |
| SQS | `SQS` | Set `FunctionResponseTypes: [ReportBatchItemFailures]`, a dead-letter queue, and a visibility timeout of at least six times the function timeout. |
| S3 | `S3` | Never write results to the bucket and prefix that trigger the function. That loops. SAM needs the bucket in the same template. |
| Schedule | `ScheduleV2` | Set the time zone. Make the job safe to run twice. |

## Permissions

SAM creates a role for each function and adds basic logging access. Add only what the code calls, using a SAM policy template scoped to one resource:

```yaml
Policies:
  - DynamoDBCrudPolicy:
      TableName: !Ref OrdersTable
  - AWSSecretsManagerGetSecretValuePolicy:
      SecretArn: !Ref DatabaseSecretArn
```

Pass the secret's ARN to the function, never its value. Do not attach `AdministratorAccess`, any `*FullAccess` policy or `Resource: "*"`.

## Handler rules

- Create SDK clients outside the handler, so that warm starts reuse them.
- Validate the event. Return a 400 for bad input, and throw for real faults.
- Assume that every event can arrive twice.
- Log ids, not whole events.
- Bundle the AWS SDK modules you use. AWS recommends this over the version in the runtime.

## Do not

- Do not put secrets in `Environment` or in `samconfig.toml`.
- Do not create a function URL with `AuthType: NONE` unless the user asks for a public endpoint.
- Do not run `sam deploy` or `sam sync` without approval.
