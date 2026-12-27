"use strict";
const fs = require("fs");
const path = require("path");

const AWS_PROVIDER = /hashicorp\/aws\b|provider\s+"aws"|(resource|data)\s+"aws_/;

function readText(file, limit = 262144) {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const buffer = Buffer.alloc(limit);
      return buffer.toString("utf8", 0, fs.readSync(fd, buffer, 0, limit, 0));
    } finally { fs.closeSync(fd); }
  } catch { return ""; }
}

// What the Terraform files directly inside `dir` say about AWS.
function inspectTerraform(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return { found: false, aws: false }; }
  const files = names.filter(n => /\.(tf|tofu)$/.test(n) || n === ".terraform.lock.hcl");
  const text = files.map(n => readText(path.join(dir, n))).join("\n");
  const provider = (/provider\s+"aws"\s*\{[\s\S]*?\n\}/.exec(text) || [""])[0];
  const region = (/^\s*region\s*=\s*"([a-z0-9-]+)"/m.exec(provider) || [])[1];
  return { found: files.length > 0, aws: AWS_PROVIDER.test(text), region, assumesRole: /assume_role\s*\{/.test(provider) };
}

module.exports = { inspectTerraform, readText };
