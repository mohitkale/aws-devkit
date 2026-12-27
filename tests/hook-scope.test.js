"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { FIXTURES, hook } = require("./helpers");

const bash = (command, extra) => ({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, ...extra });
const pre = (command, options = {}) => hook("pre-tool-use.js", bash(command, options.payload), options);
const project = name => path.join(FIXTURES, "projects", name);

test("Terraform asks only in an AWS configuration", () => {
  const inAws = pre("terraform apply", { payload: { cwd: project("terraform-aws") } });
  assert.match(inAws.output.permissionDecisionReason, /eu-west-1 \(from the provider block\)/);
  assert.equal(pre("terraform apply", { payload: { cwd: project("terraform-gcp") } }).output, null);
  assert.equal(pre("terraform -chdir=infra destroy", { payload: { cwd: project("terraform-nested") } }).output.permissionDecision, "ask");
});

test("SAM uses the Region saved in samconfig.toml", () => {
  assert.match(pre("sam deploy", { payload: { cwd: project("sam") } }).output.permissionDecisionReason, /ap-south-1 \(from samconfig.toml\)/);
});

test("kubectl asks only when the context is an EKS cluster", () => {
  const eks = pre("kubectl delete deploy web", { env: { STUB_KUBE_CONTEXT: "arn:aws:eks:eu-west-1:111122223333:cluster/prod" } });
  assert.match(eks.output.permissionDecisionReason, /Account: 111122223333\nRegion: {2}eu-west-1/);
  assert.equal(pre("kubectl delete deploy web", { env: { STUB_KUBE_CONTEXT: "kind-local" } }).output, null);
  assert.equal(pre("kubectl delete deploy web").output, null);
});

test("a command the hook cannot read is asked about, not waved through", () => {
  const { output } = pre("aws s3 rb 's3://unclosed");
  assert.equal(output.permissionDecision, "ask");
  assert.match(output.permissionDecisionReason, /could not read/);
});

test("many changes on one line are summarised", () => {
  const { output } = pre(["a", "b", "c", "d", "e"].map(r => `aws s3 rb s3://x --region ${r}`).join("; "));
  assert.match(output.permissionDecisionReason, /and 2 more/);
});
