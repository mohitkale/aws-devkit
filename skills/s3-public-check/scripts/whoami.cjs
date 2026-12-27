#!/usr/bin/env node
"use strict";
// Read-only: which account, role and Region would the next AWS command use?
const { aws, json, identity, region, parseArgs } = require("../lib/aws.cjs");

const USAGE = "Usage: whoami.cjs [--profile NAME] [--region REGION]";
if (process.argv.includes("--help")) { console.log(USAGE); process.exit(0); }

let args;
try { args = parseArgs(process.argv.slice(2), { values: ["profile", "region"] }); }
catch (e) { console.error(`${e.message}\n${USAGE}`); process.exit(2); }

const profile = args.profile || process.env.AWS_PROFILE || "default";
const who = identity(args);
const where = region(args);

console.log("AWS identity\n------------");
if (!who.ok) {
  console.log(`Account:  not confirmed (${who.error})\nProfile:  ${profile}\nRegion:   ${where.value || "not set"}`);
  if (!who.missing) console.log("\nSign in with `aws login` or `aws sso login`, using the profile you want, then run this again.");
  process.exit(1);
}
const alias = json(aws(["iam", "list-account-aliases"], args));
const aliasText = alias.ok && alias.data.AccountAliases && alias.data.AccountAliases[0];
console.log(`Account:  ${who.account}${aliasText ? ` (${aliasText})` : ""}`);
console.log(`Identity: ${who.type} ${who.name}`);
console.log(`ARN:      ${who.arn}`);
console.log(`Profile:  ${profile}`);
console.log(`Region:   ${where.value ? `${where.value} (from ${where.source})` : "not set. Pass --region or set one for this profile."}`);
if (who.partition !== "aws") console.log(`Partition: ${who.partition}`);
if (who.type === "root user") console.log("\nWarning: this is the root user. Use an IAM role or IAM Identity Center for daily work.");
