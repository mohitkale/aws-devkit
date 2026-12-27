---
name: aws-debug
description: Diagnose AWS failures with the AWS CLI and CloudWatch. Use when a Lambda function errors, times out or is throttled, an ECS service will not reach a steady state or its tasks stop, an EKS pod is in CrashLoopBackOff or ImagePullBackOff, API Gateway or a load balancer returns 5xx, or an AWS call fails with AccessDenied. Shows the exact logs and metrics commands. Read-only.
license: MIT
compatibility: Needs AWS CLI v2, signed in, and Node.js 22 or later. EKS checks also need kubectl.
allowed-tools: Bash(aws logs tail *) Bash(aws logs describe-log-groups *) Bash(aws logs filter-log-events *) Bash(aws logs start-query *) Bash(aws logs get-query-results *) Bash(aws cloudwatch get-metric-statistics *) Bash(aws cloudwatch describe-alarms *) Bash(aws lambda get-function-concurrency *) Bash(aws lambda list-event-source-mappings *) Bash(aws ecs describe-services *) Bash(aws ecs describe-tasks *) Bash(aws ecs list-tasks *) Bash(aws elbv2 describe-target-health *) Bash(aws eks describe-cluster *) Bash(aws eks list-pod-identity-associations *) Bash(aws cloudformation describe-stack-events *) Bash(aws cloudtrail lookup-events *) Bash(kubectl get pods *) Bash(kubectl get events *) Bash(kubectl describe pod *) Bash(kubectl logs *) Read Grep Glob
---

# Diagnose AWS failures

Find the cause from evidence, then suggest one fix.

## Account, approval, and secrets

Writing files needs no AWS account. Before the first command that reaches AWS, check where it will go. Run this from this skill's folder, the folder that holds this file:

```bash
node scripts/whoami.cjs --profile <profile>
```

Show the user the account, identity, and Region. Stop if they meant a different one. Without Node.js, use `aws sts get-caller-identity` and `aws configure get region`.

**Ask before every change.** Before a command that creates, updates, deletes, pushes, deploys, or applies anything, show the command, account, Region, and profile, and wait for a clear yes. Do this even if the tool would run without asking. One yes covers one command. If you cannot confirm the account, do not run it.

**Keep credentials out of the conversation.** Do not read `~/.aws/credentials`, or the token caches in `~/.aws/sso/cache` and `~/.aws/login/cache`. Do not run a command that prints a secret, such as `aws secretsmanager get-secret-value`, `aws configure export-credentials`, `aws iam create-access-key`, or `aws ssm get-parameter --with-decryption`. If the user needs the value, they can run it in their own terminal.

## Before you start

You need the resource name, the Region and roughly when it broke. Ask for what is missing.

Most "not found" errors are the wrong account or the wrong Region. Check both first, as described above. Add the same `--profile` and `--region` to every command below.

Keep log reads small: start with 15 minutes, then widen. Logs can hold personal data and tokens, so quote only the lines that prove the cause.

## Lambda

```bash
aws lambda get-function-configuration --function-name <name> --query '{runtime:Runtime,handler:Handler,timeout:Timeout,memory:MemorySize,state:State,lastUpdate:LastUpdateStatus,reason:LastUpdateStatusReason,logGroup:LoggingConfig.LogGroup,vpc:VpcConfig.VpcId}'
aws logs tail /aws/lambda/<name> --since 15m --format short
aws lambda get-function-concurrency --function-name <name>
aws lambda list-event-source-mappings --function-name <name>
```

Always pass `--query` to the first command. The full output includes environment variable values, which often hold secrets. The names alone are safe: `--query 'keys(Environment.Variables)'`.

If `logGroup` is not `/aws/lambda/<name>`, tail that group instead.

| Evidence | Likely cause | Fix |
| --- | --- | --- |
| `Task timed out after N seconds` | A slow or unreachable dependency. In a VPC, often no route to it. | Find the last log line before the timeout. Check the NAT gateway, VPC endpoint and security group before raising the timeout. |
| `Runtime.ImportModuleError`, `Runtime.HandlerNotFound` | The handler setting does not match the package. | Compare `Handler` with the files in the package. |
| Errors about callback handlers after a Node.js upgrade | Node.js 24 and later do not support callback handlers. | Make the handler `async` and return the value. |
| `Runtime.ExitError`, or the process stops with no error of its own | Often out of memory. For a container image, it can also be a wrong entrypoint or architecture. | Compare `Max Memory Used` with `Memory Size` in the REPORT line. If they match, raise the memory. |
| `TooManyRequestsException`, `Throttles` above zero | Reserved concurrency or the account limit was reached. | Check reserved concurrency, then what else uses the account limit. |
| No logs at all | The function was never called, or its role cannot write logs. | Check the trigger, then the role for `logs:CreateLogStream` and `logs:PutLogEvents`. |

Metrics for the last hour. Set the times in UTC:

```bash
aws cloudwatch get-metric-statistics --namespace AWS/Lambda --metric-name Throttles --dimensions Name=FunctionName,Value=<name> --start-time <start> --end-time <end> --period 300 --statistics Sum
```

Repeat with `Errors`, `Duration` (use `Average Maximum`) or `ConcurrentExecutions` (use `Maximum`).

## ECS

```bash
aws ecs describe-services --cluster <cluster> --services <service> --query 'services[0].{status:status,desired:desiredCount,running:runningCount,deployments:deployments[].{status:status,rollout:rolloutState,reason:rolloutStateReason,failed:failedTasks},events:events[:10].message}'
aws ecs list-tasks --cluster <cluster> --service-name <service> --desired-status STOPPED
aws ecs describe-tasks --cluster <cluster> --tasks <task-id> --query 'tasks[].{stopCode:stopCode,reason:stoppedReason,containers:containers[].{name:name,exit:exitCode,reason:reason}}'
aws logs tail <log-group> --since 30m
```

ECS keeps stopped tasks for a short time only. If the list is empty, use the service events.

| Evidence | Likely cause | Fix |
| --- | --- | --- |
| `CannotPullContainerError` | Wrong tag, no route to ECR, or the execution role lacks ECR access. | Check the image, then the NAT gateway or ECR endpoints, then `AmazonECSTaskExecutionRolePolicy` on the execution role. |
| `ResourceInitializationError` about secrets | The execution role cannot read the secret, or there is no route to Secrets Manager. | Give the execution role, not the task role, `secretsmanager:GetSecretValue` on that secret. |
| Exit code 137 | Out of memory, or killed after ignoring SIGTERM. | Look for `OutOfMemoryError` in the stopped reason. If it is absent, handle SIGTERM. |
| `failed ELB health checks` | The app is slow to start, listens on the wrong port, or the security group blocks the load balancer. | Check the target health reason below. |
| `exec format error` | The image was built for another CPU. | Match `runtimePlatform.cpuArchitecture`, or build with `docker build --platform`. |

## Load balancer 5xx

```bash
aws elbv2 describe-target-health --target-group-arn <arn>
aws cloudwatch get-metric-statistics --namespace AWS/ApplicationELB --metric-name HTTPCode_ELB_5XX_Count --dimensions Name=LoadBalancer,Value=<app/name/id> --start-time <start> --end-time <end> --period 60 --statistics Sum
```

`HTTPCode_ELB_5XX_Count` means the load balancer made the error: 503 for no healthy targets, 504 for a target that was too slow, 502 for a closed or malformed response. `HTTPCode_Target_5XX_Count` means the application returned it, so read the application logs.

## EKS

Check that the context is the cluster the user means:

```bash
kubectl config current-context
aws eks describe-cluster --name <cluster> --query 'cluster.{status:status,version:version,health:health.issues}'
kubectl get pods -n <namespace>
kubectl describe pod <pod> -n <namespace>
kubectl logs <pod> -n <namespace> --previous --tail=100
```

- **ImagePullBackOff from ECR**: wrong tag or Region, or the node role lacks `AmazonEC2ContainerRegistryPullOnly`.
- **CrashLoopBackOff**: read the `--previous` logs. Exit code 137 with `OOMKilled` means the memory limit is too low.
- **Pending**: read the scheduling event. On Auto Mode or Karpenter, check that a node pool allows the requested architecture and size.
- **AccessDenied inside a pod**: check the identity the pod really has.

  ```bash
  aws eks list-pod-identity-associations --cluster-name <cluster> --namespace <namespace>
  ```

  With EKS Pod Identity, the role must trust `pods.eks.amazonaws.com` for `sts:AssumeRole` and `sts:TagSession`. Restart the pods after adding an association. With IRSA, check the `eks.amazonaws.com/role-arn` annotation and the `:sub` condition in the trust policy.
- **`Unauthorized` from kubectl**: the caller has no EKS access entry in this cluster.

## AccessDenied

Read the whole message. It usually names the principal, the action, the resource and the reason:

| Text | Where to look |
| --- | --- |
| `no identity-based policy allows` | The caller's own policies. Add the action for that one resource. |
| `no resource-based policy allows` | The bucket, key, queue or secret policy. Common across accounts. |
| `explicit deny in a service control policy` or `resource control policy` | AWS Organizations. An organization administrator has to change it. |
| `no permissions boundary allows` | The boundary on the role or user. |
| `no session policy allows` | The session that was assumed, not the role. |
| `VPC endpoint policy` | The policy on the VPC endpoint. |

First confirm that the principal in the message is the one you expected. A wrong role is more common than a wrong policy. If the message has no reason, look up the call. Events can take several minutes to appear:

```bash
aws cloudtrail lookup-events --lookup-attributes AttributeKey=EventName,AttributeValue=<ApiCall> --max-items 10 --query 'Events[].{time:EventTime,user:Username,source:EventSource}'
```

An S3 AccessDenied that no policy explains is often `kms:Decrypt` on the bucket's KMS key.

## Search many log streams

`aws logs tail` is enough for most cases. For counts and patterns, use Logs Insights. It charges for the data it scans, so keep the time range short. The times are Unix seconds:

```bash
aws logs start-query --log-group-name <group> --start-time <start> --end-time <end> --query-string 'filter @message like /ERROR/ | stats count(*) as errors by bin(5m)'
aws logs get-query-results --query-id <id>
```

## Output

1. **Cause**: one sentence.
2. **Evidence**: 3 to 10 lines of output with the resource and time.
3. **Fix**: the exact change. If it changes AWS, show it and wait for approval.
4. **Check**: one command that proves the fix worked.

If the evidence does not settle it, give two or three possible causes, each with the command that would confirm it.

## Rules

- Do not restart, redeploy, scale or delete anything to see if it helps.
- Do not suggest `Action: "*"` or `Resource: "*"` to fix AccessDenied.
- Do not print environment variable values, secrets or tokens.
- Do not use `aws logs tail --follow`. It never returns.
