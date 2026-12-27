"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ROOT } = require("./helpers");
const { classifyCommand } = require("../lib/classify");
const { parseCommands } = require("../lib/shell");

const read = file => fs.readFileSync(path.join(ROOT, file), "utf8");
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    if ([".git", "node_modules", "dist"].includes(e.name)) continue;
    const p = path.posix.join(dir, e.name);
    if (e.isDirectory()) walk(p); else files.push(p);
  }
})(".");
const markdown = files.filter(f => f.endsWith(".md"));
const components = files.filter(f => /^(skills\/[^/]+\/SKILL|commands\/[^/]+|agents\/[^/]+)\.md$/.test(f));
const frontmatter = file => {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(read(file));
  assert.ok(m, `${file} has no frontmatter`);
  return Object.fromEntries(m[1].split("\n").map(line => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()]));
};

test("manifests agree and publish no email address", () => {
  const plugin = JSON.parse(read(".claude-plugin/plugin.json"));
  const market = JSON.parse(read(".claude-plugin/marketplace.json"));
  assert.equal(plugin.name, "aws-devkit");
  assert.equal(market.plugins[0].name, plugin.name);
  assert.equal(market.plugins[0].version, plugin.version);
  assert.equal(market.plugins[0].description, plugin.description);
  assert.equal(plugin.author.email, undefined);
  assert.ok(read("CHANGELOG.md").includes(`[${plugin.version}]`));
});

test("the plugin has the promised parts, each with a description", () => {
  const count = prefix => components.filter(f => f.startsWith(prefix)).length;
  assert.deepEqual([count("skills/"), count("commands/"), count("agents/")], [6, 3, 2]);
  for (const file of components) assert.ok(frontmatter(file).description.length > 40, file);
  for (const file of components.filter(f => f.startsWith("skills/"))) assert.equal(frontmatter(file).name, file.split("/")[1]);
});

test("pre-approved commands can only read", () => {
  for (const file of components) {
    for (const [, rule] of (frontmatter(file)["allowed-tools"] || "").matchAll(/Bash\(([^)]*)\)/g)) {
      const command = rule.replace(/ \*$/, "");
      if (command.startsWith("node \"${CLAUDE_PLUGIN_ROOT}/scripts/")) {
        assert.ok(files.includes(/scripts\/[\w-]+\.js/.exec(command)[0]), `${file}: ${command}`);
        continue;
      }
      if (/^(node --test|python3 -m unittest)$/.test(command)) continue;
      const [item, ...rest] = classifyCommand(command);
      assert.ok(item && !rest.length, `${file}: ${command}`);
      assert.equal(item.kind, "read", `${file}: ${command}`);
    }
  }
});

test("shell examples can be parsed, and none of them prints a secret", () => {
  for (const file of markdown) {
    for (const [, code] of read(file).matchAll(/```bash\n([\s\S]*?)```/g)) {
      const plain = code.replace(/<([a-z/-]+)>/g, "$1").replace(/^ +/gm, "");
      assert.doesNotThrow(() => parseCommands(plain), file);
      for (const item of classifyCommand(plain)) assert.notEqual(item.kind, "secret", `${file}: ${item.tool} ${item.name}`);
    }
  }
});

test("files that the text points to exist", () => {
  for (const file of markdown) {
    const text = read(file);
    for (const [, target] of text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+)/g)) assert.ok(fs.existsSync(path.join(ROOT, target)), `${file}: ${target}`);
    for (const [, target] of text.matchAll(/\$\{CLAUDE_SKILL_DIR\}\/([\w./-]+)/g)) assert.ok(fs.existsSync(path.join(ROOT, path.dirname(file), target)), `${file}: ${target}`);
    for (const [, target] of text.matchAll(/\]\((?!https?:|#)([^)]+)\)/g)) assert.ok(fs.existsSync(path.join(ROOT, path.dirname(file), target)), `${file}: ${target}`);
    for (const [, name] of text.matchAll(/\/aws-devkit:([a-z0-9-]+)/g)) {
      assert.ok(components.some(c => c === `skills/${name}/SKILL.md` || c === `commands/${name}.md`), `${file}: /aws-devkit:${name}`);
    }
  }
});

test("the README has an example for every skill", () => {
  const examples = read("README.md").split("## Examples")[1].split("## Agents")[0];
  for (const file of components.filter(f => f.startsWith("skills/"))) assert.ok(examples.includes(`/aws-devkit:${file.split("/")[1]}`), file);
});

test("JSON templates are valid, and no file holds a real key or personal email", () => {
  for (const file of files.filter(f => f.endsWith(".json"))) assert.doesNotThrow(() => JSON.parse(read(file)), file);
  for (const file of files) {
    const text = read(file);
    assert.doesNotMatch(text, /\b(AKIA|ASIA)[A-Z0-9]{16}\b/, file);
    assert.doesNotMatch(text, /[\w.+-]+@(gmail|outlook|hotmail|yahoo|icloud)\./i, file);
    if (file.endsWith(".md")) assert.doesNotMatch(text, /[\u2013\u2014]/, file);
  }
});
