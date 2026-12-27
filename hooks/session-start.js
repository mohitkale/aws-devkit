#!/usr/bin/env node
"use strict";
// Names the AWS project files in this folder so Claude knows which skills fit.
// Local file names and the first part of a few files only. No network, no AWS calls.
const fs = require("fs");
const path = require("path");
const { inspectTerraform, readText } = require("../lib/terraform.cjs");

const FOLDERS = [".", "infra", "infrastructure", "terraform", "iac", "cdk", "deploy"];
const cwd = process.cwd();
const findings = new Map();

for (const folder of FOLDERS) {
  const dir = path.join(cwd, folder);
  let names = [];
  try { names = fs.readdirSync(dir); } catch { continue; }

  if (inspectTerraform(dir).aws) {
    findings.set("terraform", "- Terraform for AWS detected. Use `/aws-devkit:aws-iac-template <resource>` to add resources that follow the project's conventions.");
  }
  if (names.includes("cdk.json")) {
    findings.set("cdk", "- AWS CDK app detected (cdk.json). Use `/aws-devkit:aws-iac-template <resource>` to add constructs.");
  }
  if (names.includes("samconfig.toml")) {
    findings.set("lambda", "- AWS SAM project detected. Use `/aws-devkit:lambda-scaffold` to add a function, or `/aws-devkit:aws-debug <function>` to diagnose one.");
  }
  for (const name of names.filter(n => /\.(ya?ml|json)$/.test(n)).slice(0, 60)) {
    const text = readText(path.join(dir, name), 16384);
    if (/AWS::Serverless-2016-10-31/.test(text)) {
      findings.set("lambda", "- AWS SAM project detected. Use `/aws-devkit:lambda-scaffold` to add a function, or `/aws-devkit:aws-debug <function>` to diagnose one.");
    } else if (/AWSTemplateFormatVersion/.test(text)) {
      findings.set("cloudformation", "- CloudFormation template detected. `/aws-devkit:aws-iac-template` can extend it or move it to Terraform or CDK.");
    } else if (/"containerDefinitions"/.test(text)) {
      findings.set("ecs", "- ECS task definition detected. Use `/aws-devkit:aws-container-deploy ecs` to review it, or `/aws-devkit:aws-debug <service>` to diagnose stopped tasks.");
    } else if (/eks\.amazonaws\.com\/|alb\.ingress\.kubernetes\.io\//.test(text)) {
      findings.set("eks", "- EKS manifests detected. Use `/aws-devkit:aws-container-deploy eks` to extend or review them.");
    }
  }
}

if (findings.size) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext: [
        "AWS DevKit plugin is active. Detected:",
        [...findings.values()].join("\n"),
        "Run `/aws-devkit:doctor` to check that the AWS CLI is installed and signed in."
      ].join("\n\n")
    }
  }));
}
