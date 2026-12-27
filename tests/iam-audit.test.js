"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { FIXTURES, run } = require("./helpers");
const { classifyAws } = require("../lib/classify.cjs");
const rules = require("../lib/iam-rules.cjs");

const NOW = Date.parse("2026-07-01T09:00:00Z");
const policy = name => path.join(FIXTURES, "policies", name);
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const pick = findings => findings.map(f => `${f.severity} ${f.id} ${f.resource}`);
const onlyReads = calls => { for (const c of calls) assert.equal(classifyAws(c.argv).kind, "read", c.argv.join(" ")); };

test("IAM account rules", () => {
  const found = pick(rules.auditAccount(readJson(path.join(FIXTURES, "aws", "authorization-details.json")), { account: "111122223333", now: NOW }));
  assert.deepEqual(found.sort(), [
    "critical broad-managed-policy role github-deployer",
    "high broad-managed-policy group developers",
    "high pass-role policy pipeline",
    "info broad-managed-policy role AWSReservedSSO_AdministratorAccess_0123456789abcdef",
    "info full-admin policy old-admin",
    "low unused-role role vendor-readonly",
    "low user-direct-policy user legacy-bot",
    "medium broad-managed-policy user legacy-bot",
    "medium oidc-broad-subject role github-deployer",
    "medium trust-external-account role vendor-readonly"
  ].sort());
});

test("credential report rules", () => {
  const found = pick(rules.auditCredentials(fs.readFileSync(path.join(FIXTURES, "aws", "credential-report.csv"), "utf8"), NOW));
  assert.deepEqual(found.sort(), [
    "critical root-access-key root user", "critical root-no-mfa root user", "high console-no-mfa user ana",
    "low two-access-keys user legacy-bot", "medium old-access-key user legacy-bot", "medium unused-access-key user legacy-bot"
  ].sort());
});

test("single policy files are checked offline", () => {
  const check = name => {
    const r = run("scripts/iam-audit.cjs", { args: ["--policy", policy(name), "--json"], noCli: true });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).findings.map(f => f.id).sort();
  };
  assert.deepEqual(check("admin.json"), ["full-admin"]);
  assert.deepEqual(check("scoped.json"), []);
  assert.deepEqual(check("ci-deployer.json"), ["broad-data-read", "pass-role", "privilege-escalation"]);
  assert.deepEqual(check("github-trust-no-subject.json"), ["oidc-no-subject"]);
  assert.deepEqual(check("github-trust-scoped.json"), []);
});

test("IAM rule edges", () => {
  const ids = s => rules.auditPolicy({ Statement: s }, "p").map(f => `${f.severity} ${f.id}`);
  assert.deepEqual(ids({ Effect: "Allow", NotAction: "iam:*", Resource: "*" }), ["high not-action"]);
  assert.deepEqual(ids({ Effect: "Allow", Action: "iam:*", Resource: "*" }), ["critical service-wildcard"]);
  assert.deepEqual(ids({ Effect: "Allow", Action: "iam:Pass*", Resource: "*" }), ["high pass-role"]);
  assert.deepEqual(ids({ Effect: "Allow", Action: "*", Resource: "*", Condition: { Bool: { "aws:MultiFactorAuthPresent": "true" } } }), ["high full-admin"]);
  assert.deepEqual(ids({ Effect: "Deny", Action: "*", Resource: "*" }), []);
  const trust = p => rules.auditTrust({ Statement: { Effect: "Allow", Principal: p, Action: "sts:AssumeRole" } }, "r", "111122223333").map(f => f.id);
  assert.deepEqual(trust("*"), ["trust-anyone"]);
  assert.deepEqual(trust({ AWS: "arn:aws:iam::111122223333:root" }), []);
  assert.deepEqual(trust({ AWS: "444455556666" }), ["trust-external-account"]);
  assert.deepEqual(trust({ Service: "lambda.amazonaws.com" }), []);
});

test("the IAM audit reads the account and says what it could not read", () => {
  const r = run("scripts/iam-audit.cjs");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /account 111122223333/);
  assert.match(r.stdout, /root-access-key/);
  assert.match(r.stdout, /2 users, 1 groups, 4 roles, credential report/);
  onlyReads(r.calls);
  const signedOut = run("scripts/iam-audit.cjs", { scenario: "expired" });
  assert.equal(signedOut.status, 1);
  assert.doesNotMatch(signedOut.stdout, /No findings/);
});
