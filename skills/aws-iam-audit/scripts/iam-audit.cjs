#!/usr/bin/env node
"use strict";
// Read-only IAM audit of an account, or an offline check of policy JSON files.
// Policies are read into memory and never written to disk.
const fs = require("fs");
const { aws, json, identity, parseArgs } = require("../lib/aws.cjs");
const { auditAccount, auditCredentials, auditPolicy, auditTrust } = require("../lib/iam-rules.cjs");
const { printFindings } = require("../lib/report.cjs");

const USAGE = `Usage:
  iam-audit.cjs [--profile NAME] [--json]
  iam-audit.cjs --policy FILE [--policy FILE ...] [--json]
  iam-audit.cjs --input AUTHORIZATION_DETAILS.json [--credential-report REPORT.csv] [--json]`;

function fail(message) { console.error(message); process.exit(1); }
function readFile(file) {
  try { return fs.readFileSync(file, "utf8"); } catch (e) { return fail(`cannot read ${file}: ${e.code}`); }
}
function readJson(file) {
  try { return JSON.parse(readFile(file)); } catch { return fail(`${file} is not valid JSON`); }
}

if (process.argv.includes("--help")) { console.log(USAGE); process.exit(0); }

let args;
try { args = parseArgs(process.argv.slice(2), { values: ["profile", "region", "input", "credential-report"], flags: ["json"], lists: ["policy"] }); }
catch (e) { console.error(`${e.message}\n${USAGE}`); process.exit(2); }

const findings = [];
const notes = [];
const checked = {};
let scope;

if (args.policy) {
  scope = `${args.policy.length} policy file(s), offline`;
  for (const file of args.policy) {
    const doc = readJson(file);
    if (!doc || !doc.Statement) fail(`${file} has no Statement, so it is not an IAM policy document`);
    const statements = [].concat(doc.Statement);
    if (!statements.some(s => s.Principal)) findings.push(...auditPolicy(doc, file));
    else if (statements.some(s => [].concat(s.Action || []).some(a => /^sts:/i.test(a)))) findings.push(...auditTrust(doc, file));
    else notes.push(`${file} is a resource policy. This script checks identity and trust policies only.`);
  }
} else {
  let account;
  let details;
  let report;
  if (args.input) {
    scope = `${args.input}, offline`;
    details = readJson(args.input);
    const arn = [].concat(details.RoleDetailList || [], details.UserDetailList || []).map(x => x.Arn).find(Boolean);
    account = arn && arn.split(":")[4];
    if (args["credential-report"]) report = readFile(args["credential-report"]);
  } else {
    const who = identity(args);
    if (!who.ok) fail(`Cannot audit: ${who.error}. Sign in with \`aws login\` or \`aws sso login\`, then try again.`);
    account = who.account;
    scope = `account ${who.account}, read as ${who.type} ${who.name}`;
    const d = json(aws(["iam", "get-account-authorization-details"], args, { timeout: 300000 }));
    if (d.ok) details = d.data;
    else notes.push(`Users, groups, roles and policies were not checked: ${d.error}`);

    for (let i = 0; i < 10; i++) {
      const g = json(aws(["iam", "generate-credential-report"], args));
      if (!g.ok) { notes.push(`Access keys and MFA were not checked: ${g.error}`); break; }
      if (g.data.State === "COMPLETE") {
        const r = json(aws(["iam", "get-credential-report"], args));
        if (r.ok) report = Buffer.from(r.data.Content || "", "base64").toString("utf8");
        else notes.push(`Access keys and MFA were not checked: ${r.error}`);
        break;
      }
      if (i === 9) notes.push("Access keys and MFA were not checked: the credential report was still being built. Run the audit again in a minute.");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
    }
    if (!details && !report) fail(notes.join("\n"));
  }
  if (details) {
    findings.push(...auditAccount(details, { account }));
    checked.users = (details.UserDetailList || []).length;
    checked.groups = (details.GroupDetailList || []).length;
    checked.roles = (details.RoleDetailList || []).length;
  }
  if (report) {
    findings.push(...auditCredentials(report));
    checked.credentials = true;
  } else if (args.input) notes.push("Access keys and MFA were not checked: no --credential-report was given.");
}

if (args.json) {
  console.log(JSON.stringify({ scope, checked, notes, findings }, null, 2));
} else {
  console.log(`IAM audit\n=========\nScope: ${scope}`);
  if (checked.users !== undefined) console.log(`Read:  ${checked.users} users, ${checked.groups} groups, ${checked.roles} roles${checked.credentials ? ", credential report" : ""}`);
  if (findings.length) printFindings(findings);
  else console.log(`\nNo findings${notes.length ? " in the parts that were checked" : ""}.`);
  if (notes.length) console.log(`\nNot checked:\n${notes.map(n => `- ${n}`).join("\n")}`);
  console.log("\nLimits: permissions boundaries, SCPs, RCPs, session policies and most resource policies are not evaluated.");
}
