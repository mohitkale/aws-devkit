# Contributing to AWS DevKit

Thank you for helping. Bug reports, small fixes and clearer texts are all welcome.

- **Found a problem?** Open an [issue](https://github.com/mohitkale/aws-devkit/issues) with what you did, what you expected and what happened.
- **A larger change?** Open an issue first, so that nobody does work that does not fit.
- **A security problem?** Read [SECURITY.md](SECURITY.md) first.

## Run the tests

You need Node.js 22 or later. Python 3 is needed for one template test.

```bash
node --test                                                                        # all plugin tests
python3 -m unittest discover -s skills/lambda-scaffold/templates/python-sqs/tests  # the Python Lambda template
```

No test needs an AWS account. The tests use a made-up `aws` command in `tests/stub`.

GitHub runs the checks again on every pull request.

## Rules

- Never use a real account id, ARN or key in a test, an issue or a pull request.
- A new check needs a case that must be found and a case that must stay quiet.
- The skills stay read-only by default.
- Say in the pull request what you tested, and what you did not test.

By contributing, you agree that your work is published under the [MIT license](LICENSE).
