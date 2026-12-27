#!/usr/bin/env node
"use strict";
// After a command: remind Claude to verify a change, or name the usual fix for a
// common AWS error. Runs for both PostToolUse and PostToolUseFailure.
const { classifyCommand } = require("../lib/classify.cjs");

const FOLLOW_UPS = [
  [/^(terraform|tofu) apply$/, "Terraform apply was invoked. Confirm the final status line before treating the change as complete, then run `terraform plan` to check for drift."],
  [/^(cdk|sam) deploy$|^aws cloudformation (deploy|create-stack|update-stack|execute-change-set)$/, "A CloudFormation deployment was invoked. Confirm the stack status with `aws cloudformation describe-stacks --stack-name <name> --query 'Stacks[0].StackStatus'`. On a rollback, read the first CREATE_FAILED or UPDATE_FAILED event, not the last."],
  [/^aws iam (attach|put|create|add|update|set|detach|delete|remove)-/, "IAM was changed. Run `/aws-devkit:aws-iam-audit` to check for broad access. IAM changes can take a short time to reach every Region."],
  [/^aws s3api (put|delete)-(bucket-policy|bucket-acl|object-acl|public-access-block|bucket-ownership-controls)$|^aws s3control (put|delete)-public-access-block$/, "S3 access settings were changed. Run `/aws-devkit:s3-public-check` to confirm nothing is public by accident."],
  [/^aws ecs (update-service|create-service|create-express-gateway-service|update-express-gateway-service)$/, "An ECS deployment was invoked. Check `rolloutState` with `aws ecs describe-services`. If tasks stop, `/aws-devkit:aws-debug <service>` reads the stopped reason."],
  [/^aws lambda (update-function-code|update-function-configuration|create-function)$/, "A Lambda function was changed. Wait with `aws lambda wait function-updated-v2 --function-name <name>`, then check its logs."]
];

const ERRORS = [
  [/ExpiredToken|token has expired|session has expired|Error loading SSO Token/i, "The AWS session has expired. Ask the user to sign in again with `aws login` or `aws sso login`, using the same profile."],
  [/Unable to locate credentials/i, "The AWS CLI has no credentials. Run `/aws-devkit:doctor` and let the user sign in."],
  [/AccessDenied|UnauthorizedOperation|is not authorized to perform/i, "AWS denied the call. The message names the action, and often the policy type that blocked it. `/aws-devkit:aws-debug` covers how to trace it. Do not widen a policy to `*` to get past it."],
  [/You must specify a region|Could not connect to the endpoint URL/i, "This looks like a missing or wrong Region. Check it with `/aws-devkit:whoami`."]
];

let raw = "";
process.stdin.on("data", chunk => { raw += chunk; });
process.stdin.on("end", () => {
  try {
    const data = JSON.parse(raw);
    if (data.tool_name !== "Bash") return;
    const items = classifyCommand(String((data.tool_input || {}).command || ""));
    if (!items.length) return;

    const response = data.tool_response || {};
    const output = [data.error, response.stderr, response.stdout].filter(v => typeof v === "string").join("\n");
    const notes = new Set();
    for (const item of items) {
      if (item.kind !== "change") continue;
      const name = `${item.tool} ${item.name}`;
      for (const [pattern, note] of FOLLOW_UPS) if (pattern.test(name)) notes.add(note);
    }
    const failed = data.hook_event_name === "PostToolUseFailure" || Boolean(data.error) || Boolean(response.stderr);
    if (failed) for (const [pattern, note] of ERRORS) if (pattern.test(output)) notes.add(note);

    if (notes.size) {
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: { hookEventName: data.hook_event_name || "PostToolUse", additionalContext: [...notes].join("\n") }
      }));
    }
  } catch { /* a reminder is never worth breaking the session for */ }
});
