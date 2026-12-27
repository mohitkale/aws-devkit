"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { run } = require("./helpers");
const { classifyAws } = require("../lib/classify.cjs");
const { aws, redact } = require("../lib/aws.cjs");

const onlyReads = calls => { for (const c of calls) assert.equal(classifyAws(c.argv).kind, "read", c.argv.join(" ")); };

test("whoami shows account, role and Region", () => {
  const r = run("scripts/whoami.cjs", { args: ["--profile", "prod"] });
  assert.equal(r.status, 0, r.stderr);
  for (const text of ["111122223333 (example-prod)", "role PlatformAdmin", "Profile:  prod", "eu-west-1 (from profile setting)"]) assert.ok(r.stdout.includes(text), text);
  assert.ok(r.calls.every(c => c.profile === "prod"));
  onlyReads(r.calls);
});

test("whoami and doctor explain a missing sign-in", () => {
  const who = run("scripts/whoami.cjs", { scenario: "expired" });
  assert.equal(who.status, 1);
  assert.match(who.stdout, /session has expired/);
  const doctor = run("scripts/doctor.cjs", { scenario: "expired" });
  assert.match(doctor.stdout, /Signed in: {3}no/);
  assert.match(doctor.stdout, /needs AWS CLI 2\.32\.0/);
  assert.match(run("scripts/doctor.cjs", { noCli: true }).stdout, /AWS CLI: {5}missing/);
});

test("doctor reports a healthy setup", () => {
  const r = run("scripts/doctor.cjs");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /AWS CLI: {5}2\.44\.8/);
  assert.match(r.stdout, /Ready\./);
  onlyReads(r.calls);
});

test("scripts reject unknown arguments", () => {
  for (const script of ["whoami", "doctor", "iam-audit", "s3-public-check"]) assert.equal(run(`scripts/${script}.cjs`, { args: ["--delete"] }).status, 2, script);
});

test("the AWS runner refuses anything but reads, and errors are redacted", () => {
  assert.throws(() => aws(["s3", "rb", "s3://bucket"]), /not read-only/);
  assert.throws(() => aws(["secretsmanager", "get-secret-value", "--secret-id", "x"]), /not read-only/);
  const fakeKey = ["AKIA", "ABCDEFGHIJKLMNOP"].join("");
  assert.ok(!redact(`key ${fakeKey} failed`).includes("ABCDEFGH"));
  assert.ok(!redact('"SecretAccessKey": "abc123"').includes("abc123"));
});
