#!/usr/bin/env node
"use strict";
// Copies the shared scripts and the library files they need into each skill, because
// installers such as `npx skills add` copy one skill folder at a time.
// Edit the files in scripts/ and lib/, then run: node tools/sync-skills.js
// With --check, it changes nothing and fails when a copy is missing, old or unknown.
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const EXTRA = { "aws-iam-audit": ["scripts/iam-audit.cjs"], "s3-public-check": ["scripts/s3-public-check.cjs"] };

function withLibraries(file, found = new Set()) {
  if (found.has(file)) return found;
  found.add(file);
  const source = fs.readFileSync(path.join(ROOT, file), "utf8");
  for (const [, target] of source.matchAll(/require\("(\.[^"]+)"\)/g)) {
    withLibraries(path.posix.join(path.posix.dirname(file), target), found);
  }
  return found;
}

function plan() {
  return fs.readdirSync(path.join(ROOT, "skills"), { withFileTypes: true }).filter(e => e.isDirectory()).map(({ name }) => {
    const files = new Set();
    for (const script of ["scripts/whoami.cjs", ...(EXTRA[name] || [])]) withLibraries(script, files);
    return { name, files: [...files].sort() };
  });
}

function check() {
  const problems = [];
  for (const { name, files } of plan()) {
    const skill = path.join(ROOT, "skills", name);
    for (const file of files) {
      const copy = path.join(skill, file);
      if (!fs.existsSync(copy)) problems.push(`skills/${name}/${file} is missing`);
      else if (!fs.readFileSync(copy).equals(fs.readFileSync(path.join(ROOT, file)))) problems.push(`skills/${name}/${file} differs from ${file}`);
    }
    for (const dir of ["scripts", "lib"]) {
      if (!fs.existsSync(path.join(skill, dir))) continue;
      for (const entry of fs.readdirSync(path.join(skill, dir))) {
        if (!files.includes(`${dir}/${entry}`)) problems.push(`skills/${name}/${dir}/${entry} is not a known copy`);
      }
    }
  }
  return problems;
}

function sync() {
  for (const { name, files } of plan()) {
    for (const file of files) {
      const copy = path.join(ROOT, "skills", name, file);
      fs.mkdirSync(path.dirname(copy), { recursive: true });
      fs.copyFileSync(path.join(ROOT, file), copy);
    }
  }
}

if (require.main === module) {
  if (!process.argv.includes("--check")) sync();
  const problems = check();
  console.log(problems.length ? `${problems.join("\n")}\nRun: node tools/sync-skills.js` : "Skill copies are up to date.");
  process.exit(problems.length ? 1 : 0);
}

module.exports = { check };
