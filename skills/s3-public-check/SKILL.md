---
name: s3-public-check
description: Check whether S3 buckets are public. Use when the user asks if an S3 bucket is public or exposed, wants to audit S3 Block Public Access, bucket policies, ACLs or access points, or got a public bucket alert from Security Hub, Trusted Advisor or AWS. Read-only.
license: MIT
compatibility: Needs AWS CLI v2, signed in, and Node.js 22 or later.
allowed-tools: Bash(aws s3api get-bucket-policy *) Bash(aws s3api get-bucket-website *) Bash(aws s3api get-bucket-tagging *) Bash(aws cloudfront list-distributions *) Read Grep
---

# Check S3 for public access

Answer one question for each bucket: can someone outside the account reach it?

## Account, approval, and secrets

Writing files needs no AWS account. Before the first command that reaches AWS, check where it will go. Run this from this skill's folder, the folder that holds this file:

```bash
node scripts/whoami.cjs --profile <profile>
```

Show the user the account, identity, and Region. Stop if they meant a different one. Without Node.js, use `aws sts get-caller-identity` and `aws configure get region`.

**Ask before every change.** Before a command that creates, updates, deletes, pushes, deploys, or applies anything, show the command, account, Region, and profile, and wait for a clear yes. Do this even if the tool would run without asking. One yes covers one command. If you cannot confirm the account, do not run it.

**Keep credentials out of the conversation.** Do not read `~/.aws/credentials`, or the token caches in `~/.aws/sso/cache` and `~/.aws/login/cache`. Do not run a command that prints a secret, such as `aws secretsmanager get-secret-value`, `aws configure export-credentials`, `aws iam create-access-key`, or `aws ssm get-parameter --with-decryption`. If the user needs the value, they can run it in their own terminal.

## Steps

1. Check the account, as described above.

2. Check one bucket, or every bucket in the account, from this skill's folder:

   ```bash
   node scripts/s3-public-check.cjs --bucket <bucket> --profile <profile>
   node scripts/s3-public-check.cjs --profile <profile>
   ```

   It makes several read calls per bucket, so a large account takes a few minutes.

3. For each public bucket, find out whether that is on purpose:

   ```bash
   aws s3api get-bucket-website --bucket <bucket> --profile <profile>
   aws s3api get-bucket-tagging --bucket <bucket> --profile <profile>
   ```

## How the result is decided

| Status | Meaning |
| --- | --- |
| PUBLIC | A public bucket policy, ACL or access point policy is in effect. |
| OBJECTS MAY BE PUBLIC | The bucket is not public, but ACLs are on and public ACLs are not ignored. Single objects can be public. |
| UNKNOWN | At least one setting could not be read. Not the same as private. |
| NOT PUBLIC | None of the checked settings allows public access. |

S3 applies the most restrictive combination of the account and bucket Block Public Access settings. `RestrictPublicBuckets` neutralises an existing public policy and `IgnorePublicAcls` neutralises existing public ACLs. `BlockPublicPolicy` and `BlockPublicAcls` only stop new ones, so they do not close a bucket that is already open.

A blocked public policy is still worth fixing: the bucket opens as soon as someone turns the setting off.

## Fixes to suggest

Show these and let the user decide. Each one changes S3, so show the account and Region and ask first.

Turn on all four settings for one bucket:

```bash
aws s3api put-public-access-block --bucket <bucket> --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
```

Turn off ACLs for the bucket:

```bash
aws s3api put-bucket-ownership-controls --bucket <bucket> --ownership-controls 'Rules=[{ObjectOwnership=BucketOwnerEnforced}]'
```

Before either one, check who depends on the access: a website, a partner account, or an application that uploads with an ACL. `RestrictPublicBuckets` also blocks cross-account access when the bucket policy is public. For a public website, keep the bucket private and serve it through CloudFront with origin access control.

## Output

Start with the answer: "2 of 41 buckets are public." Then list each public bucket with what is exposed, through which setting, whether it looks intended, and the fix. List UNKNOWN buckets with the permission that was missing.

## Rules

- Do not change a bucket, policy or ACL without approval.
- Do not download or list objects to prove that a bucket is public.
- Do not report UNKNOWN as safe.
