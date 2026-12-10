# Owner verification evidence — 10 December 2026

## Provenance and scope

Results below were supplied by the owner in conversation from their Windows machine. They were not executed by the reviewer in this sandbox.

- Owner-tested branch: `arena/04af2a9d-usage-metering-billing-engine`
- Owner-tested commit (short ID): `83addbc`
- Owner's `git status --short`: empty (clean tracked/untracked status under local ignore rules).
- Review workspace branch: `arena/e7bbc409-usage-metering-billing-engine`, based on `c959683ebe076d99cada30025021ec0c9164b3cf`.

The owner's local checkout includes additional workspace UI/tests and a billing portal endpoint absent from the original review baseline. These results must not be presented as a fresh verification of the review workspace or as proof that both revisions are equivalent. A clean git status does not imply that ignored private environment files are absent.

## Owner-provided results

| Check | Evidence |
|---|---|
| Runtime | Windows PowerShell 5.1; Python 3.12.16 |
| Isolated Compose startup | `ume-quickcheck` API/database healthy; `/health/ready` returned `ready` / `ok`. Separate `ume-stripecheck` API/database subsequently healthy. |
| Manual metering/replay | 120 input + 380 output tokens yielded 500 tokens and 4,100 micro-dollars. Duplicate returned `Idempotency-Replayed: true`; usage report remained one call and 500 tokens. |
| Backend suite | `159 passed, 2 skipped, 1 warning in 171.15s`; services coverage **96.53%**, above 80% gate. |
| Skips/warning | Two tests assert non-Windows behavior and skipped on Windows. Warning is a FastAPI dependency import of deprecated OpenTelemetry logs API. |
| Frontend dependencies | Owner's successful `npm ci` reported zero vulnerabilities at that time; this is not a complete security assessment. |
| Frontend build | `tsc --noEmit && vite build` passed. |
| Browser tests | Installed Google Chrome via `UME_TEST_BROWSER=chrome`; **20 passed (1.9m)**. Default mock/intercepted tests, not an opt-in live-backend browser run. |
| Real Stripe test purchase | Before Checkout: Free/active. After purchase: Pro/active. One paid monthly statement: base fee and total **49,000,000 micro-dollars (USD 49)**; one provider receipt with USD 49 due/paid; one USD 49 paid payment record. |
| Independent provider comparison | Owner explicitly confirmed Stripe Dashboard also showed USD 49 paid. |

The statement uses the UTC calendar month while Stripe's subscription period follows the purchase/renewal dates; the observed differing boundaries match the documented design. No secret, Checkout URL or receipt URL is retained in this evidence file.

## Remaining acceptance work

1. Owner final screen review and explicit scope/delivery acceptance. Successful test output alone is not permission to mark every phase complete.
2. Identify or reconcile revision differences before applying this evidence to another checkout. Do not switch the Arena session branch to the owner-tested branch.
3. Resolve or explicitly accept applicable recorded UI findings; newer local changes may have addressed them but were not inspected in this review workspace.
4. Integrate evidence into official progress/PRD acceptance trackers after revision alignment and owner approval.
5. The webhook signing secret disclosed during setup should be treated as exposed; replace/revoke it through Stripe-supported management before further sharing or broader exposure. Restarting the listener alone does not establish rotation. Keep all private configuration ignored and out of commits.

Production hardening and optional features remain separate from this local test-mode delivery. This document records evidence, not blanket final acceptance.
