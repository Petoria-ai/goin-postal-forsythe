# Website launch checklist

Everything that has to happen to put the Goin' Postal Monroe website live, in order. Tick a box (`[x]`) when a step is done and push, so the PC and the laptop stay in step.

Until step 7, the site runs only on your own computer (`npm run dev` in `site/`). Nothing here is deployed by Claude: each step is done by Peter (or Rin), with Claude helping on the screens.

## Where we left off (Dec 7 2026)

The site is **live in pre-launch mode** (hidden from Google) on Cloudflare: Workers & Pages → `goin-postal-forsythe`, built from the `peter` branch on every push (`goin-postal-forsythe.holsompostal.workers.dev`, domain **goinpostalmonroe.com**). Done: build settings, live KV and D1 ids, database tables, Always Use HTTPS, Stripe webhook. **Dec 7:** email works (Resend); card payments work on the live site (Stripe opens on the walk-in fax); new Terms page (`/terms`, SMS terms at `/terms#sms`).

**Where secrets go:** Cloudflare → `goin-postal-forsythe` → Settings → **Runtime** variables and secrets, type **Secret**. Never the **Build** box: the live site doesn't see those. Runtime now has `COUNTER_PIN`, `OWNER_PIN`, `DOCS_KEY`, `RESEND_API_KEY`, `MAIL_FROM`, `STAFF_EMAIL`. Keep a copy of `DOCS_KEY` in a password manager: if it changes, the Stripe key must be saved again in Settings.

**Pick up here, in order:**
1. Sign in at `/counter` with the owner PIN → **Settings** → turn **Print shop** off if it isn't ready.
2. **Faxage**: type the login on Counter → Settings, send a test fax to the store's own fax (a real card hold through Stripe), then turn Online faxing on.
3. **Twilio campaign**: resubmit with the "Holsom Postal LLC, doing business as Goin' Postal Monroe" description, the consent text naming the terms link, and terms URL `https://goinpostalmonroe.com/terms#sms`.
4. **Twilio Verify** (phone-number sign-in on `/fax`): creating the service gave "Something went wrong"; waiting on Twilio support. When it exists (SMS only, Fraud Guard Standard, Geo: United States only), add `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SID` as Runtime secrets. Until then customers sign in by email.
5. When the campaign is approved: buy a 318 number, add `TWILIO_FROM` (status texts start working).
6. Contact form (Formspree), then moving the laptop's customers over (section below), then going fully public (`PUBLIC_SITE_URL`).

Never run `npx wrangler deploy` by hand: pushes to `peter` deploy. Keep the laptop's `site\.wrangler` folder safe until the customers are moved.

## 1. Finish the site (on your computer)

- [ ] Click through every page and send Claude one list of changes per round.
- [ ] Mailbox prices are right in `site/src/data/mailboxes.json` (is medium $20 a month?).
- [ ] Business card prices confirmed in `PRICES` in `site/src/lib/cards.ts` (they are placeholders).
- [ ] Print shop prices and products look right on `/shop`.
- [ ] Hours, holidays, phone and payment methods are right in `site/src/data/store.ts`.
- [ ] Privacy page (`/privacy`) read and approved.
- [ ] A native speaker checks the Vietnamese and Spanish wording (the other languages can follow later).
- [ ] Claude runs the full checks (`npm test` and `npm run seo:check`) and pushes.

## 2. Decisions for Peter and Rin

- [ ] Domain name chosen. Check GP Brands' franchise rules first: they may limit domains that use "Goin' Postal".
- [ ] Who gets a staff login, and what role each person has (counter, manager or owner).
- [ ] **Sales tax on online orders** (cards, prints, clothing). The site already adds the Monroe combined rate (`sales_tax` in `site/src/data/addons.json`, editable at Counter → Rules) to every online order, wherever it ships. Ask the store's accountant: is that rate right, and should orders shipped out of Louisiana be taxed at all? Also confirm the 3.5% online fee (same file) is fine to show customers.

## 3. Accounts to create (free unless noted)

- [x] **Buy the domain** (about $10–15 a year). Buying it at Cloudflare is the simplest, because the site is hosted there.
- [x] **Cloudflare account**, signed up with the store's email.
- [ ] **Formspree** form for the contact page. Paste its address into `formEndpoint` in `site/src/data/store.ts` (it says `REPLACE_ME` now).
- [ ] **Resend** (customer emails) with the new domain verified, so emails come from `@<your domain>`. (Dec 6: account made, DNS records added by Resend's auto-configure. Left: confirm Verified, make the `re_` key, add the three secrets below.)
- [ ] **Twilio** (text messages), optional. It costs a little per text; without it, the site only sends emails. (Dec 6: account upgraded? Business profile and A2P brand submitted as **Low Volume Standard**, awaiting verification. Left: buy a 318 number with SMS, then the **Low Volume Mixed** campaign once the brand is approved; the campaign wording is in the Dec 6 AGENDA log line.)
- [x] **Stripe** live keys, only if customers will pay online for cards or prints. (Dec 6: live restricted key `rk_live_`, "Full access except sensitive operations", saved on Settings.)
- [ ] **S&S Activewear** and **SanMar** wholesale accounts (free; EIN and a Louisiana resale certificate). They give the official photos of the exact blanks the shop sells (S&S: Gildan, Comfort Colors, Bella+Canvas, Next Level and most others; SanMar: Port & Company, Sport-Tek), and wholesale blanks for in-store printing. With an S&S API key, Claude pulls the photos in automatically; until then the shop shows drawings. Gelato's own mockups are licensed only for showing products inside Gelato's platform, so they aren't used.

## 4. Set up Cloudflare (Claude can walk you through each screen)

- [x] Connect the GitHub repo `Petoria-ai/goin-postal-forsythe` (Workers & Pages, Import a repository; connected Dec 6). Settings → Build: production branch `peter`, root directory `site`, build command `npm run build`, deploy command `npx wrangler deploy --var SITE_URL:https://<your domain>`. The first build used `main` with no build command; check the build log shows `peter`.
- [x] Create the KV namespace `ORDERS` and the D1 database `goin-postal` **in the store's Cloudflare account** and paste both ids into `site/wrangler.jsonc` (redone Dec 6: the Dec 3 ids were in another account; they stay as `preview_` ids so local copies keep their data).
- [x] Run `npm run db:remote` once to create the database tables. (Dec 6.)
- [ ] **Bring over the customers already typed in on the laptop** (see "Moving the laptop's customers" below), so nobody is re-entered one by one.
- [ ] Settings for the build: `PUBLIC_SITE_URL=https://<your domain>`. This turns the site from pre-launch (hidden from Google) to live. In `wrangler.jsonc`, set `SITE_URL` to the same address.
- [ ] Secrets (`npx wrangler secret put <NAME>`), with **new** PINs, never 1234:
  - [x] `OWNER_PIN` and `COUNTER_PIN` (Dec 6.)
  - [ ] `RESEND_API_KEY`, `MAIL_FROM`, `STAFF_EMAIL`
  - [ ] `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` (if using texts)
  - [x] Stripe: nothing here. An owner pastes the secret key and the webhook signing secret on **Counter → Settings → Stripe account** (needs `DOCS_KEY`). `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` set here would win over those.
  - [ ] `PRINTER_KEY` (any long random string, also used by the counter PC)
  - [x] `DOCS_KEY`: a long random string, set once and never changed. It locks the keys and logins typed on the website (the Faxage login, the Gelato key) and mailbox holders' files; without it the live site won't save them. (Dec 6. Keep it in a password manager.)
- [ ] Add the domain to the site, and turn on **Always Use HTTPS**. (Dec 6: Always Use HTTPS done; check that `goinpostalmonroe.com` and `www.` are listed under the worker's Domains → Custom domains and that the site opens.)
- [ ] Under Bot / AI Crawl Control, make sure the AI *search* bots are allowed (OAI-SearchBot, Claude-SearchBot, PerplexityBot, ChatGPT-User, Claude-User, Perplexity-User), and that Cloudflare's managed robots.txt is off, so the site's own robots.txt is used.

## 5. Connect the outside services (these need the live address)

- [ ] **Gelato webhook** (print shop updates): Gelato → Developer → Webhooks → Create. URL `https://<your domain>/api/gelato-webhook`, event "order status updated" (plus item and tracking updates if listed), method `POST`, authorization unchecked.
- [ ] **Gelato API key** pasted on Counter → Print orders on the live site.
- [x] **Stripe webhook** (if taking online payments): event `checkout.session.completed`, URL `https://<your domain>/api/stripe-webhook`. Paste its signing secret (`whsec_...`) on Counter → Settings → Stripe account. (Dec 6: event destination, Snapshot payload, only `checkout.session.completed`.)
- [ ] **Online faxing**: an owner types the Faxage login (company 220344, username, password) on **Counter → Settings → Faxage account**; the password is locked and never shown again. If Faxage refuses it, ask Faxage support to enable the HTTPS API for the account. Send one test fax to the store's own fax number from `/fax`, watch it on Counter → Faxes (the card hold is charged only once it goes through), then an owner turns **Online faxing** on at Counter → Settings. It starts off.
- [ ] **Print shop**: to keep custom printing hidden from customers, an owner turns **Print shop** off at Counter → Settings on the live site (each database starts with it on). Press **Preview on this computer** there to keep seeing it yourself.
- [ ] **Texting (Twilio or similar)**: needed for signing in by phone on `/fax` and for fax result texts. Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM` as Cloudflare secrets once the number is registered for business texting (A2P 10DLC). Until then the live site hides phone sign-in and the texts are only logged.
- [ ] **Phone sign-in on `/fax` before the texting registration is approved** (Dec 7): in Twilio, **Verify → Services → Create**, name it Goin Postal Monroe, SMS on; copy its Service SID (VA…). Add Cloudflare secrets `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SID`. Sign-in codes then go out through Twilio Verify (about 5 cents each), which doesn't wait for A2P 10DLC. Fax result texts still wait for `TWILIO_FROM` and the approved campaign.

## 6. Staff and the counter

- [ ] Sign in at `/counter` with the owner PIN, then add each person at **Staff** with their own PIN.
- [ ] Counter PC: set up the printer agent with the same `PRINTER_KEY` (`shipping-client/printer-agent/README.md`).
- [ ] Counter tablet or phone opens `/counter/` links from the camera, so scanning a customer's QR code opens the order.

## 7. Launch day

- [ ] Open the live site on a phone and a computer: home page, mailboxes, shipping, cards, print shop, contact form (send yourself a test message).
- [ ] Place one test order for cards and one for prints, then cancel or refund them.
- [ ] **Google Business Profile**: set the website field to the new domain, and check that its name, address, phone and hours match the site exactly.
- [ ] Facebook page and the Anytime Mailbox listing: add the website link.
- [ ] Ask the franchise to link your store page (goinpostal.com/store/GP490.1) to the new site, if they allow it.

## 8. The first week after launch

- [ ] **Google Search Console**: add the site, verify it (the code goes in `PUBLIC_GOOGLE_SITE_VERIFICATION`), and submit `https://<your domain>/sitemap.xml`.
- [ ] **Bing Webmaster Tools**: the same (`PUBLIC_BING_SITE_VERIFICATION`). Bing's index also feeds Copilot and some AI search tools.
- [ ] **Bing Places** and **Apple Business Connect** listings with the same name, address, phone and hours. Add each listing's link to `profiles` in `site/src/data/store.ts`.
- [ ] Ask your next few happy customers for a Google review (the Google review link is in `profiles.googleReview` in `store.ts`).

## Moving the laptop's customers

Peter has entered a good number of real mailbox customers on the **laptop's** local copy of the site (Nov 2026). That data lives only on the laptop, in `site/.wrangler/`. It never goes to GitHub, and the PC has none of it.

**Until launch, on the laptop:**
- [ ] Never delete the `site/.wrangler` folder, and don't run anything that resets the local database (`npm run db:local` is safe: it only adds missing tables).
- [ ] Keep a backup: copy the whole `site/.wrangler` folder to a USB stick or another safe place now and then. It holds customers' IDs, so not a shared or public folder, and never into the repo.
- [ ] Keep entering mailbox customers **on the laptop only**, not the PC, so all of them are in one place.

**On launch day, on the laptop, after `npm run db:remote`** (Claude checks the exact commands at the time, as Cloudflare's tools change):
- [ ] Customer records (the D1 database): export only the data, saved **outside** the repo folder, then load it into the live database:
  ```
  npx wrangler d1 export goin-postal --local --no-schema --output $HOME\laptop-customers.sql
  npx wrangler d1 execute goin-postal --remote --file $HOME\laptop-customers.sql
  ```
- [ ] Uploaded files (ID photos, Form 1583s and mail photos) are kept separately, in the local KV store (`ORDERS`, keys starting `mbdoc:` and the mail photos). Claude writes a small script to copy them to the live KV.
- [ ] Remove any test records first (made-up customers, test orders), or the export carries them over.
- [ ] Check on the live site that the customers, boxes and their documents are all there, then delete `laptop-customers.sql`.

## Later, not needed to launch

- Online shipping labels (Easyship, then USPS, UPS, FedEx and DHL keys). This stays off until e-commerce and mailboxes are running well.
- SEO Priority 2 (guides, analytics, faster indexing) and Priority 3 (product feed, Vietnamese pages): see `SEO_PROGRESS.md`.
- GitHub settings for tracking refreshes when the shop PC is off: `site/README.md`, "Before launch", step 6.
