# Risky IAM permissions and narrower choices

Read this when an audit finding needs a concrete replacement. The best source for a new policy is what the workload really does: IAM Access Analyzer can draft a policy from CloudTrail activity, and service last accessed data shows which services were never used.

## AWS managed policies

| Policy | Risk | Narrower choice |
| --- | --- | --- |
| `AdministratorAccess` | Everything | A break-glass role with MFA and alerts. For CI, a role limited to the resources it deploys, with a permissions boundary if it creates roles. |
| `IAMFullAccess` | Can grant itself anything, so it equals admin | Specific `iam:` actions on a role path such as `role/app/*`, with an `iam:PermissionsBoundary` condition |
| `PowerUserAccess` | Reads and deletes almost all data | A policy for each team or workload |
| `ReadOnlyAccess` | Reads data as well as settings, including S3 objects | `ViewOnlyAccess`, or `SecurityAudit` for audits |
| `AmazonS3FullAccess` | Every object in every bucket | `s3:GetObject` and `s3:PutObject` on one prefix, `s3:ListBucket` on the bucket |
| `AmazonEC2FullAccess` | Includes load balancers, Auto Scaling and CloudWatch | Describe actions, plus start and stop limited by a tag condition |
| `AWSLambda_FullAccess` | Can change any function, and run code with its role | `lambda:UpdateFunctionCode` on named functions |

## Permissions that can become admin

Each of these is safe only when `Resource` names exact ARNs.

| Permission | Why it matters |
| --- | --- |
| `iam:CreatePolicyVersion`, `iam:SetDefaultPolicyVersion` | Rewrites a policy that is already attached |
| `iam:AttachRolePolicy`, `iam:PutRolePolicy` and the user and group versions | Adds permissions directly |
| `iam:UpdateAssumeRolePolicy` | Lets the caller into any role |
| `iam:CreateAccessKey`, `iam:CreateLoginProfile`, `iam:UpdateLoginProfile` | Signs in as someone else |
| `iam:PassRole` with `lambda:CreateFunction`, `ec2:RunInstances`, `ecs:RunTask`, `cloudformation:CreateStack` or similar | Runs code with a stronger role |
| `lambda:UpdateFunctionCode` | Runs code with the function's role |
| `ssm:SendCommand`, `ssm:StartSession` | Runs commands with the instance's role |

A safer `iam:PassRole`:

```json
{
  "Effect": "Allow",
  "Action": "iam:PassRole",
  "Resource": "arn:aws:iam::111122223333:role/orders-task",
  "Condition": { "StringEquals": { "iam:PassedToService": "ecs-tasks.amazonaws.com" } }
}
```

## Trust policies

- **GitHub Actions**: check both `aud` and `sub`. Name the repository and the branch or environment.

  ```json
  {
    "Version": "2012-10-17",
    "Statement": [{
      "Effect": "Allow",
      "Principal": { "Federated": "arn:aws:iam::111122223333:oidc-provider/token.actions.githubusercontent.com" },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com:sub": "repo:example-org/shop:ref:refs/heads/main"
        }
      }
    }]
  }
  ```

- **Third parties**: require `sts:ExternalId`, with a value the vendor generates for you.
- **Your own accounts**: name the role, or add `aws:PrincipalOrgID`.
- **AWS services**: add `aws:SourceAccount` or `aws:SourceArn` where the service supports it.

## Credentials

- Root user: MFA on, no access keys. With AWS Organizations, root credentials in member accounts can be removed.
- People: IAM Identity Center, or `aws login` with temporary credentials. Avoid long-lived access keys.
- Workloads: a role. For workloads outside AWS, use OIDC federation or IAM Roles Anywhere.

## Sources

- https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html
- https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_create_for-idp_oidc.html
- https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_passrole.html
- https://docs.aws.amazon.com/securityhub/latest/userguide/iam-controls.html
