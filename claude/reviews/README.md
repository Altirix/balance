# Security reviews

Independent reviews of the code, with proof scripts and regression tests.
Each finding has an ID. The letter shows the review: F is M1, R is the PIN review, S is M3, T is M4, U is M5.

## 1. The reviews

| Review | What it covered | Findings | State |
|---|---|---|---|
| [M1 security review](m1-security-review.md) | Group link, token, sync API, CSP, schema limits, privacy guards | F1 to F19. 3 High, 2 Medium, 7 Low, 7 Info | All closed or accepted. F9 is partly fixed: CI actions are pinned by tag, and the MinIO image has no digest. F14 is accepted. |
| [M2 PIN review](m2-pin-review.md) | Group PIN, link rotation, PIN grants | R1 to R9. 2 Medium, 7 Low or Info | All closed. |
| [M3 security review](m3-security-review.md) | Attachment upload, object storage, live stream, rates, rate confirmation | S1 to S13. 1 High, 6 Low, 6 Info | All fixed. The MinIO user step (S13) was never run. |
| [M4 security review](m4-security-review.md) | Group delete, retention, import, batches, rate check, export, payment links, deploy files | T1 to T17. 1 High, 1 Medium, 6 Low, 9 Info | Fixed, except T4 and T16, which are accepted. The Caddy and compose fixes (T14, T15) were never run. |
| [M5 security review](m5-security-review.md) | Receipt scan, item assignment, on-device reader | U1 to U14. 1 High, 1 Medium, 7 Low, 5 Info | Fixed, except U13 and U14, which are accepted. |

## 2. How to read a review

| Part | Content |
|---|---|
| Result in one line | The worst findings, in plain words. |
| Findings table | ID, severity, area, file, and the fix. |
| Details | The attack, the proof, and the fix, for the main findings. |
| Accepted risk | What stays, and why. |
| State of the findings | The change and the regression test for each finding. |

## 3. Limits of the reviews

| Limit | Detail |
|---|---|
| Code reading and proof scripts | The scripts are not kept in the repository. The regression tests are. |
| No real deploy | The images, the compose stack, and the Caddy file were never run. |
| No real model | The scan was reviewed against fake runtimes. |
