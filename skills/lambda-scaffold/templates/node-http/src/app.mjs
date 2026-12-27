import { randomUUID } from "node:crypto";

const respond = (statusCode, body) => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body)
});

// Payload format 2.0, the default for HTTP APIs.
export const handler = async (event) => {
  let order;
  try {
    const text = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
    order = JSON.parse(text);
  } catch {
    return respond(400, { error: "the body must be valid JSON" });
  }
  if (!order || typeof order.productId !== "string" || !Number.isInteger(order.quantity) || order.quantity < 1) {
    return respond(400, { error: "productId and a positive whole quantity are required" });
  }

  const orderId = randomUUID();
  // Log ids, not the whole event: it can hold tokens and personal data.
  console.info({ message: "order accepted", orderId });
  return respond(201, { orderId, productId: order.productId, quantity: order.quantity });
};
