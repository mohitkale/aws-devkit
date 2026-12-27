"use strict";
// Offline IAM rules. Input is plain JSON, so every rule can be tested with fixtures.

const DAY = 86400000;
const list = v => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

function document(value) {
  if (typeof value !== "string") return value || {};
  try { return JSON.parse(value.trim().startsWith("%") ? decodeURIComponent(value) : value); } catch { return {}; }
}

function matches(pattern, action) {
  const source = String(pattern).toLowerCase().replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${source}$`).test(action.toLowerCase());
}

// Each of these lets a principal give itself more access when it applies to any resource.
const ESCALATION = [
  "iam:CreatePolicyVersion", "iam:SetDefaultPolicyVersion", "iam:AttachUserPolicy", "iam:AttachGroupPolicy",
  "iam:AttachRolePolicy", "iam:PutUserPolicy", "iam:PutGroupPolicy", "iam:PutRolePolicy", "iam:AddUserToGroup",
  "iam:UpdateAssumeRolePolicy", "iam:CreateAccessKey", "iam:CreateLoginProfile", "iam:UpdateLoginProfile",
  "iam:DeleteRolePermissionsBoundary", "iam:DeleteUserPermissionsBoundary"
];
const DATA_READS = ["secretsmanager:GetSecretValue", "ssm:GetParameter", "kms:Decrypt", "s3:GetObject"];
const SENSITIVE_SERVICES = new Set(["iam", "sts", "organizations", "sso", "sso-admin", "identitystore", "kms", "secretsmanager", "s3", "ec2", "lambda", "cloudformation", "ssm"]);

function auditPolicy(value, resource) {
  const findings = [];
  const add = (id, severity, message, fix) => findings.push({ id, severity, resource, message, fix });

  for (const [index, s] of list(document(value).Statement).entries()) {
    if (s.Effect !== "Allow") continue;
    const where = s.Sid ? `statement ${s.Sid}` : `statement ${index + 1}`;
    const actions = list(s.Action);
    const anyResource = list(s.Resource).includes("*") || s.NotResource !== undefined;
    const conditional = s.Condition && Object.keys(s.Condition).length > 0;
    const allows = action => actions.some(a => matches(a, action));
    const lower = severity => (conditional ? { critical: "high", high: "medium", medium: "low" }[severity] : severity);
    const note = conditional ? " It has a condition, so check how much that narrows it." : "";

    if (s.NotAction !== undefined) {
      if (anyResource) add("not-action", lower("high"), `${where} uses Allow with NotAction, which grants every action except the listed ones, including future ones.${note}`, "List the needed actions in Action instead.");
      continue;
    }
    if (actions.some(a => a === "*" || a === "*:*")) {
      if (anyResource) add("full-admin", lower("critical"), `${where} allows every action on every resource.${note}`, "Replace it with the actions this workload uses. IAM Access Analyzer can draft that policy from CloudTrail activity.");
      else add("all-actions", lower("high"), `${where} allows every action on ${list(s.Resource).join(", ").slice(0, 120)}.${note}`, "List the needed actions.");
      continue;
    }
    if (!anyResource) continue;

    const wild = actions.filter(a => /^[a-z0-9-]+:\*$/i.test(a)).map(a => a.split(":")[0].toLowerCase());
    const sensitive = wild.filter(w => SENSITIVE_SERVICES.has(w));
    const others = wild.filter(w => !SENSITIVE_SERVICES.has(w));
    if (sensitive.length) add("service-wildcard", lower(sensitive.includes("iam") ? "critical" : "high"), `${where} allows every ${sensitive.join(", ")} action on every resource.${note}`, "List the needed actions and scope Resource to specific ARNs.");
    if (others.length) add("service-wildcard", lower("medium"), `${where} allows every ${others.join(", ")} action on every resource.${note}`, "List the needed actions and scope Resource to specific ARNs.");

    if (!wild.includes("iam")) {
      const escalation = ESCALATION.filter(allows);
      if (escalation.length) add("privilege-escalation", lower("critical"), `${where} allows ${escalation.slice(0, 4).join(", ")}${escalation.length > 4 ? ` and ${escalation.length - 4} more` : ""} on every resource, which lets the principal grant itself more access.${note}`, "Scope Resource to named roles or users, or require a permissions boundary.");
      const passesTo = Object.values(s.Condition || {}).some(c => Object.keys(c).some(k => k.toLowerCase() === "iam:passedtoservice"));
      if (allows("iam:PassRole") && !passesTo) add("pass-role", lower("high"), `${where} allows iam:PassRole for every role, so the principal can hand a stronger role to a service it controls.${note}`, "Set Resource to the exact role ARNs and add an iam:PassedToService condition.");
    }
    if (!wild.includes("sts") && allows("sts:AssumeRole")) add("assume-any-role", lower("medium"), `${where} allows sts:AssumeRole on every role that trusts this account.${note}`, "Set Resource to the role ARNs it needs.");
    const reads = DATA_READS.filter(a => allows(a) && !wild.includes(a.split(":")[0]));
    if (reads.length) add("broad-data-read", lower("medium"), `${where} allows ${reads.join(", ")} on every resource.${note}`, "Scope Resource to the secrets, keys or buckets it needs.");
  }
  return findings;
}

function conditionEntries(statement) {
  const out = [];
  for (const [operator, block] of Object.entries(statement.Condition || {})) {
    for (const [key, value] of Object.entries(block)) out.push({ operator, key: key.toLowerCase(), values: list(value).map(String) });
  }
  return out;
}

function auditTrust(value, resource, account) {
  const findings = [];
  const add = (id, severity, message, fix) => findings.push({ id, severity, resource, message, fix });

  for (const s of list(document(value).Statement)) {
    if (s.Effect !== "Allow") continue;
    const conditions = conditionEntries(s);
    const has = key => conditions.some(c => c.key === key);
    const principal = s.Principal === "*" ? { AWS: "*" } : s.Principal || {};

    const accounts = new Set();
    for (const p of list(principal.AWS)) {
      if (p === "*") {
        const narrowed = ["aws:principalorgid", "aws:principalarn", "aws:principalaccount", "aws:sourceaccount", "aws:sourcearn", "aws:principalorgpaths"].some(has);
        add("trust-anyone", narrowed ? "medium" : "critical",
          narrowed ? "the trust policy names every AWS principal and relies on a condition to narrow it." : "any AWS principal in any account can try to assume this role.",
          "Name the exact account or role ARNs in Principal.");
        continue;
      }
      const id = (/^\d{12}$/.exec(p) || /^arn:[^:]+:(?:iam|sts)::(\d{12}):/.exec(p) || []).slice(-1)[0];
      if (id && account && id !== account) accounts.add(id);
    }
    if (accounts.size && !has("sts:externalid") && !has("aws:principalorgid")) {
      add("trust-external-account", "medium", `trusts account ${[...accounts].join(", ")} without an sts:ExternalId or aws:PrincipalOrgID condition.`, "Confirm who owns the account. Require sts:ExternalId if it belongs to a third party.");
    }

    for (const provider of list(principal.Federated)) {
      if (/:saml-provider\//.test(provider) || !/:oidc-provider\//.test(provider)) continue;
      const host = provider.split(":oidc-provider/")[1].toLowerCase();
      const subjects = conditions.filter(c => c.key === `${host}:sub`);
      if (!subjects.length) {
        add("oidc-no-subject", "high", `trusts ${host} without a ${host}:sub condition, so any workload from that provider may be able to assume the role.`, `Add a condition on ${host}:sub that names the exact repository, branch or service account.`);
      } else if (host === "token.actions.githubusercontent.com") {
        const broad = subjects.flatMap(c => c.values).filter(v => /^\*|^repo:\*|^repo:[^/]+\/\*/.test(v));
        if (broad.length) add("oidc-broad-subject", /^repo:[^/*]+\/\*/.test(broad[0]) ? "medium" : "high", `the GitHub Actions subject is broad (${broad[0]}).`, "Name the repository and branch or environment, for example repo:my-org/my-repo:ref:refs/heads/main.");
      }
    }
  }
  return findings;
}

const MANAGED = {
  AdministratorAccess: ["critical", "Full control of the account."],
  IAMFullAccess: ["critical", "Can grant itself any permission."],
  PowerUserAccess: ["high", "Every service except most IAM, Organizations and account actions."],
  AWSCloudShellFullAccess: ["medium", "Allows file upload and download through CloudShell."]
};

function auditManaged(policies, resource, { sso } = {}) {
  const findings = [];
  for (const { PolicyArn: arn = "" } of list(policies)) {
    if (!/^arn:[^:]+:iam::aws:policy\//.test(arn)) continue;
    const name = arn.split("/").pop();
    const known = MANAGED[name] || (/FullAccess$/.test(name) ? ["medium", "Every action in the service, on every resource."] : null);
    if (!known) continue;
    findings.push({
      id: "broad-managed-policy", severity: sso ? "info" : known[0], resource,
      message: `has the AWS managed policy ${name}. ${known[1]}${sso ? " This is an IAM Identity Center role, so review who is assigned to the permission set." : ""}`,
      fix: sso ? undefined : "Replace it with a customer managed policy limited to the actions in use."
    });
  }
  return findings;
}

const ageInDays = (date, now) => (date && !Number.isNaN(Date.parse(date)) ? Math.floor((now - Date.parse(date)) / DAY) : null);

function auditAccount(data, { account, now = Date.now() } = {}) {
  const findings = [];
  const customer = new Map(list(data.Policies).map(p => [p.Arn, p]));

  for (const policy of customer.values()) {
    if (!/^arn:[^:]+:iam::\d{12}:policy\//.test(policy.Arn || "")) continue;
    const current = list(policy.PolicyVersionList).find(v => v.IsDefaultVersion) || {};
    const attached = policy.AttachmentCount > 0;
    for (const f of auditPolicy(current.Document, `policy ${policy.PolicyName}`)) {
      findings.push(attached ? f : { ...f, severity: "info", message: `${f.message} The policy is not attached to anything right now.` });
    }
  }

  for (const user of list(data.UserDetailList)) {
    const name = `user ${user.UserName}`;
    findings.push(...auditManaged(user.AttachedManagedPolicies, name));
    for (const p of list(user.UserPolicyList)) findings.push(...auditPolicy(p.PolicyDocument, `${name} inline ${p.PolicyName}`));
    if (list(user.AttachedManagedPolicies).length || list(user.UserPolicyList).length) {
      findings.push({ id: "user-direct-policy", severity: "low", resource: name, message: "has policies attached directly.", fix: "Grant access through a group or a role." });
    }
  }
  for (const group of list(data.GroupDetailList)) {
    const name = `group ${group.GroupName}`;
    findings.push(...auditManaged(group.AttachedManagedPolicies, name));
    for (const p of list(group.GroupPolicyList)) findings.push(...auditPolicy(p.PolicyDocument, `${name} inline ${p.PolicyName}`));
  }
  for (const role of list(data.RoleDetailList)) {
    if ((role.Path || "").startsWith("/aws-service-role/")) continue;
    const name = `role ${role.RoleName}`;
    const sso = (role.Path || "").startsWith("/aws-reserved/sso.amazonaws.com/");
    findings.push(...auditManaged(role.AttachedManagedPolicies, name, { sso }));
    for (const p of list(role.RolePolicyList)) findings.push(...auditPolicy(p.PolicyDocument, `${name} inline ${p.PolicyName}`));
    if (sso) continue;
    findings.push(...auditTrust(role.AssumeRolePolicyDocument, name, account));
    const created = ageInDays(role.CreateDate, now);
    const used = ageInDays((role.RoleLastUsed || {}).LastUsedDate, now);
    if (created > 90 && (used === null || used > 90)) {
      findings.push({ id: "unused-role", severity: "low", resource: name, message: used === null ? "has no recorded use in the tracking period." : `was last used ${used} days ago.`, fix: "Confirm with the owner, then remove it." });
    }
  }
  return findings;
}

function parseCsv(text) {
  const [head, ...rows] = String(text).trim().split(/\r?\n/).map(line => line.split(","));
  return rows.map(row => Object.fromEntries(head.map((key, i) => [key, row[i]])));
}

function auditCredentials(csv, now = Date.now()) {
  const findings = [];
  for (const row of parseCsv(csv)) {
    const root = row.user === "<root_account>";
    const name = root ? "root user" : `user ${row.user}`;
    const add = (id, severity, message, fix) => findings.push({ id, severity, resource: name, message, fix });

    if (root) {
      if (row.mfa_active === "false") add("root-no-mfa", "critical", "has no MFA device.", "Turn on MFA for the root user. If root access is managed centrally through AWS Organizations, confirm the root password has been removed.");
      if (row.access_key_1_active === "true" || row.access_key_2_active === "true") add("root-access-key", "critical", "has an active access key.", "Delete the root access key and use a role instead.");
      continue;
    }
    if (row.password_enabled === "true" && row.mfa_active === "false") add("console-no-mfa", "high", "can sign in to the console without MFA.", "Require MFA, or move the person to IAM Identity Center.");
    if (row.password_enabled === "true") {
      const idle = ageInDays(row.password_last_used, now) ?? ageInDays(row.password_last_changed, now);
      if (idle >= 45) add("unused-password", "medium", `has a console password that has not been used for ${idle} days.`, "Remove the login profile if it is no longer needed.");
    }
    let active = 0;
    for (const n of [1, 2]) {
      if (row[`access_key_${n}_active`] !== "true") continue;
      active++;
      const age = ageInDays(row[`access_key_${n}_last_rotated`], now);
      const idle = ageInDays(row[`access_key_${n}_last_used_date`], now);
      if (idle === null ? age >= 45 : idle >= 45) add("unused-access-key", "medium", `access key ${n} ${idle === null ? "has never been used" : `was last used ${idle} days ago`}.`, "Deactivate it, wait, then delete it.");
      else if (age > 90) add("old-access-key", "medium", `access key ${n} is ${age} days old.`, "Rotate it, or replace it with a role and temporary credentials.");
    }
    if (active === 2) add("two-access-keys", "low", "has two active access keys.", "Keep one, except during a rotation.");
  }
  return findings;
}

module.exports = { auditPolicy, auditTrust, auditManaged, auditAccount, auditCredentials, matches };
