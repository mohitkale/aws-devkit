import json
import logging

logger = logging.getLogger()
logger.setLevel(logging.INFO)


def process(order: dict) -> None:
    """Replace this with the real work. Make it safe to run twice: SQS can deliver a message again."""
    if not order.get("orderId"):
        raise ValueError("orderId is missing")
    logger.info("processed order %s", order["orderId"])


def handler(event, context):
    failures = []
    for record in event["Records"]:
        try:
            process(json.loads(record["body"]))
        except Exception:
            logger.exception("could not process message %s", record["messageId"])
            failures.append({"itemIdentifier": record["messageId"]})
    return {"batchItemFailures": failures}
