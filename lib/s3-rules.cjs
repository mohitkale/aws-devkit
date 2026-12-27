"use strict";
// Decides whether a bucket is public from its settings. Pure functions, no AWS calls.

const FLAGS = ["BlockPublicAcls", "IgnorePublicAcls", "BlockPublicPolicy", "RestrictPublicBuckets"];
const GROUPS = {
  "http://acs.amazonaws.com/groups/global/AllUsers": "everyone on the internet",
  "http://acs.amazonaws.com/groups/global/AuthenticatedUsers": "anyone with an AWS account"
};
const list = v => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

// Amazon S3 applies the most restrictive combination of account and bucket settings.
function effectiveBlock(account, bucket) {
  return Object.fromEntries(FLAGS.map(f => [f, Boolean((account || {})[f] || (bucket || {})[f])]));
}

function publicStatements(policy) {
  let doc = policy;
  if (typeof doc === "string") { try { doc = JSON.parse(doc); } catch { return []; } }
  return list((doc || {}).Statement).filter(s => {
    const p = s.Principal;
    return s.Effect === "Allow" && (p === "*" || (p && list(p.AWS).includes("*")) || s.NotPrincipal !== undefined);
  });
}

const writes = actions => actions.some(a => /^(\*|s3:\*|s3:(put|delete|restore|replicate|abort|bypass|create|update|object))/i.test(a));

// input: { name, account, bucket, ownership, acl, policyStatus, policy, accessPoints, errors }
// `account` or `bucket` is null when no Block Public Access setting exists there.
// `errors` names each setting that could not be read.
function auditBucket(input) {
  const { name, errors = {} } = input;
  const block = effectiveBlock(input.account, input.bucket);
  const findings = [];
  const add = (id, severity, message, fix) => findings.push({ id, severity, resource: name, message, fix });
  const aclsOff = input.ownership === "BucketOwnerEnforced";

  let open = false;
  if (input.policyStatus === true) {
    const statements = publicStatements(input.policy);
    const actions = [...new Set(statements.flatMap(s => list(s.Action)))];
    const detail = actions.length ? ` It allows ${actions.slice(0, 5).join(", ")}.` : "";
    if (block.RestrictPublicBuckets) {
      add("public-policy-blocked", "medium", `the bucket policy is public, and only RestrictPublicBuckets is holding it back.${detail}`, "Remove the public statement, so that turning off Block Public Access later does not expose the bucket.");
    } else {
      open = true;
      add("public-policy", writes(actions) ? "critical" : "high", `the bucket policy makes this bucket public.${detail}`, "If this is not intended, turn on Block Public Access and remove the public statement. For a website, keep the bucket private and serve it through CloudFront with origin access control.");
    }
  }

  const grants = list((input.acl || {}).Grants).filter(g => GROUPS[(g.Grantee || {}).URI]);
  if (grants.length && !aclsOff && !block.IgnorePublicAcls) {
    open = true;
    const who = [...new Set(grants.map(g => GROUPS[g.Grantee.URI]))].join(" and ");
    const permissions = [...new Set(grants.map(g => g.Permission))];
    add("public-acl", permissions.some(p => /WRITE|FULL_CONTROL/.test(p)) ? "critical" : "high", `the bucket ACL grants ${permissions.join(", ")} to ${who}.`, "Turn on Block Public Access, or set object ownership to BucketOwnerEnforced, which disables ACLs.");
  }

  for (const ap of list(input.accessPoints)) {
    if (ap.isPublic && !block.RestrictPublicBuckets && !ap.restricted) {
      open = true;
      add("public-access-point", "high", `the policy on access point ${ap.name} is public.`, "Remove the public statement from the access point policy, or turn on Block Public Access for the account.");
    }
  }

  const unknown = Object.keys(errors);
  if (!open && !aclsOff && !block.IgnorePublicAcls && !errors.ownership) {
    add("object-acls-possible", "medium", "ACLs are enabled and public ACLs are not ignored, so single objects can still be public. This check does not read every object.", "Set object ownership to BucketOwnerEnforced, or turn on IgnorePublicAcls.");
  }
  if (!FLAGS.every(f => block[f]) && !errors.accountBlock && !errors.bucketBlock) {
    add("block-public-access-off", open ? "info" : "low", `Block Public Access is not fully on. Off at both account and bucket level: ${FLAGS.filter(f => !block[f]).join(", ")}.`, "Turn on all four settings for the account if nothing here needs to be public.");
  }
  if (unknown.length) {
    add("not-checked", "medium", `could not be fully checked (${unknown.map(k => `${k}: ${errors[k]}`).join("; ")}).`, "Run again with an identity that can read these settings. Do not treat this bucket as private until then.");
  }

  const status = open ? "PUBLIC" : unknown.length ? "UNKNOWN" : findings.some(f => f.id === "object-acls-possible") ? "OBJECTS MAY BE PUBLIC" : "NOT PUBLIC";
  return { name, region: input.region, status, block, findings };
}

module.exports = { FLAGS, auditBucket, effectiveBlock, publicStatements };
