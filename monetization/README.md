# Monetization plan

Every way the store can earn from what it runs on Cloudflare, beyond selling postage over the counter. The site, the card designer, the counter pages and the planned shipping client are all Cloudflare Workers, so each idea below is a feature switch on what already exists, not a new system. Agenda item 45.

Prices are suggestions for Rin to set. Revenue estimates are rough and assume the Forsythe store alone unless a row says otherwise.

### How to read the charts

Every chart in this repo uses the same three colors, so once you know them you can read any of them.

```mermaid
flowchart LR
  Y["Light blue: a person<br/>customer, staff, owner,<br/>or something people use"]:::you --> L["Yellow: ours<br/>code, pages, files or the store itself;<br/>we build it and can change it"]:::local --> C["Navy: someone else's<br/>carrier, Cloudflare, Stripe,<br/>a competitor or a fact we can't change"]:::cloud
  classDef local fill:#f2b705,stroke:#3b2c00,color:#3b2c00
  classDef cloud fill:#0f1d3a,stroke:#0f1d3a,color:#ffffff
  classDef you fill:#e8f1fb,stroke:#1d4ed8,color:#17202d
```

| Mark | Meaning |
|---|---|
| Solid arrow `-->` | Data or a person moves this way, or this happens next |
| Dotted arrow `-.->` | Only sometimes: when keys are set, when a condition holds, or a later plan |
| Words on an arrow | What is sent or the condition, for example "when keys set" |
| Cylinder | A database or stored records (KV, D1, a table) |
| Diamond with a question in it | A decision. Follow the arrow whose label matches the answer; there is one arrow out per answer |
| Slanted box (parallelogram) | Something typed in or handed out: a form, a scan, a printed slip |
| Circle in the middle of a mindmap | The topic; the branches around it are its parts |
| Rounded box with `/path` | A page on the website; `/counter/...` pages are staff only |
| Box with a thick or dashed border, or a big frame around boxes | A group: everything inside runs in the same place |
| ✅ 🔨 ⏳ ⏸ in a box | Done, being built, not started, waiting on someone |

Other chart kinds you will meet: a **state diagram** shows the statuses one thing passes through, read along the arrows. A **sequence diagram** reads top to bottom, each vertical line is one party and each arrow is one message. A **gantt** is a calendar of who does what when. A **mindmap** is a topic in the middle with its parts around it. A **pie** or **bar chart** is just numbers. GitHub draws all of these on its own; if a chart shows as plain text, you are viewing the file somewhere that does not render Mermaid, and the raw text still reads top to bottom.

## See every idea run: the agent ops board

[`agent-ops.html`](agent-ops.html) shows the money ideas in this folder as a wall of pixel-art rooms, one neon room per idea, each with its own team of bots: the Etsy design studio, the resale workroom, the dropship desk, the shipping counter, the print shop, the mailbox room, the mail sorting room (agenda item 68: a photo of each letter or package, Haiku reads it, a script checks the register, and a person confirms its box, a hold or a return; it counts pieces sorted, not dollars), the cash station and PeterShip for other stores. Yellow H bots are Claude Haiku, orange S is Sonnet on flagged work, grey boxes are plain scripts, and the light-blue people are the owners at their approval gates. Bots type when they work and sleep when they don't. Every approval from every room lands in one **Approvals** queue with **Approve** and **Send back**, and the bar at the top adds up the month's money (a sample), the agents working and idle, what got done today and what's waiting. Tap a room to open it: its steps, which model runs each, and a link to its plan. In the **Idea lab**, name a new idea and pick whether it sells designs, sells items or is a service, and it gets a room of bots of its own.

It came from Peter's ask on November 30, 2026, after a reel of an "agent ops dashboard" running an Etsy shop. **Every job, sale and dollar on it is made up**, and it talks to nothing. The money comes from what the plans sell, not from the screen; once bots exist on the Mac mini, each room can read a small status file instead. Hosted copy: [https://claude.ai/artifact/MSe76B5WYMjQkSdQut4MQq](https://claude.ai/artifact/MSe76B5WYMjQkSdQut4MQq) (private until shared from its **Share** menu). From a clone, open the file in Chrome the same ways as the [resale tornado](resale-macmini/README.md#how-to-open-it). Republish the hosted copy when the file changes.

## The ideas, ranked

```mermaid
quadrantChart
  title Effort to build vs money it could bring
  x-axis Less effort --> More effort
  y-axis Smaller money --> Bigger money
  quadrant-1 Plan it
  quadrant-2 Do it first
  quadrant-3 Fill-in work
  quadrant-4 Only if asked
  Online convenience fee: [0.08, 0.35]
  Card designer upsells: [0.15, 0.45]
  Mailbox subscriptions: [0.3, 0.6]
  Business accounts: [0.45, 0.7]
  Print products beyond cards: [0.35, 0.55]
  Insurance and packaging add-ons: [0.2, 0.4]
  Returns drop-off service: [0.25, 0.3]
  Text notifications fee: [0.12, 0.15]
  Shipping client for other stores: [0.9, 0.95]
  Card designer for other shops: [0.7, 0.75]
  Local seller API: [0.6, 0.5]
  ATM by the door: [0.25, 0.45]
  Deposits for every online bank: [0.35, 0.3]
  Cash to crypto as an agent: [0.4, 0.25]
  Public tag agent: [0.95, 0.8]
```

## Fast wins on the website that exists today

| Idea | How it works | Suggested price | Build | Rough money |
|---|---|---|---|---|
| **Online convenience fee** ✅ built Oct 28, v1.43.0 | A line on every online label and card order covering Stripe's 2.9% plus 30 cents, or a touch more. | 3.5% to start; percent and flat amount at Staff → Prices | Done: shown on the Ship page, a Stripe line, never at the counter | Covers the only real site cost. At 100 labels a month, about $75 recovered. |
| **Card designer upsells** ✅ built Oct 29, v1.44.0 | Quantity tiers already exist. Add paper stock (standard, thick, linen), finish (matte, gloss, soft touch), rounded corners, and rush pickup as priced options on the order form. | +$5 thick, +$8 linen, +$4 gloss, +$6 soft touch, +$6 rounded, +$10 rush, all in `CARD_OPTIONS` in `site/src/lib/cards.ts` until Rin sets them | Done: options on the order form, priced on the server, a Stripe line each, shown on the done page, the counter page and the print sheet | Vistaprint's margin lives here. If a third of orders take one upsell at $6, 20 orders a month is $40 extra, 60 is $120. |
| **Mailbox subscriptions online** ✅ built Oct 29, v1.47.0 | Mailbox rental is already a service. Sell it on the site: pick a size, pay monthly or yearly through Stripe Billing, renewals automatic, reminder emails. | $15, $22, $30 a month by size, 12 months for the price of 10, in `site/src/data/mailboxes.json` until Rin sets them | Done: `/mailbox`, Stripe Checkout in subscription mode with the subscription webhooks, `/counter/mailboxes` and a page per box for Form 1583 and the box number | A recurring line. 40 boxes at $20 is $800 a month on autopilot, with no card swipes at the counter. |
| **Insurance and packaging add-ons** | On the ship page after picking a rate: declared-value insurance, a box, bubble wrap, a signature. Priced from a small table, added to the Stripe total. | Insurance at 2 to 3% of value with a $2 minimum, boxes at cost plus a margin | A day | Industry average is a couple of dollars a shipment. 100 labels is about $200. |
| **Text notifications fee** ✅ built Oct 28, v1.43.0 | "Text me when it's delivered" as a 50-cent option. Costs about a cent a text to send. | $0.50, the `text-updates` add-on in the catalog | Half a day once the shipping client's tracking exists; sooner by polling the carrier page | Small, but almost all margin. |
| **Returns drop-off service** ✅ built Oct 29, v1.46.0 | Agenda item 27 already plans the sign. Add an online form: "I have a return label, I'm coming in," print the QR label at the counter for a fee, offer a box. | $2 to print a label, $4 with a box: the `return-label` and `return-box` items in the add-on catalog, Rin's numbers at Staff → Prices | Done: `/returns` form with a code and QR, the counter's drop-off page lists who is coming and fills the scan form, charged on the POS | Brings in people who never ship. The money is the upsell, not the fee. |

## Products that need more build

| Idea | How it works | Suggested price | Build | Rough money |
|---|---|---|---|---|
| **Who prints the business cards** | The designer's orders have to be printed by someone. In the shop (the 10-up sheet on a cardstock laser, cut, same day) for standard 100 and 250 runs; a trade printer shipped in (4over, about a week) for every upsell and big run, where the margin is; Sir Speedy Monroe for a rush that the laser cannot do. Routing chart and the software to add (PDF export, "sent to printer" status) in [`business-cards/`](business-cards/README.md) | Already set: $24.99 to $89.99 plus upsells; costs $0.04 to $0.15 a card | A trade account and an afternoon of software (T27) | A 500-card trade-printed order keeps about $30; the shop press is for same-day, not margin |
| **Custom screen-printed shirts, printed by a partner** | The store takes the order, the art and the deposit; Weekend Press in Lake Providence (friends, the owner's commute carries the goods) prints by default, Tommy's Tees in Ruston for Louisiana Tech marks and big runs, Atomic Ink in West Monroe for a same-week rush or embroidery. Plan with the routing chart and a price example in [`screen-printing/`](screen-printing/README.md) | Retail $15 to $20 a shirt at 12 to 48 pieces; the store keeps 30 to 40 percent | A form and a folder this month; `/shirts` on the card designer's renderer when there are ten orders a month | 24 one-color shirts: $229 cost, $360 sale, $131 kept. Walk-ins already ask |
| **Print products beyond cards** | The card designer's renderer draws any size. Add flyers, postcards, yard signs, banners, labels, stickers, each as a template set at its own dimensions, with the same editor and the same order flow. | Postcards from $25 per 100, flyers from $40 per 100, banners from $45 | A week per product family: templates, size presets, print sheets, counter workflow | The store already prints these. Online design removes the back-and-forth over email proofs, which is what stops most orders today. |
| **Business accounts** (software ✅ v1.32.0, one-page offer ✅ Oct 29, v1.48.0: `designs/business-accounts-offer.svg`) | Agenda item 28. Local shops, Etsy sellers and contractors get a login, a saved address book, discounted rates, a monthly Stripe invoice instead of paying per label, and a scheduled pickup. | 5 to 10% below walk-in rates, $10 to $25 a month for the pickup | Two weeks: accounts in D1, invoice run, pickup calendar, CSV upload of orders | Ten accounts shipping 50 packages a month each is 500 labels nobody had to stand in line for. |
| **Local seller API** | A key that lets a local online shop create labels from their own system. Same functions the site uses, behind an API key and a monthly plan. | $19 a month plus postage | A week on top of business accounts | Niche in Monroe, but it is how Easyship charges, and it costs nothing to leave switched on. |

## Selling the software to other stores

These are the big ones and the ones that need GP Brands' blessing. They turn Forsythe's software into a product.

| Idea | How it works | Suggested price | Build | Rough money |
|---|---|---|---|---|
| **PeterShip for other shipping stores** (full plan in [`shipping-client/for-other-stores/README.md`](../shipping-client/for-other-stores/README.md)) | PeterShip, the planned shipping client ([`shipping-client/README.md`](../shipping-client/README.md)) runs multi-store from day one: each store has its own carrier accounts, markup rules, staff and data, on one install. Stores pay monthly. | $49 to $99 a store a month, or a few cents a label, both less than Easyship or Rate Pro | Phase 7 of the shipping client plan, plus billing, onboarding and support | GP Brands lists about 360 stores. Ten stores at $79 is $790 a month. Fifty is nearly $4,000. Support becomes a job. |
| **Card designer for other print shops** | White-label: a shop gets its own logo, colors, prices and pickup address on the designer, under its own domain. | $29 to $49 a month | A week to make branding and prices per tenant, plus Stripe Connect so each shop is paid directly | Every pack-and-ship and quick-print shop wants this and most send customers to Vistaprint instead. |
| **Hosted sites for other stores** | The whole website, language picker, readability switches and all, as a template other stores fill in with their own address and hours. | $19 a month including hosting | A few days: move store facts into per-tenant config | Small money, but the on-ramp to the two above. |

## Letting software pay the store: x402

**Built October 28, 2026 (v1.42.0):** the gate exists at `/api/x402` on the store site, off until Rin sets the receiving address. See the plan's "What is built" section.

x402 is the HTTP payment protocol under the Linux Foundation that lets AI agents pay a website per request in USDC, with no account or card form. The store's rate quotes, labels, tracking and card renders can sit behind it in a day with Cloudflare's template, at a tenth of a cent per payment instead of Stripe's 30 cents plus 2.9%. Expect small money in 2027 and a head start when agents begin shipping parcels for people. The full plan, with prices per endpoint, fees against Stripe, revenue stages, the accounting and refund rules, and how it adds a zero-commitment tier to PeterShip for other stores, is in [`x402/README.md`](x402/README.md).

## A Vice City shipping company on GTA 6

A roleplay server, on GTA 6 only, where players run a pack-and-ship business out of Vice City on PeterShip's real rating engine. GTA 6 arrives on consoles November 19, 2026 with no PC version or server platform announced, so the plan is what to build now without a server: the design document, a browser prototype of the counter and packing game, the PeterShip bridge with one money table, assets, a Discord and waiting list, and the paperwork, ready for the day Rockstar opens the door. Without a real-money economy it is a brand and recruiting play budgeted like a billboard; with the rumored GTA 6 creator economy it becomes a business inside the game. Parody name until GP Brands says otherwise. The plan is in [`vice-city-rp/README.md`](vice-city-rp/README.md).

## Cash services: an ATM, deposits for every online bank, cash to crypto, and the DMV question

Written November 5, 2026 (agenda item 60). You can't buy an "Allpoint ATM": Allpoint is NCR Atleos's surcharge-free network, and Chime's fee-free ATMs are on it. The plan is to buy a standard ATM (about $2,400 to $2,800 new, plus $2,000 to $3,000 of vault cash), charge $3 a withdrawal (about $345 a month at five a day, paid off in about eight months), then ask ATM Network, which says joining is free, whether to put it on Allpoint. Cash deposits run on two networks that carry almost every online bank and app: Green Dot (Chime, PayPal, SoFi, Revolut, Varo, Green Dot cards, Crypto.com) and InComm VanillaDirect (Current, Chime); Cash App isn't confirmed on either, and neither publishes the store's share of the fee, so Green Dot gets the first call and InComm the second. Cash to crypto works only as the agent of a licensed company. Buying crypto for customers on the store's own Kraken account would be unlicensed money transmission under FinCEN rules and Louisiana's Virtual Currency Businesses Act, and it breaks Kraken's terms. The legal routes: a cash deposit into the customer's own app (PayPal, Crypto.com), where they buy and send it to their wallet themselves; Bitcoin Depot's BDCheckout on VanillaDirect (cash at the register, bitcoin to their wallet, up to $500); or MoneyGram Ramps as a MoneyGram agent. A hosted bitcoin ATM waits on OFI's written view, since Louisiana's law counts anyone who "facilitates" a kiosk. A Louisiana public tag agent could bring in the most money (up to $23 a transaction) but needs two $100,000 bonds and an office separate from the business next door, so it's parked. The cheap version now is notarizing title and bill-of-sale paperwork. Charts, costs, counter rules and decisions in [`cash-services/`](cash-services/README.md).

**Deposit setup** (November 6, [`cash-services/deposit-station/`](cash-services/deposit-station/README.md)): the store joins a network, not each app, and no network publishes a sign-up for one store, so the calls to Green Dot and InComm set the timeline. Green Dot's register API deposits by app barcode (Chime, Varo, PayPal, SoFi), by Green Dot card, and onto any US debit card, and credits the store a `merchantFee` on each (its documentation example: $2.00 of a $3.95 fee). Cash App charges $1 and takes $5 to $500 a deposit by card swipe or barcode. A separate deposit station on a Mac mini (2D scanner for phone screens, ESC/POS receipt printer, its own drawer, battery backup; about $950 to $1,700, the Mac mini bought on a Veterans Day or Black Friday deal if Peter and Rin agree it's worth it) keeps deposit cash out of sales and the Goin' Postal POS untouched, and is the fixed-IP machine Green Dot's API needs. Buy it once the network says terminal, portal or API. The Mac mini's setup, a sealed network and Claude Code and Obsidian running the paperwork with no access to the money, is in [`cash-services/deposit-station/macmini/`](cash-services/deposit-station/macmini/README.md).

## Resale on a Mac mini

Written November 6, 2026 (agenda item 63), in [`resale-macmini/`](resale-macmini/README.md), with two companions added November 7: [`marketplaces/`](resale-macmini/marketplaces/README.md), a section per marketplace (account, fees, listing by hand, what software may and may not do), and [`dropship/`](resale-macmini/dropship/README.md), the full dropship plan. The store buys secondhand stock, and a Mac mini runs the listing work. A person photographs and approves, Claude Haiku 5.5 drafts (Sonnet 5.5 on flagged items), and scripts publish to eBay, Etsy (vintage only), Shopify and TikTok Shop, sync the sales, and ship through PeterShip. Poshmark, Mercari and Facebook Marketplace stay by hand, with no bots. Also in it: a workroom floor plan, the model guide for every Mac mini plan with cost charts, and seven decisions.

## Funding and sites

Written November 6, 2026 (agenda item 64), in [`funding/`](funding/README.md). What money is really out there for the resale business and PeterShip, from four research passes. Cash grants are few and corporate: Verizon's $10,000 Digital Ready grant is open now, alongside NASE grants and Hello Alice rounds. AI money is credits and training, such as $10,000 of Cloudflare credits for PeterShip. The real money is loans: SBA 7(a) Small and Express, SBA, USDA and TruFund microloans, Louisiana's loan guaranty and collateral support, Hope Credit Union and Kiva at 0%. Since March 2026, SBA requires every owner to be a U.S. citizen or national. Louisiana's Enterprise Zone and Quality Jobs programs are closed. A separate East Carroll LLC doesn't unlock funding. For the second stockroom the cheapest rent wins: a little shop in East Carroll first, then Tallulah, Epps or Oak Grove, shipping USPS only, which picks up from any rural address. A maybe-Arkansas unit would be in Eudora or rural Chicot County. **Dropship** (item 66) is in the resale plan: goods from a US wholesale supplier with an API (CJdropshipping, Doba) on eBay and Shopify, the store's own designs through Printify on Shopify and Etsy, the supplier shipping blind, never on Poshmark, Mercari, Facebook or Depop; drawn as diamonds in the tornado.

## The tech LLC and the company structure

Written November 7, 2026 (agenda item 67), in [`it-llc/`](it-llc/README.md). The store runs as Wholesome Postal, LLC; nothing should be its subsidiary. Recommended: Wholesome Postal stays the franchise store only, and one tech LLC (a sister company owned by Peter, Rin and William) owns PeterShip and all the software and licenses it to the store. A holding company comes later. File in Ouachita Parish. Funding, ranked: Louisiana's 25% refundable Digital Media software credit (once the owners are on W-2 payroll through an S-corporation election), USDA SBIR's rural topic ($125,000), the R&D credit, SSBCI micro loans, free accelerators, an NSF pitch, High-Impact Jobs grants, Cloudflare credits, and the Growth Fund later. The plan also checks federal programs, Arkansas and Mississippi. Arkansas's money needs an Arkansas headquarters with staff, so the path is Louisiana now, with an Arkansas sister company in Lake Village after a federal grant or investors.

## How the multi-store versions run on Cloudflare

```mermaid
flowchart LR
  subgraph ONE["One install on Cloudflare"]
    W["Workers<br/>site, API, counter"]:::local
    D[("D1<br/>one row per store:<br/>config, prices, staff")]:::local
    KV[("KV<br/>orders")]:::local
    WFP["Workers for Platforms<br/>only if stores need<br/>their own custom code"]:::local
  end
  F["forsythe.goinpostal.site"]:::cloud --> W
  S2["store-two.goinpostal.site"]:::cloud --> W
  S3["store-three.goinpostal.site"]:::cloud --> W
  W --- D
  W --- KV
  ST["Stripe Connect<br/>each store paid directly,<br/>platform keeps a fee"]:::cloud --- W
  classDef local fill:#f2b705,stroke:#3b2c00,color:#3b2c00
  classDef cloud fill:#0f1d3a,stroke:#0f1d3a,color:#ffffff
  classDef you fill:#e8f1fb,stroke:#1d4ed8,color:#17202d
```

- **Custom hostnames.** Cloudflare for SaaS lets each store point its own domain at the one install, with certificates handled. The first 100 hostnames are included on a paid zone.
- **Tenancy** is a `store_id` column, not separate deployments. One deploy updates every store.
- **Billing** is Stripe Billing for the subscription and Stripe Connect so each store's own sales land in its own bank account while the platform keeps its cut.
- **Workers for Platforms** ($25 a month) is only needed if stores ever upload their own code. For config-only tenants it is not needed.

## What Cloudflare charges as this grows

| Stage | Cloudflare bill | Why |
|---|---|---|
| Forsythe only, today | $0 a month plus the domain | Free plan limits are far above one store's traffic. |
| Forsythe with mailboxes, add-ons, business accounts | $0 to $5 a month | Workers Paid at $5 only if daily requests pass 100,000 or KV writes pass 1,000 a day, which business-account CSV uploads could do. |
| Ten stores on one install | $5 a month plus about $5 a month usage | Workers Paid, D1 within free tier, custom hostnames included. |
| Fifty stores | $5 plus $20 to $40 usage, plus a $20 a month paid zone for custom hostnames | Requests, KV, D1 reads scale with stores; still tiny next to $4,000 of subscriptions. |
| Stores uploading their own code | add $25 a month | Workers for Platforms. Probably never. |

Cloudflare does not bill bandwidth, so busy months cost the same as quiet ones. The real costs of selling to other stores are support time and Stripe's fees, not hosting.

## Order to do things in

```mermaid
flowchart LR
  A["Now<br/>convenience fee,<br/>card upsells,<br/>insurance add-ons"]:::local --> B["Next month<br/>mailbox subscriptions,<br/>returns drop-off,<br/>text fee"]:::local
  B --> C["Winter<br/>print products,<br/>business accounts"]:::local
  C --> D["With the shipping client<br/>local seller API,<br/>multi-store mode"]:::cloud
  D --> E["If GP Brands says yes<br/>sell to other stores,<br/>white-label designer"]:::you
  classDef local fill:#f2b705,stroke:#3b2c00,color:#3b2c00
  classDef cloud fill:#0f1d3a,stroke:#0f1d3a,color:#ffffff
  classDef you fill:#e8f1fb,stroke:#1d4ed8,color:#17202d
```

## Rules and risks

- **Franchise agreement first.** Selling software to other franchisees, and even charging online fees, may be covered by the Goin' Postal franchise agreement. Read it, then ask GP Brands. Issue 11 already opens that conversation.
- **Sales tax.** ✅ Built Oct 29, v1.45.0. Printed products and boxes are taxable goods in Louisiana; postage is not. The Monroe combined rate (10.99%: state 5% plus local 5.99%, per Avalara and Taxwire for 2026; other lookups say 11.9% or 12.99%, so the accountant confirms) is a setting beside the online fee at Staff → Prices and applies to cards plus options and to box and packing add-ons, never to postage, insurance, services or the fee. Stripe Tax stays an option later if the rate work gets tiresome.
- **Refunds.** Stripe keeps its fee on refunds. Write the refund rule on the done page before taking money (issue 8).
- **Support.** Every store that pays for the software will call when a label fails. Price that in, or keep it to a handful of stores the owners know.
- **Keep money separate.** In-person payments stay on the Goin' Postal POS. Online money is Stripe. Platform fees from other stores would be a third stream through Stripe Connect. Do not mix them in the books.

## Decisions for Peter and Rin

1. Convenience fee: percentage, flat, or absorb it?
2. The card upsells are built with the suggested prices above. Confirm or change them in `CARD_OPTIONS` (issue 9).
3. Mailbox sizes and monthly prices are live at $15, $22 and $30 in `site/src/data/mailboxes.json`. Confirm or change them (issue 9).
4. Is selling the software to other Goin' Postal stores something to raise with GP Brands now, or after the shipping client works for Forsythe?
5. Cash services: buy an ATM, call Green Dot then InComm, crypto only as a licensed company's agent, park the tag office? Nine questions in [`cash-services/`](cash-services/README.md#decisions-for-peter-and-rin).
