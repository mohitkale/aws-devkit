"use strict";
// Runs the AWS CLI for the bundled scripts and hooks. Every call goes through the
// classifier first, so this module cannot run anything that is not a known read.

const { spawn, spawnSync } = require("child_process");
const { classifyAws } = require("./classify.cjs");

const MAX_BUFFER = 512 * 1024 * 1024;

function redact(text) {
  return String(text || "")
    .replace(/\b(AKIA|ASIA)[A-Z0-9]{12,}\b/g, "$1****")
    .replace(/(aws_secret_access_key|aws_session_token|SecretAccessKey|SessionToken)(["'\s:=]+)[^\s"',]+/gi, "$1$2****")
    .trim();
}

function errorCode(stderr) {
  const m = /\(([A-Za-z0-9.]+)\) when calling/.exec(stderr || "");
  return m ? m[1] : "";
}

function explain(stderr, status) {
  const text = stderr || "";
  if (/Unable to locate credentials|NoCredentials/i.test(text)) return "not signed in";
  if (/ExpiredToken|token has expired|session has expired|Error loading SSO Token|Token for .* does not exist|refresh failed/i.test(text)) return "the sign-in session has expired";
  if (/config profile .* could not be found/i.test(text)) return "that profile does not exist";
  if (/InvalidClientTokenId|SignatureDoesNotMatch|UnrecognizedClient/i.test(text)) return "AWS rejected the credentials";
  if (/Could not connect to the endpoint|Connection was closed|ConnectTimeout/i.test(text)) return "could not reach AWS";
  const first = redact(text).split("\n").find(line => line.trim());
  return first ? first.trim().slice(0, 300) : `the AWS CLI exited with status ${status}`;
}

function build(args, { profile, region } = {}) {
  const full = [...args];
  if (profile) full.push("--profile", profile);
  if (region) full.push("--region", region);
  if (args[0] !== "configure" && args[0] !== "--version" && !args.includes("--output")) full.push("--output", "json");
  if (args[0] !== "--version") full.push("--no-cli-pager");
  const verdict = classifyAws(full);
  if (verdict.kind !== "read") throw new Error(`refusing to run a command that is not read-only: aws ${verdict.name}`);
  return full;
}

function finish(status, stdout, stderr, error) {
  if (error) {
    const missing = error.code === "ENOENT";
    return { ok: false, missing, code: "", error: missing ? "the AWS CLI is not installed or not on PATH" : `could not run the AWS CLI (${error.code || error.message})` };
  }
  if (status !== 0) return { ok: false, code: errorCode(stderr), error: explain(stderr, status) };
  return { ok: true, stdout: stdout.trim() };
}

function aws(args, target = {}, { timeout = 60000 } = {}) {
  const r = spawnSync("aws", build(args, target), {
    encoding: "utf8", timeout, maxBuffer: MAX_BUFFER, windowsHide: true, env: target.env || process.env
  });
  return finish(r.status, r.stdout || "", r.stderr || "", r.error);
}

function awsAsync(args, target = {}, { timeout = 60000 } = {}) {
  const full = build(args, target);
  return new Promise(resolve => {
    const child = spawn("aws", full, { windowsHide: true, timeout, env: target.env || process.env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", d => { stdout += d; });
    child.stderr.on("data", d => { stderr += d; });
    child.on("error", error => resolve(finish(null, "", "", error)));
    child.on("close", status => resolve(finish(status, stdout, stderr)));
  });
}

function json(result) {
  if (!result.ok) return result;
  try { return { ...result, data: result.stdout ? JSON.parse(result.stdout) : {} }; }
  catch { return { ok: false, code: "", error: "the AWS CLI did not return valid JSON" }; }
}

// Who a set of credentials belongs to.
function identity(target = {}, options) {
  const r = json(aws(["sts", "get-caller-identity"], target, options));
  if (!r.ok) return r;
  const arn = r.data.Arn || "";
  const resource = arn.split(":").slice(5).join(":");
  let type = "unknown";
  let name = resource;
  if (resource === "root") type = "root user";
  else if (resource.startsWith("assumed-role/")) { type = "role"; name = resource.split("/")[1]; }
  else if (resource.startsWith("user/")) { type = "IAM user"; name = resource.split("/").pop(); }
  else if (resource.startsWith("federated-user/")) { type = "federated user"; name = resource.split("/")[1]; }
  return { ok: true, account: r.data.Account, arn, type, name, partition: arn.split(":")[1] || "aws" };
}

// The Region the CLI would use, in its documented order of precedence.
function region(target = {}, options) {
  const env = target.env || process.env;
  if (target.region) return { value: target.region, source: "--region" };
  if (env.AWS_REGION) return { value: env.AWS_REGION, source: "AWS_REGION" };
  if (env.AWS_DEFAULT_REGION) return { value: env.AWS_DEFAULT_REGION, source: "AWS_DEFAULT_REGION" };
  const r = aws(["configure", "get", "region"], { profile: target.profile, env }, options);
  return r.ok && r.stdout ? { value: r.stdout, source: "profile setting" } : { value: "", source: "" };
}

// Minimal option parser shared by the scripts: --name value, --name=value, --flag.
function parseArgs(argv, { values = [], flags = [], lists = [] }) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(argv[i]);
    const key = m && m[1];
    if (key && flags.includes(key) && m[2] === undefined) { out[key] = true; continue; }
    if (!key || !(values.includes(key) || lists.includes(key))) throw new Error(`unknown argument: ${argv[i]}`);
    const value = m[2] !== undefined ? m[2] : argv[++i];
    if (value === undefined || value === "") throw new Error(`--${key} needs a value`);
    if (lists.includes(key)) (out[key] = out[key] || []).push(value);
    else out[key] = value;
  }
  return out;
}

module.exports = { aws, awsAsync, json, identity, region, parseArgs, redact };
