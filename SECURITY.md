# Security policy

This repository holds the website and PeterShip shipping software of Goin' Postal Forsythe, Monroe, Louisiana.

## Reporting a vulnerability

Please report security problems privately through GitHub: the **Security** tab, **Report a vulnerability**. Do not open a public issue, and do not test against the live site in ways that touch real customers' data or buy labels. We aim to answer within five business days.

## What is covered

The code under `site/` (pages, staff counter, `/api/*`, the public API at `/api/v1`) and the connectors under `shipping-client/`. Payments are handled by Stripe Checkout; card numbers never reach this code.

## How the site is secured

The December 2026 audit, its findings, the controls in place, the settings the owners must make in Cloudflare and GitHub, and the remaining risks are in [`site/security/README.md`](site/security/README.md). The regression tests are in [`site/tests/security.test.ts`](site/tests/security.test.ts).
