#!/usr/bin/env node
"use strict";
// Read-only: which general purpose S3 buckets can the public reach?
const { awsAsync, aws, json, identity, region, parseArgs } = require("../lib/aws.cjs");
const { FLAGS, auditBucket } = require("../lib/s3-rules.cjs");
const { printFindings } = require("../lib/report.cjs");

const USAGE = "Usage: s3-public-check.cjs [--bucket NAME ...] [--profile NAME] [--region REGION] [--json]";
const PARALLEL = 8;
// "This setting does not exist" is an answer, not a failure.
const ABSENT = new Set(["NoSuchPublicAccessBlockConfiguration", "NoSuchBucketPolicy", "NoSuchAccessPointPolicy", "OwnershipControlsNotFoundError"]);

if (process.argv.includes("--help")) { console.log(USAGE); process.exit(0); }

let args;
try { args = parseArgs(process.argv.slice(2), { values: ["profile", "region"], flags: ["json"], lists: ["bucket"] }); }
catch (e) { console.error(`${e.message}\n${USAGE}`); process.exit(2); }

function fail(message) { console.error(message); process.exit(1); }

async function pool(items, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, async () => {
    while (next < items.length) { const i = next++; results[i] = await work(items[i]); }
  }));
  return results;
}

async function checkBucket({ name, region: bucketRegion }, who, account, accountError) {
  const target = { profile: args.profile, region: bucketRegion || args.region };
  const errors = {};
  if (accountError) errors.accountBlock = accountError;
  const read = async (key, command) => {
    const r = json(await awsAsync(command, target));
    if (r.ok) return r.data;
    if (!ABSENT.has(r.code)) errors[key] = r.code || r.error;
    return null;
  };
  const s3 = (operation, ...rest) => ["s3api", operation, "--bucket", name, ...rest];

  const [bucket, ownership, acl, status, points] = await Promise.all([
    read("bucketBlock", s3("get-public-access-block")),
    read("ownership", s3("get-bucket-ownership-controls")),
    read("acl", s3("get-bucket-acl")),
    read("policyStatus", s3("get-bucket-policy-status")),
    read("accessPoints", ["s3control", "list-access-points", "--account-id", who.account, "--bucket", name])
  ]);
  const isPublic = Boolean(status && status.PolicyStatus && status.PolicyStatus.IsPublic);
  const policy = isPublic ? await read("policy", s3("get-bucket-policy")) : null;

  const accessPoints = await pool((points && points.AccessPointList) || [], async ap => {
    if (ap.NetworkOrigin === "VPC") return { name: ap.Name, isPublic: false };
    const base = ["--account-id", who.account, "--name", ap.Name];
    const s = await read("accessPoints", ["s3control", "get-access-point-policy-status", ...base]);
    if (!s || !s.PolicyStatus || !s.PolicyStatus.IsPublic) return { name: ap.Name, isPublic: false };
    const own = await read("accessPoints", ["s3control", "get-access-point", ...base]);
    return { name: ap.Name, isPublic: true, restricted: Boolean(own && (own.PublicAccessBlockConfiguration || {}).RestrictPublicBuckets) };
  });

  return auditBucket({
    name, region: bucketRegion, account, errors, acl, accessPoints,
    bucket: bucket && bucket.PublicAccessBlockConfiguration,
    ownership: ownership && ((ownership.OwnershipControls || {}).Rules || [{}])[0].ObjectOwnership,
    policyStatus: isPublic,
    policy: policy && policy.Policy
  });
}

(async () => {
  const who = identity(args);
  if (!who.ok) fail(`Cannot check: ${who.error}. Sign in with \`aws login\` or \`aws sso login\`, then try again.`);

  const accountResult = json(aws(["s3control", "get-public-access-block", "--account-id", who.account], { ...args, region: args.region || region(args).value || "us-east-1" }));
  const account = accountResult.ok ? accountResult.data.PublicAccessBlockConfiguration : null;
  const accountError = accountResult.ok || ABSENT.has(accountResult.code) ? "" : accountResult.code || accountResult.error;

  let buckets;
  if (args.bucket) {
    buckets = await pool(args.bucket, async name => {
      const r = json(await awsAsync(["s3api", "get-bucket-location", "--bucket", name], args));
      const place = r.ok ? r.data.LocationConstraint || "us-east-1" : undefined;
      return { name, region: place === "EU" ? "eu-west-1" : place };
    });
  } else {
    // A page size makes S3 include each bucket's Region in the response.
    const r = json(aws(["s3api", "list-buckets", "--page-size", "1000"], args, { timeout: 300000 }));
    if (!r.ok) fail(`Cannot list buckets: ${r.error}. Name one with --bucket if you only have access to that bucket.`);
    buckets = (r.data.Buckets || []).map(b => ({ name: b.Name, region: b.BucketRegion }));
  }

  const results = await pool(buckets, b => checkBucket(b, who, account, accountError));
  if (args.json) {
    console.log(JSON.stringify({ account: who.account, accountBlock: account, accountError: accountError || undefined, buckets: results }, null, 2));
    return;
  }

  const count = status => results.filter(r => r.status === status).length;
  const missing = FLAGS.filter(f => !(account || {})[f]);
  console.log(`S3 public access check\n======================\nAccount: ${who.account}, read as ${who.type} ${who.name}`);
  console.log(`Account Block Public Access: ${accountError ? `not checked (${accountError})` : missing.length === 0 ? "all four settings on" : missing.length === FLAGS.length ? "off" : `partly on, missing ${missing.join(", ")}`}`);
  console.log(`Buckets: ${results.length} checked, ${count("PUBLIC")} public, ${count("OBJECTS MAY BE PUBLIC")} with possible public objects, ${count("UNKNOWN")} not fully checked, ${count("NOT PUBLIC")} not public`);
  const flagged = results.filter(r => r.status !== "NOT PUBLIC").slice(0, 40);
  if (flagged.length) {
    console.log("");
    for (const r of flagged) console.log(`${r.status.padEnd(22)}${r.name}${r.region ? ` (${r.region})` : ""}`);
  }
  const findings = results.flatMap(r => r.findings);
  if (findings.length) printFindings(findings);
  console.log("\nLimits: general purpose buckets only. Object ACLs, directory buckets and Multi-Region Access Points are not read.");
})().catch(e => fail(`The check stopped: ${e.message}`));
