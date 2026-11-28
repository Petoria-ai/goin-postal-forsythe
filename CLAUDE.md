# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repo is

A public repo for Goin' Postal Forsythe, a shipping store in Monroe, Louisiana. Two kinds of content:

- `site/`: the store website (Astro 7 on Cloudflare) and **PeterShip**, the store's own shipping client (`site/src/shipping/`, the `/counter/*` staff pages, the `/api/*` routes). This is where nearly all code work happens. No PHP anywhere, deliberately.
- `physical-mailbox/`: the store's physical mailbox rental, run on its own (not PeterShip): a LibreOffice Calc register with macros (`mailbox-register-TEMPLATE.ods`) and a printed intake packet. Everything Calc lives in `physical-mailbox/tools/calc/`: `build-register.py` (openpyxl) then `add-macros.py` under LibreOffice's Python (adds the Counter tab, buttons and Basic from `macros/Mailbox.bas`, then runs its own checks on every macro and formula cell; Holders and Payments Content changed events fill codes and dates as you type, including the Python macro in `macros/python/`), `upgrade-register.py` (carries a filled register into a new template; `--self-test`), `register-report.py` (pandas), and `README.md`, the complete Calc guide. Filled registers hold customer data and are git-ignored.
- Everything else is plans and marketing: `AGENDA.md` (the numbered agenda items and the T-numbered PeterShip to-do list, plus a dated log), `research/` (next-store site research), `monetization/` (see below), `shipping-client/` (connectors, printer agent, LLC drafts, rate plans), `designs/`, and the root `README.md`.

Owners are Peter (owner and manager, main decision maker) and Rin (investor). Address decision questions in plans to "Peter and Rin". Python scripts import `scripts/owner_guard.py` and stop unless `GOIN_POSTAL_OWNER` is set or `.owner-key` exists at the repo root.

## Commands (run in `site/`)

```
npm install
npm run dev                 # http://localhost:4321, bindings via the Cloudflare adapter's proxy
npm test                    # astro check && vitest run && astro build  (what CI runs)
npm run check               # astro check only (type-checks pages, APIs, libs)
npm run test:unit           # vitest run
npx vitest run tests/pickups.test.ts        # one test file
npx vitest run -t "low stock"               # tests matching a name
npm run db:local            # re-apply db/schema.sql to the local D1 (run after any schema change)
```

Local secrets go in `site/.dev.vars` (copy `.dev.vars.example`; `COUNTER_PIN=1234` is the staff PIN for local testing). Blank values mean mock mode: emails and texts are logged to the terminal as `[mock email] ...`, and labels are demo labels. Without a D1 binding the store falls back to memory.

Root-level CI also runs `node --check` on every `shipping-client/**/*.mjs` connector, `python -m py_compile scripts/*.py`, re-runs `site/db/schema.sql` twice in sqlite (it must be re-runnable), `scripts/check_designs.py`, and renders every Mermaid chart that `scripts/extract_mermaid.py` collects with `@mermaid-js/mermaid-cli@11`. That script's `SOURCES` covers the root `README.md`, `AGENDA.md`, two `docs/` files, and every `.md` under `research/`, `shipping-client/`, `monetization/`, `physical-mailbox/`, `notary/` and `site/`; a new top-level folder with charts needs adding there. New connectors need adding to the `node --check` line in `.github/workflows/ci.yml`.

From the repo root (needs `.owner-key` or `GOIN_POSTAL_OWNER`):

```
python scripts/extract_mermaid.py build/mermaid          # the .mmd files CI renders
npx -y @mermaid-js/mermaid-cli@11 -i build/mermaid/<file>.mmd -o out.svg   # render one chart
python scripts/check_designs.py                          # the design check CI runs
```

## Architecture

**Rates and payments never talk to each other.** `src/shipping/engine.ts` asks every configured carrier provider (`providers/{usps,ups,fedex,dhl}.ts`, each switched on only when its env keys exist) in parallel, with `providers/easyship.ts` filling in whatever has no direct adapter, then applies the store's retail rules from `lib/pricing.ts` and caches for five minutes. Stripe (`lib/stripe.ts`, `api/stripe-webhook.ts`) handles online cards; in-store payment is the POS and a button on the counter page.

**Two stores of record.** Orders (quote, paid, labeled, printed, voided) live in Cloudflare KV (`lib/orders.ts`, binding `ORDERS`). Everything else PeterShip keeps is in D1 (`src/shipping/store.ts`, binding `DB`, schema in `db/schema.sql`). `store.ts` is the one place with SQL. Every table has three parts that must stay in step: a `CREATE TABLE IF NOT EXISTS` in `schema.sql`, store functions with a D1 branch and a memory branch (the `mem` object and the `memTable` switch), and an entry in `EXPORT_TABLES` (which drives `/counter/export`). Tests run against the memory branch: `vitest.config.ts` aliases `cloudflare:workers` to `tests/stubs/cloudflare-workers.ts`, so nothing has bindings.

**Env and store facts.** `lib/env.ts` re-exports `cloudflare:workers` env typed as `Env`. `src/data/store.ts` holds the Forsythe facts; a second store is the same code with `STORE_JSON` set from `site/stores/<slug>.json` and its own block in `wrangler.jsonc` (`scripts/new-store.py`).

**Staff APIs** (`src/pages/api/*.ts`) take a JSON body with `action` and `pin`; call `authenticate(env, pin)` from `lib/auth.ts` (personal hashed PINs in the `staff` table, roles counter/manager/owner, shared `COUNTER_PIN`/`OWNER_PIN` as fallbacks) and write `logAudit(env, user, 'thing.verb', id, detail)` for anything that changes state. `api/account.ts` is the customer-side counterpart, authenticated by the session cookie from `lib/session.ts` (magic-link login). The public API for business accounts is `api/v1/[...path].ts` with Bearer `psk_` keys (`lib/apikeys.ts`); `public/openapi.json` documents it and `tests/openapi.test.ts` fails if the spec and the route's `path === '...'` branches disagree.

**Counter pages** (`src/pages/counter/*.astro`) share a staff nav that is a literal line in every page, so adding a page means patching the nav in all of them. Page scripts fetch the staff APIs with the PIN stored in the browser.

**i18n.** Every customer-facing string is a key in `src/i18n/strings.ts` (14 languages, English first), staff strings in `staff.ts`/`staff2.ts`/`staff3.ts`. Markup uses `data-i18n="key"`; scripts use `t('key')`/`tf()`. Keys must be unique across all four files. New strings need all 14 languages.

**Pure helpers in `src/lib/`** (`batch.ts`, `fulfillment.ts`, `pricing.ts`, `packing.ts`, `qr.ts`, ...) are tested directly in `tests/`; fee tables and thresholds live in `src/data/*.json` for the owners to edit.

## `shipping-client/`: PeterShip's off-site pieces and plans

PeterShip is proprietary under `shipping-client/LICENSE` (not the repo's Apache license); `shipping-client/README.md` is its long-form manual, with a "What is built so far" list keyed to releases and a screen-by-screen test script. The code that runs on Cloudflare lives in `site/` (see above); this folder holds what runs elsewhere and the business plans around it:

- **Code that runs on a counter PC or a seller's machine.** `printer-agent/agent.mjs` polls the site's print queue (`PRINTER_KEY` shared secret) and sends ZPL, PDF or ESC/POS jobs to the printers; `--test` and `--once` flags for trying it. `shopify-connector/`, `square-connector/`, `ebay-connector/`, `etsy-connector/` each hold `connector.mjs`, `config.example.json` and a README: standalone Node 24 scripts with no packages that poll a marketplace, buy labels through the public `/api/v1` with a `psk_` key, mark the order shipped, and keep a `shipped.json` for dedupe, with `dry_run`. Same shape each time; copy the latest one, and add the new file to CI's `node --check` line.
- **Plans, each a README with Mermaid charts and a "Decisions for Peter and Rin" section.** `api/` (the public API's contract), `connectors/` (the marketplace and fulfillment roadmap with a numbered step table that gets ✅ and a version when a step ships), `rates/` (beating Pirate Ship), `costs/` (savings versus Easyship and GP Rate Pro), `counter-pc/` (hardware), `for-other-stores/` (selling PeterShip to other stores), `gp-brands/` (selling it to Goin' Postal as the Rate Pro replacement), `llc/` (the PeterShip LLC plan plus four draft papers: articles, operating agreement, IP assignment, software license to the store; members and domiciles come from `LICENSE`).

When a feature ships, update the matching plan's step table and the "What is built so far" list in `shipping-client/README.md` alongside `AGENDA.md`.

## `monetization/`: revenue plans beyond shipping

One folder per idea, each a README with Mermaid charts, costs, sources and a "Decisions for Peter and Rin" section, linked from `monetization/README.md` and the root `README.md`. The ones with depth:

- `cash-services/` (agenda item 60): ATM, cash deposits for online banks and apps, cash to crypto only as a licensed company's agent, the DMV question. `deposit-station/` is the setup for app deposits (Green Dot's Retail API, Cash App's rules, the cash handling), and `deposit-station/macmini/` is the station's Mac mini: a sealed network, four macOS accounts, and Claude Code running the nightly close under root-owned managed settings with no shell or web tools. It has a to-scale `floorplan.svg`.
- `resale-macmini/` (item 63, dropship item 66): the store as a reseller, with a dropship side line (US wholesale suppliers with an API on eBay and Shopify, the store's own print-on-demand designs, never Poshmark, Mercari, Facebook or Depop), starting now by hand with William's stock already at the store ("Start now"), the Mac mini automation later. Claude drafts listings, a person approves in Obsidian, and scripts publish only where a marketplace has an official API. Its `marketplaces/` README covers every marketplace (account, fees, listing by hand, what software may and may not do) and `dropship/` is the full dropship plan. It holds `floorplan.svg` and `tornado.html`, a standalone animated mock of the flow: items spiral through the stages beside the Mac mini drawn as its five layers (staff account, launchd jobs, Claude Code, the vault, the walls). The hosted copy is the claude.ai artifact linked in the README; republish it when the file changes. **Its section 4 is the model guide for every Mac mini plan**: Claude Haiku 5.5 by default, Sonnet 5.5 only on flagged work, no Opus, pinned with `model` and `availableModels`. The deposit station and `shipping-client/counter-pc/` point to it. Keep money arithmetic in scripts, never in the model.

- `funding/` (item 64): grants, credits and loans for resale and PeterShip, the East Carroll LLC question (no, not for money), and the parish comparison for the second stockroom (cheapest rent wins, East Carroll first, per William on Nov 6 2026; outside stockrooms ship USPS only, which picks up anywhere rural) and a maybe-Arkansas unit in Eudora or rural Chicot County. Program rules and deadlines in it are dated November 2026 and change often.
- `it-llc/` (item 67): the company structure (the store's franchise company is **Holsom Postal LLC**; recommended: sister companies, with one tech LLC owned by Peter, Rin and William that owns PeterShip and all the software and licenses it to the store; nothing as a subsidiary of Holsom Postal), the parish (Ouachita), the start-up steps and the tech funding options. It widens the PeterShip LLC plan in `shipping-client/llc/`.

These are plans: nothing in them is built or bought until the owners decide. Prices and third-party rules in them are dated; re-check them before quoting them as current.

## Security review on every code change

Every code change gets a security review before it is committed, whoever makes it: William, Peter, or anyone working for them. Run the `security-review` skill (`/security-review`) on the pending changes, fix what it finds in the same change, and end the commit message body with the line `Security review: done`. The repo is public, so security findings are fixed quietly. They are never written up in a GitHub issue, a commit message, a release note, `AGENDA.md`, a README or a code comment. A finding that can't be fixed in the same change goes to the owners directly and is fixed next. Code means any change under `site/` (other than images and `.md` files), `scripts/`, `shipping-client/**/*.mjs` and `physical-mailbox/tools/`. Plans, READMEs and charts on their own need no review.

Peter works on the `peter` branch of his fork, `Petoria-ai/goin-postal-forsythe`. On that branch the same `Security review: done` line also goes in the edit's `peter/EDIT-LOG.md` entry. A security problem is fixed there, not written up in `peter/FOR-WILLIAM.md` or the edit log. Before his branch is merged into `main`, the whole branch is reviewed again (`/security-review` against `main`), and the merge waits until its findings are fixed.

## Releases and docs

Every finished piece of work gets a tag and a GitHub release with full detail, and the docs are updated in the same commit: the `AGENDA.md` to-do row and dated log line, `site/README.md` feature list, the relevant `shipping-client/*/README.md`, and Mermaid charts where the flow changed (validate with `npx -y @mermaid-js/mermaid-cli@11`). Release flow:

```
# first: set "version" in site/package.json to X.Y.Z (the home page badge reads it)
git tag vX.Y.Z && git push origin main vX.Y.Z
python scripts/release_notes.py vX.Y.Z --body narrative.md > full.md   # narrative + linked changelog of every file changed
gh release create vX.Y.Z --title "vX.Y.Z: ..." --notes-file full.md
python scripts/changelog.py && git commit -am "CHANGELOG.md: vX.Y.Z"   # rebuilds CHANGELOG.md from the releases; wait a few seconds after the release first
python scripts/languages.py   # refreshes the README's exact language table from GitHub's count; commit it with the changelog
```

Owner-facing follow-ups (keys to obtain, prices to confirm, schema re-runs) go in GitHub issues, not in code comments alone.

Every Mermaid flowchart in the plans uses the same three classes, explained under "How to read the charts" in `README.md`, so copy them as they are:

```
classDef local fill:#f2b705,stroke:#3b2c00,color:#3b2c00   %% the store (yellow)
classDef cloud fill:#0f1d3a,stroke:#0f1d3a,color:#ffffff   %% outside companies (navy)
classDef you fill:#e8f1fb,stroke:#1d4ed8,color:#17202d     %% people and decisions (light blue)
```

Relative links in nested plan folders are easy to get one `../` wrong; check that every link target exists before committing.
