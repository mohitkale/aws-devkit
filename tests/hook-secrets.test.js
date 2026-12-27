"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { hook } = require("./helpers");

const bash = (command, extra) => ({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, ...extra });
const pre = (command, options = {}) => hook("pre-tool-use.js", bash(command, options.payload), options);

test("credential output is denied, and the reason repeats no secret", () => {
  const { output, calls } = pre("aws configure set aws_secret_access_key EXAMPLESECRETVALUE");
  assert.equal(output.permissionDecision, "deny");
  assert.ok(!output.permissionDecisionReason.includes("EXAMPLESECRETVALUE"));
  assert.equal(calls.length, 0);
  assert.equal(pre("aws s3 ls; aws secretsmanager get-secret-value --secret-id x").output.permissionDecision, "deny");
});

test("the credentials file and token caches cannot be read with file tools", () => {
  for (const file of ["/home/a/.aws/credentials", "/home/a/.aws/sso/cache/x.json", "/home/a/.aws/login/cache/x.json", "C:\\Users\\a\\.aws\\credentials"]) {
    assert.equal(hook("pre-tool-use.js", { tool_name: "Read", tool_input: { file_path: file } }).output.permissionDecision, "deny", file);
  }
  assert.equal(hook("pre-tool-use.js", { tool_name: "Read", tool_input: { file_path: "/repo/main.tf" } }).output, null);
});

test("bad hook input is ignored", () => {
  for (const script of ["pre-tool-use.js", "post-tool-use.js"]) assert.equal(hook(script, "not json").status, 0);
});
