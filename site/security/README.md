# Security audit: the website and PeterShip, December 2026

A full security review of the store website and PeterShip (everything under `site/`: the pages, the staff counter, the `/api/*` routes, the public API, the data in Cloudflare D1 and KV, and the build and CI around it), done December 10, 2026 at the owners' request, assuming the system will hold customer records, mailbox records, identification documents, shipping details and payment references. It was checked against the **OWASP Top 10:2025**, the **OWASP API Security Top 10 (2023)** and **OWASP ASVS 5.0** at level 2 as the checklist. Every finding below was fixed in release **v1.94.0** except where the table says otherwise, and each fix has a regression test in [`tests/security.test.ts`](../tests/security.test.ts).

**This review was done by the site's AI assistant, by reading every route and running the code; it is not a penetration test by an independent firm.** Before identification documents are stored online, have an outside tester check the live site (see [Independent verification](#independent-verification)). Cloudflare's and Stripe's features and prices below were checked against their documentation in December 2026; confirm them in the dashboards.

### How to read the charts

| Color | Meaning |
|---|---|
| Yellow | Ours: the site's code and the store |
| Navy | Someone else's: Cloudflare, Stripe, an identity provider |
| Light blue | People, and decisions for Peter and Rin |

## Summary

| Severity | Found | Fixed in code | Fixed once a setting is made | Left open, with a plan |
|---|---|---|---|---|
| Critical | 3 | 3 | | |
| High | 6 | 6 | | |
| Medium | 9 | 7 | 2 (`PIN_PEPPER`, Cloudflare Access) | |
| Low | 8 | 5 | | 3 |

The three critical findings had one thing in common: a **missing secret silently switched on a development shortcut in production**. Without `SESSION_SECRET` anyone could forge a sign-in cookie for any customer; without an email key the sign-in link came back on the screen for whoever typed the address; without a Stripe key the "pay" button went to a page that marked the order paid and bought the label for free. All three now **fail closed**: a production build cannot run any development shortcut, whatever is or is not set (`isDev()` in [`src/lib/mode.ts`](../src/lib/mode.ts) is decided when the site is built, not by a setting).

The most serious design flaw was **one customer seeing another's data**: the phone number on a customer account is typed in by the customer and never checked, and both the order history and the business dashboard matched on it. A customer who typed in a business's phone number saw that business's orders, statements and returns links (which buy labels billed to that business). Customer pages now match only on the email the sign-in link proved and on the customer's own record.

Nothing was found in: SQL injection (every query is parameterized; the only values written into SQL text are numbers and table names from a fixed list), API key storage (random 256-bit keys, stored as hashes, shown once), the public API's account scoping, payment card handling (Stripe Checkout, card numbers never reach the site) or Stripe webhook signatures.

## How a request is checked now

```mermaid
flowchart TB
  B["A browser, a business's software,<br/>Stripe, the printer agent"]:::you --> CF["Cloudflare edge:<br/>TLS, WAF managed rules,<br/>Access for staff paths (when set up)"]:::cloud
  CF --> MW["src/middleware.ts"]:::local
  MW --> X{"Write from another site?"}:::local
  X -->|yes| R403["403, refused"]:::local
  X -->|no| L{"Address locked out after<br/>10 wrong PINs or keys?"}:::local
  L -->|yes| R429["429, wait 15 minutes"]:::local
  L -->|no| RL["Rate limit per address<br/>(Workers Rate Limiting)"]:::cloud
  RL --> A{"Staff page or photo?"}:::local
  A -->|"yes, no staff cookie"| G["/counter/signin<br/>PIN gate"]:::local
  A -->|"no, or signed in"| H["The route itself:<br/>PIN, API key, session cookie,<br/>Stripe signature"]:::local
  H --> P{"Wrong PIN or key?"}:::local
  P -->|yes| F["Count toward lockout;<br/>alert the owners at 10"]:::local
  P -->|no| OK["Answer with security headers<br/>and no-store on personal pages"]:::local
  F --> OK
  classDef local fill:#f2b705,stroke:#3b2c00,color:#3b2c00
  classDef cloud fill:#0f1d3a,stroke:#0f1d3a,color:#ffffff
  classDef you fill:#e8f1fb,stroke:#1d4ed8,color:#17202d
```

## Findings

OWASP column: the Top 10:2025 category (A01 Broken Access Control, A02 Security Misconfiguration, A03 Software Supply Chain Failures, A04 Cryptographic Failures, A05 Injection, A06 Insecure Design, A07 Authentication Failures, A09 Security Logging and Alerting Failures).

| ID | Severity | Finding | OWASP | Status |
|---|---|---|---|---|
| C1 | Critical | Customer sign-in cookies could be forged when `SESSION_SECRET` was unset: the fallback key was built from the site's public address | A04, A07 | Fixed |
| C2 | Critical | Without an email key, `/api/account` returned the sign-in link in its answer, so anyone could sign in as any email address | A07 | Fixed |
| C3 | Critical | Without a Stripe key, checkout sent customers to `/api/mock-paid`, which marked any order paid and bought its label; `X402_MOCK=1` did the same for the pay-per-call API | A06, A01 | Fixed |
| H1 | High | One customer could see another's orders and business dashboard (statements, unbilled shipments, pickups, stock, returns links) by typing their phone number on the account page | A01 | Fixed |
| H2 | High | `/counter/<order code>`, `/counter/claim/…`, `/counter/card/…` rendered the customer's name, email, address, staff notes and intake photos to anyone with the code; order codes are printed on receipts, labels and emails | A01 | Fixed |
| H3 | High | Intake photos (`/api/photos?id=`) were served to anyone holding the link, and the links were on the unprotected page in H2 | A01 | Fixed |
| H4 | High | No limit on PIN guesses: shared PINs and 4-digit personal PINs (10,000 possibilities) could be tried as fast as the network allowed, with no lockout and no alert | A07 | Fixed (Access recommended on top) |
| H5 | High | Stored XSS against staff: a public card order's element id, a customer's name in the claims list and an API caller's order reference were written into staff pages as HTML. Staff type PINs on those pages | A05 | Fixed |
| H6 | High | Dependencies with published advisories: Astro 7.4.2 (XSS in dynamic tag names), and in the build tools Wrangler, Miniflare, undici, ws and Vitest 3 (critical, test-runner only) | A03 | Fixed: 0 advisories |
| M1 | Medium | A business account's discount was given online to anyone who typed that account's email address | A01 | Fixed |
| M2 | Medium | Staff PIN hashes were unkeyed SHA-256; with at most 10⁸ PINs, a leaked staff table reveals every PIN in seconds | A04 | Fixed once `PIN_PEPPER` is set |
| M3 | Medium | No security headers: pages could be framed (clickjacking), no CSP, no HSTS, and the sign-in token in `/account?token=` could leak in the Referer header | A02 | Fixed |
| M4 | Medium | Customer sessions lasted 90 days and could not be ended: "sign out" only deleted the cookie in that one browser | A07 | Fixed: 30 days, revoked on the server |
| M5 | Medium | Public routes that cost money or send mail had no rate limit: the returns portal (buys a label billed to the merchant per request), sign-in emails, address lookups | A06 | Fixed |
| M6 | Medium | Any counter-level PIN could download the entire customer list, unalerted | A01 | Fixed: manager or owner, owners alerted |
| M7 | Medium | Without email or text keys, full message bodies (sign-in links, label links) were written to the production log | A09 | Fixed |
| M8 | Medium | No alerting on suspicious activity (repeated failed sign-ins, bulk exports) | A09 | Fixed |
| M9 | Medium | Staff identity is a PIN only: no second factor, no passkeys | A07 | Needs Cloudflare Access (manual setup below) |
| L1 | Low | Shared PINs and the printer key were compared with `===` (timing) | A04 | Fixed |
| L2 | Low | The Stripe webhook did not check `payment_status`, and echoed its error text | A08 | Fixed |
| L3 | Low | Cross-site requests relied on `SameSite=Lax` alone | A01 | Fixed: Origin check on every write |
| L4 | Low | A saved address could break out of the JSON block on the ship page (self only) | A05 | Fixed |
| L5 | Low | Marking an x402 refund was not in the audit log | A09 | Fixed |
| L6 | Low | `/ship/done?order=` and `/cards/done?order=` show the order to anyone with its 6-character code (about a billion possibilities) | A01 | Open: rate limited; see Remaining risks |
| L7 | Low | Server errors return their message text to the caller | A10 | Open: staff rely on the messages; see Remaining risks |
| L8 | Low | No written retention or deletion schedule; D1 keeps customer rows forever | A06 | Open: proposed schedule below, a decision |

### What changed, finding by finding

**C1, sessions.** [`src/lib/session.ts`](../src/lib/session.ts) refuses to sign or read a cookie in production unless `SESSION_SECRET` is at least 32 characters; a cookie made with the old fallback key is refused. The public ship page keeps working without the secret (nobody is signed in); sign-in shows an error until the owner sets it.

**C2, sign-in links.** The link is returned only on the dev server. The mailer also stops logging message bodies outside the dev server (M7).

**C3, free labels.** `/api/mock-paid` answers 404 in any production build, checkout without a Stripe key now fails with "Online payment is not set up yet" instead of skipping payment, and x402 mock mode is off outside the dev server.

**H1, one customer's data on another's page.** The account page and online discounts look up the business account by the customer's own record (`accountForCustomer`), and the order history matches the proven email only (`customerQuotes(…, { emailOnly: true })`). Staff lookups still match by phone, which is what the counter wants. The test reproduces the attack through the real account API.

**H2 and H3, staff pages.** Every `/counter/*` page and every photo now needs a staff sign-in cookie, set by typing a PIN at [`/counter/signin`](../src/pages/counter/signin.astro). The cookie is signed, `HttpOnly` (page scripts cannot read it), `SameSite=Strict`, lasts 12 hours, names the person, and stops working the moment that person is deactivated or the shared PIN it came from is removed. It only lets the server *show* staff pages: every staff action still asks for the PIN in the request, so the cookie cannot be used for cross-site request forgery. Scanning a customer's QR on a phone now asks for a PIN once per shift.

**H4, PIN guessing.** Ten wrong PINs, API keys or printer keys from one address within a minute lock that address out of every staff and API route for 15 minutes, written to the audit log as `security.lockout` and emailed to the owners. More than 60 failures a minute across all addresses (a spread-out attempt) also sends an alert. New and reset PINs must be 6 to 8 digits and not a run like 123456; existing 4-digit PINs still work until reset. The counters use Cloudflare's Workers Rate Limiting (the `ratelimits` bindings in `wrangler.jsonc`), and the lock is kept in KV so every Cloudflare location sees it.

**H5, stored XSS.** Card element ids are reduced to letters, digits, `-` and `_` on the server; the claims, fulfillment and batch lists escape what they write as HTML; the ship page escapes `<` in its embedded JSON. A Content-Security-Policy now blocks plugins, framing and loading anything from other sites (M3).

**H6, dependencies.** `npm audit fix` and Vitest 3 → 5. `npm audit` reports 0 vulnerabilities. CI now fails on any high or critical advisory in the packages the site runs on, Dependabot opens weekly update pull requests, and CodeQL scans the code on every push (`.github/`).

**M2, PIN hashes.** With `PIN_PEPPER` set (a Worker secret, never in the database), PINs are stored as HMAC-SHA-256 keyed with it, so the staff table alone is useless. Old hashes keep working and are rewritten the first time each person signs in. The full-data export already blanks PIN hashes, API key hashes and webhook secrets; that was checked and is unchanged.

**M3, headers.** Server-rendered pages and the API get them from [`src/middleware.ts`](../src/middleware.ts); static pages from [`public/_headers`](../public/_headers): `Content-Security-Policy`, `X-Frame-Options: DENY`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` (`no-referrer` on the account and returns pages, whose addresses carry tokens), `Permissions-Policy` (camera for the counter's scanner only) and `Cache-Control: no-store` on every personal page.

**M4, sessions.** Each sign-in gets a random session id kept in KV for 30 days; signing out deletes it, so a copied cookie stops working. Everyone signed in before v1.94.0 is signed out once.

**M1, M5, M6, M8, L1 to L5** are as the table says; each has a test.

## The checklist the owners asked for

| Area | Where it stands |
|---|---|
| Authentication and multi-factor | Customers: one-time email link (proves the inbox), rate limited. Staff: personal PINs with lockout. **Second factor for staff: Cloudflare Access** (setup below), using the identity provider's two-step sign-in. |
| Passkeys | Staff: through Cloudflare Access with Google Workspace, Microsoft or GitHub accounts, all of which support passkeys. Customers: not built; see Decisions. Building WebAuthn by hand is exactly the custom authentication the owners asked to avoid. |
| Row-level security and server-side authorization | D1 is SQLite and has no row-level security, so every query is scoped in code: customer queries by the customer's own id and proven email, API queries by the key's account id, staff actions by role (`CAN` in `src/lib/auth.ts`). Tests try to cross every boundary. |
| Customer account isolation | Fixed (H1, M1) and tested: another customer's orders, labels, addresses and business account are refused. |
| Encryption at rest and in transit | D1, KV and R2 are encrypted at rest by Cloudflare (AES-256), and Cloudflare terminates TLS. HSTS is now sent. Set SSL/TLS to **Full (strict)**, **Always Use HTTPS** and **Minimum TLS 1.2** in the dashboard (setup below). |
| Private document storage | No identification documents are stored online today: the mailbox register and Form 1583 copies are on the store's machines (`physical-mailbox/`, git-ignored). If ID scans move online, the design is below: a private R2 bucket, never public, served only through a staff-only route. Not built until the owners decide. |
| Secure API endpoints and key management | Keys: 256-bit random, hashed, shown once, revocable, scoped to one account, last-use recorded. Now also: lockout on bad keys, per-address rate limit. Add: rotate keys yearly (Decisions). |
| SQL injection, XSS, CSRF | SQL: parameterized throughout. XSS: fixed (H5, L4) plus CSP. CSRF: staff APIs carry the PIN in the body (no ambient credential); customer APIs now also refuse cross-site writes by Origin (L3). |
| Rate limiting and brute force | Fixed (H4, M5) with Cloudflare's Rate Limiting binding. Add a WAF rate-limiting rule too (setup below). |
| Cloudflare firewall | Settings, not code: setup below. |
| Stripe-hosted payments | Already Stripe Checkout (card numbers never touch the site, which keeps the store at PCI SAQ A for online payments). Webhook signature checked; now also `payment_status`. |
| Secure session management | Fixed (C1, M4): signed, `HttpOnly`, `Secure`, `SameSite`, server-side revocation, 30 days customers, 12 hours staff. |
| Automated vulnerability and dependency scanning | Added: CI `npm audit` gate, Dependabot, CodeQL. Turn on GitHub secret scanning and Dependabot alerts (setup below). |
| Administrative activity logs | Already: every staff change is in `audit_log` with the person's name. Added: staff sign-ins, lockouts, x402 refunds. |
| Suspicious activity alerts | Added: lockouts, spikes of failed sign-ins and bulk exports email `SECURITY_EMAIL` (or `STAFF_EMAIL`), at most once an hour per kind. |
| Encrypted backups and disaster recovery | D1 Time Travel restores to any minute in the last 30 days (Workers Paid). Add an encrypted copy off Cloudflare: steps below. |
| Data retention and deletion | Proposed schedule below, a decision for the owners. |

## Manual configuration (before customers' data goes live)

These are settings in Cloudflare, GitHub and the secrets; the code cannot make them. Items 1 to 3 are **required**: without them sign-in is off (by design) and PIN hashes are unkeyed.

1. **`SESSION_SECRET`**: `openssl rand -hex 32`, then `npx wrangler secret put SESSION_SECRET` (and `--env west-carroll` for the second store, with a different value).
2. **`PIN_PEPPER`**: the same way. Keep a copy in the owners' password manager: changing or losing it invalidates every personal PIN that has been upgraded (owners would sign in with `OWNER_PIN` and reset everyone).
3. **Rate limiting bindings**: deployed from `wrangler.jsonc`; check they appear under the Worker's Settings, Bindings. Give each store its own `namespace_id` (already done for West Carroll).
4. **Alerts**: `npx wrangler secret put SECURITY_EMAIL` (an owner's address), and make sure `RESEND_API_KEY` is set, or no alert email goes out.
5. **Shared PINs**: once everyone has a personal PIN at `/counter/staff`, delete `COUNTER_PIN` and `OWNER_PIN` (`npx wrangler secret delete COUNTER_PIN`). Reset any 4- or 5-digit personal PIN to 6 or more digits. The example file's `1234` is for the dev server only.
6. **Cloudflare Access for staff (recommended; this is the second factor and passkeys)**: Zero Trust, Access, Applications, Add a self-hosted application for the store's domain with these paths: `/counter*`, and `/api/` followed by each of `accounts`, `addons`, `batch`, `claims`, `close`, `compare`, `counter`, `customers`, `dropoff`, `exceptions`, `export`, `fulfillment`, `invoices`, `notes`, `photos`, `pickups`, `queue`, `reports`, `rules`, `scan`, `staff`. Leave `/api/print` and `/api/track-poll` outside it (the printer agent and the GitHub job use the printer key; the Worker still asks staff calls there for the Access cookie). Policy: Allow, emails of the staff, with the identity provider set to require two-step sign-in or passkeys. Then copy the application's AUD tag and set `CF_ACCESS_AUD` and `CF_ACCESS_TEAM_DOMAIN` (e.g. `goinpostal.cloudflareaccess.com`) as secrets, so the Worker also refuses anything that reaches it around Access. Access is free for up to 50 users (check the current plan).
7. **SSL/TLS**: SSL/TLS, Overview: **Full (strict)**. Edge Certificates: **Always Use HTTPS** on, **Minimum TLS Version 1.2**, HSTS can stay off there (the site sends it).
8. **WAF**: Security, WAF: turn on the **Cloudflare Managed Ruleset** (the OWASP Core Ruleset needs Pro). Add one **rate limiting rule**: path starts with `/api/` and method POST, more than 100 requests per 10 seconds per IP, Block for 10 minutes; it stops floods before the Worker runs. Turn on **Bot Fight Mode**. Optional custom rule: if path starts with `/counter` and country is not US, Block.
9. **Workers.dev route**: Workers, the Worker, Settings, Domains & Routes: turn the `*.workers.dev` address **off**, so the WAF and Access cannot be bypassed through it.
10. **GitHub**: Settings, Code security: turn on **Dependabot alerts**, **Dependabot security updates**, **Secret scanning** with **Push protection**, and **Private vulnerability reporting** (the channel [`SECURITY.md`](../../SECURITY.md) points to). Branch protection on `main`: require the CI and CodeQL checks.
11. **Re-deploy** after setting secrets, then run the checks under Independent verification.

## Remaining risks

- **Order codes are bearer links for customers' own receipt pages (L6).** `/ship/done` and `/cards/done` show an order to whoever has its code, so a customer can come back to it; the page shows the destination and the price. Guessing one takes about half a billion tries per hit and is now rate limited to 60 a minute per address. If that is not enough, the page can be limited to the browser that placed the order (a decision).
- **Error text (L7).** Internal errors are returned to the caller; for staff that is useful, for the public routes it can show which provider failed. Low risk, left as is.
- **Staff PINs remain a single factor** until Access is on (M9). The lockout slows a guesser from one address to about 1,000 tries a day; a 6-digit PIN has a million possibilities, but an attacker with many addresses is faster, which is why Access is item 6.
- **Customer sign-in is as strong as the customer's inbox.** That is the same as "forgot password" on any site. Turnstile on the sign-in form and passkeys are in Decisions.
- **KV is eventually consistent.** A lockout or a sign-out can take up to about a minute to reach every Cloudflare location.
- **The Rate Limiting binding counts per Cloudflare location**, so a spread-out attempt gets more tries than the numbers suggest; the WAF rule in item 8 and the spike alert cover that.
- **`'unsafe-inline'` scripts are allowed by the CSP**, because Astro inlines small page scripts. The other directives still stop framing, plugins and loading from other sites. Moving to nonces is a follow-up.
- **Shared devices.** The staff cookie lasts 12 hours on the counter tablet; anyone at the tablet in that time can read staff pages (not act: actions need the PIN). Use "Sign this device out" on `/counter/signin` at closing.
- **The physical mailbox register** (Calc files with Form 1583 details) is outside PeterShip: keep it on a computer with full-disk encryption (FileVault or BitLocker) and a login password, save it with LibreOffice's "Save with password" (which encrypts the file), and back it up encrypted.

## Private document storage, if ID scans ever move online

Not built. When the owners want Form 1583 ID copies in PeterShip instead of on paper and the store PC:

1. A **private R2 bucket** (`gp-private-docs`), bound to the Worker only; no public bucket URL, no custom domain.
2. Uploads only from a staff page (behind Access), stored under a random 128-bit name, with the customer id, document type, uploader and time in a D1 row.
3. Downloads only through a staff route that checks the staff cookie and role and writes `document.view` to the audit log; served with `Cache-Control: no-store` and `Content-Disposition: attachment`.
4. Never in the full-data export; deleted on the schedule below.
5. Cloudflare encrypts R2 at rest; for a second layer, encrypt each file with AES-GCM using WebCrypto and a key held as a Worker secret (a standard primitive, not home-made cryptography).

## Data retention and deletion (proposed)

| Data | Where | Kept | How it goes |
|---|---|---|---|
| Sign-in links | KV | 15 minutes, once | Expires |
| Customer sessions / staff page sessions | KV / cookie | 30 days / 12 hours | Expires; sign-out ends it at once |
| Online orders (full detail) | KV | 90 days | Expires (already) |
| Shipments, quotes, statements, payments | D1 | 7 years (tax and claims records) | Proposed: strip names, phones and street lines after 2 years, keep the money and carrier rows |
| Intake photos | KV + D1 row | 1 year now | Proposed: 180 days unless a claim is open |
| Customer records with no order in 3 years | D1 | Forever now | Proposed: delete, with their saved addresses |
| Audit log | D1 | Forever now | Proposed: 3 years |
| Mailbox register and Form 1583 copies | Store PC, paper | As USPS requires for the box (check the current Domestic Mail Manual rule for CMRAs) | Shred / securely delete after |
| Backups | Off Cloudflare, encrypted | 90 days rolling | Oldest deleted |

A customer who asks to be deleted: an owner removes their customer row, saved addresses and account from D1 (a staff "delete customer" action is a follow-up to build once the schedule is agreed). Louisiana's breach-notification law (La. R.S. 51:3071 and following) also expects reasonable security and disposal of personal information no longer needed; have the store's lawyer confirm the periods.

## Backups and disaster recovery

- **D1 Time Travel** (built in): `npx wrangler d1 time-travel info goin-postal` and `npx wrangler d1 time-travel restore goin-postal --timestamp=<ISO time>`; any minute in the last 30 days on Workers Paid.
- **An encrypted copy off Cloudflare**, weekly: `npx wrangler d1 export goin-postal --remote --output gp.sql`, then `age -r <owner's public key> -o gp-$(date +%F).sql.age gp.sql && rm gp.sql`, and store it in the owners' cloud drive. `age` is an established open-source file encryption tool; keep its private key in the password manager, not with the backups. The `/counter/export` JSON (which also holds the online orders in KV) can be encrypted and stored the same way.
- **Restore drill**, twice a year: restore the latest copy into a scratch D1 (`npx wrangler d1 create gp-restore-test`, then `wrangler d1 execute gp-restore-test --remote --file gp.sql`) and open a few orders.
- **If something goes wrong**: rotate `SESSION_SECRET` (everyone signed out), rotate `PIN_PEPPER` only with a PIN reset for everyone, revoke API keys at `/counter/accounts`, rotate the Stripe and carrier keys, read `audit_log` from the export, and if customer data was exposed, follow the notification law with the store's lawyer.

## Independent verification

Run after deploying:

```
curl -sI https://<domain>/ship | grep -iE 'content-security|strict-transport|x-frame'      # headers present
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://<domain>/counter/queue     # 303 to /counter/signin (a redirect to the Access login once Access is on)
curl -s https://<domain>/api/mock-paid?order=GP-TEST                                         # Not available
curl -s -X POST https://<domain>/api/account -H 'Content-Type: application/json' -d '{"action":"login","email":"you@example.com"}'   # no mock_link
curl -s -X POST https://<domain>/api/account -H 'Origin: https://evil.example' -H 'Content-Type: application/json' -d '{}'         # 403
```

And by hand: eleven wrong PINs on `/counter/signin` from a phone off the store Wi-Fi lock it out and email `SECURITY_EMAIL`; [securityheaders.com](https://securityheaders.com) and [SSL Labs](https://www.ssllabs.com/ssltest/) grade the domain A or better. Before ID documents are stored online, commission an external penetration test of the live site against OWASP ASVS level 2.

The code checks: `npm test` (type-check, 140 unit tests including the 25 in `tests/security.test.ts`, build) and `npm audit --omit=dev`.

## Decisions for Peter and Rin

1. **Turn on Cloudflare Access for staff?** Recommended: it is the only way to get a second factor and passkeys for staff without building authentication, and it is free at the store's size.
2. **Passkeys for customers.** Options: keep the email link (now rate limited) and add Cloudflare Turnstile to the sign-in form (free, stops automated abuse); or move customer sign-in to a hosted identity service that offers passkeys (Clerk, Auth0, Stytch and others; prices change, check them). Recommended: Turnstile now, a hosted service only if ID documents move online.
3. **The retention schedule above**: agree the periods (and have the lawyer confirm them), then a scheduled clean-up job and a staff "delete customer" action get built.
4. **Receipt pages (L6)**: keep the order code as the key to the customer's own receipt page, or limit it to the browser that placed the order.
5. **API key rotation**: ask business accounts to rotate keys once a year, and expire unused keys after a year?
6. **External penetration test** before identification documents are stored online: budget and timing.
