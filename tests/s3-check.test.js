"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { run } = require("./helpers");
const { classifyAws } = require("../lib/classify.cjs");
const { auditBucket } = require("../lib/s3-rules.cjs");

const onlyReads = calls => { for (const c of calls) assert.equal(classifyAws(c.argv).kind, "read", c.argv.join(" ")); };

test("S3 check separates public, possibly public, unknown and private buckets", () => {
  const r = run("scripts/s3-public-check.cjs", { args: ["--json"] });
  assert.equal(r.status, 0, r.stderr);
  const status = Object.fromEntries(JSON.parse(r.stdout).buckets.map(b => [b.name, b.status]));
  assert.deepEqual(status, { "site-assets": "PUBLIC", invoices: "NOT PUBLIC", "old-uploads": "PUBLIC", "partner-share": "UNKNOWN", "locked-down": "NOT PUBLIC" });
  onlyReads(r.calls);
  const text = run("scripts/s3-public-check.cjs").stdout;
  assert.match(text, /5 checked, 2 public, 0 with possible public objects, 1 not fully checked, 2 not public/);
  assert.match(text, /\[public-acl\] old-uploads: the bucket ACL grants WRITE to everyone on the internet/);
});

test("S3 check can look at one bucket without listing them all", () => {
  const r = run("scripts/s3-public-check.cjs", { args: ["--bucket", "invoices"] });
  assert.ok(!r.calls.some(c => c.argv.includes("list-buckets")));
});

test("S3 rule edges", () => {
  const on = { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true };
  const open = { Statement: { Effect: "Allow", Principal: { AWS: "*" }, Action: ["s3:PutObject"], Resource: "*" } };
  const publicAcl = { Grants: [{ Grantee: { URI: "http://acs.amazonaws.com/groups/global/AuthenticatedUsers" }, Permission: "READ" }] };
  const of = input => { const r = auditBucket({ name: "b", account: null, bucket: null, ownership: "BucketOwnerEnforced", ...input }); return [r.status, ...r.findings.map(f => `${f.severity} ${f.id}`)]; };

  assert.deepEqual(of({ account: on, ownership: undefined }), ["NOT PUBLIC"]);
  assert.deepEqual(of({ account: on, policyStatus: true, policy: open }), ["NOT PUBLIC", "medium public-policy-blocked"]);
  assert.deepEqual(of({ policyStatus: true, policy: open }), ["PUBLIC", "critical public-policy", "info block-public-access-off"]);
  assert.deepEqual(of({ acl: publicAcl }), ["NOT PUBLIC", "low block-public-access-off"]);
  assert.deepEqual(of({ acl: publicAcl, ownership: "ObjectWriter" }), ["PUBLIC", "high public-acl", "info block-public-access-off"]);
  assert.deepEqual(of({ ownership: "BucketOwnerPreferred" }), ["OBJECTS MAY BE PUBLIC", "medium object-acls-possible", "low block-public-access-off"]);
  assert.equal(of({ accessPoints: [{ name: "ap", isPublic: true }] })[0], "PUBLIC");
  assert.equal(of({ account: on, errors: { policyStatus: "AccessDenied" } })[0], "UNKNOWN");
});
