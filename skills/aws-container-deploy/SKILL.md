---
name: aws-container-deploy
description: Prepare a container for Amazon ECS on Fargate or Amazon EKS. Use when the user wants to deploy a Docker image to AWS, write or review an ECS task definition or service, write Kubernetes manifests for EKS with Pod Identity and an Application Load Balancer, push to ECR, choose between ECS and EKS, or move off App Runner.
license: MIT
compatibility: Checking and deploying need AWS CLI v2, signed in, Node.js 22 or later, and Docker. EKS also needs kubectl.
allowed-tools: Read Write Edit Glob Grep Bash(aws ecs describe-services *) Bash(aws ecs describe-clusters *) Bash(aws ecr describe-repositories *) Bash(aws ecr describe-images *) Bash(aws eks describe-cluster *) Bash(aws eks describe-cluster-versions *) Bash(kubectl config current-context) Bash(kubectl get ingressclass *)
---

# Deploy a container to ECS or EKS

Write the files, explain the choices, and show the commands. Deploy only after the user approves.

## Choose the target

| Situation | Use |
| --- | --- |
| One web app or API, and no wish to manage a load balancer | ECS Express Mode |
| Several services on AWS, small team | ECS on Fargate |
| The team already runs Kubernetes or needs its ecosystem | EKS |
| An existing App Runner service | It keeps working, but App Runner is closed to new customers. AWS recommends ECS Express Mode. |

If the user has no preference, suggest ECS on Fargate. It has fewer parts to run.

## Before you write anything

Read the Dockerfile and the app. You need:

- the port, and a health path that does not call the database
- whether the app stops cleanly on SIGTERM
- the CPU architecture of the image: `arm64` or `amd64`
- which AWS services the app calls, for the task or pod role
- which settings are secret

Ask only for what the code does not tell you. If the image runs as root, add a non-root `USER` to the Dockerfile, because the templates run as user 10001.

## Account, approval, and secrets

Writing files needs no AWS account. Before the first command that reaches AWS, check where it will go. Run this from this skill's folder, the folder that holds this file:

```bash
node scripts/whoami.cjs --profile <profile>
```

Show the user the account, identity, and Region. Stop if they meant a different one. Without Node.js, use `aws sts get-caller-identity` and `aws configure get region`.

**Ask before every change.** Before a command that creates, updates, deletes, pushes, deploys, or applies anything, show the command, account, Region, and profile, and wait for a clear yes. Do this even if the tool would run without asking. One yes covers one command. If you cannot confirm the account, do not run it.

**Keep credentials out of the conversation.** Do not read `~/.aws/credentials`, or the token caches in `~/.aws/sso/cache` and `~/.aws/login/cache`. Do not run a command that prints a secret, such as `aws secretsmanager get-secret-value`, `aws configure export-credentials`, `aws iam create-access-key`, or `aws ssm get-parameter --with-decryption`. If the user needs the value, they can run it in their own terminal.

## Push the image

These change ECR, so they need approval:

```bash
aws ecr create-repository --repository-name <app> --image-tag-mutability IMMUTABLE --region <region>
aws ecr get-login-password --region <region> | docker login --username AWS --password-stdin <account-id>.dkr.ecr.<region>.amazonaws.com
docker build --platform linux/arm64 -t <account-id>.dkr.ecr.<region>.amazonaws.com/<app>:<git-sha> .
docker push <account-id>.dkr.ecr.<region>.amazonaws.com/<app>:<git-sha>
```

Deploy by digest, not by `latest`:

```bash
aws ecr describe-images --repository-name <app> --image-ids imageTag=<git-sha> --region <region> --query 'imageDetails[0].imageDigest' --output text
```

## ECS on Fargate

Start from [templates/ecs/task-definition.json](templates/ecs/task-definition.json) and [templates/ecs/service.json](templates/ecs/service.json). Replace every `<placeholder>`.

**Two roles, two jobs.** The execution role lets ECS pull the image, write logs and read the secrets in the task definition. The task role is what the application uses. Do not reuse one for both. The managed policy `AmazonECSTaskExecutionRolePolicy` covers images and logs. Add `secretsmanager:GetSecretValue` on the exact secret ARNs.

**CPU and memory** must be a supported pair:

| CPU | Memory |
| --- | --- |
| 256 | 512 MiB, 1 GB, 2 GB |
| 512 | 1 to 4 GB |
| 1024 | 2 to 8 GB |
| 2048 | 4 to 16 GB |
| 4096 | 8 to 30 GB |

**Check these**

- The template's health check uses `wget`. Change it if the image does not have it, or remove it and rely on the load balancer.
- `readonlyRootFilesystem` is on. Add a volume for any path the app writes to.
- The log group must exist first. Create it with a retention period.
- The circuit breaker rolls back a failed deployment. A first deployment has nothing to roll back to.
- Private subnets need a NAT gateway, or VPC endpoints for ECR, S3 and CloudWatch Logs.

Register and create, after approval:

```bash
aws ecs register-task-definition --cli-input-json file://task-definition.json --region <region>
aws ecs create-service --cli-input-json file://service.json --region <region>
aws ecs wait services-stable --cluster <cluster> --services <app> --region <region>
```

For a new version, register the task definition again, then:

```bash
aws ecs update-service --cluster <cluster> --service <app> --task-definition <app> --region <region>
```

### ECS Express Mode

It creates the Fargate service, load balancer, HTTPS address, scaling and security groups from an image and two roles. The default health check path is `/ping`, so set it:

```bash
aws ecs create-express-gateway-service --service-name <app> --primary-container '{"image":"<image-uri>","containerPort":8080}' --execution-role-arn <execution-role-arn> --infrastructure-role-arn <infrastructure-role-arn> --health-check-path /healthz --region <region>
```

The infrastructure role uses the managed policy `AmazonECSInfrastructureRoleforExpressGatewayServices`. In public subnets the service is reachable from the internet. Say so before creating it.

## EKS

Start from [templates/eks/app.yaml](templates/eks/app.yaml). It has a ServiceAccount, Deployment, Service, PodDisruptionBudget, HorizontalPodAutoscaler and Ingress.

1. Look at the cluster:

   ```bash
   aws eks describe-cluster --name <cluster> --region <region> --query 'cluster.{version:version,autoMode:computeConfig.enabled,endpointPublic:resourcesVpcConfig.endpointPublicAccess}'
   kubectl get ingressclass
   ```

   Versions 1.35 to 1.37 were in standard support on 2026-12-27. Older supported versions cost more per cluster hour. Check with `aws eks describe-cluster-versions`.

2. **AWS access**: use EKS Pod Identity. The role must trust `pods.eks.amazonaws.com`:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{
       "Effect": "Allow",
       "Principal": { "Service": "pods.eks.amazonaws.com" },
       "Action": ["sts:AssumeRole", "sts:TagSession"]
     }]
   }
   ```

   Then link it to the ServiceAccount, after approval:

   ```bash
   aws eks create-pod-identity-association --cluster-name <cluster> --namespace <namespace> --service-account <app> --role-arn <role-arn> --region <region>
   ```

   Auto Mode includes the Pod Identity agent. Other clusters need the `eks-pod-identity-agent` add-on. Keep IRSA if the cluster already uses it everywhere, and for Fargate pods.

3. **Load balancer**: if there is no `alb` IngressClass and Auto Mode is on, use [templates/eks/ingressclass-auto-mode.yaml](templates/eks/ingressclass-auto-mode.yaml). It is internal by default. In Auto Mode, put the certificate, the scheme and the group in IngressClassParams. Without Auto Mode, the AWS Load Balancer Controller must be installed.

4. **Scaling**: the HorizontalPodAutoscaler needs Metrics Server.

5. Compare, then apply after approval:

   ```bash
   kubectl diff -f app.yaml
   kubectl apply -f app.yaml
   kubectl rollout status deployment/<app> -n <namespace> --timeout=5m
   ```

## Output

List the files you wrote, the placeholders that are left, the roles to create with their exact permissions, the commands in order, and which parts cost money while idle: load balancers, NAT gateways, running tasks and the EKS control plane.

## Do not

- Do not create, update or delete AWS resources or apply manifests without approval.
- Do not put secret values in a task definition, manifest or ConfigMap.
- Do not make a load balancer internet-facing without asking.
- Do not use `latest`, privileged containers, or one role for every service.
