"use strict";
const LEVELS = ["critical", "high", "medium", "low", "info"];

function printFindings(findings, { limit = 40 } = {}) {
  const sorted = findings.slice().sort((a, b) => LEVELS.indexOf(a.severity) - LEVELS.indexOf(b.severity));
  let left = limit;
  for (const level of LEVELS) {
    const group = sorted.filter(f => f.severity === level);
    if (!group.length) continue;
    console.log(`\n${level[0].toUpperCase()}${level.slice(1)} (${group.length})`);
    for (const f of group.slice(0, Math.max(left, 0))) {
      console.log(`- [${f.id}] ${f.resource}: ${f.message}`);
      if (f.fix) console.log(`  Fix: ${f.fix}`);
    }
    if (group.length > left) console.log(`  ... ${group.length - Math.max(left, 0)} more. Use --json for all of them.`);
    left -= group.length;
  }
}

module.exports = { LEVELS, printFindings };
