#!/usr/bin/env node
"use strict";
// Before a command runs:
//   change AWS          -> ask, showing the account and Region it would hit
//   print a credential  -> deny, with a safer alternative
//   anything else       -> stay silent and let Claude Code decide as usual
const path = require("path");
const { spawnSync } = require("child_process");
const { classifyCommand, CREDENTIAL_FILE } = require("../lib/classify.cjs");
const { identity, region } = require("../lib/aws.cjs");
const { inspectTerraform, readText } = require("../lib/terraform.cjs");

const LOOKUP = { timeout: 8000 };
const MENTIONS_TOOL = /\b(aws|terraform|tofu|cdk|sam|eksctl|kubectl|helm)\b|AWS_(SECRET|SESSION)/;

function respond(decision, reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decision, permissionDecisionReason: reason }
  }));
}

// Only the AWS_* settings written on the command line, and only literal values.
function targetOf(item) {
  const env = { ...process.env };
  const unresolved = [];
  for (const [key, value] of Object.entries(item.env || {})) {
    if (!key.startsWith("AWS_")) continue;
    if (value.includes("$")) unresolved.push(key);
    else env[key] = value;
  }
  const profile = typeof item.options["--profile"] === "string" ? item.options["--profile"] : undefined;
  const regionArg = typeof item.options["--region"] === "string" ? item.options["--region"] : undefined;
  if (profile && profile.includes("$")) unresolved.push("--profile");
  return { env, profile, region: regionArg, unresolved };
}

function eksContext(item) {
  let context = item.context;
  if (!context) {
    const r = spawnSync("kubectl", ["config", "current-context"], { encoding: "utf8", timeout: 4000, windowsHide: true });
    context = r.status === 0 ? r.stdout.trim() : "";
  }
  const arn = /^arn:aws[a-z-]*:eks:([a-z0-9-]+):(\d{12}):cluster\/(.+)$/.exec(context);
  if (arn) return { context, region: arn[1], account: arn[2] };
  const eksctl = /\.([a-z]{2}(?:-[a-z]+)+-\d)\.eksctl\.io$/.exec(context);
  return eksctl ? { context, region: eksctl[1] } : null;
}

function describe(item, cwd) {
  const label = `${item.tool} ${item.name}`.trim();
  const lines = [`Action:  ${label}${item.why ? ` (${item.why})` : ""}`];
  if (item.local) return lines.concat("Scope:   this computer only. No AWS resource changes.");

  if (item.eks) {
    lines.push(`Account: ${item.eks.account || "not shown in this context name"}`, `Region:  ${item.eks.region}`, `Cluster: ${item.eks.context}`);
    return lines;
  }

  const target = targetOf(item);
  const profile = target.profile || (item.env && item.env.AWS_PROFILE) || process.env.AWS_PROFILE || "default";
  if (target.unresolved.length) {
    lines.push(`Account: not confirmed, because ${target.unresolved.join(" and ")} is a shell variable`);
  } else {
    const who = identity(target, LOOKUP);
    lines.push(who.ok ? `Account: ${who.account} as ${who.type} ${who.name}` : `Account: not confirmed (${who.error})`);
    if (who.ok && who.type === "root user") lines.push("Warning: these are root user credentials.");
  }

  const found = region(target, LOOKUP);
  let where = found.value ? `${found.value} (from ${found.source})` : "not set";
  if (item.terraform) {
    if (item.terraform.region) where = `${item.terraform.region} (from the provider block)`;
    else where += "; the provider block can override this";
    if (item.terraform.assumesRole) lines.push("Note:    the provider assumes another role, so the real account can differ.");
  } else if (item.tool === "cdk") where += "; a stack's env setting can override both account and Region";
  else if (item.tool === "sam" && !target.region) {
    const saved = /^\s*region\s*=\s*"([^"]+)"/m.exec(readText(path.join(cwd, "samconfig.toml")));
    if (saved) where = `${saved[1]} (from samconfig.toml)`;
  }
  lines.push(`Region:  ${where}`, `Profile: ${profile}`);
  return lines;
}

function check(data) {
  const input = data.tool_input || {};
  if (data.tool_name !== "Bash") {
    if (CREDENTIAL_FILE.test(String(input.file_path || input.path || ""))) {
      respond("deny", "AWS DevKit blocked this: it reads the AWS credentials file or token cache. Use /aws-devkit:whoami to see which identity is active.");
    }
    return;
  }

  const command = String(input.command || "");
  if (!MENTIONS_TOOL.test(command) && !CREDENTIAL_FILE.test(command)) return;
  const cwd = data.cwd || process.cwd();

  const items = classifyCommand(command);
  const secret = items.find(i => i.kind === "secret");
  if (secret) {
    respond("deny", `AWS DevKit blocked \`${`${secret.tool} ${secret.name}`.trim()}\`: ${secret.why}. If the value is really needed, the user can run the command in their own terminal, outside this session.`);
    return;
  }

  const changes = [];
  for (const item of items.filter(i => i.kind === "change")) {
    if (item.cluster) {
      item.eks = eksContext(item);
      if (!item.eks) continue;
    }
    if (item.dir !== undefined) {
      const files = inspectTerraform(path.resolve(cwd, item.dir));
      if (files.found && !files.aws) continue;
      item.terraform = files;
    }
    changes.push(item);
  }
  if (!changes.length) return;

  const seen = new Set();
  const blocks = [];
  for (const item of changes) {
    const key = JSON.stringify([item.tool, item.name, item.options["--profile"], item.options["--region"], item.context, item.dir, item.env]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (blocks.length === 3) continue;
    blocks.push(describe(item, cwd).join("\n"));
  }
  if (seen.size > blocks.length) blocks.push(`and ${seen.size - blocks.length} more state-changing commands in the same line`);
  respond("ask", `AWS DevKit: this command changes something. Confirm the account and Region first.\n\n${blocks.join("\n\n")}`);
}

let raw = "";
process.stdin.on("data", chunk => { raw += chunk; });
process.stdin.on("end", () => {
  let data = {};
  try { data = JSON.parse(raw); } catch { return; }
  try { check(data); }
  catch {
    // Never wave through an AWS command this hook could not read.
    respond("ask", "AWS DevKit could not read this command, so it cannot tell whether it changes AWS or which account it uses. Check it before approving.");
  }
});
