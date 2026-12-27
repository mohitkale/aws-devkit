"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { FIXTURES, hook } = require("./helpers");

const bash = (command, extra) => ({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, ...extra });
const project = name => path.join(FIXTURES, "projects", name);

test("session start names what it finds and is quiet otherwise", () => {
  for (const name of fs.readdirSync(path.join(FIXTURES, "projects"))) {
    const cwd = project(name);
    const expected = fs.readFileSync(path.join(cwd, ".expected-context"), "utf8").trim();
    const { output, calls } = hook("session-start.js", {}, { cwd });
    assert.equal(calls.length, 0);
    if (expected === "none") assert.equal(output, null, name);
    else {
      assert.ok(output && output.additionalContext.includes(expected), name);
      assert.ok(!output.additionalContext.includes(cwd), "the full path is not disclosed");
    }
  }
});

test("after a change, the reminder never claims success", () => {
  const post = (command, extra) => hook("post-tool-use.js", bash(command, { hook_event_name: "PostToolUse", tool_response: {}, ...extra })).output;
  const apply = post("terraform apply -auto-approve");
  assert.match(apply.additionalContext, /was invoked/);
  assert.doesNotMatch(apply.additionalContext, /succeeded|completed successfully/);
  assert.match(post("aws s3api delete-public-access-block --bucket b").additionalContext, /s3-public-check/);
  assert.match(post("aws iam attach-role-policy --role-name r").additionalContext, /iam-audit/);
  assert.equal(post("aws s3 ls"), null);
  assert.equal(hook("post-tool-use.js", { tool_name: "Read" }).output, null);
});

test("a failed call gets a hint for common errors", () => {
  const failed = (command, error) => hook("post-tool-use.js", bash(command, { hook_event_name: "PostToolUseFailure", error })).output;
  const denied = failed("aws s3 ls", "Exit code 254\nAn error occurred (AccessDenied) when calling the ListBuckets operation");
  assert.equal(denied.hookEventName, "PostToolUseFailure");
  assert.match(denied.additionalContext, /Do not widen/);
  assert.match(failed("aws s3 ls", "Token has expired and refresh failed").additionalContext, /aws login/);
  assert.equal(failed("npm test", "AccessDenied"), null);
});
