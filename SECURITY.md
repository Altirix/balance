# Security

## Report a problem

Please report a security problem privately. Use "Report a vulnerability" on the Security tab of this repository on GitHub. Do not open a public issue.

Say what you found, how to reproduce it, and what an attacker could do with it. We answer as soon as we can and tell you when a fix is out.

## Scope

| In scope                                                            | Out of scope                                                                                                |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| The code in this repository: web app, API, worker, deploy files     | A server run by someone else. Report it to its operator.                                                    |
| Leaks of group data, tokens, PINs, or photos                        | Things a holder of the group link can do by design ([Privacy](docs/06-privacy.md), section 5)               |
| Ways around the rate limits, quotas, or the content security policy | The operator reading group data. It is not end-to-end encrypted ([Privacy](docs/06-privacy.md), section 7). |

## Past reviews

[docs/reviews](docs/reviews/README.md) lists the findings of earlier reviews and their state.

## Supported versions

Only the newest code on the default branch gets fixes. There are no releases yet.
