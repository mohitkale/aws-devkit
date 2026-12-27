#!/usr/bin/env node
import { App, Tags } from "aws-cdk-lib";
import { DataStack } from "../lib/data-stack";

const app = new App();

// Name the account and Region, so a deploy cannot land wherever the CLI happens to point.
const account = app.node.tryGetContext("account");
const region = app.node.tryGetContext("region");
if (!account || !region) {
  throw new Error("Pass the target: cdk synth -c account=111122223333 -c region=eu-west-1");
}

const stack = new DataStack(app, "Data", { env: { account, region } });
Tags.of(stack).add("ManagedBy", "cdk");
