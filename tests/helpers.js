"use strict";
// Runs plugin scripts against the stub CLIs, with no AWS settings from the real
// environment and a temporary HOME, so a test can never reach a real account.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const FIXTURES = path.join(__dirname, "fixtures");
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), "aws-devkit-test-"));
process.on("exit", () => fs.rmSync(TEMP, { recursive: true, force: true }));
let counter = 0;

function run(script, { args = [], input = "", cwd = TEMP, scenario = "signed-in", env = {}, noCli = false } = {}) {
  const log = path.join(TEMP, `calls-${counter++}.log`);
  const bin = noCli ? path.join(TEMP, "empty-bin") : path.join(__dirname, "stub");
  const r = spawnSync(process.execPath, [path.join(ROOT, script), ...args], {
    cwd, input, encoding: "utf8",
    env: {
      PATH: noCli ? bin : [bin, path.dirname(process.execPath), "/usr/bin", "/bin"].join(path.delimiter),
      HOME: TEMP, STUB_LOG: log, STUB_SCENARIO: path.join(FIXTURES, "aws", `scenario-${scenario}.json`), ...env
    }
  });
  const calls = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, calls };
}

function hook(script, payload, options) {
  const r = run(`hooks/${script}`, { ...options, input: typeof payload === "string" ? payload : JSON.stringify(payload) });
  return { ...r, output: r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null };
}

module.exports = { ROOT, FIXTURES, TEMP, run, hook };
