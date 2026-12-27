# Release checklist

No step here calls a live AWS account.

## Check

```bash
claude plugin validate .
node --test
node tools/sync-skills.js --check
python3 -m unittest discover -s skills/lambda-scaffold/templates/python-sqs/tests
node tests/check-aws-docs.js
```

Then check by hand:

- Lambda runtimes and dates in `skills/lambda-scaffold/SKILL.md`: https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html
- EKS versions in `skills/aws-container-deploy/SKILL.md`: https://docs.aws.amazon.com/eks/latest/userguide/kubernetes-versions.html
- Terraform AWS provider and CDK versions in `skills/aws-iac-template/SKILL.md`
- With Terraform installed: `terraform init -backend=false` and `terraform validate` in a copy of `skills/aws-iac-template/templates/terraform`
- With SAM installed: `sam validate --lint` in a copy of each Lambda template
- In a sandbox account: `/aws-devkit:full-audit`, and one change to see the approval prompt

## Release

1. Set the same version in `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, and `plugin.json`.
2. Replace "Unreleased" in `CHANGELOG.md` with the date.
3. Commit, then tag with `claude plugin tag .`.
4. Push the commit and tag, and create the GitHub release.
5. Install from the marketplace in a clean Claude Code profile before announcing it.
