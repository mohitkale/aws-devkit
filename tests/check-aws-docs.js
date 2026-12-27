#!/usr/bin/env node
"use strict";
// Network check, run by hand: does every AWS CLI command in this plugin exist in
// the current CLI reference, with the options we pass? Calls no AWS API.
const fs = require("node:fs");
const path = require("node:path");
const { parseCommands } = require("../lib/shell.cjs");

const ROOT = path.join(__dirname, "..");
const REFERENCE = "https://awscli.amazonaws.com/v2/documentation/api/latest/reference";
const GLOBAL = new Set(["--profile", "--region", "--output", "--query"]);

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if ([".git", "node_modules", "tests", "dist"].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p); else files.push(p);
  }
})(ROOT);

const used = new Map(); // "service operation" -> Map(option -> file)
function record(argv, file) {
  const words = argv.filter((a, i) => !a.startsWith("-") && !GLOBAL.has(argv[i - 1]));
  const [service, operation] = words;
  if (!service || !/^[a-z0-9-]+$/.test(service)) return;
  const key = [service, operation].filter(w => w && /^[a-z0-9-]+$/.test(w)).join(" ");
  if (!used.has(key)) used.set(key, new Map([["", file]]));
  for (const a of argv) if (/^--[a-z]/.test(a)) used.get(key).set(a.split("=")[0], file);
}

for (const file of files) {
  const text = fs.readFileSync(file, "utf8");
  const rel = path.relative(ROOT, file);
  if (file.endsWith(".md")) {
    const blocks = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map(m => m[1]);
    const inline = [...text.replace(/```[\s\S]*?```/g, "").matchAll(/`(aws [^`]+)`/g)].map(m => m[1]);
    for (const code of [...blocks, ...inline]) {
      for (const c of parseCommands(code.replace(/<([a-z/-]+)>/g, "$1"))) if (c.tool === "aws") record(c.args, rel);
    }
    for (const m of text.matchAll(/Bash\(aws ([a-z0-9-]+ [a-z0-9-]+)/g)) record(m[1].split(" "), rel);
  } else if (/^(scripts|lib)\//.test(rel)) {
    for (const m of text.matchAll(/\[((?:"[a-z0-9-]+"(?:, )?){2,})/g)) {
      const words = [...m[1].matchAll(/"([a-z0-9-]+)"/g)].map(x => x[1]);
      if (["sts", "iam", "s3api", "s3control", "configure"].includes(words[0])) record(words, rel);
    }
    for (const m of text.matchAll(/s3\("([a-z-]+)"/g)) record(["s3api", m[1], "--bucket"], rel);
  }
}

(async () => {
  const queue = [...used];
  let bad = 0;
  await Promise.all(Array.from({ length: 24 }, async () => {
    while (queue.length) {
      const [key, options] = queue.shift();
      const [service, operation, ...rest] = key.split(" ");
      const page = operation ? `${service}/${operation === "wait" ? "wait/index" : [operation, ...rest].join("/")}` : service;
      const get = p => fetch(`${REFERENCE}/${p}.html`, { signal: AbortSignal.timeout(20000) });
      let response = await get(page);
      if (response.status === 404 && !operation) response = await get(`${page}/index`);
      if (!response.ok) { bad++; console.log(`MISSING  aws ${key} (${response.status}) in ${options.get("")}`); continue; }
      if (operation === "wait") continue;
      const html = await response.text();
      for (const [option, file] of options) {
        if (option && !GLOBAL.has(option) && !new RegExp(`${option}(?![a-z-])`).test(html)) { bad++; console.log(`OPTION   aws ${key} ${option} in ${file}`); }
      }
    }
  }));
  console.log(`${used.size} AWS CLI commands checked, ${bad} problems`);
  process.exit(bad ? 1 : 0);
})();
