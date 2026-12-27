#!/usr/bin/env node
"use strict";
// Read-only: is this computer ready for AWS work?
const { spawnSync } = require("child_process");
const { aws, identity, region, parseArgs } = require("../lib/aws.cjs");

const USAGE = "Usage: doctor.cjs [--profile NAME] [--region REGION]";
if (process.argv.includes("--help")) { console.log(USAGE); process.exit(0); }

let args;
try { args = parseArgs(process.argv.slice(2), { values: ["profile", "region"] }); }
catch (e) { console.error(`${e.message}\n${USAGE}`); process.exit(2); }

function version(command, argv, pattern) {
  const r = spawnSync(command, argv, { encoding: "utf8", timeout: 15000, windowsHide: true });
  if (r.error) return "";
  const m = pattern.exec(`${r.stdout || ""}\n${r.stderr || ""}`);
  return m ? m[1] : "installed, version unknown";
}

const rows = [];
const fixes = [];
const cli = aws(["--version"]);
const cliVersion = cli.ok ? (/aws-cli\/(\d+\.\d+\.\d+)/.exec(cli.stdout) || [])[1] || "unknown" : "";

if (!cli.ok) {
  rows.push(["AWS CLI", `missing (${cli.error})`]);
  fixes.push("Install AWS CLI v2: https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html");
} else {
  rows.push(["AWS CLI", cliVersion]);
  const [major, minor] = cliVersion.split(".").map(Number);
  if (major === 1) fixes.push("This is AWS CLI v1. The plugin's commands are written for v2.");
  else if (major === 2 && minor < 32) fixes.push("`aws login` needs AWS CLI 2.32.0 or later. `aws sso login` still works on this version.");

  const who = identity(args);
  const where = region(args);
  rows.push(["Signed in", who.ok ? `yes, account ${who.account} as ${who.type} ${who.name}` : `no (${who.error})`]);
  rows.push(["Profile", args.profile || process.env.AWS_PROFILE || "default"]);
  rows.push(["Region", where.value ? `${where.value} (from ${where.source})` : "not set"]);
  if (!who.ok) fixes.push("Sign in with `aws login` (console credentials) or `aws sso login` (IAM Identity Center).");
  if (!where.value) fixes.push("Set a Region with `aws configure set region <region>`, or pass --region each time.");
  if (who.ok && who.type === "root user") fixes.push("You are signed in as the root user. Switch to a role before doing any work.");
}

const optional = [
  ["Terraform", "terraform", ["version"], /Terraform v(\S+)/],
  ["OpenTofu", "tofu", ["version"], /OpenTofu v(\S+)/],
  ["AWS CDK", "cdk", ["--version"], /(\d+\.\d+\.\d+)/],
  ["AWS SAM CLI", "sam", ["--version"], /version (\S+)/],
  ["Docker", "docker", ["--version"], /version ([^\s,]+)/],
  ["kubectl", "kubectl", ["version", "--client"], /Client Version: v?(\S+)/]
];
for (const [label, command, argv, pattern] of optional) rows.push([label, version(command, argv, pattern) || "not installed (optional)"]);

console.log("AWS environment\n---------------");
for (const [label, value] of rows) console.log(`${`${label}:`.padEnd(13)}${value}`);
if (fixes.length) console.log(`\nTo fix:\n${fixes.map(f => `- ${f}`).join("\n")}`);
else console.log("\nReady.");
process.exit(fixes.length && !cli.ok ? 1 : 0);
