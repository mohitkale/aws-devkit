"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { classifyCommand } = require("../lib/classify.cjs");

const kinds = command => classifyCommand(command).map(i => i.kind);
const table = (title, expected, commands) => test(title, () => {
  for (const command of commands) assert.deepEqual(kinds(command), [].concat(expected), command);
});

table("reads", "read", [
  "aws sts get-caller-identity",
  "aws --region us-east-1 ec2 describe-instances --output table",
  "aws iam get-account-password-policy",
  "aws iam get-credential-report",
  "aws iam generate-credential-report",
  "aws logs tail /aws/lambda/api --since 15m",
  "aws logs start-query --log-group-name x --query-string 'fields @message'",
  "aws ecs wait services-stable --cluster a --services b",
  "aws s3 ls s3://bucket",
  "aws s3 cp s3://bucket/key ./key",
  "aws s3 sync . s3://bucket --dryrun",
  "aws ec2 run-instances --dry-run --image-id ami-1",
  "aws ssm get-parameter --name /app/url",
  "aws lambda get-function-configuration --function-name f --query '{runtime:Runtime,timeout:Timeout}'",
  "aws lambda get-function-configuration --function-name f --query 'keys(Environment.Variables)'",
  "aws ecs describe-task-definition --task-definition web --query 'taskDefinition.{cpu:cpu,memory:memory}'",
  "aws ecr get-login-password | docker login --username AWS --password-stdin 111122223333.dkr.ecr.eu-west-1.amazonaws.com",
  "aws --endpoint-url http://localhost:4566 s3 mb s3://local",
  "aws login --profile dev",
  "aws s3api put-object help",
  "terraform plan -out=tfplan",
  "terraform -chdir=infra validate",
  "cdk synth",
  "cdk diff --method=template",
  "sam build",
  "kubectl get pods",
  "kubectl apply --dry-run=server -f x.yaml",
  "kubectl rollout status deploy/web"
]);

table("changes", "change", [
  "aws s3 rm s3://bucket/key",
  "aws s3 cp ./key s3://bucket/key",
  "aws s3 cp --acl private ./key s3://bucket/key",
  "aws s3 presign s3://bucket/key",
  "/usr/local/bin/aws ec2 terminate-instances --instance-ids i-1",
  "sudo -u deploy aws iam attach-role-policy --role-name r --policy-arn p",
  "aws lambda invoke --function-name f out.json",
  "aws dynamodb execute-statement --statement x",
  "aws cognito-identity get-id --identity-pool-id x",
  "aws newservice frobnicate-widget",
  "aws $OPERATION",
  "aws configure set region eu-west-1",
  "aws eks update-kubeconfig --name prod",
  "bash -c 'aws s3 rb s3://bucket'",
  "eval \"aws s3 rb s3://bucket\"",
  "echo $(aws sqs purge-queue --queue-url q)",
  "cat ids | xargs -n1 aws ec2 delete-volume --volume-id",
  "if true; then aws s3 rb s3://bucket; fi",
  "terraform apply",
  "terraform state rm aws_s3_bucket.logs",
  "terraform init -migrate-state",
  "terraform test",
  "npx cdk deploy --all",
  "npx aws-cdk@latest deploy",
  "npm run cdk deploy",
  "cdk diff",
  "sam sync --watch",
  "eksctl delete cluster --name prod",
  "kubectl -n shop delete deploy web",
  "kubectl apply --dry-run=none -f x.yaml",
  "helm upgrade web ./chart"
]);

table("credential output", "secret", [
  "aws secretsmanager get-secret-value --secret-id db",
  "aws ssm get-parameters-by-path --path /app --with-decryption",
  "aws sts assume-role --role-arn r --role-session-name s",
  "aws sts get-session-token",
  "aws iam create-access-key --user-name u",
  "aws configure export-credentials",
  "aws configure get aws_secret_access_key",
  "aws configure set aws_secret_access_key abc",
  "aws ecr get-login-password",
  "aws eks get-token --cluster-name prod",
  "aws codeartifact get-authorization-token --domain d",
  "aws lambda get-function-configuration --function-name f",
  "aws lambda get-function --function-name f --query Configuration",
  "aws ecs describe-task-definition --task-definition web",
  "aws ecs describe-task-definition --task-definition web --query 'taskDefinition.containerDefinitions[0].environment'",
  "aws apigateway get-api-keys --include-values",
  "cat ~/.aws/credentials",
  "echo $AWS_SECRET_ACCESS_KEY",
  "printenv AWS_SESSION_TOKEN"
]);

table("text that only mentions AWS", [], [
  "echo 'aws s3 rm s3://bucket'",
  "git commit -m \"aws s3 rm is dangerous; terraform apply too\"",
  "grep -r 'aws iam' .",
  "cat <<'EOF'\naws s3 rm s3://bucket\nEOF",
  "ls # aws s3 rm s3://bucket",
  "cat .aws/config.example"
]);

test("every command on a line is seen", () => {
  assert.deepEqual(kinds("aws s3 ls && aws s3 rb s3://b || terraform destroy; aws sts get-caller-identity"), ["read", "change", "change", "read"]);
  assert.deepEqual(kinds("for b in $(aws s3api list-buckets); do aws s3 rb s3://$b; done"), ["read", "change"]);
  assert.deepEqual(kinds("bash <<EOF\naws s3 rb s3://b\nEOF\naws s3 ls"), ["change", "read"]);
  assert.deepEqual(kinds("aws s3 ls 2>&1 >/tmp/out | grep x"), ["read"]);
});

test("profiles and regions follow the shell's rules", () => {
  const env = command => classifyCommand(command).pop().env;
  assert.equal(env("AWS_PROFILE=prod aws s3 rb s3://b").AWS_PROFILE, "prod");
  assert.equal(env("export AWS_PROFILE=prod && aws s3 rb s3://b").AWS_PROFILE, "prod");
  assert.equal(env("AWS_PROFILE=prod true; aws s3 rb s3://b").AWS_PROFILE, undefined);
  assert.equal(env("env AWS_REGION=eu-west-1 aws s3 rb s3://b").AWS_REGION, "eu-west-1");
  assert.equal(classifyCommand("aws s3 rb s3://b --region=us-west-2")[0].options["--region"], "us-west-2");
});
