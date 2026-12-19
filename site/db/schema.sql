-- PeterShip database (Cloudflare D1). Apply with:
--   npx wrangler d1 create goin-postal
--   npx wrangler d1 execute goin-postal --file db/schema.sql
-- Orders stay in KV for now; these tables are the shipping client's own records.

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  consent_sms INTEGER NOT NULL DEFAULT 0,
  consent_email INTEGER NOT NULL DEFAULT 0,
  signup_code TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);
CREATE INDEX IF NOT EXISTS customers_email ON customers(email);
CREATE INDEX IF NOT EXISTS customers_phone ON customers(phone);

CREATE TABLE IF NOT EXISTS shipments (
  id TEXT PRIMARY KEY,                 -- GP-XXXXXX, same as the order code
  customer_id TEXT REFERENCES customers(id),
  carrier TEXT NOT NULL,               -- USPS, UPS, FedEx, DHL
  service TEXT NOT NULL,
  rate_id TEXT NOT NULL,               -- provider:code that was bought
  provider TEXT NOT NULL,              -- usps, ups, fedex, dhl, easyship
  origin_json TEXT NOT NULL,
  destination_json TEXT NOT NULL,
  parcel_json TEXT NOT NULL,
  billable_weight_lb REAL,
  cost REAL NOT NULL,                  -- carrier charge to the store
  price REAL NOT NULL,                 -- what the customer paid
  tax REAL NOT NULL DEFAULT 0,
  paid_via TEXT,                       -- stripe, pos
  tracking_number TEXT,
  label_id TEXT,
  status TEXT NOT NULL,                -- quoted, paid, labeled, printed, in_transit, delivered, exception, voided
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS shipments_tracking ON shipments(tracking_number);
CREATE INDEX IF NOT EXISTS shipments_status ON shipments(status);
CREATE INDEX IF NOT EXISTS shipments_created ON shipments(created_at);

CREATE TABLE IF NOT EXISTS tracking_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id TEXT NOT NULL REFERENCES shipments(id),
  at TEXT NOT NULL,
  status TEXT NOT NULL,
  description TEXT,
  location TEXT,
  raw_json TEXT
);
CREATE INDEX IF NOT EXISTS tracking_shipment ON tracking_events(shipment_id, at);

CREATE TABLE IF NOT EXISTS dropoffs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  barcode TEXT NOT NULL,               -- scanned from a prepaid or return label
  carrier TEXT,
  customer_name TEXT,
  customer_phone TEXT,
  accepted_by TEXT,                    -- staff name or PIN id
  accepted_at TEXT NOT NULL,
  handed_to_carrier_at TEXT,
  notes TEXT
);
CREATE INDEX IF NOT EXISTS dropoffs_barcode ON dropoffs(barcode);

-- QR scans at the counter (v1.80.0): every QR a customer showed instead of a label, what it was, and
-- whether the store could print it or had to send them elsewhere. The turn-aways are the evidence for
-- the UPS Access Point label-printing ask (shipping-client/qr-returns/).
CREATE TABLE IF NOT EXISTS qr_scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  by_name TEXT NOT NULL,
  kind TEXT NOT NULL,                  -- url, ups, fedex, usps, amazon, other (src/lib/qr.ts)
  carrier TEXT,                        -- UPS, FedEx, USPS, or what staff picked
  host TEXT,                           -- the link's host, when it was a link
  outcome TEXT NOT NULL,               -- printed, turned_away, label_emailed, other
  note TEXT
);
CREATE INDEX IF NOT EXISTS qr_scans_at ON qr_scans(at);

CREATE TABLE IF NOT EXISTS retail_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,                 -- default, carrier, service
  match TEXT,                          -- carrier or service name
  percent REAL,
  flat REAL,
  price REAL,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'counter', -- counter, manager, owner
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS print_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id TEXT REFERENCES shipments(id),
  kind TEXT NOT NULL,                  -- label_zpl, label_pdf, receipt, card_sheet
  payload TEXT NOT NULL,               -- base64 or a URL
  printer TEXT NOT NULL DEFAULT 'counter',
  queued_at TEXT NOT NULL,
  printed_at TEXT
);

-- Who to tell about a shipment, and what they have been told. Kept apart from shipments so the
-- schema stays re-runnable (CREATE IF NOT EXISTS) with no column migrations.
CREATE TABLE IF NOT EXISTS shipment_contacts (
  shipment_id TEXT PRIMARY KEY REFERENCES shipments(id),
  email TEXT,
  phone TEXT,
  sms_opt_in INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id TEXT NOT NULL REFERENCES shipments(id),
  status TEXT NOT NULL,                -- in_transit, out_for_delivery, delivered, exception, returned
  channels TEXT NOT NULL,              -- email, sms, "email,sms", none
  sent_at TEXT NOT NULL,
  UNIQUE (shipment_id, status)
);

-- The counter queue: one row per quote a customer accepted online or staff typed in for a walk-up,
-- kept in step with the KV order on every save. Orders themselves stay in KV; this is the listable
-- index the staff queue page reads, oldest first.
CREATE TABLE IF NOT EXISTS quotes (
  id TEXT PRIMARY KEY,                 -- GP-XXXXXX, same as the order code
  source TEXT NOT NULL,                -- online, counter
  status TEXT NOT NULL,                -- awaiting_payment, reserved, labeled, printed, voided, cancelled
  customer_name TEXT,
  email TEXT,
  phone TEXT,
  carrier TEXT NOT NULL,
  service TEXT NOT NULL,
  price REAL NOT NULL,
  destination TEXT NOT NULL,           -- "Name, City, ST 71201"
  international INTEGER NOT NULL DEFAULT 0,
  staff TEXT,                          -- who typed a walk-up in
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS quotes_status ON quotes(status, created_at);

-- Insurance and packaging add-ons (Phase 5). The catalog the owners edit at /counter/rules, and the
-- lines actually sold, so reports can add them up. kind "setting" rows hold the insurance terms.
CREATE TABLE IF NOT EXISTS addons (
  code TEXT PRIMARY KEY,               -- box-s, pack, signature, or a setting name
  kind TEXT NOT NULL,                  -- box, packing, service, setting
  name TEXT NOT NULL,
  price REAL NOT NULL,                 -- for a setting, the value
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS order_addons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL,              -- GP-XXXXXX
  code TEXT NOT NULL,                  -- an add-on code, or "insurance"
  name TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1,
  unit_price REAL NOT NULL,
  total REAL NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS order_addons_order ON order_addons(order_id);
CREATE INDEX IF NOT EXISTS order_addons_created ON order_addons(created_at);

-- Who did what. One row per staff action: buy, print, void, cancel, email, drop-off, price change,
-- staff change. staff_id is null for the shared PINs; staff_name is always filled.
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  staff_id INTEGER,
  staff_name TEXT NOT NULL,
  action TEXT NOT NULL,                -- label.buy, label.void, dropoff.accept, rules.save, staff.add, ...
  target TEXT,                         -- GP code, receipt number, staff id
  detail TEXT
);
CREATE INDEX IF NOT EXISTS audit_at ON audit_log(at);
CREATE INDEX IF NOT EXISTS audit_staff ON audit_log(staff_id, at);

-- Carrier invoice audits: one row per invoice checked, one per billed tracking number.
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  carrier TEXT NOT NULL,
  label TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  line_count INTEGER NOT NULL,
  billed_total REAL NOT NULL,
  expected_total REAL NOT NULL,
  flagged_total REAL NOT NULL           -- overcharges plus voided and duplicate lines
);
CREATE TABLE IF NOT EXISTS invoice_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  tracking TEXT NOT NULL,
  shipment_id TEXT,
  carrier TEXT,
  service TEXT,
  billed REAL NOT NULL,
  expected REAL,
  variance REAL,
  status TEXT NOT NULL,                 -- match, over, under, unknown, voided, duplicate
  description TEXT,
  line_date TEXT,
  disputed INTEGER NOT NULL DEFAULT 0,
  note TEXT
);
CREATE INDEX IF NOT EXISTS invoice_lines_invoice ON invoice_lines(invoice_id, status);

-- End-of-day closes: the frozen figures for a day, with who closed it and their note.
CREATE TABLE IF NOT EXISTS day_closes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,                   -- YYYY-MM-DD, shop local
  closed_at TEXT NOT NULL,
  closed_by TEXT NOT NULL,
  note TEXT,
  pos_expected REAL NOT NULL,
  stripe_expected REAL NOT NULL,
  labels INTEGER NOT NULL,
  report_json TEXT NOT NULL,
  zpl TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS day_closes_day ON day_closes(day);

-- Business accounts (agenda item 28, PeterShip T1): a discount and monthly billing on top of a customer.
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id TEXT NOT NULL UNIQUE REFERENCES customers(id),
  business_name TEXT NOT NULL,
  discount_percent REAL NOT NULL DEFAULT 0,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS account_statements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  period TEXT NOT NULL,                -- YYYY-MM
  issued_at TEXT NOT NULL,
  total REAL NOT NULL,
  lines_json TEXT NOT NULL,            -- the shipments billed
  stripe_invoice_id TEXT,
  stripe_invoice_url TEXT,
  paid_at TEXT
);
CREATE INDEX IF NOT EXISTS account_statements_account ON account_statements(account_id, period);
-- Which statement a bill-to-account shipment landed on. Kept apart from shipments (no column migrations).
CREATE TABLE IF NOT EXISTS shipment_billing (
  shipment_id TEXT PRIMARY KEY REFERENCES shipments(id),
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  statement_id INTEGER REFERENCES account_statements(id)
);
CREATE INDEX IF NOT EXISTS shipment_billing_account ON shipment_billing(account_id, statement_id);

-- Free-text notes on a customer or an order ("always wants signature", "fragile pottery"), with who wrote them.
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                  -- customer, order
  target TEXT NOT NULL,                -- customer id or GP code
  note TEXT NOT NULL,
  by_name TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS notes_target ON notes(kind, target, id);

-- Print jobs the agent gave up on (printer off, out of labels, PDF unreachable). Left out of the
-- queue until staff press Retry on the queue page, which deletes the row.
CREATE TABLE IF NOT EXISTS print_failures (
  job_id INTEGER PRIMARY KEY REFERENCES print_queue(id),
  error TEXT,
  tries INTEGER NOT NULL DEFAULT 0,
  at TEXT NOT NULL
);

-- API keys for business accounts (the public API under /api/v1). The key itself is shown once and kept hashed.
CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  label TEXT NOT NULL,                 -- "Shopify", "warehouse laptop"
  prefix TEXT NOT NULL,                -- first characters, to tell keys apart on the page
  key_hash TEXT NOT NULL UNIQUE,
  webhook_url TEXT,
  webhook_secret TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS api_keys_account ON api_keys(account_id, active);

-- x402: payments software made per request in USDC (monetization/x402). One row per settled payment.
CREATE TABLE IF NOT EXISTS x402_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  endpoint TEXT NOT NULL,              -- store, rates, track, shipments
  amount_usd REAL NOT NULL,
  payer TEXT,                          -- the paying wallet address
  network TEXT,
  tx_hash TEXT,
  facilitator TEXT,
  status TEXT NOT NULL DEFAULT 'settled', -- settled, refund_owed, refunded
  note TEXT,
  shipment_id TEXT
);
CREATE INDEX IF NOT EXISTS x402_payments_at ON x402_payments(at);
CREATE INDEX IF NOT EXISTS x402_payments_tx ON x402_payments(tx_hash);

-- Returns drop-off (agenda item 27): a customer says online that they are bringing a return. Served
-- from /counter/dropoff, which records the drop-off and marks the request served.
CREATE TABLE IF NOT EXISTS return_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,           -- RT-XXXXXX, on the customer's QR
  created_at TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  carrier TEXT,                        -- Amazon, UPS, FedEx, USPS, DHL
  label TEXT NOT NULL DEFAULT 'printed', -- printed, print (we print it, paid), qr (carrier prints from a QR)
  box INTEGER NOT NULL DEFAULT 0,      -- 1 when they need a box (paid)
  tracking TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'open', -- open, served
  served_at TEXT,
  dropoff_id INTEGER REFERENCES dropoffs(id)
);
CREATE INDEX IF NOT EXISTS return_requests_status ON return_requests(status, created_at);

-- Physical mailboxes left PeterShip on Nov 5 2026 (v1.81.0): they run on their own in physical-mailbox/
-- at the repo root. The four mailbox tables lived here until v1.80.0.

-- Claims (to-do T13): a package lost, damaged or short. open -> filed -> approved/denied -> refunded -> closed.
CREATE TABLE IF NOT EXISTS claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,           -- CL-XXXXXX
  shipment_id TEXT NOT NULL REFERENCES shipments(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  kind TEXT NOT NULL,                  -- lost, damaged, missing_contents
  carrier TEXT NOT NULL,
  tracking_number TEXT,
  declared_usd REAL NOT NULL DEFAULT 0,
  postage_usd REAL NOT NULL DEFAULT 0,
  claimed_usd REAL NOT NULL DEFAULT 0,
  insured INTEGER NOT NULL DEFAULT 0,  -- 1 when the customer bought our insurance
  customer_name TEXT,
  customer_email TEXT,
  customer_phone TEXT,
  status TEXT NOT NULL DEFAULT 'open', -- open, filed, approved, denied, refunded, closed
  carrier_claim_number TEXT,
  filed_at TEXT,
  decided_at TEXT,
  carrier_paid_usd REAL,
  customer_refund_usd REAL,
  refund_via TEXT,                     -- pos, stripe, account_credit, check
  refunded_at TEXT,
  customer_notified_at TEXT,
  closed_at TEXT,
  notes TEXT,
  by_name TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS claims_status ON claims(status, filed_at);

-- Pickups for business accounts (to-do T15): scheduled -> on_the_way -> picked_up, or missed / cancelled.
CREATE TABLE IF NOT EXISTS pickups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,           -- PU-XXXXXX
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  account_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  scheduled_date TEXT NOT NULL,        -- YYYY-MM-DD
  window TEXT NOT NULL DEFAULT 'morning', -- morning, afternoon
  address_json TEXT NOT NULL,
  phone TEXT,
  packages INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  fee_usd REAL NOT NULL DEFAULT 0,     -- the catalog's pickup item at scheduling time
  status TEXT NOT NULL DEFAULT 'scheduled', -- scheduled, on_the_way, picked_up, missed, cancelled
  driver TEXT,
  on_the_way_at TEXT,
  texted_at TEXT,
  picked_up_at TEXT,
  by_name TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS pickups_day ON pickups(scheduled_date, window);
CREATE INDEX IF NOT EXISTS pickups_account ON pickups(account_id, scheduled_date);

-- Intake photos (to-do T17): the item before packing. Bytes live in the ORDERS KV namespace under photo:<id>.
CREATE TABLE IF NOT EXISTS shipment_photos (
  id TEXT PRIMARY KEY,                 -- 32 random hex characters, also the KV key
  shipment_id TEXT NOT NULL,
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  caption TEXT,
  by_name TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS shipment_photos_shipment ON shipment_photos(shipment_id, at);

-- Customer accounts online (to-do T20): saved addresses. Login tokens live in KV, sessions in a signed cookie.
CREATE TABLE IF NOT EXISTS customer_addresses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  label TEXT NOT NULL,
  address_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS customer_addresses_customer ON customer_addresses(customer_id);

-- Recently tracked (Peter, Nov 14 2026): what a signed-in customer looked up on /track, newest first.
-- One row per customer and code or tracking number; tracking it again moves it to the top.
CREATE TABLE IF NOT EXISTS customer_tracked (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  query TEXT NOT NULL,                 -- the pickup code or tracking number as typed, upper case
  carrier TEXT,                        -- USPS, UPS, FedEx, DHL when known
  label TEXT,                          -- what the list shows: "USPS Ground Advantage to Dallas, TX"
  tracked_at TEXT NOT NULL,
  UNIQUE (customer_id, query)
);
CREATE INDEX IF NOT EXISTS customer_tracked_customer ON customer_tracked(customer_id, tracked_at);

-- Marketing consent (Peter, Nov 14 2026): every yes or no a customer gives to marketing email or texts,
-- with the exact wording they saw, where, and when. Kept as proof (texts need express written consent
-- under the TCPA). Never inferred: customers.consent_email and consent_sms mean receipts and tracking
-- messages, not marketing. A customer's current choice is their newest row per channel.
CREATE TABLE IF NOT EXISTS marketing_consents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  channel TEXT NOT NULL,               -- email | sms
  granted INTEGER NOT NULL,            -- 1 yes, 0 no or withdrawn
  contact TEXT,                        -- the email address or phone number it applies to
  wording TEXT NOT NULL,               -- the exact sentence next to the box
  source TEXT NOT NULL,                -- where: ship_page, account_page, counter, stop_reply
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS marketing_consents_customer ON marketing_consents(customer_id, channel, at);

-- Customer passwords (Peter, Nov 14 2026): PBKDF2-SHA256, salted, never the password itself (lib/password.ts).
-- A password is only ever set after the email was confirmed by a link, or by a customer already signed in.
-- email_verified_at: when the customer last proved the email is theirs (a link opened, or confirmed sign-up).
CREATE TABLE IF NOT EXISTS customer_logins (
  customer_id TEXT PRIMARY KEY REFERENCES customers(id),
  pw_hash TEXT,
  pw_salt TEXT,
  pw_iter INTEGER,
  email_verified_at TEXT,
  updated_at TEXT NOT NULL
);

-- Merchant returns portal (to-do T22): a public link per business account; its customers make prepaid return labels billed to the account.
CREATE TABLE IF NOT EXISTS return_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  token TEXT NOT NULL UNIQUE,          -- 24 hex characters, in the URL /return/<token>
  return_to_json TEXT NOT NULL,        -- where the packages go: the merchant, or the store
  service TEXT,                        -- a service name to force, or NULL for cheapest
  max_weight_lb REAL NOT NULL DEFAULT 10,
  note TEXT,                           -- shown to the customer and put in the email
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS return_links_account ON return_links(account_id);

-- Pirate Ship benchmark log (to-do T26): one row per quote where the benchmark applied, for the weekly share at or under it.
CREATE TABLE IF NOT EXISTS benchmark_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  source TEXT NOT NULL,                -- online, counter, batch, api
  zone INTEGER NOT NULL,
  weight_lb REAL NOT NULL,
  store_price REAL,                    -- the store's cheapest USPS ground price, NULL when USPS gave no rate
  benchmark REAL NOT NULL,             -- Pirate Ship's estimate
  at_or_under INTEGER NOT NULL         -- 1 when store_price <= benchmark
);
CREATE INDEX IF NOT EXISTS benchmark_log_at ON benchmark_log(at);

-- Fulfillment at the store (to-do T29): a business account's stock on the shelf, its orders, and the fees.
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  weight_lb REAL NOT NULL DEFAULT 1,
  length_in REAL NOT NULL DEFAULT 6,
  width_in REAL NOT NULL DEFAULT 4,
  height_in REAL NOT NULL DEFAULT 2,
  value_usd REAL NOT NULL DEFAULT 0,
  on_hand INTEGER NOT NULL DEFAULT 0,
  bin TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (account_id, sku)
);
CREATE TABLE IF NOT EXISTS stock_moves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  account_id INTEGER NOT NULL,
  at TEXT NOT NULL,
  qty INTEGER NOT NULL,                -- positive in, negative out
  kind TEXT NOT NULL,                  -- received, picked, adjusted
  ref TEXT,                            -- the order code or the receiving note
  by_name TEXT NOT NULL,
  note TEXT
);
CREATE INDEX IF NOT EXISTS stock_moves_product ON stock_moves(product_id, at);
CREATE TABLE IF NOT EXISTS fulfillment_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,           -- FO-XXXXXX
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  source TEXT NOT NULL,                -- manual, api, shopify, csv
  reference TEXT,
  to_json TEXT NOT NULL,
  lines_json TEXT NOT NULL,            -- [{ sku, qty }]
  status TEXT NOT NULL DEFAULT 'open', -- open, shipped, cancelled
  shipment_id TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  shipped_at TEXT,
  by_name TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS fulfillment_orders_account ON fulfillment_orders(account_id, status, created_at);
CREATE TABLE IF NOT EXISTS fulfillment_fees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  at TEXT NOT NULL,
  kind TEXT NOT NULL,                  -- pick_pack, receiving, storage
  qty REAL NOT NULL,
  unit_usd REAL NOT NULL,
  total REAL NOT NULL,
  ref TEXT,                            -- the order code, the SKU, or the storage month
  by_name TEXT NOT NULL,
  statement_id INTEGER REFERENCES account_statements(id)
);
CREATE INDEX IF NOT EXISTS fulfillment_fees_account ON fulfillment_fees(account_id, statement_id);

-- Site switches the owners flip at /counter/settings (Peter, Nov 14 2026). One row per switch.
-- online_labels: 'on' = customers pay for labels online; 'off' (the default when no row) = the Ship page
-- still quotes, but the order is reserved and paid at the counter.
CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);

-- Saved designs (Peter, Nov 15 2026): a signed-in customer's designs, kept on their account to edit or reorder.
-- One list for every printed product: product is 'card' for business cards now; 't-shirt', 'banner', 'yard-sign'
-- and 'promo' join it when those are ordered online (TODO P7). Saved when the customer presses "Save to my account"
-- and every time they order. last_* hold the quantity and options picked the last time it was ordered, so Reorder
-- can fill them in; prices are always worked out again at today's prices. design_json holds the design (pictures
-- inside it as data URLs, at most 1.5 MB).
CREATE TABLE IF NOT EXISTS saved_designs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  product TEXT NOT NULL DEFAULT 'card',
  name TEXT NOT NULL,
  design_json TEXT NOT NULL,
  last_quantity INTEGER,
  last_options_json TEXT,
  last_order_id TEXT,
  last_ordered_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS saved_designs_customer ON saved_designs(customer_id, product);

-- Physical mailboxes on the website (Peter, Nov 15 2026). The counter's LibreOffice register (physical-mailbox/)
-- stays the full record (IDs, PS Form 1583, payments); these two tables are what the website needs.
-- A reservation made online (size and term), finished at the counter with two IDs and the 1583.
CREATE TABLE IF NOT EXISTS mailbox_reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,            -- MR-XXXXX, for the counter
  customer_id TEXT NOT NULL REFERENCES customers(id),
  size TEXT NOT NULL,                   -- small, medium, large (src/data/mailboxes.json)
  term INTEGER NOT NULL,                -- 6 or 12 months
  status TEXT NOT NULL DEFAULT 'waiting', -- waiting, done (a box was assigned), cancelled
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mailbox_reservations_customer ON mailbox_reservations(customer_id);
-- A box assigned to a website account, so the holder sees it on their account and gets renewal reminders.
-- reminders: JSON list of reminders sent, as "paid-through-date:stage", so none goes out twice.
CREATE TABLE IF NOT EXISTS mailboxes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  box_no INTEGER NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  size TEXT NOT NULL,
  term INTEGER NOT NULL,
  start_date TEXT NOT NULL,             -- YYYY-MM-DD
  paid_through TEXT NOT NULL,           -- YYYY-MM-DD
  status TEXT NOT NULL DEFAULT 'active', -- active, closed
  reminders TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS mailboxes_customer ON mailboxes(customer_id);
CREATE INDEX IF NOT EXISTS mailboxes_box ON mailboxes(box_no, status);

-- A holder renewing their own box online (Peter, Nov 17 2026): one row per Stripe checkout. The box is
-- extended once, when the row goes from pending to paid (the Stripe webhook, or /api/mock-paid in demo mode).
CREATE TABLE IF NOT EXISTS mailbox_renewals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,            -- MRN-XXXXX, Stripe's client_reference_id
  mailbox_id INTEGER NOT NULL,
  customer_id TEXT NOT NULL,
  term INTEGER NOT NULL,                -- 6 or 12 months
  amount REAL NOT NULL,                 -- dollars charged
  status TEXT NOT NULL DEFAULT 'pending', -- pending, paid
  stripe_session_id TEXT,
  paid_through TEXT,                    -- the box's new paid-through date, once paid
  created_at TEXT NOT NULL,
  paid_at TEXT
);
CREATE INDEX IF NOT EXISTS mailbox_renewals_box ON mailbox_renewals(mailbox_id);
-- A mailbox paid for online when it was reserved (Dec 7 2026): MRP-XXXXX is Stripe's client_reference_id.
-- amount: the rent (revenue); tax: sales tax on it; deposit: the refundable key deposit (held, not revenue).
-- status: pending (sent to Stripe), paid, applied (staff assigned the box, box_no). Also made on first use by store.ts.
CREATE TABLE IF NOT EXISTS mailbox_reservation_payments (code TEXT PRIMARY KEY, reservation_code TEXT NOT NULL, customer_id TEXT NOT NULL, size TEXT NOT NULL, term INTEGER NOT NULL, amount REAL NOT NULL, tax REAL NOT NULL DEFAULT 0, deposit REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending', stripe_session_id TEXT, payment_ref TEXT, created_at TEXT NOT NULL, paid_at TEXT, box_no INTEGER);
CREATE INDEX IF NOT EXISTS mailbox_reservation_payments_res ON mailbox_reservation_payments(reservation_code);
-- Refundable key deposits (Dec 7 2026): a ledger, kept apart from sales. kind: collect, refund, apply (used toward a
-- key or lock fee). Held = collect - refund - apply. Also made on first use by store.ts.
CREATE TABLE IF NOT EXISTS mailbox_deposit_tx (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id TEXT NOT NULL, mailbox_id INTEGER, box_no INTEGER, kind TEXT NOT NULL, amount REAL NOT NULL, method TEXT, ref TEXT, note TEXT, by_name TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS mailbox_deposit_tx_box ON mailbox_deposit_tx(mailbox_id);
CREATE INDEX IF NOT EXISTS mailbox_deposit_tx_customer ON mailbox_deposit_tx(customer_id);

-- Mailbox holders' documents (Peter, Nov 16 2026): photo IDs and the PS Form 1583, uploaded by staff on
-- /counter/mailboxes or /counter/customers. This row is the label; the file itself is encrypted (AES-GCM, key
-- DOCS_KEY) and kept in the ORDERS KV namespace under mbdoc:<id>. Any staff PIN can upload and list; only a
-- manager or owner can open or delete, and every open is in the audit log.
CREATE TABLE IF NOT EXISTS mailbox_documents (
  id TEXT PRIMARY KEY,                  -- 32 random hex characters
  customer_id TEXT NOT NULL,
  kind TEXT NOT NULL,                   -- photo_id, second_id, form_1583, other
  name TEXT NOT NULL,                   -- the file's name as uploaded
  content_type TEXT NOT NULL,           -- image/jpeg, image/png, image/webp, application/pdf
  bytes INTEGER NOT NULL,
  note TEXT,
  by_name TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mailbox_documents_customer ON mailbox_documents(customer_id, at);

-- When an ID on file expires (Peter, Nov 18 2026). Kept beside mailbox_documents so that table doesn't change.
-- reminded holds the reminder keys already sent ("30", "expired").
CREATE TABLE IF NOT EXISTS mailbox_doc_dates (
  doc_id TEXT PRIMARY KEY,
  expires_on TEXT NOT NULL,             -- YYYY-MM-DD
  reminded TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

-- The names allowed to get mail at a box (Peter, Nov 18 2026): the holder plus everyone on their PS Form 1583
-- (family, a business). Mail check matches these, so staff know whether a name on the mail belongs in the box.
CREATE TABLE IF NOT EXISTS mailbox_names (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mailbox_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'person',  -- person, business
  added_by TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mailbox_names_box ON mailbox_names(mailbox_id);

-- Virtual mailboxes (Peter, Nov 19 2026): customers whose mail service runs on Anytime Mailbox. Kept here so Mail
-- check finds them and staff know their mail goes to Anytime Mailbox for scanning, not into a wall box. Their number
-- is Anytime Mailbox's and never the same as a wall box number. customer_id links a website account (optional).
CREATE TABLE IF NOT EXISTS virtual_mailboxes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vno TEXT NOT NULL,                    -- their Anytime Mailbox number
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  names TEXT NOT NULL DEFAULT '[]',     -- other names allowed (family, a business), JSON list
  customer_id TEXT,
  status TEXT NOT NULL DEFAULT 'active', -- active, closed
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS virtual_mailboxes_vno ON virtual_mailboxes(vno);
-- Which virtual mailbox service each one is with (Peter, Nov 19 2026: one tab per service). No row = anytime.
CREATE TABLE IF NOT EXISTS virtual_mailbox_providers (
  virtual_id INTEGER PRIMARY KEY,
  provider TEXT NOT NULL               -- an id from src/data/virtual.json
);

-- The key deposit for each box (Peter, Nov 18 2026): paid or not, when, and who marked it. No row means unpaid.
CREATE TABLE IF NOT EXISTS mailbox_keys (
  mailbox_id INTEGER PRIMARY KEY,
  deposit TEXT NOT NULL DEFAULT 'unpaid', -- paid, unpaid
  changed_at TEXT NOT NULL,
  changed_by TEXT NOT NULL
);

-- The mail log (Peter, Nov 16 2026): every letter and package staff put in a box, until it's picked up.
-- The pieces still in the box count against the size's capacity (src/data/mailboxes.json).
CREATE TABLE IF NOT EXISTS mailbox_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mailbox_id INTEGER NOT NULL,
  customer_id TEXT NOT NULL,
  box_no INTEGER NOT NULL,
  kind TEXT NOT NULL,                   -- letter, package
  note TEXT,                            -- e.g. "Amazon", "certified letter"
  status TEXT NOT NULL DEFAULT 'in',    -- in, picked_up, forwarded, returned
  over INTEGER NOT NULL DEFAULT 0,      -- 1 when it arrived with the box already full (an overage was charged)
  by_name TEXT NOT NULL,
  arrived_at TEXT NOT NULL,
  out_at TEXT
);
CREATE INDEX IF NOT EXISTS mailbox_items_box ON mailbox_items(mailbox_id, status);

-- A photo of a piece when it came in (Peter, Nov 16 2026): the package label, or a certified letter. The row is
-- the label; the JPEG is in the ORDERS KV namespace under mbphoto:<id> and deletes itself after 90 days.
CREATE TABLE IF NOT EXISTS mailbox_photos (
  id TEXT PRIMARY KEY,                  -- 32 random hex characters
  item_id INTEGER NOT NULL,
  mailbox_id INTEGER NOT NULL,
  customer_id TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  by_name TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mailbox_photos_item ON mailbox_photos(item_id);
CREATE INDEX IF NOT EXISTS mailbox_photos_box ON mailbox_photos(mailbox_id);

-- A holder's settings: card on file (Stripe; only the brand, last 4 and expiry are kept here), automatic renewal,
-- and how they want to hear about new mail. One row per customer.
CREATE TABLE IF NOT EXISTS mailbox_settings (
  customer_id TEXT PRIMARY KEY,
  stripe_customer_id TEXT,
  payment_method_id TEXT,
  card_brand TEXT,
  card_last4 TEXT,
  card_exp TEXT,                        -- MM/YY
  card_added_by TEXT,                   -- "customer" or the staff member's name
  card_added_at TEXT,
  autorenew INTEGER NOT NULL DEFAULT 0,
  notify_sms INTEGER NOT NULL DEFAULT 1,
  notify_email INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

-- Money a holder owes or paid besides online renewals: overage fees (one row per extra piece) and automatic
-- renewals. Unbilled rows are charged together to the card on file, or marked paid at the counter.
CREATE TABLE IF NOT EXISTS mailbox_charges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id TEXT NOT NULL,
  mailbox_id INTEGER NOT NULL,
  kind TEXT NOT NULL,                   -- overage (letters over capacity), package (more than 2 at a time), storage (package kept past its free days), renewal
  amount REAL NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unbilled', -- unbilled, paid, failed, paid_counter, waived
  payment_ref TEXT,                     -- Stripe PaymentIntent id, or who took it at the counter
  created_at TEXT NOT NULL,
  paid_at TEXT
);
CREATE INDEX IF NOT EXISTS mailbox_charges_customer ON mailbox_charges(customer_id, status);

-- A holder asking the store to forward their mail (from their dashboard); staff mark it done.
CREATE TABLE IF NOT EXISTS mailbox_forwards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id TEXT NOT NULL,
  mailbox_id INTEGER NOT NULL,
  address TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open',  -- open, done, cancelled
  created_at TEXT NOT NULL,
  done_at TEXT,
  done_by TEXT
);

-- Who may pick up packages for a box (Peter, Nov 25 2026): people the holder allows to collect packages (a spouse, an
-- assistant), for wall boxes (box_kind 'wall', box_id = mailboxes.id) and virtual mailboxes ('virtual', box_id =
-- virtual_mailboxes.id). Separate from mailbox_names, which are the names mail may be addressed to (the 1583).
-- Staff check their photo ID at pickup; a copy can go in the holder's Documents as "Pickup person's ID".
CREATE TABLE IF NOT EXISTS mailbox_pickups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  box_kind TEXT NOT NULL,          -- wall, virtual
  box_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  relation TEXT,                   -- e.g. spouse, assistant (optional)
  added_by TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mailbox_pickups_box ON mailbox_pickups(box_kind, box_id);

-- ---- SEO and local listings (v1.94.0) ----------------------------------------------------------
-- Redirects staff add at /counter/seo when a page moves. Checked by src/middleware.ts only when a
-- request would otherwise 404, so they cost nothing on normal pages.
CREATE TABLE IF NOT EXISTS seo_redirects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_path TEXT NOT NULL UNIQUE,      -- /old-page (no domain, no query)
  to_path TEXT NOT NULL,               -- /new-page or https://...
  status INTEGER NOT NULL DEFAULT 301, -- 301 permanent or 302 temporary
  note TEXT,
  hits INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  by_name TEXT NOT NULL
);

-- Holiday hours and one-off closures, live on the site without a rebuild (the open-now badge reads
-- /api/hours). Dates are YYYY-MM-DD in the store's time zone.
CREATE TABLE IF NOT EXISTS special_hours (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL UNIQUE,
  closed INTEGER NOT NULL DEFAULT 0,
  opens TEXT,                          -- HH:MM, 24-hour; null when closed
  closes TEXT,
  label TEXT,                          -- "Christmas Day", "Closed for weather"
  created_at TEXT NOT NULL,
  by_name TEXT NOT NULL
);

-- Manual AI search visibility checks: someone asks ChatGPT, Claude, Gemini, Perplexity or Copilot a
-- question and writes down what came back. Typed in by hand; nothing scrapes the AI platforms.
CREATE TABLE IF NOT EXISTS ai_visibility_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tested_on TEXT NOT NULL,             -- YYYY-MM-DD
  platform TEXT NOT NULL,
  query TEXT NOT NULL,
  mentioned INTEGER NOT NULL DEFAULT 0,
  position TEXT,                       -- "first", "listed", "not listed"
  competitors TEXT,
  sources TEXT,                        -- URLs the answer cited
  notes TEXT,
  created_at TEXT NOT NULL,
  by_name TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_visibility_by_date ON ai_visibility_log(tested_on, platform);

-- What was last sent to IndexNow, per URL, so the next submission sends only new, changed or removed pages.
CREATE TABLE IF NOT EXISTS indexnow_log (
  url TEXT PRIMARY KEY,
  lastmod TEXT,
  submitted_at TEXT NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0
);

-- The owners' markup per printed product (Peter, Nov 29 2026), set on Counter → Margins: a true margin percent or a
-- flat dollar amount on top of Gelato's cost. A product with no row uses its default (src/data/printProducts.json,
-- markup_rule: 50% everyday, 40% premium). Prices are worked out in src/lib/printPricing.ts.
CREATE TABLE IF NOT EXISTS print_markups (
  product_id TEXT PRIMARY KEY,         -- id in printProducts.json, e.g. gildan-18500
  mode TEXT NOT NULL,                  -- margin | flat
  value REAL NOT NULL,                 -- percent for margin, dollars for flat
  updated_at TEXT NOT NULL,
  by_name TEXT NOT NULL
);

-- Online faxes (Dec 3 2026): a signed-in customer uploads a document, the card is authorized (held, not
-- charged), Faxage sends it, and the hold is captured only when Faxage reports success. A failed fax
-- releases the hold. The document itself sits in KV (faxdoc:<id>) until the fax is final, then is deleted.
CREATE TABLE IF NOT EXISTS faxes (
  id TEXT PRIMARY KEY,                 -- FX-XXXXXX
  customer_id TEXT NOT NULL,
  email TEXT NOT NULL,
  to_number TEXT NOT NULL,             -- ten digits, US and Canada
  to_name TEXT NOT NULL,
  file_name TEXT NOT NULL,
  pages INTEGER NOT NULL,              -- pages the hold was priced on
  held_usd REAL NOT NULL,              -- the amount authorized on the card
  status TEXT NOT NULL,                -- awaiting_payment, sending, sent, failed, cancelled
  stripe_session_id TEXT,
  payment_intent_id TEXT,
  faxage_job_id TEXT,
  pages_sent INTEGER,                  -- what Faxage reported
  charged_usd REAL,                    -- what was captured; null until success
  result TEXT,                         -- Faxage's long status, or why it failed
  payment_error TEXT,                  -- a capture or release that did not go through; staff retry from /counter/faxes
  created_at TEXT NOT NULL,
  authorized_at TEXT,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS faxes_customer ON faxes(customer_id, created_at);
CREATE INDEX IF NOT EXISTS faxes_status ON faxes(status, created_at);

-- Every text and email the site sends (Dec 7 2026, Peter: "keep a log for each customer for whatever activity is
-- being done"). One row per message: to whom, what it said, sent or failed, and the staff member when a person
-- sent it. Sign-in codes and links are blanked out before they are stored. direction 'in' is for texts customers
-- send back (two-way texting, later). The customer's activity on Counter -> Customers reads it with their mail,
-- pickups, charges and the audit log.
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  channel TEXT NOT NULL,               -- sms | email
  direction TEXT NOT NULL DEFAULT 'out',
  to_addr TEXT NOT NULL,               -- +1XXXXXXXXXX, or the email in lower case
  customer_id TEXT,
  subject TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL,                -- sent | mock | failed
  by_name TEXT                         -- the staff member who sent it; empty when the site sent it by itself
);
CREATE INDEX IF NOT EXISTS messages_to ON messages(to_addr, at);
CREATE INDEX IF NOT EXISTS messages_customer ON messages(customer_id, at);

-- Phone sign-in codes (Dec 16 2026). Kept here, not in KV: KV can take up to a minute to show a new key, so a code
-- typed straight away read as "expired". One row per phone: the hashed code (or the Twilio Verify marker) and the
-- wrong tries, as JSON; expires_at is a Unix time. Rows go when used, burned or past expiry. Also made on first use.
CREATE TABLE IF NOT EXISTS phone_codes (phone TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at INTEGER NOT NULL);

-- The marketing warehouse (Dec 19 2026), /counter/marketing. Row 'main' is the whole floor (sections, posts, orders, log)
-- as JSON with a version number, so two saves can't overwrite each other. Row 'key' holds the hash of the store
-- computer's connection key. The graphics are in the ORDERS KV namespace (marketing:image:<name>). Also made on first use.
CREATE TABLE IF NOT EXISTS marketing_floor (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 0,
  key_hash TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);

-- Wrong staff PINs (Dec 19 2026): counts per hashed internet address, so a PIN can't be guessed by trying them all
-- (src/lib/pinGuard.ts). expires_at is a Unix time; old rows go by themselves. Also made on first use.
CREATE TABLE IF NOT EXISTS pin_fails (key TEXT PRIMARY KEY, n INTEGER NOT NULL, expires_at INTEGER NOT NULL);
