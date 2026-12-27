"use strict";
// Every skill must work on its own, in any agent that reads the Agent Skills format.
// Installers such as `npx skills add` copy one skill folder at a time.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ROOT, FIXTURES, TEMP, run, hook } = require("./helpers");
const { check } = require("../tools/sync-skills");

const SKILLS = path.join(ROOT, "skills");
const PLUGIN = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude-plugin/plugin.json"), "utf8"));
const FIELDS = ["name", "description", "license", "compatibility", "metadata", "allowed-tools"];
const AGENTS = fs.readdirSync(path.join(ROOT, "agents")).map(f => path.basename(f, ".md"));
const CLAUDE_ONLY = [
  /\$ARGUMENTS/, /CLAUDE_[A-Z_]+/, /\/aws-devkit:/, /\bthe plugin\b|\bthis plugin\b/i, new RegExp(`\\b(${AGENTS.join("|")})\\b`),
  /\b(Glob|Grep|WebFetch|WebSearch|AskUserQuestion|TodoWrite)\b|\b(Read|Write|Edit|Bash|Task) tool\b/
];

const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const skills = fs.readdirSync(SKILLS).map(name => {
  const [, frontmatter, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(fs.readFileSync(path.join(SKILLS, name, "SKILL.md"), "utf8"));
  const fields = Object.fromEntries(frontmatter.split("\n").map(line => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()]));
  return { name, fields, body, folder: path.join(SKILLS, name) };
});

test("skills use only fields from the open format, and names say they are for AWS", () => {
  for (const { name, fields, body } of skills) {
    assert.deepEqual(Object.keys(fields).filter(key => !FIELDS.includes(key)), [], name);
    assert.equal(fields.name, name);
    assert.match(name, /^(?=.{1,64}$)[a-z0-9]+(-[a-z0-9]+)*$/);
    // Some agents show the model only the names.
    assert.match(name, /aws|s3|lambda/);
    assert.ok(fields.description.length <= 1024, name);
    assert.ok(fields.compatibility.length <= 500, name);
    assert.ok(body.split("\n").length <= 200, `${name} is too long`);
  }
});

test("skill text has nothing that only works in Claude Code", () => {
  for (const { name, body, folder } of skills) {
    const texts = [["SKILL.md", body], ...walk(folder).filter(f => /\.md$/.test(f) && !f.endsWith("SKILL.md")).map(f => [path.basename(f), fs.readFileSync(f, "utf8")])];
    for (const [file, text] of texts) for (const pattern of CLAUDE_ONLY) assert.doesNotMatch(text, pattern, `${name}/${file}`);
  }
});

test("skills point only to files in their own folder", () => {
  for (const { name, body, folder } of skills) {
    const links = [...body.matchAll(/\]\((?!https?:|#)([^)#]+)/g)].map(m => m[1]);
    const mentions = [...body.matchAll(/(?<![\w./-])(?:scripts|lib|references?|assets|templates)\/[\w./-]*\w/g)].map(m => m[0]);
    for (const target of [...links, ...mentions]) {
      const full = path.resolve(folder, target);
      assert.ok(full.startsWith(folder + path.sep) && fs.existsSync(full), `${name}: ${target}`);
    }
  }
});

test("the script copies in each skill match their source", () => {
  assert.deepEqual(check(), [], "run: node tools/sync-skills.js");
});

test("every skill carries the same safety rules as the Claude Code hook", () => {
  const section = body => /## Account, approval, and secrets\n([\s\S]*?)\n## /.exec(body);
  const [first] = skills;
  for (const { name, body } of skills) {
    assert.ok(section(body), `${name} has no safety section`);
    assert.equal(section(body)[1], section(first.body)[1], `${name} differs from ${first.name}`);
  }
  const rules = section(first.body)[1];
  for (const text of ["node scripts/whoami.cjs", "Ask before every change", "account, Region, and profile", "wait for a clear yes", "~/.aws/credentials"]) assert.ok(rules.includes(text), text);
  // Each secret command named in the skills is one that the hook blocks.
  const named = [...rules.split("such as")[1].matchAll(/`(aws [^`]+)`/g)].map(m => m[1]);
  assert.equal(named.length, 4);
  for (const command of named) assert.equal(hook("pre-tool-use.js", { tool_name: "Bash", tool_input: { command } }).output.permissionDecision, "deny", command);
});

test("skill scripts run when the folder is copied alone", () => {
  // Node.js reads .js files as ES modules in a "type": "module" project, so test there too.
  for (const type of ["empty", "module"]) {
    for (const { name, folder } of skills) {
      const project = fs.mkdtempSync(path.join(TEMP, `alone-${type}-`));
      if (type === "module") fs.writeFileSync(path.join(project, "package.json"), '{ "type": "module" }');
      const copy = path.join(project, ".agents/skills", name);
      fs.cpSync(folder, copy, { recursive: true });
      const start = (script, args = [], options = {}) => run(path.relative(ROOT, path.join(copy, "scripts", script)), { args, cwd: copy, ...options });

      const who = start("whoami.cjs", ["--profile", "prod"]);
      assert.equal(who.status, 0, `${name} (${type}): ${who.stderr}`);
      for (const text of ["111122223333", "role PlatformAdmin", "eu-west-1"]) assert.ok(who.stdout.includes(text), `${name}: ${text}`);
      for (const script of fs.readdirSync(path.join(copy, "scripts"))) assert.match(start(script, ["--help"]).stdout, /^Usage:/, `${name}/${script}`);

      if (name === "aws-iam-audit") {
        const policy = start("iam-audit.cjs", ["--policy", path.join(FIXTURES, "policies/ci-deployer.json")], { noCli: true });
        assert.match(policy.stdout, /privilege-escalation/, policy.stderr);
        assert.match(start("iam-audit.cjs").stdout, /account 111122223333/);
      }
      if (name === "s3-public-check") assert.match(start("s3-public-check.cjs").stdout, /PUBLIC +site-assets/);
    }
  }
});

test("the portable plugin.json matches the Claude Code one", () => {
  const { $schema, ...portable } = JSON.parse(fs.readFileSync(path.join(ROOT, "plugin.json"), "utf8"));
  assert.equal($schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
  assert.deepEqual(portable, PLUGIN);
});
