"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { hook } = require("./helpers");

const bash = (command, extra) => ({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, ...extra });
const pre = (command, options = {}) => hook("pre-tool-use.js", bash(command, options.payload), options);

test("a change asks, and shows account, Region and profile", () => {
  const { output, calls } = pre("aws s3 rb s3://logs --profile prod --region us-west-2");
  assert.equal(output.permissionDecision, "ask");
  for (const text of ["aws s3 rb", "111122223333 as role PlatformAdmin", "us-west-2 (from --region)", "Profile: prod"]) {
    assert.ok(output.permissionDecisionReason.includes(text), text);
  }
  assert.deepEqual(calls.map(c => c.argv.slice(0, 2).join(" ")), ["sts get-caller-identity"]);
  assert.equal(calls[0].profile, "prod");
});

test("the profile on the command line decides which account is looked up", () => {
  assert.equal(pre("export AWS_PROFILE=staging; aws s3 rb s3://logs").calls[0].profile, "staging");
  assert.match(pre("AWS_REGION=ap-south-1 aws s3 rb s3://logs").output.permissionDecisionReason, /ap-south-1 \(from AWS_REGION\)/);
});

test("reads and unrelated commands stay silent and make no AWS call", () => {
  for (const command of ["aws s3 ls", "npm test", "echo aws s3 rm", "git push"]) {
    const { output, calls, status } = pre(command);
    assert.equal(output, null, command);
    assert.equal(calls.length, 0, command);
    assert.equal(status, 0);
  }
});

test("an unconfirmed account is stated, never guessed", () => {
  assert.match(pre("aws s3 rb s3://logs", { scenario: "expired" }).output.permissionDecisionReason, /Account: not confirmed \(the sign-in session has expired\)/);
  assert.match(pre("aws s3 rb s3://logs", { noCli: true }).output.permissionDecisionReason, /not installed/);
  const variable = pre("aws s3 rb s3://logs --profile \"$P\"");
  assert.match(variable.output.permissionDecisionReason, /--profile is a shell variable/);
  assert.equal(variable.calls.filter(c => c.argv[0] === "sts").length, 0);
});
