"use strict";
// Decides whether a command only reads AWS, changes something, or would print a
// credential. Reads are an allowlist: anything unrecognised counts as a change.

const { parseCommands } = require("./shell.cjs");

const VALUE_OPTIONS = new Set([
  "--profile", "--region", "--output", "--query", "--endpoint-url", "--ca-bundle", "--color",
  "--cli-read-timeout", "--cli-connect-timeout", "--cli-binary-format", "--cli-error-format"
]);

const READ_PREFIX = /^(describe|list|get|head|lookup|filter|search|batch-get|batch-describe|validate|simulate)(-|$)/;

// Read-only operations whose names do not start with a prefix above.
const READ_OPERATIONS = new Set([
  "accessanalyzer check-access-not-granted", "accessanalyzer check-no-new-access", "accessanalyzer check-no-public-access",
  "cloudformation detect-stack-drift", "cloudformation detect-stack-resource-drift", "cloudformation estimate-template-cost",
  "dynamodb query", "dynamodb scan", "ecr get-login-password", "iam generate-credential-report",
  "iam generate-service-last-accessed-details", "logs start-query", "logs stop-query", "logs tail",
  "logs test-metric-filter", "sts decode-authorization-message"
]);

// Names that look like reads but create or change something.
const NOT_READS = new Set(["cognito-identity get-id"]);

// Operations whose normal output is a usable credential or secret value.
const SECRET_OPERATIONS = new Set([
  "configure export-credentials", "ec2 create-key-pair", "ec2 get-password-data", "iam create-access-key",
  "iam create-service-specific-credential", "iam reset-service-specific-credential", "lightsail create-key-pair",
  "lightsail download-default-key-pair", "rds generate-db-auth-token", "redshift get-cluster-credentials-with-iam",
  "secretsmanager batch-get-secret-value", "secretsmanager get-random-password", "secretsmanager get-secret-value",
  "sts assume-role", "sts assume-role-with-saml", "sts assume-role-with-web-identity", "sts assume-root"
]);
const SECRET_NAME = /^(get|create|generate)-(.*-)?(token|credentials|credentials-for-identity|resource-api-key)$/;

// Reads whose full output includes environment variables, which often hold secrets.
const ENVIRONMENT_READS = new Set([
  "lambda get-function", "lambda get-function-configuration", "lambda list-functions",
  "lambda list-versions-by-function", "ecs describe-task-definition"
]);
const WHOLE_OBJECT = /^\s*(@|\*|Configuration|Functions(\[[^\]]*\])?|Versions(\[[^\]]*\])?|taskDefinition|taskDefinition\.containerDefinitions(\[[^\]]*\])?)\s*$/;

const CONFIG_READS = new Set(["list", "list-profiles", "get"]);
const CREDENTIAL_KEYS = /(^|\.)(aws_access_key_id|aws_secret_access_key|aws_session_token)$/i;

function splitOptions(args) {
  const options = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (!word.startsWith("-") || word === "-") { positional.push(word); continue; }
    const eq = word.indexOf("=");
    if (eq > 0 && word.startsWith("--")) options[word.slice(0, eq)] = word.slice(eq + 1);
    else if (VALUE_OPTIONS.has(word)) options[word] = args[++i];
    else options[word] = true;
  }
  return { options, positional };
}

function printsEnvironment(query) {
  if (typeof query !== "string") return true;
  if (WHOLE_OBJECT.test(query)) return true;
  if (!/environment|\bCode\b/i.test(query)) return false;
  return !/keys\(|environment\[[^\]]*\]\.name/i.test(query);
}

function classifyAws(args, piped) {
  const { options, positional } = splitOptions(args);
  const [service = "", operation = ""] = positional;
  const name = `${service} ${operation}`.trim();
  const base = { tool: "aws", name, options, positional };
  const read = () => ({ ...base, kind: "read" });
  const change = (why, extra) => ({ ...base, kind: "change", why, ...extra });
  const secret = why => ({ ...base, kind: "secret", why });

  if (!service || positional.includes("help") || options["--help"] || options["--version"]) return read();
  if (options["--generate-cli-skeleton"]) return read();
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/.test(String(options["--endpoint-url"] || ""))) return read();
  if (/\$/.test(service) || /\$/.test(operation)) return change("the operation is a shell variable, so it cannot be checked");

  if (service === "login" || service === "logout") return read();
  if (service === "sso" && (operation === "login" || operation === "logout")) return read();

  if (service === "configure") {
    if (operation === "export-credentials") return secret("it prints the active credentials");
    if ((operation === "get" || operation === "set") && positional.slice(2, 3).some(k => CREDENTIAL_KEYS.test(k))) {
      return secret("it puts a credential in the transcript");
    }
    if (CONFIG_READS.has(operation)) return read();
    return change("it edits your local AWS CLI configuration", { local: true });
  }
  if (name === "eks update-kubeconfig") {
    return options["--dry-run"] ? read() : change("it edits your local kubeconfig", { local: true });
  }

  if (name === "ecr get-login-password" || name === "ecr-public get-login-password") {
    return piped ? read() : secret("it prints a registry password unless it is piped into docker login");
  }
  if (SECRET_OPERATIONS.has(name) || SECRET_NAME.test(operation)) return secret("its output is a secret or a usable credential");
  if (/^get-parameter/.test(operation) && service === "ssm" && options["--with-decryption"]) return secret("--with-decryption prints SecureString values");
  if (/^get-api-keys?$/.test(operation) && (options["--include-value"] || options["--include-values"])) return secret("it prints API key values");
  if (ENVIRONMENT_READS.has(name) && printsEnvironment(options["--query"])) {
    return secret("the output can include environment variable values. Add a --query that picks only the fields you need, for example keys(Environment.Variables) for the names");
  }

  if (service === "s3") {
    if (operation === "ls" || options["--dryrun"]) return read();
    if (operation === "presign") return change("it creates a link that lets anyone who has it read the object");
    if (operation === "cp" || operation === "sync") {
      // Only a plain "s3://... local" download is a read. Extra words could be option values.
      const [, , from = "", to = "", extra] = positional;
      return from.startsWith("s3://") && to && !/^s3:|\$/.test(to) && extra === undefined ? read() : change();
    }
    return change();
  }
  if (operation === "wait") return read();
  if (service === "ec2" && options["--dry-run"]) return read();
  if (NOT_READS.has(name)) return change();
  return READ_PREFIX.test(operation) || READ_OPERATIONS.has(name) ? read() : change();
}

const TERRAFORM_READS = new Set(["", "version", "init", "validate", "plan", "fmt", "show", "output", "graph", "providers", "get", "console", "metadata", "modules", "login", "logout"]);
const CDK_READS = new Set(["", "docs", "doc", "init", "list", "ls", "synth", "synthesize", "diagnose", "doctor", "acknowledge", "ack", "notices", "drift", "cli-telemetry", "flags", "version"]);
const SAM_READS = new Set(["", "build", "init", "list", "local", "logs", "traces", "validate", "docs"]);
const EKSCTL_READS = new Set(["", "get", "info", "version", "completion", "help"]);
const KUBECTL_CHANGES = new Set(["apply", "create", "delete", "patch", "replace", "edit", "scale", "autoscale", "rollout", "set", "label", "annotate", "expose", "run", "drain", "cordon", "uncordon", "taint", "exec", "cp", "debug"]);
const HELM_CHANGES = new Set(["install", "upgrade", "uninstall", "delete", "rollback"]);

function words(args) {
  const { options, positional } = splitOptions(args);
  return { options, first: positional[0] || "", second: positional[1] || "" };
}

function classifyTool({ tool, args }) {
  if (args.includes("--help") || args.includes("-h")) return { tool, name: "help", kind: "read", options: {} };

  if (tool === "terraform" || tool === "tofu") {
    const dirArg = args.find(a => /^-?-chdir=/.test(a));
    const rest = args.filter(a => !a.startsWith("-"));
    const [first = "", second = ""] = rest;
    let reads = TERRAFORM_READS.has(first);
    if (first === "init" && args.some(a => /^-?-(migrate-state|force-copy)/.test(a))) reads = false;
    if (first === "state") reads = ["list", "show", "pull", ""].includes(second);
    if (first === "workspace") reads = ["list", "show", "select", ""].includes(second);
    const name = first === "state" || first === "workspace" ? `${first} ${second}`.trim() : first;
    return { tool, name, kind: reads ? "read" : "change", options: {}, dir: dirArg ? dirArg.replace(/^-?-chdir=/, "") : "." };
  }
  const { options, first, second } = words(args);
  const result = (reads, extra) => ({ tool, name: second && tool !== "cdk" ? `${first} ${second}` : first, kind: reads ? "read" : "change", options, ...extra });

  if (tool === "cdk" && first === "diff") {
    const templateOnly = args.some((a, i) => a === "--method=template" || (a === "--method" && args[i + 1] === "template"));
    return result(templateOnly || args.includes("--no-change-set"), { why: "cdk diff creates a temporary change set by default. --method=template avoids that" });
  }
  if (tool === "cdk") return result(CDK_READS.has(first) || (first === "refactor" && options["--dry-run"]));
  if (tool === "sam") return result(SAM_READS.has(first) || (first === "remote" && second === "test-event" && args.includes("list")) || (first === "pipeline" && second === "init"));
  if (tool === "eksctl") return result(EKSCTL_READS.has(first) || Boolean(options["--dry-run"]) || (first === "utils" && /^(describe|schema)/.test(second)));

  // kubectl and helm: the caller decides whether the context is an EKS cluster.
  const dry = "--dry-run" in options && options["--dry-run"] !== "none";
  const at = args.indexOf(tool === "helm" ? "--kube-context" : "--context");
  const context = at !== -1 ? args[at + 1] : options["--context"] || options["--kube-context"];
  const verbs = tool === "helm" ? HELM_CHANGES : KUBECTL_CHANGES;
  const verb = args.find(a => verbs.has(a)) || first;
  const looksOnly = verb === "rollout" && args.some(a => a === "status" || a === "history");
  return { tool, name: verb, kind: verbs.has(verb) && !dry && !looksOnly ? "change" : "read", options, context, cluster: true };
}

const CREDENTIAL_FILE = /(^|[\\/])\.aws[\\/](credentials|sso[\\/]cache|cli[\\/]cache|login[\\/]cache)/;
const CREDENTIAL_VARIABLE = /\$\{?AWS_(SECRET_ACCESS_KEY|SESSION_TOKEN)\b/;

function classifyCommand(command, inherited) {
  const results = [];
  for (const entry of parseCommands(command, inherited)) {
    const { tool, args, env, piped } = entry;
    if (args.some(a => CREDENTIAL_FILE.test(a))) {
      results.push({ tool, name: "", kind: "secret", why: "it reads the AWS credentials file or token cache", options: {}, env });
    } else if ((tool === "echo" || tool === "printf") && args.some(a => CREDENTIAL_VARIABLE.test(a))) {
      results.push({ tool, name: "", kind: "secret", why: "it prints an AWS credential variable", options: {}, env });
    } else if (tool === "printenv" && args.some(a => /^AWS_(SECRET_ACCESS_KEY|SESSION_TOKEN)$/.test(a))) {
      results.push({ tool, name: "", kind: "secret", why: "it prints an AWS credential variable", options: {}, env });
    } else if (tool === "aws") {
      results.push({ ...classifyAws(args, piped), env });
    } else if (["terraform", "tofu", "cdk", "sam", "eksctl", "kubectl", "helm"].includes(tool)) {
      results.push({ ...classifyTool(entry), env });
    }
  }
  return results;
}

module.exports = { classifyAws, classifyCommand, CREDENTIAL_FILE };
