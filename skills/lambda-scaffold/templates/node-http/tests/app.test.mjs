import test from "node:test";
import assert from "node:assert/strict";
import { handler } from "../src/app.mjs";

test("creates an order", async () => {
  const response = await handler({ body: JSON.stringify({ productId: "p-1", quantity: 2 }) });
  assert.equal(response.statusCode, 201);
  assert.ok(JSON.parse(response.body).orderId);
});

test("reads a base64 body", async () => {
  const body = Buffer.from(JSON.stringify({ productId: "p-1", quantity: 1 })).toString("base64");
  assert.equal((await handler({ body, isBase64Encoded: true })).statusCode, 201);
});

test("rejects bad input", async () => {
  for (const body of [undefined, "", "{", "null", JSON.stringify({ productId: "p-1", quantity: 0 })]) {
    assert.equal((await handler({ body })).statusCode, 400);
  }
});
