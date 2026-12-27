import json
import logging
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "src"))
from app import handler  # noqa: E402

logging.disable(logging.CRITICAL)


def record(message_id, body):
    return {"messageId": message_id, "body": body}


class HandlerTest(unittest.TestCase):
    def test_reports_only_the_failed_messages(self):
        event = {"Records": [
            record("ok", json.dumps({"orderId": "o-1"})),
            record("bad-json", "{"),
            record("no-id", "{}"),
        ]}
        self.assertEqual(handler(event, None), {"batchItemFailures": [{"itemIdentifier": "bad-json"}, {"itemIdentifier": "no-id"}]})

    def test_an_all_good_batch_reports_nothing(self):
        self.assertEqual(handler({"Records": [record("ok", '{"orderId": "o-1"}')]}, None), {"batchItemFailures": []})


if __name__ == "__main__":
    unittest.main()
