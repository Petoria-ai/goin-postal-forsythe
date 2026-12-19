// PeterShip's own records: shipments, tracking events, the print queue and drop-offs, in Cloudflare D1.
// Orders still live in KV (that is what the customer pages read); every bought label is also written
// here, which is what tracking, the printer agent, drop-offs and the reports in agenda item 36 read.
// Without a D1 binding (plain `npm run dev`) everything falls back to memory so the pages still work.
import type { Label, TrackingEvent } from './types';
import type { Order } from '../lib/orders';

export interface ShipmentRow {
  id: string;
  customer_id?: string | null;
  carrier: string;
  service: string;
  rate_id: string;
  provider: string;
  origin_json: string;
  destination_json: string;
  parcel_json: string;
  billable_weight_lb: number | null;
  cost: number;
  price: number;
  tax: number;
  paid_via: string | null;
  tracking_number: string | null;
  label_id: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface PrintJob {
  id: number;
  shipment_id: string | null;
  kind: 'label_zpl' | 'label_pdf' | 'receipt' | 'receipt_escpos' | 'card_sheet';
  payload: string;
  printer: string;
  queued_at: string;
  printed_at: string | null;
}

export interface Dropoff {
  id: number;
  barcode: string;
  carrier: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  accepted_by: string | null;
  accepted_at: string;
  handed_to_carrier_at: string | null;
  notes: string | null;
}

export interface ReturnRequest {
  id: number;
  code: string;
  created_at: string;
  customer_name: string;
  phone: string | null;
  email: string | null;
  carrier: string | null;
  label: 'printed' | 'print' | 'qr';
  box: number;
  tracking: string | null;
  notes: string | null;
  status: 'open' | 'served';
  served_at: string | null;
  dropoff_id: number | null;
}


export interface ProductRow { id: number; account_id: number; sku: string; name: string; weight_lb: number; length_in: number; width_in: number; height_in: number; value_usd: number; on_hand: number; bin: string | null; active: number; created_at: string; updated_at: string }
export interface StockMove { id: number; product_id: number; account_id: number; at: string; qty: number; kind: 'received' | 'picked' | 'adjusted'; ref: string | null; by_name: string; note: string | null }
export interface FulfillmentOrder { id: number; code: string; account_id: number; source: string; reference: string | null; to_json: string; lines_json: string; status: 'open' | 'shipped' | 'cancelled'; shipment_id: string | null; notes: string | null; created_at: string; shipped_at: string | null; by_name: string }
export interface FeeRow { id: number; account_id: number; at: string; kind: 'pick_pack' | 'receiving' | 'storage'; qty: number; unit_usd: number; total: number; ref: string | null; by_name: string; statement_id: number | null }
export interface ReturnLink { id: number; account_id: number; token: string; return_to_json: string; service: string | null; max_weight_lb: number; note: string | null; active: number; created_at: string }
export interface CustomerAddress { id: number; customer_id: string; label: string; address_json: string; created_at: string }
export interface PhotoRow { id: string; shipment_id: string; content_type: string; bytes: number; caption: string | null; by_name: string; at: string }
export interface PickupRow {
  id: number; code: string; account_id: number; account_name: string; created_at: string; scheduled_date: string; window: 'morning' | 'afternoon';
  address_json: string; phone: string | null; packages: number; notes: string | null; fee_usd: number;
  status: 'scheduled' | 'on_the_way' | 'picked_up' | 'missed' | 'cancelled'; driver: string | null; on_the_way_at: string | null; texted_at: string | null; picked_up_at: string | null; by_name: string;
}
export interface ClaimRow {
  id: number; code: string; shipment_id: string; created_at: string; updated_at: string;
  kind: 'lost' | 'damaged' | 'missing_contents'; carrier: string; tracking_number: string | null;
  declared_usd: number; postage_usd: number; claimed_usd: number; insured: number;
  customer_name: string | null; customer_email: string | null; customer_phone: string | null;
  status: 'open' | 'filed' | 'approved' | 'denied' | 'refunded' | 'closed';
  carrier_claim_number: string | null; filed_at: string | null; decided_at: string | null; carrier_paid_usd: number | null;
  customer_refund_usd: number | null; refund_via: string | null; refunded_at: string | null; customer_notified_at: string | null; closed_at: string | null;
  notes: string | null; by_name: string;
}
/** Days after filing with the carrier before an unanswered claim is flagged. USPS and UPS usually answer inside this. */
export const REMIND_DAYS = 30;
export interface QrScan { id: number; at: string; by_name: string; kind: string; carrier: string | null; host: string | null; outcome: string; note: string | null }

/** Guess the carrier from a barcode or tracking number. Good enough for drop-offs; the carrier confirms on scan. */
export function carrierFromBarcode(code: string): string | null {
  const c = code.replace(/\s+/g, '').toUpperCase();
  if (/^1Z[0-9A-Z]{16}$/.test(c)) return 'UPS';
  if (/^(9[2-5]\d{20,24}|420\d{27,31}|[A-Z]{2}\d{9}US)$/.test(c)) return 'USPS';
  if (/^(\d{12}|\d{15}|\d{20}|96\d{20})$/.test(c)) return 'FedEx';
  if (/^(\d{10}|JD\d{18}|JJD\d{16,18})$/.test(c)) return 'DHL';
  return null;
}

const now = () => new Date().toISOString();

// ---- memory fallback -------------------------------------------------------------------------
const mem = {
  contacts: new Map<string, Contacts>(),
  notified: new Set<string>(),
  shipments: new Map<string, ShipmentRow>(),
  events: new Map<string, (TrackingEvent & { id: number })[]>(),
  jobs: [] as PrintJob[],
  dropoffs: [] as Dropoff[],
  qrScans: [] as QrScan[],
  returns: [] as ReturnRequest[],
  claims: [] as ClaimRow[],
  pickups: [] as PickupRow[],
  photos: [] as PhotoRow[],
  customerAddresses: [] as CustomerAddress[],
  tracked: [] as TrackedRow[],
  consents: [] as ConsentRow[],
  logins: new Map<string, LoginRow>(),
  returnLinks: [] as ReturnLink[],
  products: [] as ProductRow[],
  stockMoves: [] as StockMove[],
  fulfillmentOrders: [] as FulfillmentOrder[],
  fees: [] as FeeRow[],
  benchmarks: [] as { id: number; at: string; source: string; zone: number; weight_lb: number; store_price: number | null; benchmark: number; at_or_under: number }[],
  quotes: new Map<string, QuoteRow>(),
  customers: new Map<string, CustomerRow>(),
  rules: [] as { id: number; scope: string; match: string | null; percent: number | null; flat: number | null; price: number | null; active: number; updated_at: string }[],
  addons: [] as RawAddonRow[],
  orderAddons: [] as { order_id: string; code: string; name: string; qty: number; unit_price: number; total: number; created_at: string }[],
  staff: [] as StaffRow[],
  audit: [] as AuditRow[],
  invoices: [] as InvoiceRow[],
  invoiceLines: [] as InvoiceLineRow[],
  closes: [] as DayCloseRow[],
  accounts: [] as AccountRow[],
  statements: [] as StatementRow[],
  billing: new Map<string, { account_id: number; statement_id: number | null }>(),
  notes: [] as NoteRow[],
  printFailures: new Map<number, PrintFailure>(),
  heartbeats: new Map<string, AgentHeartbeat>(),
  apiKeys: [] as ApiKeyRow[],
  x402: [] as X402PaymentRow[],
  settings: new Map<string, SettingRow>(),
  faxes: [] as FaxRow[],
  messages: [] as MessageRow[],
  mbPrepays: [] as MailboxPrepay[],
  depositTx: [] as DepositTx[],
  phoneCodes: new Map<string, { data: string; expires_at: number }>(),
  savedDesigns: [] as SavedDesignRow[],
  mbReservations: [] as MailboxReservation[],
  mailboxes: [] as MailboxRow[],
  mbRenewals: [] as MailboxRenewal[],
  mbDocs: [] as MailboxDocRow[],
  mbItems: [] as MailboxItem[],
  mbSettings: new Map<string, MailboxSettings>(),
  mbCharges: [] as MailboxCharge[],
  mbForwards: [] as MailboxForward[],
  mbPhotos: [] as MailboxPhoto[],
  mbDocDates: new Map<string, MailboxDocDate>(),
  mbNames: [] as MailboxName[],
  mbPickups: [] as MailboxPickup[],
  mbKeys: new Map<number, MailboxKey>(),
  virtual: [] as VirtualMailbox[],
  virtualProviders: new Map<number, string>(),
  seoRedirects: [] as SeoRedirectRow[],
  specialHours: [] as SpecialHoursRow[],
  printMarkups: [] as PrintMarkupRow[],
  aiLog: [] as AiVisibilityRow[],
  indexnow: new Map<string, IndexNowRow>(),
  marketing: new Map<string, MarketingRow>(),
  pinFails: new Map<string, { n: number; expires_at: number }>(),
  seq: 1,
};

// ---- Export (T10) --------------------------------------------------------------------------------
/** Every table in the schema, in schema order. The allow-list for the export; nothing else can be named. */
export const EXPORT_TABLES = ['customers', 'shipments', 'tracking_events', 'dropoffs', 'qr_scans', 'retail_rules', 'staff', 'print_queue', 'shipment_contacts', 'notifications', 'quotes', 'addons', 'order_addons', 'audit_log', 'invoices', 'invoice_lines', 'day_closes', 'accounts', 'account_statements', 'shipment_billing', 'notes', 'print_failures', 'api_keys', 'x402_payments', 'return_requests', 'claims', 'pickups', 'shipment_photos', 'customer_addresses', 'customer_tracked', 'marketing_consents', 'customer_logins', 'return_links', 'benchmark_log', 'products', 'stock_moves', 'fulfillment_orders', 'fulfillment_fees', 'site_settings', 'saved_designs', 'mailbox_reservations', 'mailboxes', 'mailbox_renewals', 'mailbox_documents', 'mailbox_items', 'mailbox_settings', 'mailbox_charges', 'mailbox_forwards', 'mailbox_photos', 'mailbox_doc_dates', 'mailbox_names', 'mailbox_keys', 'virtual_mailboxes', 'virtual_mailbox_providers', 'mailbox_pickups', 'seo_redirects', 'special_hours', 'ai_visibility_log', 'indexnow_log', 'print_markups', 'faxes', 'messages', 'mailbox_reservation_payments', 'mailbox_deposit_tx', 'phone_codes', 'marketing_floor', 'pin_fails'] as const;
export type ExportTable = typeof EXPORT_TABLES[number];
const memTable = (name: ExportTable): unknown[] => {
  switch (name) {
    case 'customers': return [...mem.customers.values()];
    case 'shipments': return [...mem.shipments.values()];
    case 'tracking_events': return [...mem.events.entries()].flatMap(([shipment_id, evs]) => (evs as any[]).map((e) => ({ shipment_id, ...e })));
    case 'dropoffs': return [...mem.dropoffs.values()];
    case 'qr_scans': return mem.qrScans;
    case 'retail_rules': return mem.rules ? [mem.rules] : [];
    case 'staff': return mem.staff;
    case 'print_queue': return [...mem.jobs.values()];
    case 'shipment_contacts': return [...mem.contacts.entries()].map(([shipment_id, c]) => ({ shipment_id, ...(c as object) }));
    case 'quotes': return [...mem.quotes.values()];
    case 'addons': return mem.addons;
    case 'order_addons': return mem.orderAddons;
    case 'audit_log': return mem.audit;
    case 'invoices': return mem.invoices;
    case 'invoice_lines': return mem.invoiceLines;
    case 'day_closes': return mem.closes;
    case 'accounts': return mem.accounts;
    case 'account_statements': return mem.statements;
    case 'shipment_billing': return [...mem.billing.entries()].map(([shipment_id, b]) => ({ shipment_id, ...b }));
    case 'notes': return mem.notes;
    case 'print_failures': return [...mem.printFailures.values()];
    case 'api_keys': return mem.apiKeys;
    case 'x402_payments': return mem.x402;
    case 'return_requests': return mem.returns;
    case 'claims': return mem.claims;
    case 'pickups': return mem.pickups;
    case 'shipment_photos': return mem.photos;
    case 'customer_addresses': return mem.customerAddresses;
    case 'customer_tracked': return mem.tracked;
    case 'marketing_consents': return mem.consents;
    case 'customer_logins': return [...mem.logins.values()];
    case 'return_links': return mem.returnLinks;
    case 'benchmark_log': return mem.benchmarks;
    case 'products': return mem.products;
    case 'stock_moves': return mem.stockMoves;
    case 'fulfillment_orders': return mem.fulfillmentOrders;
    case 'fulfillment_fees': return mem.fees;
    case 'site_settings': return [...mem.settings.values()];
    case 'saved_designs': return mem.savedDesigns;
    case 'mailbox_reservations': return mem.mbReservations;
    case 'mailboxes': return mem.mailboxes;
    case 'mailbox_renewals': return mem.mbRenewals;
    case 'mailbox_documents': return mem.mbDocs;
    case 'mailbox_items': return mem.mbItems;
    case 'mailbox_settings': return [...mem.mbSettings.values()];
    case 'mailbox_charges': return mem.mbCharges;
    case 'mailbox_forwards': return mem.mbForwards;
    case 'mailbox_photos': return mem.mbPhotos;
    case 'mailbox_doc_dates': return [...mem.mbDocDates.values()];
    case 'mailbox_names': return mem.mbNames;
    case 'mailbox_pickups': return mem.mbPickups;
    case 'mailbox_keys': return [...mem.mbKeys.values()];
    case 'virtual_mailboxes': return mem.virtual;
    case 'virtual_mailbox_providers': return [...mem.virtualProviders].map(([virtual_id, provider]) => ({ virtual_id, provider }));
    case 'seo_redirects': return mem.seoRedirects;
    case 'special_hours': return mem.specialHours;
    case 'print_markups': return mem.printMarkups;
    case 'faxes': return mem.faxes;
    case 'messages': return mem.messages;
    case 'mailbox_reservation_payments': return mem.mbPrepays;
    case 'mailbox_deposit_tx': return mem.depositTx;
    case 'phone_codes': return [...mem.phoneCodes].map(([phone, r]) => ({ phone, ...r }));
    case 'marketing_floor': return [...mem.marketing.values()];
    case 'pin_fails': return [...mem.pinFails].map(([key, r]) => ({ key, ...r }));
    case 'ai_visibility_log': return mem.aiLog;
    case 'indexnow_log': return [...mem.indexnow.values()];
    default: return [];
  }
};
/** All rows of one table, oldest first. Secrets never leave: PIN hashes, key hashes and webhook secrets are blanked. */
export async function exportTable(env: Env, name: ExportTable): Promise<Record<string, unknown>[]> {
  if (!(EXPORT_TABLES as readonly string[]).includes(name)) throw new Error(`No such table: ${name}`);
  const rows = env.DB ? (await env.DB.prepare(`SELECT * FROM ${name}`).all<Record<string, unknown>>()).results : (memTable(name) as Record<string, unknown>[]).map((r) => ({ ...r }));
  for (const r of rows) for (const k of ['pin_hash', 'key_hash', 'webhook_secret', 'pw_hash', 'pw_salt']) if (k in r) r[k] = '';
  return rows;
}
/** Row counts for every table, for the export page. */
export async function exportCounts(env: Env): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of EXPORT_TABLES) {
    out[t] = env.DB ? ((await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>())?.n ?? 0) : memTable(t).length;
  }
  return out;
}

// ---- x402 payments --------------------------------------------------------------------------------
export interface X402PaymentRow { id: number; at: string; endpoint: string; amount_usd: number; payer: string | null; network: string | null; tx_hash: string | null; facilitator: string | null; status: string; note: string | null; shipment_id: string | null }
export async function addX402Payment(env: Env, p: { endpoint: string; amount_usd: number; payer: string | null; network: string | null; tx_hash: string | null; facilitator: string | null; status: string; shipment_id: string | null }): Promise<X402PaymentRow> {
  const row = { ...p, at: now(), note: null as string | null };
  if (env.DB) {
    const r = await env.DB.prepare('INSERT INTO x402_payments (at, endpoint, amount_usd, payer, network, tx_hash, facilitator, status, shipment_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) RETURNING id').bind(row.at, row.endpoint, row.amount_usd, row.payer, row.network, row.tx_hash, row.facilitator, row.status, row.shipment_id).first<{ id: number }>();
    return { id: r!.id, ...row };
  }
  const full = { id: mem.seq++, ...row }; mem.x402.push(full); return full;
}
export async function setX402PaymentShipment(env: Env, id: number, shipmentId: string) {
  if (env.DB) { await env.DB.prepare('UPDATE x402_payments SET shipment_id = ?2 WHERE id = ?1').bind(id, shipmentId).run(); return; }
  const p = mem.x402.find((x) => x.id === id); if (p) p.shipment_id = shipmentId;
}
export async function markX402Refund(env: Env, id: number, note: string) {
  if (env.DB) { await env.DB.prepare("UPDATE x402_payments SET status = 'refund_owed', note = ?2 WHERE id = ?1").bind(id, note).run(); return; }
  const p = mem.x402.find((x) => x.id === id); if (p) { p.status = 'refund_owed'; p.note = note; }
}
export async function markX402Refunded(env: Env, id: number) {
  if (env.DB) { await env.DB.prepare("UPDATE x402_payments SET status = 'refunded' WHERE id = ?1 AND status = 'refund_owed'").bind(id).run(); return; }
  const p = mem.x402.find((x) => x.id === id); if (p && p.status === 'refund_owed') p.status = 'refunded';
}
export async function findX402PaymentByTx(env: Env, tx: string): Promise<X402PaymentRow | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM x402_payments WHERE tx_hash = ?1 ORDER BY id DESC').bind(tx).first<X402PaymentRow>()) ?? null;
  return [...mem.x402].reverse().find((x) => x.tx_hash === tx) ?? null;
}
/** Calls, dollars and refunds owed between two dates (inclusive days), for the reports page. */
export async function x402Summary(env: Env, from: string, to: string): Promise<{ calls: number; usd: number; by_endpoint: { endpoint: string; calls: number; usd: number }[]; refunds_owed: X402PaymentRow[] }> {
  const a = `${from}T00:00:00.000Z`, b = `${to}T23:59:59.999Z`;
  const rows = env.DB ? (await env.DB.prepare('SELECT * FROM x402_payments WHERE at BETWEEN ?1 AND ?2 ORDER BY at').bind(a, b).all<X402PaymentRow>()).results : mem.x402.filter((x) => x.at >= a && x.at <= b);
  const by = new Map<string, { endpoint: string; calls: number; usd: number }>();
  for (const r of rows) { const e = by.get(r.endpoint) ?? { endpoint: r.endpoint, calls: 0, usd: 0 }; e.calls++; e.usd = Math.round((e.usd + r.amount_usd) * 1000) / 1000; by.set(r.endpoint, e); }
  const owed = env.DB ? (await env.DB.prepare("SELECT * FROM x402_payments WHERE status = 'refund_owed' ORDER BY at").all<X402PaymentRow>()).results : mem.x402.filter((x) => x.status === 'refund_owed');
  return { calls: rows.length, usd: Math.round(rows.reduce((s, r) => s + r.amount_usd, 0) * 1000) / 1000, by_endpoint: [...by.values()], refunds_owed: owed };
}

// ---- API keys (public API) -----------------------------------------------------------------------
export interface ApiKeyRow { id: number; account_id: number; label: string; prefix: string; key_hash: string; webhook_url: string | null; webhook_secret: string | null; active: number; created_at: string; last_used_at: string | null }

export async function addApiKey(env: Env, k: { account_id: number; label: string; prefix: string; key_hash: string; webhook_url: string | null; webhook_secret: string | null }): Promise<ApiKeyRow> {
  const row = { ...k, active: 1, created_at: now(), last_used_at: null };
  if (env.DB) {
    const r = await env.DB.prepare('INSERT INTO api_keys (account_id, label, prefix, key_hash, webhook_url, webhook_secret, active, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7) RETURNING id').bind(row.account_id, row.label, row.prefix, row.key_hash, row.webhook_url, row.webhook_secret, row.created_at).first<{ id: number }>();
    return { id: r!.id, ...row };
  }
  const full = { id: mem.seq++, ...row };
  mem.apiKeys.push(full);
  return full;
}
export async function listApiKeys(env: Env, accountId: number): Promise<Omit<ApiKeyRow, 'key_hash' | 'webhook_secret'>[]> {
  const strip = ({ key_hash, webhook_secret, ...r }: ApiKeyRow) => r;
  if (env.DB) return (await env.DB.prepare('SELECT * FROM api_keys WHERE account_id = ?1 ORDER BY id DESC').bind(accountId).all<ApiKeyRow>()).results.map(strip);
  return mem.apiKeys.filter((k) => k.account_id === accountId).map(strip).reverse();
}
export async function findApiKeyByHash(env: Env, hash: string): Promise<ApiKeyRow | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM api_keys WHERE key_hash = ?1').bind(hash).first<ApiKeyRow>()) ?? null;
  return mem.apiKeys.find((k) => k.key_hash === hash) ?? null;
}
export async function touchApiKey(env: Env, id: number) {
  if (env.DB) { await env.DB.prepare('UPDATE api_keys SET last_used_at = ?2 WHERE id = ?1').bind(id, now()).run(); return; }
  const k = mem.apiKeys.find((x) => x.id === id); if (k) k.last_used_at = now();
}
export async function revokeApiKey(env: Env, accountId: number, id: number): Promise<boolean> {
  if (env.DB) { const r = await env.DB.prepare('UPDATE api_keys SET active = 0 WHERE id = ?1 AND account_id = ?2 AND active = 1').bind(id, accountId).run(); return (r.meta.changes ?? 0) > 0; }
  const k = mem.apiKeys.find((x) => x.id === id && x.account_id === accountId && x.active); if (!k) return false; k.active = 0; return true;
}
/** Keys with a webhook on the account a shipment is billed to. */
export async function listWebhookKeys(env: Env, shipmentId: string): Promise<ApiKeyRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT k.* FROM api_keys k JOIN shipment_billing b ON b.account_id = k.account_id WHERE b.shipment_id = ?1 AND k.active = 1 AND k.webhook_url IS NOT NULL').bind(shipmentId).all<ApiKeyRow>()).results;
  const b = mem.billing.get(shipmentId); if (!b) return [];
  return mem.apiKeys.filter((k) => k.account_id === b.account_id && k.active && k.webhook_url);
}
/** Shipments billed to an account, newest first, optionally only those created since an ISO time. */
export async function shipmentsForAccount(env: Env, accountId: number, since?: string): Promise<ShipmentRow[]> {
  if (env.DB) return (await env.DB.prepare(`SELECT s.* FROM shipments s JOIN shipment_billing b ON b.shipment_id = s.id WHERE b.account_id = ?1 ${since ? 'AND s.created_at >= ?2' : ''} ORDER BY s.created_at DESC LIMIT 500`).bind(...(since ? [accountId, since] : [accountId])).all<ShipmentRow>()).results;
  return [...mem.billing].filter(([, b]) => b.account_id === accountId).map(([id]) => mem.shipments.get(id)!).filter((s) => s && (!since || s.created_at >= since)).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

// ---- printer agent: failures and heartbeat -----------------------------------------------------
export interface PrintFailure { job_id: number; error: string | null; tries: number; at: string; kind?: string; shipment_id?: string | null; queued_at?: string }
export interface AgentHeartbeat { printer: string; at: string; version?: string; zebra?: string | null; receipt?: string | null; last_job_at?: string | null; last_error?: string | null; printed?: number; failed?: number }

export async function markPrintFailed(env: Env, jobId: number, error: string, tries: number) {
  if (env.DB) { await env.DB.prepare('INSERT OR REPLACE INTO print_failures (job_id, error, tries, at) VALUES (?1, ?2, ?3, ?4)').bind(jobId, error.slice(0, 300), tries, now()).run(); return; }
  mem.printFailures.set(jobId, { job_id: jobId, error: error.slice(0, 300), tries, at: now() });
}

export async function clearPrintFailure(env: Env, jobId: number): Promise<boolean> {
  if (env.DB) { const r = await env.DB.prepare('DELETE FROM print_failures WHERE job_id = ?1').bind(jobId).run(); return (r.meta.changes ?? 0) > 0; }
  return mem.printFailures.delete(jobId);
}

export async function listPrintFailures(env: Env): Promise<PrintFailure[]> {
  if (env.DB) return (await env.DB.prepare('SELECT f.*, q.kind, q.shipment_id, q.queued_at FROM print_failures f JOIN print_queue q ON q.id = f.job_id WHERE q.printed_at IS NULL ORDER BY f.at DESC LIMIT 50').all<PrintFailure>()).results;
  return [...mem.printFailures.values()].map((f) => { const j = mem.jobs.find((x) => x.id === f.job_id); return { ...f, kind: j?.kind, shipment_id: j?.shipment_id ?? null, queued_at: j?.queued_at }; }).filter((f) => f.kind);
}

/** The agent's last word, kept two minutes in KV so the queue page can say online or offline. */
export async function setHeartbeat(env: Env, h: AgentHeartbeat) {
  if (env.ORDERS) { await env.ORDERS.put(`printer:${h.printer}`, JSON.stringify(h), { expirationTtl: 120 }); return; }
  mem.heartbeats.set(h.printer, h);
}
export async function getHeartbeat(env: Env, printer = 'counter'): Promise<AgentHeartbeat | null> {
  if (env.ORDERS) { const raw = await env.ORDERS.get(`printer:${printer}`); return raw ? (JSON.parse(raw) as AgentHeartbeat) : null; }
  const h = mem.heartbeats.get(printer);
  return h && Date.now() - new Date(h.at).getTime() < 120_000 ? h : null;
}

// ---- notes --------------------------------------------------------------------------------------
export interface NoteRow { id: number; kind: 'customer' | 'order'; target: string; note: string; by_name: string; at: string }

export async function listNotes(env: Env, kind: NoteRow['kind'], target: string): Promise<NoteRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM notes WHERE kind = ?1 AND target = ?2 ORDER BY id DESC LIMIT 100').bind(kind, target).all<NoteRow>()).results;
  return mem.notes.filter((n) => n.kind === kind && n.target === target).sort((a, b) => b.id - a.id);
}

export async function addNote(env: Env, n: { kind: NoteRow['kind']; target: string; note: string; by_name: string }): Promise<NoteRow> {
  const row = { ...n, at: now() };
  if (env.DB) {
    const r = await env.DB.prepare('INSERT INTO notes (kind, target, note, by_name, at) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id').bind(row.kind, row.target, row.note, row.by_name, row.at).first<{ id: number }>();
    return { id: r!.id, ...row };
  }
  const full = { id: mem.seq++, ...row };
  mem.notes.push(full);
  return full;
}

// ---- business accounts -------------------------------------------------------------------------
export interface AccountRow { id: number; customer_id: string; business_name: string; discount_percent: number; notes: string | null; active: number; created_at: string }
export interface AccountListRow extends AccountRow { contact_name: string | null; email: string | null; phone: string | null; unbilled_total: number }
export interface StatementRow { id: number; account_id: number; period: string; issued_at: string; total: number; lines_json: string; stripe_invoice_id: string | null; stripe_invoice_url: string | null; paid_at: string | null }
export interface UnbilledLine { id: string; created_at: string; carrier: string; service: string; to: string; total: number }

export async function listAccounts(env: Env, includeInactive = false): Promise<AccountListRow[]> {
  let rows: AccountRow[];
  if (env.DB) rows = (await env.DB.prepare(`SELECT * FROM accounts ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY business_name`).all<AccountRow>()).results;
  else rows = mem.accounts.filter((a) => includeInactive || a.active).sort((a, b) => a.business_name.localeCompare(b.business_name));
  const out: AccountListRow[] = [];
  for (const a of rows) {
    const c = await getCustomer(env, a.customer_id);
    const unbilled = await accountOpenShipments(env, a);
    out.push({ ...a, contact_name: c?.name ?? null, email: c?.email ?? null, phone: c?.phone ?? null, unbilled_total: Math.round(unbilled.reduce((x, s) => x + s.total, 0) * 100) / 100 });
  }
  return out;
}

export async function getAccount(env: Env, id: number): Promise<AccountRow | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM accounts WHERE id = ?1').bind(id).first<AccountRow>()) ?? null;
  return mem.accounts.find((a) => a.id === id) ?? null;
}

/** The active account behind an email or phone, so the discount can apply online and the walk-up form can offer it. */
export async function accountForContact(env: Env, email: string | null | undefined, phone: string | null | undefined): Promise<AccountRow | null> {
  const c = await findCustomer(env, normEmail(email), normalizePhone(phone));
  if (!c) return null;
  if (env.DB) return (await env.DB.prepare('SELECT * FROM accounts WHERE customer_id = ?1 AND active = 1').bind(c.id).first<AccountRow>()) ?? null;
  return mem.accounts.find((a) => a.customer_id === c.id && a.active) ?? null;
}

export async function addAccount(env: Env, a: { customer_id: string; business_name: string; discount_percent: number; notes: string }): Promise<AccountRow> {
  const row: Omit<AccountRow, 'id'> = { ...a, notes: a.notes || null, active: 1, created_at: now() };
  if (env.DB) {
    const r = await env.DB.prepare('INSERT INTO accounts (customer_id, business_name, discount_percent, notes, active, created_at) VALUES (?1, ?2, ?3, ?4, 1, ?5) RETURNING id').bind(row.customer_id, row.business_name, row.discount_percent, row.notes, row.created_at).first<{ id: number }>();
    return { id: r!.id, ...row };
  }
  const full = { id: mem.seq++, ...row };
  mem.accounts.push(full);
  return full;
}

export async function updateAccount(env: Env, id: number, patch: Partial<Pick<AccountRow, 'business_name' | 'discount_percent' | 'notes' | 'active'>>): Promise<boolean> {
  const keys = Object.keys(patch) as (keyof typeof patch)[];
  if (!keys.length) return !!(await getAccount(env, id));
  if (env.DB) {
    const r = await env.DB.prepare(`UPDATE accounts SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(', ')} WHERE id = ?1`).bind(id, ...keys.map((k) => patch[k] ?? null)).run();
    return (r.meta.changes ?? 0) > 0;
  }
  const a = mem.accounts.find((x) => x.id === id);
  if (!a) return false;
  Object.assign(a, patch);
  return true;
}

/** Tie a bought label to an account, to be billed on the next statement. */
export async function billShipmentToAccount(env: Env, shipmentId: string, accountId: number) {
  if (env.DB) { await env.DB.prepare('INSERT OR REPLACE INTO shipment_billing (shipment_id, account_id, statement_id) VALUES (?1, ?2, NULL)').bind(shipmentId, accountId).run(); return; }
  mem.billing.set(shipmentId, { account_id: accountId, statement_id: null });
}

/** Bill-to-account shipments not yet on a statement, oldest first, with the add-ons folded into the total. */
export async function accountOpenShipments(env: Env, a: AccountRow): Promise<UnbilledLine[]> {
  let ships: ShipmentRow[];
  if (env.DB) ships = (await env.DB.prepare("SELECT s.* FROM shipments s JOIN shipment_billing b ON b.shipment_id = s.id WHERE b.account_id = ?1 AND b.statement_id IS NULL AND s.status != 'voided' ORDER BY s.created_at").bind(a.id).all<ShipmentRow>()).results;
  else ships = [...mem.billing].filter(([, b]) => b.account_id === a.id && !b.statement_id).map(([id]) => mem.shipments.get(id)!).filter((s) => s && s.status !== 'voided').sort((x, y) => x.created_at.localeCompare(y.created_at));
  const out: UnbilledLine[] = [];
  for (const s of ships) {
    const extras = env.DB
      ? ((await env.DB.prepare('SELECT COALESCE(SUM(total), 0) AS t FROM order_addons WHERE order_id = ?1').bind(s.id).first<{ t: number }>())?.t ?? 0)
      : mem.orderAddons.filter((l) => l.order_id === s.id).reduce((x, l) => x + l.total, 0);
    const d = JSON.parse(s.destination_json);
    out.push({ id: s.id, created_at: s.created_at, carrier: s.carrier, service: s.service, to: `${d.contact_name}, ${d.city}, ${d.state}`, total: Math.round((s.price + extras) * 100) / 100 });
  }
  return out;
}

export async function saveStatement(env: Env, st: { account_id: number; period: string; total: number; lines: UnbilledLine[]; stripe_invoice_id: string | null; stripe_invoice_url: string | null }): Promise<StatementRow> {
  const row: Omit<StatementRow, 'id'> = { account_id: st.account_id, period: st.period, issued_at: now(), total: st.total, lines_json: JSON.stringify(st.lines), stripe_invoice_id: st.stripe_invoice_id, stripe_invoice_url: st.stripe_invoice_url, paid_at: null };
  let id: number;
  if (env.DB) {
    const r = await env.DB.prepare('INSERT INTO account_statements (account_id, period, issued_at, total, lines_json, stripe_invoice_id, stripe_invoice_url) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id').bind(row.account_id, row.period, row.issued_at, row.total, row.lines_json, row.stripe_invoice_id, row.stripe_invoice_url).first<{ id: number }>();
    id = r!.id;
    const upd = env.DB.prepare('UPDATE shipment_billing SET statement_id = ?2 WHERE shipment_id = ?1');
    const updFee = env.DB.prepare('UPDATE fulfillment_fees SET statement_id = ?2 WHERE id = ?1');
    const ships = st.lines.filter((l) => !l.id.startsWith('FEE-')), fees = st.lines.filter((l) => l.id.startsWith('FEE-'));
    for (let i = 0; i < ships.length; i += 100) await env.DB.batch(ships.slice(i, i + 100).map((l) => upd.bind(l.id, id)));
    for (let i = 0; i < fees.length; i += 100) await env.DB.batch(fees.slice(i, i + 100).map((l) => updFee.bind(Number(l.id.slice(4)), id)));
  } else {
    id = mem.seq++;
    mem.statements.unshift({ id, ...row });
    for (const l of st.lines) { if (l.id.startsWith('FEE-')) { const f = mem.fees.find((x) => x.id === Number(l.id.slice(4))); if (f) f.statement_id = id; } else { const b = mem.billing.get(l.id); if (b) b.statement_id = id; } }
  }
  return { id, ...row };
}

export async function listStatements(env: Env, accountId: number): Promise<StatementRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM account_statements WHERE account_id = ?1 ORDER BY id DESC').bind(accountId).all<StatementRow>()).results;
  return mem.statements.filter((s) => s.account_id === accountId);
}

export async function markStatementPaid(env: Env, id: number): Promise<boolean> {
  if (env.DB) { const r = await env.DB.prepare('UPDATE account_statements SET paid_at = ?2 WHERE id = ?1 AND paid_at IS NULL').bind(id, now()).run(); return (r.meta.changes ?? 0) > 0; }
  const s = mem.statements.find((x) => x.id === id);
  if (!s || s.paid_at) return false;
  s.paid_at = now();
  return true;
}

// ---- end-of-day close ----------------------------------------------------------------------------
export interface DayFigures {
  labels: { count: number; revenue: number; cost: number };
  addons: { lines: number; revenue: number };
  paid: { pos: number; stripe: number; account: number };
  voided: { id: string; paid_via: string | null; total: number; voided_at: string }[];
  dropoffs: { accepted: number; handed: number; waiting: number };
  open_quotes: number;
  exceptions: number;
  walkups: number;
  returns: number;
  cancelled: number;
}
export interface DayCloseRow { id: number; day: string; closed_at: string; closed_by: string; note: string | null; pos_expected: number; stripe_expected: number; labels: number; report_json: string; zpl: string }

/** Everything the close needs for one window of time (UTC ISO strings), from the shipments, add-ons, quotes and drop-offs tables. */
export async function dayFigures(env: Env, start: string, end: string): Promise<DayFigures> {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  let ships: Pick<ShipmentRow, 'id' | 'cost' | 'price' | 'paid_via' | 'status' | 'created_at' | 'updated_at'>[];
  let voidedToday: typeof ships;
  let addonLines: { order_id: string; total: number }[];
  let addonsOf: Map<string, number>;
  let drops: { accepted_at: string; handed_to_carrier_at: string | null }[];
  let quotes: QuoteRow[];
  if (env.DB) {
    ships = (await env.DB.prepare('SELECT id, cost, price, paid_via, status, created_at, updated_at FROM shipments WHERE created_at BETWEEN ?1 AND ?2').bind(start, end).all<typeof ships[number]>()).results;
    voidedToday = (await env.DB.prepare("SELECT id, cost, price, paid_via, status, created_at, updated_at FROM shipments WHERE status = 'voided' AND updated_at BETWEEN ?1 AND ?2").bind(start, end).all<typeof ships[number]>()).results;
    const ids = [...new Set([...ships, ...voidedToday].map((s) => s.id))];
    addonLines = [];
    for (let i = 0; i < ids.length; i += 80) {
      const chunk = ids.slice(i, i + 80);
      if (chunk.length) addonLines.push(...(await env.DB.prepare(`SELECT order_id, total FROM order_addons WHERE order_id IN (${chunk.map((_, k) => `?${k + 1}`).join(',')})`).bind(...chunk).all<{ order_id: string; total: number }>()).results);
    }
    drops = (await env.DB.prepare('SELECT accepted_at, handed_to_carrier_at FROM dropoffs WHERE accepted_at BETWEEN ?1 AND ?2 OR (handed_to_carrier_at BETWEEN ?1 AND ?2) OR handed_to_carrier_at IS NULL').bind(start, end).all<{ accepted_at: string; handed_to_carrier_at: string | null }>()).results;
    quotes = (await env.DB.prepare('SELECT * FROM quotes WHERE created_at BETWEEN ?1 AND ?2 OR updated_at BETWEEN ?1 AND ?2 OR status IN (\'awaiting_payment\', \'reserved\', \'labeled\')').bind(start, end).all<QuoteRow>()).results;
  } else {
    const all = [...mem.shipments.values()];
    ships = all.filter((s) => s.created_at >= start && s.created_at <= end);
    voidedToday = all.filter((s) => s.status === 'voided' && s.updated_at >= start && s.updated_at <= end);
    const ids = new Set([...ships, ...voidedToday].map((s) => s.id));
    addonLines = mem.orderAddons.filter((l) => ids.has(l.order_id)).map((l) => ({ order_id: l.order_id, total: l.total }));
    drops = mem.dropoffs.filter((d) => (d.accepted_at >= start && d.accepted_at <= end) || (d.handed_to_carrier_at && d.handed_to_carrier_at >= start && d.handed_to_carrier_at <= end) || !d.handed_to_carrier_at);
    quotes = [...mem.quotes.values()].filter((q) => (q.created_at >= start && q.created_at <= end) || (q.updated_at >= start && q.updated_at <= end) || OPEN_QUOTE_STATUSES.includes(q.status));
  }
  addonsOf = new Map();
  for (const l of addonLines) addonsOf.set(l.order_id, (addonsOf.get(l.order_id) ?? 0) + l.total);
  const sold = ships.filter((s) => s.status !== 'voided' || !voidedToday.some((v) => v.id === s.id) ? true : true); // everything bought today counts as sold; voids are listed separately
  const labels = { count: sold.length, revenue: r2(sold.reduce((a, s) => a + s.price, 0)), cost: r2(sold.reduce((a, s) => a + s.cost, 0)) };
  const addons = { lines: addonLines.filter((l) => ships.some((s) => s.id === l.order_id)).length, revenue: r2(ships.reduce((a, s) => a + (addonsOf.get(s.id) ?? 0), 0)) };
  const via = (s: typeof ships[number]) => (s.paid_via === 'pos' ? 'pos' : s.paid_via === 'account' ? 'account' : 'stripe');
  const bucket = (k: string) => r2(ships.filter((s) => via(s) === k).reduce((a, s) => a + s.price + (addonsOf.get(s.id) ?? 0), 0));
  const paid = { pos: bucket('pos'), stripe: bucket('stripe'), account: bucket('account') };
  const voided = voidedToday.map((s) => ({ id: s.id, paid_via: via(s), total: r2(s.price + (addonsOf.get(s.id) ?? 0)), voided_at: s.updated_at }));
  const dropoffs = {
    accepted: drops.filter((d) => d.accepted_at >= start && d.accepted_at <= end).length,
    handed: drops.filter((d) => d.handed_to_carrier_at && d.handed_to_carrier_at >= start && d.handed_to_carrier_at <= end).length,
    waiting: drops.filter((d) => !d.handed_to_carrier_at).length,
  };
  const inDay = (q: QuoteRow) => q.created_at >= start && q.created_at <= end;
  return {
    labels, addons, paid, voided, dropoffs,
    open_quotes: quotes.filter((q) => OPEN_QUOTE_STATUSES.includes(q.status)).length,
    exceptions: (await listExceptions(env)).length,
    walkups: quotes.filter((q) => inDay(q) && q.source === 'counter').length,
    returns: quotes.filter((q) => inDay(q) && q.destination.startsWith('Return from')).length,
    cancelled: quotes.filter((q) => q.status === 'cancelled' && q.updated_at >= start && q.updated_at <= end).length,
  };
}

export async function saveClose(env: Env, c: { day: string; closed_by: string; note: string; report: { pos_expected: number; stripe_expected: number; labels: { count: number } }; zpl: string }): Promise<DayCloseRow> {
  const row: Omit<DayCloseRow, 'id'> = { day: c.day, closed_at: now(), closed_by: c.closed_by, note: c.note || null, pos_expected: c.report.pos_expected, stripe_expected: c.report.stripe_expected, labels: c.report.labels.count, report_json: JSON.stringify(c.report), zpl: c.zpl };
  if (env.DB) {
    const r = await env.DB.prepare('INSERT INTO day_closes (day, closed_at, closed_by, note, pos_expected, stripe_expected, labels, report_json, zpl) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) RETURNING id')
      .bind(row.day, row.closed_at, row.closed_by, row.note, row.pos_expected, row.stripe_expected, row.labels, row.report_json, row.zpl).first<{ id: number }>();
    return { id: r!.id, ...row };
  }
  const full = { id: mem.seq++, ...row };
  mem.closes.unshift(full);
  return full;
}

export async function listCloses(env: Env): Promise<Omit<DayCloseRow, 'report_json' | 'zpl'>[]> {
  if (env.DB) return (await env.DB.prepare('SELECT id, day, closed_at, closed_by, note, pos_expected, stripe_expected, labels FROM day_closes ORDER BY id DESC LIMIT 60').all<Omit<DayCloseRow, 'report_json' | 'zpl'>>()).results;
  return mem.closes.slice(0, 60).map(({ report_json, zpl, ...r }) => r);
}

export async function getClose(env: Env, id: number): Promise<(Omit<DayCloseRow, 'report_json'> & { report: any }) | null> {
  const row = env.DB ? (await env.DB.prepare('SELECT * FROM day_closes WHERE id = ?1').bind(id).first<DayCloseRow>()) ?? null : mem.closes.find((c) => c.id === id) ?? null;
  if (!row) return null;
  const { report_json, ...rest } = row;
  return { ...rest, report: JSON.parse(report_json) };
}

// ---- carrier invoice audits ----------------------------------------------------------------------
export interface InvoiceRow { id: number; carrier: string; label: string; uploaded_at: string; uploaded_by: string; line_count: number; billed_total: number; expected_total: number; flagged_total: number }
export interface InvoiceLineRow { id: number; invoice_id: number; tracking: string; shipment_id: string | null; carrier: string | null; service: string | null; billed: number; expected: number | null; variance: number | null; status: string; description: string | null; line_date: string | null; disputed: number; note: string | null }

/** Shipments keyed by normalized tracking number, for a list of numbers, in chunks D1 can bind. */
export async function shipmentsByTracking(env: Env, trackings: string[]): Promise<Map<string, ShipmentRow>> {
  const want = [...new Set(trackings.map((t) => t.replace(/\s+/g, '').toUpperCase()).filter(Boolean))];
  const out = new Map<string, ShipmentRow>();
  if (env.DB) {
    for (let i = 0; i < want.length; i += 80) {
      const chunk = want.slice(i, i + 80);
      const r = await env.DB.prepare(`SELECT * FROM shipments WHERE REPLACE(UPPER(tracking_number), ' ', '') IN (${chunk.map((_, k) => `?${k + 1}`).join(',')})`).bind(...chunk).all<ShipmentRow>();
      for (const s of r.results) out.set((s.tracking_number ?? '').replace(/\s+/g, '').toUpperCase(), s);
    }
    return out;
  }
  const set = new Set(want);
  for (const s of mem.shipments.values()) { const k = (s.tracking_number ?? '').replace(/\s+/g, '').toUpperCase(); if (set.has(k)) out.set(k, s); }
  return out;
}

export async function recentShipments(env: Env, limit = 40): Promise<ShipmentRow[]> {
  if (env.DB) return (await env.DB.prepare(`SELECT * FROM shipments WHERE tracking_number IS NOT NULL ORDER BY created_at DESC LIMIT ${limit}`).all<ShipmentRow>()).results;
  return [...mem.shipments.values()].filter((s) => s.tracking_number).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit);
}

export async function saveInvoice(env: Env, inv: { carrier: string; label: string; uploaded_by: string; lines: Omit<InvoiceLineRow, 'id' | 'invoice_id' | 'disputed' | 'note'>[]; summary: { lines: number; billed: number; expected: number; overcharged_amount: number } }): Promise<InvoiceRow> {
  const row: Omit<InvoiceRow, 'id'> = { carrier: inv.carrier, label: inv.label, uploaded_at: now(), uploaded_by: inv.uploaded_by, line_count: inv.summary.lines, billed_total: inv.summary.billed, expected_total: inv.summary.expected, flagged_total: inv.summary.overcharged_amount };
  if (env.DB) {
    const r = await env.DB.prepare('INSERT INTO invoices (carrier, label, uploaded_at, uploaded_by, line_count, billed_total, expected_total, flagged_total) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) RETURNING id')
      .bind(row.carrier, row.label, row.uploaded_at, row.uploaded_by, row.line_count, row.billed_total, row.expected_total, row.flagged_total).first<{ id: number }>();
    const id = r!.id;
    const ins = env.DB.prepare('INSERT INTO invoice_lines (invoice_id, tracking, shipment_id, carrier, service, billed, expected, variance, status, description, line_date) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)');
    for (let i = 0; i < inv.lines.length; i += 100) await env.DB.batch(inv.lines.slice(i, i + 100).map((l) => ins.bind(id, l.tracking, l.shipment_id, l.carrier, l.service, l.billed, l.expected, l.variance, l.status, l.description, l.line_date)));
    return { id, ...row };
  }
  const id = mem.seq++;
  mem.invoices.unshift({ id, ...row });
  for (const l of inv.lines) mem.invoiceLines.push({ id: mem.seq++, invoice_id: id, ...l, disputed: 0, note: null });
  return { id, ...row };
}

export async function listInvoices(env: Env): Promise<InvoiceRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM invoices ORDER BY id DESC LIMIT 100').all<InvoiceRow>()).results;
  return mem.invoices.slice(0, 100);
}

export async function getInvoice(env: Env, id: number): Promise<(InvoiceRow & { lines: InvoiceLineRow[]; summary: { lines: number; billed: number; expected: number; variance: number; over: number; under: number; unknown: number; voided: number; duplicate: number; match: number; overcharged_amount: number } }) | null> {
  let inv: InvoiceRow | null; let lines: InvoiceLineRow[];
  if (env.DB) {
    inv = (await env.DB.prepare('SELECT * FROM invoices WHERE id = ?1').bind(id).first<InvoiceRow>()) ?? null;
    if (!inv) return null;
    lines = (await env.DB.prepare('SELECT * FROM invoice_lines WHERE invoice_id = ?1 ORDER BY id').bind(id).all<InvoiceLineRow>()).results;
  } else {
    inv = mem.invoices.find((x) => x.id === id) ?? null;
    if (!inv) return null;
    lines = mem.invoiceLines.filter((l) => l.invoice_id === id);
  }
  const order: Record<string, number> = { voided: 0, duplicate: 1, over: 2, unknown: 3, under: 4, match: 5 };
  lines.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || Math.abs(b.variance ?? 0) - Math.abs(a.variance ?? 0));
  const count = (st: string) => lines.filter((l) => l.status === st).length;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return { ...inv, lines, summary: { lines: lines.length, billed: inv.billed_total, expected: inv.expected_total, variance: r2(inv.billed_total - inv.expected_total), over: count('over'), under: count('under'), unknown: count('unknown'), voided: count('voided'), duplicate: count('duplicate'), match: count('match'), overcharged_amount: inv.flagged_total } };
}

export async function disputeLine(env: Env, invoiceId: number, lineId: number, disputed: boolean, note: string): Promise<boolean> {
  if (env.DB) {
    const r = await env.DB.prepare('UPDATE invoice_lines SET disputed = ?3, note = ?4 WHERE id = ?2 AND invoice_id = ?1').bind(invoiceId, lineId, disputed ? 1 : 0, note || null).run();
    return (r.meta.changes ?? 0) > 0;
  }
  const l = mem.invoiceLines.find((x) => x.id === lineId && x.invoice_id === invoiceId);
  if (!l) return false;
  l.disputed = disputed ? 1 : 0; l.note = note || null;
  return true;
}

// ---- staff and the audit log --------------------------------------------------------------------
export interface StaffRow { id: number; name: string; pin_hash: string; role: string; active: number }
export interface AuditRow { id: number; at: string; staff_id: number | null; staff_name: string; action: string; target: string | null; detail: string | null }

export async function listStaff(env: Env): Promise<StaffRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM staff ORDER BY active DESC, name').all<StaffRow>()).results;
  return [...mem.staff].sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));
}

export async function addStaff(env: Env, s: { name: string; pin_hash: string; role: string }): Promise<StaffRow> {
  if (env.DB) {
    const r = await env.DB.prepare('INSERT INTO staff (name, pin_hash, role, active) VALUES (?1, ?2, ?3, 1) RETURNING id').bind(s.name, s.pin_hash, s.role).first<{ id: number }>();
    return { id: r!.id, ...s, active: 1 };
  }
  const row = { id: mem.seq++, ...s, active: 1 };
  mem.staff.push(row);
  return row;
}

export async function updateStaff(env: Env, id: number, patch: { name?: string; role?: string; active?: number; pin_hash?: string }) {
  const keys = Object.keys(patch) as (keyof typeof patch)[];
  if (!keys.length) return;
  if (env.DB) {
    await env.DB.prepare(`UPDATE staff SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(', ')} WHERE id = ?1`).bind(id, ...keys.map((k) => patch[k])).run();
    return;
  }
  const s = mem.staff.find((x) => x.id === id);
  if (s) Object.assign(s, patch);
}

/** One line in the audit log. Never throws: a logging failure must not block the action it describes. */
export async function logAudit(env: Env, who: { id: number | null; name: string }, action: string, target?: string | null, detail?: string | null) {
  try {
    const row = { at: now(), staff_id: who.id, staff_name: who.name, action, target: target ?? null, detail: detail ? String(detail).slice(0, 300) : null };
    if (env.DB) await env.DB.prepare('INSERT INTO audit_log (at, staff_id, staff_name, action, target, detail) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(row.at, row.staff_id, row.staff_name, row.action, row.target, row.detail).run();
    else mem.audit.unshift({ id: mem.seq++, ...row });
  } catch (e) { console.error('audit log failed', e); }
}

export async function listAudit(env: Env, o: { staff_id?: number; limit?: number } = {}): Promise<AuditRow[]> {
  const limit = Math.min(500, o.limit ?? 200);
  if (env.DB) {
    if (o.staff_id) return (await env.DB.prepare(`SELECT * FROM audit_log WHERE staff_id = ?1 ORDER BY id DESC LIMIT ${limit}`).bind(o.staff_id).all<AuditRow>()).results;
    return (await env.DB.prepare(`SELECT * FROM audit_log ORDER BY id DESC LIMIT ${limit}`).all<AuditRow>()).results;
  }
  return mem.audit.filter((a) => !o.staff_id || a.staff_id === o.staff_id).slice(0, limit);
}

// ---- physical mailboxes (Peter, Nov 15 2026) ------------------------------------------------------------
// Reservations made online and boxes assigned to website accounts. Prices, ranges and reminder rules are in
// lib/mailbox.ts; the counter's register stays the full record of IDs and the 1583.
export interface MailboxReservation { id: number; code: string; customer_id: string; size: string; term: number; status: 'waiting' | 'done' | 'cancelled'; created_at: string; updated_at: string }
export interface MailboxRow { id: number; box_no: number; customer_id: string; size: string; term: number; start_date: string; paid_through: string; status: 'active' | 'closed'; reminders: string; created_at: string; updated_at: string; closed_at: string | null }
const mbCode = () => 'MR-' + Array.from(crypto.getRandomValues(new Uint8Array(5)), (x) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x % 32]).join('');

/** A customer's reservation: a new one replaces their earlier one that is still waiting. */
export async function reserveMailbox(env: Env, r: { customer_id: string; size: string; term: number }): Promise<MailboxReservation> {
  const t = now();
  const old = await waitingReservation(env, r.customer_id);
  if (old) await setReservationStatus(env, old.id, 'cancelled');
  const row = { code: mbCode(), customer_id: r.customer_id, size: r.size, term: r.term, status: 'waiting' as const, created_at: t, updated_at: t };
  if (env.DB) { const x = await env.DB.prepare('INSERT INTO mailbox_reservations (code, customer_id, size, term, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id').bind(row.code, row.customer_id, row.size, row.term, row.status, t, t).first<{ id: number }>(); return { id: x!.id, ...row }; }
  const full = { id: mem.seq++, ...row }; mem.mbReservations.push(full); return full;
}
export async function waitingReservation(env: Env, customerId: string): Promise<MailboxReservation | null> {
  if (env.DB) return (await env.DB.prepare("SELECT * FROM mailbox_reservations WHERE customer_id = ?1 AND status = 'waiting' ORDER BY id DESC LIMIT 1").bind(customerId).first<MailboxReservation>()) ?? null;
  return [...mem.mbReservations].reverse().find((r) => r.customer_id === customerId && r.status === 'waiting') ?? null;
}
export async function listWaitingReservations(env: Env): Promise<MailboxReservation[]> {
  if (env.DB) return (await env.DB.prepare("SELECT * FROM mailbox_reservations WHERE status = 'waiting' ORDER BY id").all<MailboxReservation>()).results;
  return mem.mbReservations.filter((r) => r.status === 'waiting');
}
export async function getReservation(env: Env, code: string): Promise<MailboxReservation | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM mailbox_reservations WHERE code = ?1').bind(code).first<MailboxReservation>()) ?? null;
  return mem.mbReservations.find((r) => r.code === code) ?? null;
}
export async function setReservationStatus(env: Env, id: number, status: MailboxReservation['status']) {
  const t = now();
  if (env.DB) { await env.DB.prepare('UPDATE mailbox_reservations SET status = ?1, updated_at = ?2 WHERE id = ?3').bind(status, t, id).run(); return; }
  const r = mem.mbReservations.find((x) => x.id === id); if (r) Object.assign(r, { status, updated_at: t });
}

/** The box with this number that is in use, if any. */
export async function activeBox(env: Env, boxNo: number): Promise<MailboxRow | null> {
  if (env.DB) return (await env.DB.prepare("SELECT * FROM mailboxes WHERE box_no = ?1 AND status = 'active' LIMIT 1").bind(boxNo).first<MailboxRow>()) ?? null;
  return mem.mailboxes.find((b) => b.box_no === boxNo && b.status === 'active') ?? null;
}
export async function assignMailbox(env: Env, b: { box_no: number; customer_id: string; size: string; term: number; start_date: string; paid_through: string }): Promise<MailboxRow> {
  if (await activeBox(env, b.box_no)) throw new Error(`Box #${b.box_no} is already in use`);
  const t = now();
  const row = { ...b, status: 'active' as const, reminders: '[]', created_at: t, updated_at: t, closed_at: null };
  if (env.DB) { const x = await env.DB.prepare('INSERT INTO mailboxes (box_no, customer_id, size, term, start_date, paid_through, status, reminders, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) RETURNING id').bind(b.box_no, b.customer_id, b.size, b.term, b.start_date, b.paid_through, 'active', '[]', t, t).first<{ id: number }>(); return { id: x!.id, ...row }; }
  const full = { id: mem.seq++, ...row }; mem.mailboxes.push(full); return full;
}
export async function getMailbox(env: Env, id: number): Promise<MailboxRow | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM mailboxes WHERE id = ?1').bind(id).first<MailboxRow>()) ?? null;
  return mem.mailboxes.find((b) => b.id === id) ?? null;
}
export async function listActiveMailboxes(env: Env): Promise<MailboxRow[]> {
  if (env.DB) return (await env.DB.prepare("SELECT * FROM mailboxes WHERE status = 'active' ORDER BY box_no").all<MailboxRow>()).results;
  return mem.mailboxes.filter((b) => b.status === 'active').sort((a, b) => a.box_no - b.box_no);
}
export async function mailboxesFor(env: Env, customerId: string): Promise<MailboxRow[]> {
  if (env.DB) return (await env.DB.prepare("SELECT * FROM mailboxes WHERE customer_id = ?1 AND status = 'active' ORDER BY box_no").bind(customerId).all<MailboxRow>()).results;
  return mem.mailboxes.filter((b) => b.customer_id === customerId && b.status === 'active');
}
export async function updateMailbox(env: Env, id: number, patch: Partial<Pick<MailboxRow, 'term' | 'paid_through' | 'status' | 'reminders' | 'closed_at'>>) {
  const t = now();
  const b = await getMailbox(env, id); if (!b) return;
  const next = { ...b, ...patch, updated_at: t };
  if (env.DB) { await env.DB.prepare('UPDATE mailboxes SET term = ?1, paid_through = ?2, status = ?3, reminders = ?4, closed_at = ?5, updated_at = ?6 WHERE id = ?7').bind(next.term, next.paid_through, next.status, next.reminders, next.closed_at, t, id).run(); return; }
  Object.assign(mem.mailboxes.find((x) => x.id === id)!, next);
}

/** Every box, open or closed, for the staff Expired list and search (Peter, Nov 16 2026). Newest first. */
export async function listAllMailboxes(env: Env): Promise<MailboxRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM mailboxes ORDER BY id DESC').all<MailboxRow>()).results;
  return [...mem.mailboxes].sort((a, b) => b.id - a.id);
}

/** A mailbox holder's document (Peter, Nov 16 2026): the label only; the encrypted file is in lib/mailboxDocs.ts. */
export interface MailboxDocRow { id: string; customer_id: string; kind: string; name: string; content_type: string; bytes: number; note: string | null; by_name: string; at: string }
export async function addMailboxDoc(env: Env, row: Omit<MailboxDocRow, 'at'>): Promise<MailboxDocRow> {
  const full = { ...row, at: now() };
  if (env.DB) await env.DB.prepare('INSERT INTO mailbox_documents (id, customer_id, kind, name, content_type, bytes, note, by_name, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)').bind(full.id, full.customer_id, full.kind, full.name, full.content_type, full.bytes, full.note, full.by_name, full.at).run();
  else mem.mbDocs.push(full);
  return full;
}
/** A customer's documents, newest first. */
export async function listMailboxDocs(env: Env, customerId: string): Promise<MailboxDocRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM mailbox_documents WHERE customer_id = ?1 ORDER BY at DESC').bind(customerId).all<MailboxDocRow>()).results;
  return mem.mbDocs.filter((d) => d.customer_id === customerId).sort((a, b) => b.at.localeCompare(a.at));
}
export async function getMailboxDoc(env: Env, id: string): Promise<MailboxDocRow | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM mailbox_documents WHERE id = ?1').bind(id).first<MailboxDocRow>()) ?? null;
  return mem.mbDocs.find((d) => d.id === id) ?? null;
}
export async function deleteMailboxDoc(env: Env, id: string): Promise<boolean> {
  if (env.DB) return ((await env.DB.prepare('DELETE FROM mailbox_documents WHERE id = ?1').bind(id).run()).meta.changes ?? 0) > 0;
  const n = mem.mbDocs.length; mem.mbDocs = mem.mbDocs.filter((d) => d.id !== id); return mem.mbDocs.length < n;
}
/** How many documents each customer has, for the staff lists. */
export async function countMailboxDocs(env: Env): Promise<Map<string, number>> {
  const rows = env.DB ? (await env.DB.prepare('SELECT customer_id, COUNT(*) AS n FROM mailbox_documents GROUP BY customer_id').all<{ customer_id: string; n: number }>()).results
    : Object.entries(mem.mbDocs.reduce<Record<string, number>>((a, d) => ((a[d.customer_id] = (a[d.customer_id] ?? 0) + 1), a), {})).map(([customer_id, n]) => ({ customer_id, n }));
  return new Map(rows.map((r) => [r.customer_id, Number(r.n)]));
}

// ---- the mail log, card on file, charges and forwarding (Peter, Nov 16 2026) -----------------------------
export interface MailboxItem { id: number; mailbox_id: number; customer_id: string; box_no: number; kind: 'letter' | 'package'; note: string | null; status: 'in' | 'picked_up' | 'forwarded' | 'returned'; over: number; by_name: string; arrived_at: string; out_at: string | null }
export async function addMailboxItem(env: Env, r: Omit<MailboxItem, 'id' | 'status' | 'arrived_at' | 'out_at'>): Promise<MailboxItem> {
  const row = { ...r, status: 'in' as const, arrived_at: now(), out_at: null };
  if (env.DB) { const x = await env.DB.prepare('INSERT INTO mailbox_items (mailbox_id, customer_id, box_no, kind, note, status, over, by_name, arrived_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) RETURNING id').bind(r.mailbox_id, r.customer_id, r.box_no, r.kind, r.note, 'in', r.over, r.by_name, row.arrived_at).first<{ id: number }>(); return { id: x!.id, ...row }; }
  const full = { id: mem.seq++, ...row }; mem.mbItems.push(full); return full;
}
/** A box's pieces, newest first: only those still in the box, or the most recent ones of any status. */
export async function listMailboxItems(env: Env, mailboxId: number, inOnly: boolean, limit = 200): Promise<MailboxItem[]> {
  if (env.DB) return (await env.DB.prepare(`SELECT * FROM mailbox_items WHERE mailbox_id = ?1 ${inOnly ? "AND status = 'in'" : ''} ORDER BY id DESC LIMIT ?2`).bind(mailboxId, limit).all<MailboxItem>()).results;
  return mem.mbItems.filter((x) => x.mailbox_id === mailboxId && (!inOnly || x.status === 'in')).sort((a, b) => b.id - a.id).slice(0, limit);
}
/** Pieces in each box right now, by kind. */
export async function countItemsIn(env: Env): Promise<Map<number, { letters: number; packages: number; last: string | null; first_pkg: string | null; first_letter: string | null }>> {
  const rows = env.DB ? (await env.DB.prepare("SELECT mailbox_id, kind, COUNT(*) AS n, MAX(arrived_at) AS last, MIN(arrived_at) AS first FROM mailbox_items WHERE status = 'in' GROUP BY mailbox_id, kind").all<{ mailbox_id: number; kind: string; n: number; last: string; first: string }>()).results
    : Object.values(mem.mbItems.filter((x) => x.status === 'in').reduce<Record<string, { mailbox_id: number; kind: string; n: number; last: string; first: string }>>((a, x) => {
      const k = `${x.mailbox_id}:${x.kind}`; const r = (a[k] ??= { mailbox_id: x.mailbox_id, kind: x.kind, n: 0, last: x.arrived_at, first: x.arrived_at }); r.n++; if (x.arrived_at > r.last) r.last = x.arrived_at; if (x.arrived_at < r.first) r.first = x.arrived_at; return a;
    }, {}));
  const out = new Map<number, { letters: number; packages: number; last: string | null; first_pkg: string | null; first_letter: string | null }>();
  for (const r of rows) {
    const c = out.get(r.mailbox_id) ?? { letters: 0, packages: 0, last: null, first_pkg: null, first_letter: null };
    if (r.kind === 'package') { c.packages += Number(r.n); c.first_pkg = r.first; } else { c.letters += Number(r.n); c.first_letter = r.first; }
    if (!c.last || r.last > c.last) c.last = r.last;
    out.set(r.mailbox_id, c);
  }
  return out;
}
/** Every piece still in any box, oldest first (for the daily package fees and reminders). */
export async function listItemsIn(env: Env): Promise<MailboxItem[]> {
  if (env.DB) return (await env.DB.prepare("SELECT * FROM mailbox_items WHERE status = 'in' ORDER BY arrived_at, id").all<MailboxItem>()).results;
  return mem.mbItems.filter((x) => x.status === 'in').sort((a, b) => a.arrived_at.localeCompare(b.arrived_at) || a.id - b.id);
}
/** A photo of a piece (Peter, Nov 16 2026); the JPEG itself is in lib/mailboxPhotos.ts. */
export interface MailboxPhoto { id: string; item_id: number; mailbox_id: number; customer_id: string; bytes: number; by_name: string; at: string }
export async function addMailboxPhoto(env: Env, r: Omit<MailboxPhoto, 'at'>): Promise<MailboxPhoto> {
  const row = { ...r, at: now() };
  if (env.DB) await env.DB.prepare('INSERT INTO mailbox_photos (id, item_id, mailbox_id, customer_id, bytes, by_name, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)').bind(row.id, row.item_id, row.mailbox_id, row.customer_id, row.bytes, row.by_name, row.at).run();
  else mem.mbPhotos.push(row);
  return row;
}
export async function getMailboxPhoto(env: Env, id: string): Promise<MailboxPhoto | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM mailbox_photos WHERE id = ?1').bind(id).first<MailboxPhoto>()) ?? null;
  return mem.mbPhotos.find((p) => p.id === id) ?? null;
}
/** Photos for a box's pieces, keyed by piece id. */
export async function photosForBox(env: Env, mailboxId: number): Promise<Map<number, string>> {
  const rows = env.DB ? (await env.DB.prepare('SELECT id, item_id FROM mailbox_photos WHERE mailbox_id = ?1').bind(mailboxId).all<{ id: string; item_id: number }>()).results : mem.mbPhotos.filter((p) => p.mailbox_id === mailboxId);
  return new Map(rows.map((r) => [r.item_id, r.id]));
}
export async function deleteMailboxPhotosForItem(env: Env, itemId: number): Promise<string[]> {
  const ids = env.DB ? (await env.DB.prepare('SELECT id FROM mailbox_photos WHERE item_id = ?1').bind(itemId).all<{ id: string }>()).results.map((r) => r.id) : mem.mbPhotos.filter((p) => p.item_id === itemId).map((p) => p.id);
  if (env.DB) await env.DB.prepare('DELETE FROM mailbox_photos WHERE item_id = ?1').bind(itemId).run();
  else mem.mbPhotos = mem.mbPhotos.filter((p) => p.item_id !== itemId);
  return ids;
}
/** Moves a piece (and its photo) to another box, when staff logged it in the wrong one. */
export async function moveMailboxItem(env: Env, itemId: number, to: { mailbox_id: number; customer_id: string; box_no: number }) {
  if (env.DB) {
    await env.DB.prepare('UPDATE mailbox_items SET mailbox_id = ?1, customer_id = ?2, box_no = ?3, over = 0 WHERE id = ?4').bind(to.mailbox_id, to.customer_id, to.box_no, itemId).run();
    await env.DB.prepare('UPDATE mailbox_photos SET mailbox_id = ?1, customer_id = ?2 WHERE item_id = ?3').bind(to.mailbox_id, to.customer_id, itemId).run();
    return;
  }
  const it = mem.mbItems.find((x) => x.id === itemId); if (it) Object.assign(it, { mailbox_id: to.mailbox_id, customer_id: to.customer_id, box_no: to.box_no, over: 0 });
  for (const p of mem.mbPhotos) if (p.item_id === itemId) Object.assign(p, { mailbox_id: to.mailbox_id, customer_id: to.customer_id });
}
export async function getMailboxItem(env: Env, id: number): Promise<MailboxItem | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM mailbox_items WHERE id = ?1').bind(id).first<MailboxItem>()) ?? null;
  return mem.mbItems.find((x) => x.id === id) ?? null;
}
export async function deleteMailboxItem(env: Env, id: number) {
  if (env.DB) { await env.DB.prepare('DELETE FROM mailbox_items WHERE id = ?1').bind(id).run(); return; }
  mem.mbItems = mem.mbItems.filter((x) => x.id !== id);
}
/** Marks every piece still in a box as gone (picked up, forwarded or returned). Returns how many. */
export async function clearMailboxItems(env: Env, mailboxId: number, status: 'picked_up' | 'forwarded' | 'returned', kind?: 'letter' | 'package'): Promise<number> {
  const t = now();
  if (env.DB) return (await env.DB.prepare(`UPDATE mailbox_items SET status = ?1, out_at = ?2 WHERE mailbox_id = ?3 AND status = 'in'${kind ? ' AND kind = ?4' : ''}`).bind(...[status, t, mailboxId, ...(kind ? [kind] : [])]).run()).meta.changes ?? 0;
  let n = 0; for (const x of mem.mbItems) if (x.mailbox_id === mailboxId && x.status === 'in' && (!kind || x.kind === kind)) { x.status = status; x.out_at = t; n++; } return n;
}

export interface MailboxSettings { customer_id: string; stripe_customer_id: string | null; payment_method_id: string | null; card_brand: string | null; card_last4: string | null; card_exp: string | null; card_added_by: string | null; card_added_at: string | null; autorenew: number; notify_sms: number; notify_email: number; updated_at: string }
const DEFAULT_SETTINGS = (customer_id: string): MailboxSettings => ({ customer_id, stripe_customer_id: null, payment_method_id: null, card_brand: null, card_last4: null, card_exp: null, card_added_by: null, card_added_at: null, autorenew: 0, notify_sms: 1, notify_email: 1, updated_at: now() });
export async function getMailboxSettings(env: Env, customerId: string): Promise<MailboxSettings> {
  const row = env.DB ? await env.DB.prepare('SELECT * FROM mailbox_settings WHERE customer_id = ?1').bind(customerId).first<MailboxSettings>() : mem.mbSettings.get(customerId);
  return row ? { ...row } : DEFAULT_SETTINGS(customerId);
}
export async function saveMailboxSettings(env: Env, customerId: string, patch: Partial<Omit<MailboxSettings, 'customer_id' | 'updated_at'>>): Promise<MailboxSettings> {
  const next = { ...(await getMailboxSettings(env, customerId)), ...patch, updated_at: now() };
  if (env.DB) await env.DB.prepare(`INSERT INTO mailbox_settings (customer_id, stripe_customer_id, payment_method_id, card_brand, card_last4, card_exp, card_added_by, card_added_at, autorenew, notify_sms, notify_email, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
    ON CONFLICT(customer_id) DO UPDATE SET stripe_customer_id = ?2, payment_method_id = ?3, card_brand = ?4, card_last4 = ?5, card_exp = ?6, card_added_by = ?7, card_added_at = ?8, autorenew = ?9, notify_sms = ?10, notify_email = ?11, updated_at = ?12`)
    .bind(customerId, next.stripe_customer_id, next.payment_method_id, next.card_brand, next.card_last4, next.card_exp, next.card_added_by, next.card_added_at, next.autorenew, next.notify_sms, next.notify_email, next.updated_at).run();
  else mem.mbSettings.set(customerId, next);
  return next;
}

export interface MailboxCharge { id: number; customer_id: string; mailbox_id: number; kind: 'overage' | 'renewal' | 'package' | 'storage' | 'extra_key' | 'lost_key' | 'rekey' | 'sales_tax'; amount: number; description: string; status: 'unbilled' | 'paid' | 'failed' | 'paid_counter' | 'waived' | 'paid_deposit'; payment_ref: string | null; created_at: string; paid_at: string | null }
export async function addMailboxCharge(env: Env, r: Pick<MailboxCharge, 'customer_id' | 'mailbox_id' | 'kind' | 'amount' | 'description'> & Partial<Pick<MailboxCharge, 'status' | 'payment_ref' | 'paid_at'>>): Promise<MailboxCharge> {
  const row = { status: 'unbilled' as const, payment_ref: null, paid_at: null, ...r, created_at: now() };
  if (env.DB) { const x = await env.DB.prepare('INSERT INTO mailbox_charges (customer_id, mailbox_id, kind, amount, description, status, payment_ref, created_at, paid_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) RETURNING id').bind(row.customer_id, row.mailbox_id, row.kind, row.amount, row.description, row.status, row.payment_ref, row.created_at, row.paid_at).first<{ id: number }>(); return { id: x!.id, ...row }; }
  const full = { id: mem.seq++, ...row }; mem.mbCharges.push(full); return full;
}
export async function listMailboxCharges(env: Env, filter: { customer_id?: string; status?: string }): Promise<MailboxCharge[]> {
  if (env.DB) {
    const where: string[] = []; const args: unknown[] = [];
    if (filter.customer_id) { args.push(filter.customer_id); where.push(`customer_id = ?${args.length}`); }
    if (filter.status) { args.push(filter.status); where.push(`status = ?${args.length}`); }
    return (await env.DB.prepare(`SELECT * FROM mailbox_charges ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`).bind(...args).all<MailboxCharge>()).results;
  }
  return mem.mbCharges.filter((c) => (!filter.customer_id || c.customer_id === filter.customer_id) && (!filter.status || c.status === filter.status)).sort((a, b) => b.id - a.id);
}
/** Settles charges: only rows still unbilled (or failed) change, so a charge is never settled twice. */
export async function settleMailboxCharges(env: Env, ids: number[], status: MailboxCharge['status'], ref: string | null) {
  const t = now();
  for (const id of ids) {
    if (env.DB) await env.DB.prepare("UPDATE mailbox_charges SET status = ?1, payment_ref = ?2, paid_at = ?3 WHERE id = ?4 AND status IN ('unbilled', 'failed')").bind(status, ref, status === 'failed' ? null : t, id).run();
    else { const c = mem.mbCharges.find((x) => x.id === id && (x.status === 'unbilled' || x.status === 'failed')); if (c) Object.assign(c, { status, payment_ref: ref, paid_at: status === 'failed' ? null : t }); }
  }
}

export interface MailboxForward { id: number; customer_id: string; mailbox_id: number; address: string; note: string | null; status: 'open' | 'done' | 'cancelled'; created_at: string; done_at: string | null; done_by: string | null }
export async function addMailboxForward(env: Env, r: Pick<MailboxForward, 'customer_id' | 'mailbox_id' | 'address' | 'note'>): Promise<MailboxForward> {
  const row = { ...r, status: 'open' as const, created_at: now(), done_at: null, done_by: null };
  if (env.DB) { const x = await env.DB.prepare('INSERT INTO mailbox_forwards (customer_id, mailbox_id, address, note, status, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id').bind(r.customer_id, r.mailbox_id, r.address, r.note, 'open', row.created_at).first<{ id: number }>(); return { id: x!.id, ...row }; }
  const full = { id: mem.seq++, ...row }; mem.mbForwards.push(full); return full;
}
export async function listMailboxForwards(env: Env, filter: { customer_id?: string; status?: string }): Promise<MailboxForward[]> {
  if (env.DB) {
    const where: string[] = []; const args: unknown[] = [];
    if (filter.customer_id) { args.push(filter.customer_id); where.push(`customer_id = ?${args.length}`); }
    if (filter.status) { args.push(filter.status); where.push(`status = ?${args.length}`); }
    return (await env.DB.prepare(`SELECT * FROM mailbox_forwards ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`).bind(...args).all<MailboxForward>()).results;
  }
  return mem.mbForwards.filter((f) => (!filter.customer_id || f.customer_id === filter.customer_id) && (!filter.status || f.status === filter.status)).sort((a, b) => b.id - a.id);
}
export async function setMailboxForward(env: Env, id: number, status: 'done' | 'cancelled', by: string) {
  const t = now();
  if (env.DB) { await env.DB.prepare("UPDATE mailbox_forwards SET status = ?1, done_at = ?2, done_by = ?3 WHERE id = ?4 AND status = 'open'").bind(status, t, by, id).run(); return; }
  const f = mem.mbForwards.find((x) => x.id === id && x.status === 'open'); if (f) Object.assign(f, { status, done_at: t, done_by: by });
}
/** Online renewals a holder paid, for their billing history. */
export async function paidRenewalsFor(env: Env, customerId: string): Promise<MailboxRenewal[]> {
  if (env.DB) return (await env.DB.prepare("SELECT * FROM mailbox_renewals WHERE customer_id = ?1 AND status = 'paid' ORDER BY id DESC").bind(customerId).all<MailboxRenewal>()).results;
  return mem.mbRenewals.filter((r) => r.customer_id === customerId && r.status === 'paid').sort((a, b) => b.id - a.id);
}

// ---- ID expiry dates and allowed names (Peter, Nov 18 2026) ---------------------------------------------
export interface MailboxDocDate { doc_id: string; expires_on: string; reminded: string; updated_at: string }
export async function setDocExpiry(env: Env, docId: string, expiresOn: string | null) {
  const t = now();
  if (!expiresOn) {
    if (env.DB) await env.DB.prepare('DELETE FROM mailbox_doc_dates WHERE doc_id = ?1').bind(docId).run(); else mem.mbDocDates.delete(docId);
    return;
  }
  // A new date starts the reminders over.
  if (env.DB) await env.DB.prepare("INSERT INTO mailbox_doc_dates (doc_id, expires_on, reminded, updated_at) VALUES (?1, ?2, '[]', ?3) ON CONFLICT(doc_id) DO UPDATE SET expires_on = ?2, reminded = '[]', updated_at = ?3").bind(docId, expiresOn, t).run();
  else mem.mbDocDates.set(docId, { doc_id: docId, expires_on: expiresOn, reminded: '[]', updated_at: t });
}
export async function listDocDates(env: Env): Promise<MailboxDocDate[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM mailbox_doc_dates').all<MailboxDocDate>()).results;
  return [...mem.mbDocDates.values()];
}
export async function markDocReminded(env: Env, docId: string, key: string) {
  const row = (await listDocDates(env)).find((d) => d.doc_id === docId); if (!row) return;
  const keys = JSON.stringify([...(JSON.parse(row.reminded) as string[]), key]);
  if (env.DB) await env.DB.prepare('UPDATE mailbox_doc_dates SET reminded = ?1 WHERE doc_id = ?2').bind(keys, docId).run(); else row.reminded = keys;
}
/** Every document with its holder (for the expiry list and reminders). */
export async function listAllMailboxDocs(env: Env): Promise<MailboxDocRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM mailbox_documents').all<MailboxDocRow>()).results;
  return [...mem.mbDocs];
}

/** Each holder's latest photo-ID expiration date (the one that counts for an ID hold). */
export async function latestPhotoIdExpiry(env: Env): Promise<Map<string, string>> {
  const dates = new Map((await listDocDates(env)).map((d) => [d.doc_id, d.expires_on]));
  const out = new Map<string, string>();
  for (const d of await listAllMailboxDocs(env)) {
    const e = d.kind === 'photo_id' ? dates.get(d.id) : undefined;
    if (e && (!out.has(d.customer_id) || e > out.get(d.customer_id)!)) out.set(d.customer_id, e);
  }
  return out;
}

/** Who may pick up packages for a wall box or a virtual mailbox (Peter, Nov 25 2026). */
export interface MailboxPickup { id: number; box_kind: 'wall' | 'virtual'; box_id: number; name: string; relation: string | null; added_by: string; at: string }
export async function addBoxPickup(env: Env, r: Pick<MailboxPickup, 'box_kind' | 'box_id' | 'name' | 'relation' | 'added_by'>): Promise<MailboxPickup> {
  const row = { ...r, at: now() };
  if (env.DB) { const x = await env.DB.prepare('INSERT INTO mailbox_pickups (box_kind, box_id, name, relation, added_by, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id').bind(r.box_kind, r.box_id, r.name, r.relation, r.added_by, row.at).first<{ id: number }>(); return { id: x!.id, ...row }; }
  const full = { id: mem.seq++, ...row }; mem.mbPickups.push(full); return full;
}
export async function listBoxPickups(env: Env, kind?: 'wall' | 'virtual', boxId?: number): Promise<MailboxPickup[]> {
  if (env.DB) {
    const q = kind && boxId != null ? env.DB.prepare('SELECT * FROM mailbox_pickups WHERE box_kind = ?1 AND box_id = ?2 ORDER BY id').bind(kind, boxId)
      : kind ? env.DB.prepare('SELECT * FROM mailbox_pickups WHERE box_kind = ?1 ORDER BY id').bind(kind) : env.DB.prepare('SELECT * FROM mailbox_pickups ORDER BY id');
    return (await q.all<MailboxPickup>()).results;
  }
  return mem.mbPickups.filter((p) => (!kind || p.box_kind === kind) && (boxId == null || p.box_id === boxId));
}
export async function deleteBoxPickup(env: Env, id: number): Promise<MailboxPickup | null> {
  const row = env.DB ? (await env.DB.prepare('SELECT * FROM mailbox_pickups WHERE id = ?1').bind(id).first<MailboxPickup>()) ?? null : mem.mbPickups.find((p) => p.id === id) ?? null;
  if (!row) return null;
  if (env.DB) await env.DB.prepare('DELETE FROM mailbox_pickups WHERE id = ?1').bind(id).run(); else mem.mbPickups = mem.mbPickups.filter((p) => p.id !== id);
  return row;
}
/** Pickup people by box, for lists and search. */
export async function pickupsByBox(env: Env, kind: 'wall' | 'virtual'): Promise<Map<number, { id: number; name: string; relation: string | null }[]>> {
  const m = new Map<number, { id: number; name: string; relation: string | null }[]>();
  for (const p of await listBoxPickups(env, kind)) (m.get(p.box_id) ?? m.set(p.box_id, []).get(p.box_id)!).push({ id: p.id, name: p.name, relation: p.relation });
  return m;
}

export interface MailboxName { id: number; mailbox_id: number; name: string; kind: 'person' | 'business'; added_by: string; at: string }
export async function addMailboxName(env: Env, r: Pick<MailboxName, 'mailbox_id' | 'name' | 'kind' | 'added_by'>): Promise<MailboxName> {
  const row = { ...r, at: now() };
  if (env.DB) { const x = await env.DB.prepare('INSERT INTO mailbox_names (mailbox_id, name, kind, added_by, at) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id').bind(r.mailbox_id, r.name, r.kind, r.added_by, row.at).first<{ id: number }>(); return { id: x!.id, ...row }; }
  const full = { id: mem.seq++, ...row }; mem.mbNames.push(full); return full;
}
export async function listMailboxNames(env: Env, mailboxId?: number): Promise<MailboxName[]> {
  if (env.DB) return (await (mailboxId != null ? env.DB.prepare('SELECT * FROM mailbox_names WHERE mailbox_id = ?1 ORDER BY id').bind(mailboxId) : env.DB.prepare('SELECT * FROM mailbox_names ORDER BY id')).all<MailboxName>()).results;
  return mem.mbNames.filter((n) => mailboxId == null || n.mailbox_id === mailboxId);
}
export async function deleteMailboxName(env: Env, id: number): Promise<MailboxName | null> {
  const row = env.DB ? (await env.DB.prepare('SELECT * FROM mailbox_names WHERE id = ?1').bind(id).first<MailboxName>()) ?? null : mem.mbNames.find((n) => n.id === id) ?? null;
  if (!row) return null;
  if (env.DB) await env.DB.prepare('DELETE FROM mailbox_names WHERE id = ?1').bind(id).run(); else mem.mbNames = mem.mbNames.filter((n) => n.id !== id);
  return row;
}

/** A box's key deposit (Peter, Nov 18 2026). */
export interface MailboxKey { mailbox_id: number; deposit: 'paid' | 'unpaid'; changed_at: string; changed_by: string }
export async function setKeyDeposit(env: Env, mailboxId: number, paid: boolean, by: string): Promise<MailboxKey> {
  const row: MailboxKey = { mailbox_id: mailboxId, deposit: paid ? 'paid' : 'unpaid', changed_at: now(), changed_by: by };
  if (env.DB) await env.DB.prepare('INSERT INTO mailbox_keys (mailbox_id, deposit, changed_at, changed_by) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(mailbox_id) DO UPDATE SET deposit = ?2, changed_at = ?3, changed_by = ?4').bind(row.mailbox_id, row.deposit, row.changed_at, row.changed_by).run();
  else mem.mbKeys.set(mailboxId, row);
  return row;
}
export async function listKeyDeposits(env: Env): Promise<Map<number, MailboxKey>> {
  const rows = env.DB ? (await env.DB.prepare('SELECT * FROM mailbox_keys').all<MailboxKey>()).results : [...mem.mbKeys.values()];
  return new Map(rows.map((r) => [r.mailbox_id, r]));
}

// ---- Virtual mailboxes on Anytime Mailbox (Peter, Nov 19 2026) -----------------------------------------
export interface VirtualMailbox { id: number; provider: string; vno: string; name: string; email: string | null; phone: string | null; names: string; customer_id: string | null; status: 'active' | 'closed'; note: string | null; created_at: string; updated_at: string; closed_at: string | null }
export type VirtualInput = Pick<VirtualMailbox, 'vno' | 'name' | 'email' | 'phone' | 'names' | 'customer_id' | 'note'>;
const DEFAULT_PROVIDER = 'anytime';
async function virtualProviders(env: Env): Promise<Map<number, string>> {
  if (env.DB) return new Map((await env.DB.prepare('SELECT virtual_id, provider FROM virtual_mailbox_providers').all<{ virtual_id: number; provider: string }>()).results.map((r) => [r.virtual_id, r.provider]));
  return mem.virtualProviders;
}
export async function listVirtual(env: Env): Promise<VirtualMailbox[]> {
  const prov = await virtualProviders(env);
  const rows = env.DB ? (await env.DB.prepare('SELECT * FROM virtual_mailboxes ORDER BY status, vno').all<Omit<VirtualMailbox, 'provider'>>()).results
    : [...mem.virtual].sort((a, b) => a.status.localeCompare(b.status) || a.vno.localeCompare(b.vno));
  return rows.map((r) => ({ ...r, provider: prov.get(r.id) ?? DEFAULT_PROVIDER }));
}
export async function getVirtual(env: Env, id: number): Promise<VirtualMailbox | null> {
  return (await listVirtual(env)).find((v) => v.id === id) ?? null;
}
export async function addVirtual(env: Env, v: VirtualInput, provider = DEFAULT_PROVIDER): Promise<VirtualMailbox> {
  const t = now();
  const row = { ...v, status: 'active' as const, created_at: t, updated_at: t, closed_at: null };
  let id: number;
  if (env.DB) { const x = await env.DB.prepare('INSERT INTO virtual_mailboxes (vno, name, email, phone, names, customer_id, status, note, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) RETURNING id').bind(v.vno, v.name, v.email, v.phone, v.names, v.customer_id, 'active', v.note, t, t).first<{ id: number }>(); id = x!.id; }
  else { id = mem.seq++; mem.virtual.push({ id, provider, ...row }); }
  if (env.DB) await env.DB.prepare('INSERT INTO virtual_mailbox_providers (virtual_id, provider) VALUES (?1, ?2) ON CONFLICT(virtual_id) DO UPDATE SET provider = ?2').bind(id, provider).run();
  else mem.virtualProviders.set(id, provider);
  return { id, provider, ...row };
}
export async function updateVirtual(env: Env, id: number, patch: Partial<VirtualInput & Pick<VirtualMailbox, 'status' | 'closed_at'>>) {
  const cur = await getVirtual(env, id); if (!cur) return null;
  const next = { ...cur, ...patch, updated_at: now() };
  if (env.DB) await env.DB.prepare('UPDATE virtual_mailboxes SET vno = ?1, name = ?2, email = ?3, phone = ?4, names = ?5, customer_id = ?6, status = ?7, note = ?8, updated_at = ?9, closed_at = ?10 WHERE id = ?11').bind(next.vno, next.name, next.email, next.phone, next.names, next.customer_id, next.status, next.note, next.updated_at, next.closed_at, id).run();
  else Object.assign(mem.virtual.find((v) => v.id === id)!, next, { provider: (mem.virtual.find((v) => v.id === id) as any).provider });
  return next;
}

/** The documents key for a virtual customer: their website account if linked, else "V-<id>" (Peter, Nov 19 2026). */
export const virtualDocKey = (v: { id: number; customer_id: string | null }) => v.customer_id ?? `V-${v.id}`;
/**
 * Who a document owner id is: a website account (wall box holder or a linked virtual customer) or a virtual customer
 * with no account ("V-<id>"). active: they have an open wall box or an open virtual mailbox; virtual: their virtual
 * mailboxes (for labels).
 */
export async function docOwner(env: Env, id: string): Promise<{ id: string; name: string; email: string | null; phone: string | null; active: boolean; virtual: VirtualMailbox[] } | null> {
  const all = await listVirtual(env);
  const m = /^V-(\d+)$/.exec(id);
  if (m) {
    const v = all.find((x) => x.id === Number(m[1]));
    return v ? { id, name: v.name, email: v.email, phone: v.phone, active: v.status === 'active', virtual: [v] } : null;
  }
  const c = await getCustomer(env, id);
  if (!c) return null;
  const virtual = all.filter((x) => x.customer_id === id);
  const active = (await mailboxesFor(env, id)).length > 0 || virtual.some((x) => x.status === 'active');
  return { id, name: c.name, email: c.email, phone: c.phone, active, virtual };
}
/** Moves a holder's documents to another owner id (a virtual customer gets linked to a website account). */
export async function reassignDocs(env: Env, from: string, to: string) {
  if (env.DB) { await env.DB.prepare('UPDATE mailbox_documents SET customer_id = ?1 WHERE customer_id = ?2').bind(to, from).run(); return; }
  for (const d of mem.mbDocs) if (d.customer_id === from) d.customer_id = to;
}

/** Online renewals by the holder (Peter, Nov 17 2026): created before Stripe Checkout, paid once. */
export interface MailboxRenewal { id: number; code: string; mailbox_id: number; customer_id: string; term: number; amount: number; status: 'pending' | 'paid'; stripe_session_id: string | null; paid_through: string | null; created_at: string; paid_at: string | null }
export async function createRenewal(env: Env, r: { mailbox_id: number; customer_id: string; term: number; amount: number }): Promise<MailboxRenewal> {
  const t = now();
  const row = { code: 'MRN-' + mbCode().slice(3), ...r, status: 'pending' as const, stripe_session_id: null, paid_through: null, created_at: t, paid_at: null };
  if (env.DB) { const x = await env.DB.prepare('INSERT INTO mailbox_renewals (code, mailbox_id, customer_id, term, amount, status, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id').bind(row.code, r.mailbox_id, r.customer_id, r.term, r.amount, 'pending', t).first<{ id: number }>(); return { id: x!.id, ...row }; }
  const full = { id: mem.seq++, ...row }; mem.mbRenewals.push(full); return full;
}
export async function getRenewal(env: Env, code: string): Promise<MailboxRenewal | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM mailbox_renewals WHERE code = ?1').bind(code).first<MailboxRenewal>()) ?? null;
  return mem.mbRenewals.find((r) => r.code === code) ?? null;
}
/** Marks a renewal paid. True only for the call that moved it from pending, so a box is never extended twice. */
export async function claimRenewal(env: Env, code: string, sessionId: string | null): Promise<boolean> {
  const t = now();
  if (env.DB) { const x = await env.DB.prepare("UPDATE mailbox_renewals SET status = 'paid', stripe_session_id = ?1, paid_at = ?2 WHERE code = ?3 AND status = 'pending'").bind(sessionId, t, code).run(); return (x.meta?.changes ?? 0) > 0; }
  const r = mem.mbRenewals.find((x) => x.code === code && x.status === 'pending');
  if (!r) return false;
  Object.assign(r, { status: 'paid', stripe_session_id: sessionId, paid_at: t }); return true;
}
export async function setRenewalPaidThrough(env: Env, code: string, paidThrough: string) {
  if (env.DB) { await env.DB.prepare('UPDATE mailbox_renewals SET paid_through = ?1 WHERE code = ?2').bind(paidThrough, code).run(); return; }
  const r = mem.mbRenewals.find((x) => x.code === code); if (r) r.paid_through = paidThrough;
}

// ---- saved designs (Peter, Nov 15 2026) ---------------------------------------------------------------
// A customer's designs on their account, to edit or reorder: business cards now, and t-shirts, banners, yard signs
// and promo items when those are ordered online. Every read and write is scoped to the customer, so one customer
// can never open, change or delete another's design.
export type SavedProduct = 'card' | 't-shirt' | 'banner' | 'yard-sign' | 'promo';
export const SAVED_PRODUCTS: SavedProduct[] = ['card', 't-shirt', 'banner', 'yard-sign', 'promo'];
export interface SavedDesignRow { id: number; customer_id: string; product: SavedProduct; name: string; design_json: string; last_quantity: number | null; last_options_json: string | null; last_order_id: string | null; last_ordered_at: string | null; created_at: string; updated_at: string }
export const SAVED_DESIGNS_MAX = 30; // per product
export async function listSavedDesigns(env: Env, customerId: string, product?: SavedProduct): Promise<SavedDesignRow[]> {
  if (env.DB) {
    const q = product ? env.DB.prepare('SELECT * FROM saved_designs WHERE customer_id = ?1 AND product = ?2 ORDER BY updated_at DESC, id DESC').bind(customerId, product)
      : env.DB.prepare('SELECT * FROM saved_designs WHERE customer_id = ?1 ORDER BY updated_at DESC, id DESC').bind(customerId);
    return (await q.all<SavedDesignRow>()).results;
  }
  return mem.savedDesigns.filter((c) => c.customer_id === customerId && (!product || c.product === product)).sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id - a.id);
}
export async function getSavedDesign(env: Env, customerId: string, id: number): Promise<SavedDesignRow | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM saved_designs WHERE id = ?1 AND customer_id = ?2').bind(id, customerId).first<SavedDesignRow>()) ?? null;
  return mem.savedDesigns.find((c) => c.id === id && c.customer_id === customerId) ?? null;
}
/** Save a design: updates the customer's design `id` of the same product when given, otherwise adds a new one. */
export async function saveSavedDesign(env: Env, c: { customer_id: string; product: SavedProduct; id?: number | null; name: string; design_json: string }): Promise<SavedDesignRow> {
  if (!SAVED_PRODUCTS.includes(c.product)) throw new Error('Unknown product');
  const t = now();
  const found = c.id ? await getSavedDesign(env, c.customer_id, c.id) : null;
  const existing = found && found.product === c.product ? found : null;
  if (existing) {
    if (env.DB) await env.DB.prepare('UPDATE saved_designs SET name = ?1, design_json = ?2, updated_at = ?3 WHERE id = ?4 AND customer_id = ?5').bind(c.name, c.design_json, t, existing.id, c.customer_id).run();
    else Object.assign(existing, { name: c.name, design_json: c.design_json, updated_at: t });
    return { ...existing, name: c.name, design_json: c.design_json, updated_at: t };
  }
  if ((await listSavedDesigns(env, c.customer_id, c.product)).length >= SAVED_DESIGNS_MAX) throw new Error(`You can keep up to ${SAVED_DESIGNS_MAX} of these. Delete one on your account page first.`);
  const row = { customer_id: c.customer_id, product: c.product, name: c.name, design_json: c.design_json, last_quantity: null, last_options_json: null, last_order_id: null, last_ordered_at: null, created_at: t, updated_at: t };
  if (env.DB) { const r = await env.DB.prepare('INSERT INTO saved_designs (customer_id, product, name, design_json, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id').bind(row.customer_id, row.product, row.name, row.design_json, t, t).first<{ id: number }>(); return { id: r!.id, ...row }; }
  const full = { id: mem.seq++, ...row }; mem.savedDesigns.push(full); return full;
}
/** Remember what was picked when this design was ordered, for Reorder. */
export async function markSavedDesignOrdered(env: Env, customerId: string, id: number, o: { order_id: string; quantity: number; options_json: string }) {
  const t = now();
  if (env.DB) { await env.DB.prepare('UPDATE saved_designs SET last_quantity = ?1, last_options_json = ?2, last_order_id = ?3, last_ordered_at = ?4, updated_at = ?4 WHERE id = ?5 AND customer_id = ?6').bind(o.quantity, o.options_json, o.order_id, t, id, customerId).run(); return; }
  const c = mem.savedDesigns.find((x) => x.id === id && x.customer_id === customerId);
  if (c) Object.assign(c, { last_quantity: o.quantity, last_options_json: o.options_json, last_order_id: o.order_id, last_ordered_at: t, updated_at: t });
}
export async function deleteSavedDesign(env: Env, customerId: string, id: number): Promise<boolean> {
  if (env.DB) return ((await env.DB.prepare('DELETE FROM saved_designs WHERE id = ?1 AND customer_id = ?2').bind(id, customerId).run()).meta.changes ?? 0) > 0;
  const n = mem.savedDesigns.length; mem.savedDesigns = mem.savedDesigns.filter((c) => !(c.id === id && c.customer_id === customerId)); return mem.savedDesigns.length < n;
}

// ---- site switches (Peter, Nov 14 2026) ---------------------------------------------------------
// Owner switches from /counter/settings, one row per key. A key with no row has never been set.
export interface SettingRow { key: string; value: string; updated_at: string; updated_by: string }
export async function getSetting(env: Env, key: string): Promise<SettingRow | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM site_settings WHERE key = ?1').bind(key).first<SettingRow>()) ?? null;
  return mem.settings.get(key) ?? null;
}
export async function setSetting(env: Env, key: string, value: string, by: string): Promise<SettingRow> {
  const row: SettingRow = { key, value, updated_at: now(), updated_by: by };
  if (env.DB) await env.DB.prepare('INSERT INTO site_settings (key, value, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by').bind(row.key, row.value, row.updated_at, row.updated_by).run();
  else mem.settings.set(key, row);
  return row;
}

// ---- add-ons and insurance ----------------------------------------------------------------------
// The catalog the owners edit at /counter/rules (boxes, packing, services) and the insurance terms,
// kept as rows of one table; lib/addons.ts prices against it. Until the first save the table is empty
// and the seed file stands in. order_addons holds what was actually sold, for the reports.
export interface AddonRow { code: string; kind: 'box' | 'packing' | 'service'; name: string; price: number; active: number; sort: number }
interface RawAddonRow extends Omit<AddonRow, 'kind'> { kind: string; updated_at: string }
export interface AddonsSaved { insurance: { included_usd: number; per_100_usd: number; minimum_usd: number; max_declared_usd: number }; online_fee: { percent: number; flat: number }; sales_tax: { percent: number }; items: AddonRow[]; updated_at: string | null }
const INS_KEYS = ['included_usd', 'per_100_usd', 'minimum_usd', 'max_declared_usd'] as const;
const FEE_KEYS = ['percent', 'flat'] as const;
let addonsCache: { at: number; value: AddonsSaved | null } | null = null;

export async function loadAddons(env: Env, fresh = false): Promise<AddonsSaved | null> {
  if (!fresh && addonsCache && Date.now() - addonsCache.at < RULES_TTL) return addonsCache.value;
  const rows: RawAddonRow[] = env.DB ? (await env.DB.prepare('SELECT * FROM addons ORDER BY sort, code').all<RawAddonRow>()).results : mem.addons;
  let value: AddonsSaved | null = null;
  if (rows.length) {
    const setting = (k: string, d: number) => rows.find((r) => r.kind === 'setting' && r.code === k)?.price ?? d;
    value = {
      insurance: { included_usd: setting('included_usd', 100), per_100_usd: setting('per_100_usd', 1.25), minimum_usd: setting('minimum_usd', 2.75), max_declared_usd: setting('max_declared_usd', 5000) },
      online_fee: { percent: setting('fee_percent', 3.5), flat: setting('fee_flat', 0) },
      sales_tax: { percent: setting('tax_percent', 10.99) }, // a catalog saved before v1.45.0 has no row: the seed file's rate
      items: rows.filter((r) => r.kind !== 'setting').map(({ code, kind, name, price, active, sort }) => ({ code, kind: kind as AddonRow['kind'], name, price, active, sort })),
      updated_at: rows.map((r) => r.updated_at).sort().pop() ?? null,
    };
  }
  addonsCache = { at: Date.now(), value };
  return value;
}

export async function saveAddons(env: Env, c: { insurance: AddonsSaved['insurance']; online_fee: AddonsSaved['online_fee']; sales_tax: AddonsSaved['sales_tax']; items: AddonRow[] }): Promise<AddonsSaved> {
  const t = now();
  const rows: RawAddonRow[] = [
    ...INS_KEYS.map((k) => ({ code: k, kind: 'setting', name: k, price: c.insurance[k], active: 1, sort: 0, updated_at: t })),
    ...FEE_KEYS.map((k) => ({ code: `fee_${k}`, kind: 'setting', name: `fee_${k}`, price: c.online_fee[k], active: 1, sort: 0, updated_at: t })),
    { code: 'tax_percent', kind: 'setting', name: 'tax_percent', price: c.sales_tax.percent, active: 1, sort: 0, updated_at: t },
    ...c.items.map((i) => ({ ...i, kind: i.kind as string, active: i.active ? 1 : 0, updated_at: t })),
  ];
  if (env.DB) {
    const ins = env.DB.prepare('INSERT INTO addons (code, kind, name, price, active, sort, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)');
    await env.DB.batch([env.DB.prepare('DELETE FROM addons'), ...rows.map((r) => ins.bind(r.code, r.kind, r.name, r.price, r.active, r.sort, r.updated_at))]);
  } else {
    mem.addons = rows;
  }
  addonsCache = null;
  return (await loadAddons(env, true))!;
}

/** Record what was sold with a label, once, when the label is bought. */
export async function recordOrderAddons(env: Env, order: Order) {
  const lines = [...(order.addons ?? []).map((l) => ({ code: l.code, name: l.name, qty: l.qty, unit_price: l.unit_price, total: l.total })),
    ...(order.insurance ? [{ code: 'insurance', name: `Insurance to $${order.insurance.declared_usd}`, qty: 1, unit_price: order.insurance.fee, total: order.insurance.fee }] : [])];
  if (!lines.length) return;
  const t = now();
  if (env.DB) {
    const already = await env.DB.prepare('SELECT 1 FROM order_addons WHERE order_id = ?1 LIMIT 1').bind(order.id).first();
    if (already) return;
    const ins = env.DB.prepare('INSERT INTO order_addons (order_id, code, name, qty, unit_price, total, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)');
    await env.DB.batch(lines.map((l) => ins.bind(order.id, l.code, l.name, l.qty, l.unit_price, l.total, t)));
  } else {
    if (mem.orderAddons.some((l) => l.order_id === order.id)) return;
    for (const l of lines) mem.orderAddons.push({ order_id: order.id, ...l, created_at: t });
  }
}

// ---- retail rules -----------------------------------------------------------------------------
// The markup between carrier cost and the price customers see, editable at /counter/rules without a
// deploy. Rows: scope "default" (one), "carrier" (match USPS, UPS, FedEx, DHL) or "service" (match the
// exact service name). The two switches live as rows too, scope "setting", match "enabled" or
// "round_to_99", so the table needs no second table and no new columns. Until the first save the
// table is empty and pricing.ts falls back to src/data/ratepro.json.
export interface RuleRow {
  id?: number;
  scope: 'default' | 'carrier' | 'service';
  match: string | null;
  percent: number | null;
  flat: number | null;
  price: number | null;
  active: number;
}
export interface RulesConfig { enabled: boolean; round_to_99: boolean; rules: RuleRow[]; updated_at: string | null }

interface RawRuleRow { id: number; scope: string; match: string | null; percent: number | null; flat: number | null; price: number | null; active: number; updated_at: string }

let rulesCache: { at: number; value: RulesConfig | null } | null = null;
const RULES_TTL = 60_000; // a saved change reaches every running copy of the site within a minute

/** The saved rules, or null when nothing has been saved yet. Cached for a minute per running instance. */
export async function loadRules(env: Env, fresh = false): Promise<RulesConfig | null> {
  if (!fresh && rulesCache && Date.now() - rulesCache.at < RULES_TTL) return rulesCache.value;
  let rows: RawRuleRow[];
  if (env.DB) rows = (await env.DB.prepare('SELECT * FROM retail_rules ORDER BY id').all<RawRuleRow>()).results;
  else rows = mem.rules;
  let value: RulesConfig | null = null;
  if (rows.length) {
    const setting = (k: string) => rows.find((r) => r.scope === 'setting' && r.match === k);
    value = {
      enabled: !!setting('enabled')?.active,
      round_to_99: !!setting('round_to_99')?.active,
      rules: rows.filter((r) => r.scope !== 'setting').map(({ id, scope, match, percent, flat, price, active }) => ({ id, scope: scope as RuleRow['scope'], match, percent, flat, price, active })),
      updated_at: rows.map((r) => r.updated_at).sort().pop() ?? null,
    };
  }
  rulesCache = { at: Date.now(), value };
  return value;
}

/** Replace every rule at once. The editor always sends the whole table, so there is no partial state. */
export async function saveRules(env: Env, c: { enabled: boolean; round_to_99: boolean; rules: RuleRow[] }): Promise<RulesConfig> {
  const t = now();
  const rows: Omit<RawRuleRow, 'id'>[] = [
    { scope: 'setting', match: 'enabled', percent: null, flat: null, price: null, active: c.enabled ? 1 : 0, updated_at: t },
    { scope: 'setting', match: 'round_to_99', percent: null, flat: null, price: null, active: c.round_to_99 ? 1 : 0, updated_at: t },
    ...c.rules.map((r) => ({ scope: r.scope, match: r.match, percent: r.percent, flat: r.flat, price: r.price, active: r.active ? 1 : 0, updated_at: t })),
  ];
  if (env.DB) {
    const ins = env.DB.prepare('INSERT INTO retail_rules (scope, match, percent, flat, price, active, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)');
    await env.DB.batch([env.DB.prepare('DELETE FROM retail_rules'), ...rows.map((r) => ins.bind(r.scope, r.match, r.percent, r.flat, r.price, r.active, r.updated_at))]);
  } else {
    mem.rules = rows.map((r, i) => ({ id: i + 1, ...r }));
  }
  rulesCache = null;
  return (await loadRules(env, true))!;
}

// ---- customers --------------------------------------------------------------------------------
// One row per person we can tell apart: matched on email, else on mobile number. A walk-up who gave
// neither gets no customer row (two "John Smith"s must not merge); they are still found by name
// through the quotes table. Written on every order save, read by /counter/customers.
export interface CustomerRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  consent_sms: number;
  consent_email: number;
  signup_code: string | null;
  created_at: string;
  last_seen_at: string | null;
}

/** Digits only, US country code dropped, so 318-555-0100, (318) 555-0100 and +13185550100 all match. */
export function normalizePhone(p: string | null | undefined): string | null {
  const d = (p ?? '').replace(/\D/g, '');
  if (d.length < 10) return null;
  return d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
}
const normEmail = (e: string | null | undefined) => (e ?? '').trim().toLowerCase() || null;

function newCustomerId() {
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  return 'C-' + Array.from(bytes, (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
}

export async function findCustomer(env: Env, email: string | null, phone: string | null): Promise<CustomerRow | null> {
  if (!email && !phone) return null;
  if (env.DB) {
    return (await env.DB.prepare('SELECT * FROM customers WHERE (?1 IS NOT NULL AND email = ?1) OR (?2 IS NOT NULL AND phone = ?2) ORDER BY last_seen_at DESC LIMIT 1').bind(email, phone).first<CustomerRow>()) ?? null;
  }
  return [...mem.customers.values()].find((c) => (email && c.email === email) || (phone && c.phone === phone)) ?? null;
}

/** Create or refresh the customer for an order. Returns the id, or null when there is nothing to match on. */
export async function upsertCustomer(env: Env, c: { name: string; email?: string | null; phone?: string | null; sms?: boolean }): Promise<string | null> {
  const email = normEmail(c.email), phone = normalizePhone(c.phone);
  if (!email && !phone) return null;
  const t = now();
  const existing = await findCustomer(env, email, phone);
  const row: CustomerRow = existing
    ? { ...existing, name: c.name.trim() || existing.name, email: existing.email ?? email, phone: existing.phone ?? phone, consent_sms: existing.consent_sms || (c.sms && phone ? 1 : 0), consent_email: existing.consent_email || (email ? 1 : 0), last_seen_at: t }
    : { id: newCustomerId(), name: c.name.trim() || 'Customer', email, phone, consent_sms: c.sms && phone ? 1 : 0, consent_email: email ? 1 : 0, signup_code: null, created_at: t, last_seen_at: t };
  if (env.DB) {
    await env.DB.prepare('INSERT OR REPLACE INTO customers (id, name, email, phone, consent_sms, consent_email, signup_code, created_at, last_seen_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)')
      .bind(row.id, row.name, row.email, row.phone, row.consent_sms, row.consent_email, row.signup_code, row.created_at, row.last_seen_at).run();
  } else {
    mem.customers.set(row.id, row);
  }
  return row.id;
}

export interface CustomerHit extends CustomerRow { shipments: number; first_at: string | null; returning: boolean }

/** Search by any part of the name, the email, or the digits of a phone number. */
export async function searchCustomers(env: Env, q: string, limit = 50): Promise<{ customers: CustomerHit[]; unlinked: QuoteRow[] }> {
  const term = q.trim();
  if (!term) return { customers: [], unlinked: [] };
  const digits = term.replace(/\D/g, '');
  const like = `%${term.toLowerCase()}%`;
  let rows: CustomerRow[];
  let unlinked: QuoteRow[];
  if (env.DB) {
    // Fewer than three digits would match everyone, so the phone clause then gets a pattern no phone has.
    rows = (await env.DB.prepare(`SELECT * FROM customers WHERE LOWER(name) LIKE ?1 OR email LIKE ?1 OR phone LIKE ?2 ORDER BY last_seen_at DESC LIMIT ${limit}`).bind(like, digits.length >= 3 ? `%${digits}%` : 'x').all<CustomerRow>()).results;
    unlinked = (await env.DB.prepare(`SELECT * FROM quotes WHERE email IS NULL AND phone IS NULL AND LOWER(customer_name) LIKE ?1 ORDER BY created_at DESC LIMIT 20`).bind(like).all<QuoteRow>()).results;
  } else {
    rows = [...mem.customers.values()].filter((c) => c.name.toLowerCase().includes(term.toLowerCase()) || (c.email ?? '').includes(term.toLowerCase()) || (digits.length >= 3 && (c.phone ?? '').includes(digits)))
      .sort((a, b) => (b.last_seen_at ?? '').localeCompare(a.last_seen_at ?? '')).slice(0, limit);
    unlinked = [...mem.quotes.values()].filter((x) => !x.email && !x.phone && (x.customer_name ?? '').toLowerCase().includes(term.toLowerCase())).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 20);
  }
  const customers = await Promise.all(rows.map(async (c) => {
    const h = await customerQuotes(env, c);
    const real = h.filter((x) => x.status !== 'cancelled' && x.status !== 'voided');
    return { ...c, shipments: real.length, first_at: real.length ? real[real.length - 1].created_at : null, returning: real.length > 1 };
  }));
  return { customers, unlinked };
}

/** Every quote that belongs to this customer, newest first, with the shipment's tracking status when a label was bought. */
export async function customerQuotes(env: Env, c: CustomerRow): Promise<(QuoteRow & { shipment_status: string | null; tracking_number: string | null })[]> {
  if (env.DB) {
    return (await env.DB.prepare(
      `SELECT q.*, s.status AS shipment_status, s.tracking_number FROM quotes q LEFT JOIN shipments s ON s.id = q.id
       WHERE (?1 IS NOT NULL AND LOWER(q.email) = ?1) OR (?2 IS NOT NULL AND q.phone = ?2) ORDER BY q.created_at DESC LIMIT 200`).bind(c.email, c.phone).all<QuoteRow & { shipment_status: string | null; tracking_number: string | null }>()).results;
  }
  return [...mem.quotes.values()].filter((q) => (c.email && (q.email ?? '').toLowerCase() === c.email) || (c.phone && q.phone === c.phone))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((q) => ({ ...q, shipment_status: mem.shipments.get(q.id)?.status ?? null, tracking_number: mem.shipments.get(q.id)?.tracking_number ?? null }));
}

export async function getCustomer(env: Env, id: string): Promise<CustomerRow | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM customers WHERE id = ?1').bind(id).first<CustomerRow>()) ?? null;
  return mem.customers.get(id) ?? null;
}

/** Everyone, for the CSV the owners paste next to the Coupon Counter: phone first, since that is what it keys on. */
export async function allCustomers(env: Env): Promise<CustomerHit[]> {
  const rows: CustomerRow[] = env.DB
    ? (await env.DB.prepare('SELECT * FROM customers ORDER BY last_seen_at DESC LIMIT 5000').all<CustomerRow>()).results
    : [...mem.customers.values()].sort((a, b) => (b.last_seen_at ?? '').localeCompare(a.last_seen_at ?? ''));
  return Promise.all(rows.map(async (c) => {
    const real = (await customerQuotes(env, c)).filter((x) => x.status !== 'cancelled' && x.status !== 'voided');
    return { ...c, shipments: real.length, first_at: real.length ? real[real.length - 1].created_at : null, returning: real.length > 1 };
  }));
}

// ---- counter queue ----------------------------------------------------------------------------
// One row per order, written on every saveOrder(). The queue page lists these oldest first; the order
// itself (addresses, parcel, label) is still read from KV by code.
export interface QuoteRow {
  id: string;
  source: 'online' | 'counter';
  status: string;
  customer_name: string | null;
  email: string | null;
  phone: string | null;
  carrier: string;
  service: string;
  price: number;
  destination: string;
  international: number;
  staff: string | null;
  created_at: string;
  updated_at: string;
}

export const OPEN_QUOTE_STATUSES = ['awaiting_payment', 'reserved', 'labeled'];

export async function upsertQuote(env: Env, order: Order) {
  const d = order.destination;
  const row: QuoteRow = {
    id: order.id, source: order.source ?? 'online', status: order.status,
    customer_name: (order.account_name ? `${order.account_name}: ` : '') + (order.name?.trim() || d.contact_name || ''), email: normEmail(order.email), phone: normalizePhone(order.phone),
    carrier: order.rate.carrier, service: order.rate.service, price: order.total ?? order.rate.total_charge,
    destination: (order.kind === 'return'
      ? `Return from ${order.origin.city}, ${order.origin.state} to ${d.contact_name}`
      : `${d.contact_name}, ${d.city}, ${d.state} ${d.postal_code}${d.country_alpha2 !== 'US' ? ` ${d.country_alpha2}` : ''}`).replace(/\s+/g, ' ').trim(),
    international: order.international ? 1 : 0, staff: order.staff?.trim() || null,
    created_at: order.created_at, updated_at: now(),
  };
  if (env.DB) {
    await env.DB.prepare(
      `INSERT OR REPLACE INTO quotes (id, source, status, customer_name, email, phone, carrier, service, price, destination, international, staff, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`,
    ).bind(row.id, row.source, row.status, row.customer_name, row.email, row.phone, row.carrier, row.service, row.price, row.destination, row.international, row.staff, row.created_at, row.updated_at).run();
  } else {
    mem.quotes.set(row.id, row);
  }
  await upsertCustomer(env, { name: row.customer_name ?? '', email: row.email, phone: row.phone, sms: order.sms });
  return row;
}

/** What the counter sees: everything not yet printed, oldest first, then what was finished or dropped in the last day. */
export async function listQueue(env: Env): Promise<{ open: QuoteRow[]; done: QuoteRow[] }> {
  const since = new Date(Date.now() - DAY).toISOString();
  const marks = OPEN_QUOTE_STATUSES.map(() => '?').join(',');
  if (env.DB) {
    const open = (await env.DB.prepare(`SELECT * FROM quotes WHERE status IN (${marks}) ORDER BY created_at ASC LIMIT 200`).bind(...OPEN_QUOTE_STATUSES).all<QuoteRow>()).results;
    const done = (await env.DB.prepare(`SELECT * FROM quotes WHERE status NOT IN (${marks}) AND updated_at >= ? ORDER BY updated_at DESC LIMIT 50`).bind(...OPEN_QUOTE_STATUSES, since).all<QuoteRow>()).results;
    return { open, done };
  }
  const all = [...mem.quotes.values()];
  return {
    open: all.filter((q) => OPEN_QUOTE_STATUSES.includes(q.status)).sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(0, 200),
    done: all.filter((q) => !OPEN_QUOTE_STATUSES.includes(q.status) && q.updated_at >= since).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 50),
  };
}

// ---- shipments --------------------------------------------------------------------------------
export async function recordShipment(env: Env, order: Order, label: Label, paidVia: 'stripe' | 'pos' | 'mock' | 'account') {
  const t = now();
  const customer = await findCustomer(env, normEmail(order.email), normalizePhone(order.phone));
  const row: ShipmentRow = {
    id: order.id, customer_id: customer?.id ?? null,
    carrier: order.rate.carrier, service: order.rate.service, rate_id: order.rate.id, provider: order.rate.id.split(':')[0],
    origin_json: JSON.stringify(order.origin), destination_json: JSON.stringify(order.destination), parcel_json: JSON.stringify(order.parcel),
    billable_weight_lb: order.rate.billable_weight_lb ?? null,
    cost: label.cost || order.rate.cost, price: order.rate.total_charge, tax: 0, paid_via: paidVia,
    tracking_number: label.tracking_number, label_id: label.id, status: 'labeled', created_at: order.created_at, updated_at: t,
  };
  if (env.DB) {
    await env.DB.prepare(
      `INSERT OR REPLACE INTO shipments (id, customer_id, carrier, service, rate_id, provider, origin_json, destination_json, parcel_json, billable_weight_lb, cost, price, tax, paid_via, tracking_number, label_id, status, created_at, updated_at)
       VALUES (?1, ?19, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)`,
    ).bind(row.id, row.carrier, row.service, row.rate_id, row.provider, row.origin_json, row.destination_json, row.parcel_json, row.billable_weight_lb, row.cost, row.price, row.tax, row.paid_via, row.tracking_number, row.label_id, row.status, row.created_at, row.updated_at, row.customer_id).run();
  } else {
    mem.shipments.set(row.id, row);
  }
  await addTrackingEvents(env, row.id, [{ at: t, status: 'label_created', description: `Label created, ${row.service.toLowerCase().startsWith(row.carrier.toLowerCase()) ? row.service : `${row.carrier} ${row.service}`}` }]);
  await saveContacts(env, row.id, { email: order.email || null, phone: order.phone ?? null, sms_opt_in: !!order.sms && !!order.phone });
  return row;
}

/** Look a shipment up by its GP code or by tracking number. */
export async function findShipment(env: Env, q: string): Promise<ShipmentRow | null> {
  const code = q.trim().toUpperCase();
  const tracking = q.replace(/\s+/g, '').toUpperCase();
  if (env.DB) {
    return (await env.DB.prepare('SELECT * FROM shipments WHERE id = ?1 OR REPLACE(UPPER(tracking_number), " ", "") = ?2 LIMIT 1').bind(code, tracking).first<ShipmentRow>()) ?? null;
  }
  for (const s of mem.shipments.values()) if (s.id === code || (s.tracking_number ?? '').replace(/\s+/g, '').toUpperCase() === tracking) return s;
  return null;
}

export async function setShipmentStatus(env: Env, id: string, status: string) {
  if (env.DB) { await env.DB.prepare('UPDATE shipments SET status = ?2, updated_at = ?3 WHERE id = ?1').bind(id, status, now()).run(); return; }
  const s = mem.shipments.get(id);
  if (s) { s.status = status; s.updated_at = now(); }
}

/** Shipments that have not been delivered yet, oldest first; what the tracking poller and the staff exceptions list walk. */
export async function openShipments(env: Env, limit = 200): Promise<ShipmentRow[]> {
  const open = ['labeled', 'printed', 'in_transit', 'out_for_delivery', 'exception'];
  if (env.DB) {
    const r = await env.DB.prepare(`SELECT * FROM shipments WHERE status IN (${open.map(() => '?').join(',')}) ORDER BY updated_at ASC LIMIT ${limit}`).bind(...open).all<ShipmentRow>();
    return r.results;
  }
  return [...mem.shipments.values()].filter((s) => open.includes(s.status)).sort((a, b) => a.updated_at.localeCompare(b.updated_at)).slice(0, limit);
}

// ---- tracking events --------------------------------------------------------------------------
/** Stores events not seen before and returns them (empty when nothing was new). */
export async function addTrackingEvents(env: Env, shipmentId: string, events: TrackingEvent[]): Promise<TrackingEvent[]> {
  if (!events.length) return [];
  const existing = await listTrackingEvents(env, shipmentId);
  const seen = new Set(existing.map((e) => `${e.at}|${e.status}|${e.description}`));
  const fresh = events.filter((e) => !seen.has(`${e.at}|${e.status}|${e.description}`));
  if (!fresh.length) return [];
  if (env.DB) {
    const stmt = env.DB.prepare('INSERT INTO tracking_events (shipment_id, at, status, description, location) VALUES (?1, ?2, ?3, ?4, ?5)');
    await env.DB.batch(fresh.map((e) => stmt.bind(shipmentId, e.at, e.status, e.description, e.location ?? null)));
  } else {
    const list = mem.events.get(shipmentId) ?? [];
    for (const e of fresh) list.push({ ...e, id: mem.seq++ });
    mem.events.set(shipmentId, list);
  }
  // The newest event drives the shipment's status, except that a label event never moves it backwards.
  const latest = [...fresh].sort((a, b) => b.at.localeCompare(a.at))[0];
  if (latest.status !== 'label_created' && latest.status !== 'unknown') await setShipmentStatus(env, shipmentId, latest.status);
  return fresh;
}

export async function listTrackingEvents(env: Env, shipmentId: string): Promise<TrackingEvent[]> {
  if (env.DB) {
    const r = await env.DB.prepare('SELECT at, status, description, location FROM tracking_events WHERE shipment_id = ?1 ORDER BY at DESC').bind(shipmentId).all<TrackingEvent>();
    return r.results.map((e) => ({ ...e, location: e.location ?? undefined }));
  }
  return [...(mem.events.get(shipmentId) ?? [])].sort((a, b) => b.at.localeCompare(a.at)).map(({ id, ...e }) => e);
}

// ---- print queue ------------------------------------------------------------------------------
export async function queuePrint(env: Env, job: Pick<PrintJob, 'shipment_id' | 'kind' | 'payload'> & { printer?: string }): Promise<number> {
  const printer = job.printer ?? 'counter';
  if (env.DB) {
    const r = await env.DB.prepare('INSERT INTO print_queue (shipment_id, kind, payload, printer, queued_at) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id').bind(job.shipment_id, job.kind, job.payload, printer, now()).first<{ id: number }>();
    return r!.id;
  }
  const j: PrintJob = { id: mem.seq++, shipment_id: job.shipment_id, kind: job.kind, payload: job.payload, printer, queued_at: now(), printed_at: null };
  mem.jobs.push(j);
  return j.id;
}

/** Oldest unprinted job for a printer. The agent calls this every few seconds. */
export async function nextPrintJob(env: Env, printer = 'counter'): Promise<PrintJob | null> {
  if (env.DB) return (await env.DB.prepare('SELECT q.* FROM print_queue q LEFT JOIN print_failures f ON f.job_id = q.id WHERE q.printer = ?1 AND q.printed_at IS NULL AND f.job_id IS NULL ORDER BY q.id ASC LIMIT 1').bind(printer).first<PrintJob>()) ?? null;
  return mem.jobs.find((j) => j.printer === printer && !j.printed_at && !mem.printFailures.has(j.id)) ?? null;
}

export async function markPrinted(env: Env, id: number) {
  if (env.DB) { await env.DB.prepare('UPDATE print_queue SET printed_at = ?2 WHERE id = ?1 AND printed_at IS NULL').bind(id, now()).run(); return; }
  const j = mem.jobs.find((x) => x.id === id);
  if (j && !j.printed_at) j.printed_at = now();
}

export async function pendingPrintJobs(env: Env): Promise<PrintJob[]> {
  if (env.DB) return (await env.DB.prepare('SELECT q.* FROM print_queue q LEFT JOIN print_failures f ON f.job_id = q.id WHERE q.printed_at IS NULL AND f.job_id IS NULL ORDER BY q.id ASC LIMIT 50').all<PrintJob>()).results;
  return mem.jobs.filter((j) => !j.printed_at && !mem.printFailures.has(j.id));
}

// ---- drop-offs --------------------------------------------------------------------------------
export async function recordDropoff(env: Env, d: { barcode: string; carrier?: string | null; customer_name?: string; customer_phone?: string; accepted_by?: string; notes?: string; accepted_at?: string }): Promise<Dropoff> {
  const row: Omit<Dropoff, 'id'> = {
    barcode: d.barcode.replace(/\s+/g, '').toUpperCase(), carrier: d.carrier ?? carrierFromBarcode(d.barcode),
    customer_name: d.customer_name?.trim() || null, customer_phone: d.customer_phone?.trim() || null,
    accepted_by: d.accepted_by?.trim() || null, accepted_at: d.accepted_at ?? now(), handed_to_carrier_at: null, notes: d.notes?.trim() || null,
  };
  if (env.DB) {
    const r = await env.DB.prepare('INSERT INTO dropoffs (barcode, carrier, customer_name, customer_phone, accepted_by, accepted_at, notes) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id')
      .bind(row.barcode, row.carrier, row.customer_name, row.customer_phone, row.accepted_by, row.accepted_at, row.notes).first<{ id: number }>();
    return { id: r!.id, ...row };
  }
  const full = { id: mem.seq++, ...row };
  mem.dropoffs.unshift(full);
  return full;
}

// ---- returns drop-off requests (agenda item 27) --------------------------------------------
const RT_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newReturnCode() {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return 'RT-' + Array.from(b, (x) => RT_ALPHABET[x % RT_ALPHABET.length]).join('');
}
export async function createReturnRequest(env: Env, r: { customer_name: string; phone: string | null; email: string | null; carrier: string | null; label: ReturnRequest['label']; box: number; tracking: string | null; notes: string | null }): Promise<ReturnRequest> {
  const row: Omit<ReturnRequest, 'id'> = { code: newReturnCode(), created_at: now(), ...r, status: 'open', served_at: null, dropoff_id: null };
  if (env.DB) {
    const res = await env.DB.prepare('INSERT INTO return_requests (code, created_at, customer_name, phone, email, carrier, label, box, tracking, notes, status) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11) RETURNING id')
      .bind(row.code, row.created_at, row.customer_name, row.phone, row.email, row.carrier, row.label, row.box, row.tracking, row.notes, row.status).first<{ id: number }>();
    return { id: res!.id, ...row };
  }
  const full = { id: mem.seq++, ...row };
  mem.returns.unshift(full);
  return full;
}
export async function getReturnRequest(env: Env, code: string): Promise<ReturnRequest | null> {
  const c = code.trim().toUpperCase();
  if (!c) return null;
  if (env.DB) return (await env.DB.prepare('SELECT * FROM return_requests WHERE code = ?1').bind(c).first<ReturnRequest>()) ?? null;
  return mem.returns.find((r) => r.code === c) ?? null;
}
/** Open requests, oldest first: the people expected at the counter. Requests older than two weeks drop off the list. */
export async function listOpenReturns(env: Env): Promise<ReturnRequest[]> {
  const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
  if (env.DB) return (await env.DB.prepare("SELECT * FROM return_requests WHERE status = 'open' AND created_at >= ?1 ORDER BY created_at, id").bind(since).all<ReturnRequest>()).results;
  return mem.returns.filter((r) => r.status === 'open' && r.created_at >= since).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
}
export async function markReturnServed(env: Env, code: string, dropoff_id: number | null): Promise<ReturnRequest | null> {
  const r = await getReturnRequest(env, code);
  if (!r || r.status !== 'open') return r;
  const t = now();
  if (env.DB) await env.DB.prepare("UPDATE return_requests SET status = 'served', served_at = ?2, dropoff_id = ?3 WHERE code = ?1").bind(r.code, t, dropoff_id).run();
  else Object.assign(r, { status: 'served', served_at: t, dropoff_id });
  return { ...r, status: 'served', served_at: t, dropoff_id };
}

// ---- QR scans at the counter (v1.80.0) ------------------------------------------------------------
export async function logQrScan(env: Env, x: Omit<QrScan, 'id' | 'at'>): Promise<QrScan> {
  const row = { ...x, at: now() };
  if (env.DB) {
    const r = await env.DB.prepare('INSERT INTO qr_scans (at, by_name, kind, carrier, host, outcome, note) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id')
      .bind(row.at, row.by_name, row.kind, row.carrier, row.host, row.outcome, row.note).first<{ id: number }>();
    return { id: r!.id, ...row };
  }
  const full = { id: mem.seq++, ...row };
  mem.qrScans.unshift(full);
  return full;
}
/** The last `days` days of scans, newest first, and the counts the UPS ask needs: turned away by carrier. */
export async function qrScanStats(env: Env, days = 30): Promise<{ scans: QrScan[]; turned_away: Record<string, number>; printed: number; total: number }> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const scans = env.DB
    ? (await env.DB.prepare('SELECT * FROM qr_scans WHERE at >= ?1 ORDER BY id DESC LIMIT 500').bind(since).all<QrScan>()).results
    : mem.qrScans.filter((q) => q.at >= since);
  const turned_away: Record<string, number> = {};
  for (const q of scans) if (q.outcome === 'turned_away') turned_away[q.carrier ?? 'unknown'] = (turned_away[q.carrier ?? 'unknown'] ?? 0) + 1;
  return { scans, turned_away, printed: scans.filter((q) => q.outcome === 'printed').length, total: scans.length };
}

// ---- fulfillment at the store (to-do T29) ---------------------------------------------------------
export function newFulfillmentCode() {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return 'FO-' + Array.from(b, (x) => RT_ALPHABET[x % RT_ALPHABET.length]).join('');
}
export async function listProducts(env: Env, accountId: number): Promise<ProductRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM products WHERE account_id = ?1 ORDER BY bin, sku').bind(accountId).all<ProductRow>()).results;
  return mem.products.filter((p) => p.account_id === accountId).sort((a, b) => (a.bin ?? '').localeCompare(b.bin ?? '') || a.sku.localeCompare(b.sku));
}
export async function addProduct(env: Env, p: Pick<ProductRow, 'account_id' | 'sku' | 'name' | 'weight_lb' | 'length_in' | 'width_in' | 'height_in' | 'value_usd' | 'bin'>): Promise<ProductRow> {
  const t = now();
  const row: Omit<ProductRow, 'id'> = { ...p, on_hand: 0, active: 1, created_at: t, updated_at: t };
  if (env.DB) { const r = await env.DB.prepare('INSERT INTO products (account_id, sku, name, weight_lb, length_in, width_in, height_in, value_usd, on_hand, bin, active, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, 1, ?10, ?10) RETURNING id').bind(row.account_id, row.sku, row.name, row.weight_lb, row.length_in, row.width_in, row.height_in, row.value_usd, row.bin, t).first<{ id: number }>(); return { id: r!.id, ...row }; }
  const full = { id: mem.seq++, ...row }; mem.products.push(full); return full;
}
export async function updateProduct(env: Env, id: number, patch: Partial<Pick<ProductRow, 'name' | 'weight_lb' | 'length_in' | 'width_in' | 'height_in' | 'value_usd' | 'bin' | 'active'>>): Promise<ProductRow | null> {
  const keys = (Object.keys(patch) as (keyof typeof patch)[]).filter((k) => ['name', 'weight_lb', 'length_in', 'width_in', 'height_in', 'value_usd', 'bin', 'active'].includes(k));
  const t = now();
  if (env.DB) {
    if (keys.length) await env.DB.prepare(`UPDATE products SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(', ')}, updated_at = ?${keys.length + 2} WHERE id = ?1`).bind(id, ...keys.map((k) => patch[k] ?? null), t).run();
    return (await env.DB.prepare('SELECT * FROM products WHERE id = ?1').bind(id).first<ProductRow>()) ?? null;
  }
  const p = mem.products.find((x) => x.id === id); if (!p) return null;
  Object.assign(p, Object.fromEntries(keys.map((k) => [k, patch[k] ?? null])), { updated_at: t }); return p;
}
/** Stock in or out, with the move recorded. Never lets on_hand go below zero. */
export async function moveStock(env: Env, m: { product_id: number; account_id: number; qty: number; kind: StockMove['kind']; ref: string | null; by_name: string; note: string | null }): Promise<StockMove> {
  const row = { ...m, at: now() };
  if (env.DB) {
    await env.DB.batch([
      env.DB.prepare('UPDATE products SET on_hand = MAX(0, on_hand + ?2), updated_at = ?3 WHERE id = ?1').bind(m.product_id, m.qty, row.at),
      env.DB.prepare('INSERT INTO stock_moves (product_id, account_id, at, qty, kind, ref, by_name, note) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)').bind(m.product_id, m.account_id, row.at, m.qty, m.kind, m.ref, m.by_name, m.note),
    ]);
    return { id: 0, ...row };
  }
  const p = mem.products.find((x) => x.id === m.product_id); if (p) { p.on_hand = Math.max(0, p.on_hand + m.qty); p.updated_at = row.at; }
  const full = { id: mem.seq++, ...row }; mem.stockMoves.push(full); return full;
}
export async function addFulfillmentOrder(env: Env, o: Pick<FulfillmentOrder, 'code' | 'account_id' | 'source' | 'reference' | 'to_json' | 'lines_json' | 'notes' | 'by_name'>): Promise<FulfillmentOrder> {
  const row: Omit<FulfillmentOrder, 'id'> = { ...o, status: 'open', shipment_id: null, created_at: now(), shipped_at: null };
  if (env.DB) { const r = await env.DB.prepare('INSERT INTO fulfillment_orders (code, account_id, source, reference, to_json, lines_json, status, shipment_id, notes, created_at, shipped_at, by_name) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, ?8, ?9, NULL, ?10) RETURNING id').bind(row.code, row.account_id, row.source, row.reference, row.to_json, row.lines_json, row.status, row.notes, row.created_at, row.by_name).first<{ id: number }>(); return { id: r!.id, ...row }; }
  const full = { id: mem.seq++, ...row }; mem.fulfillmentOrders.unshift(full); return full;
}
export async function getFulfillmentOrder(env: Env, code: string): Promise<FulfillmentOrder | null> {
  const c = code.trim().toUpperCase(); if (!c) return null;
  if (env.DB) return (await env.DB.prepare('SELECT * FROM fulfillment_orders WHERE code = ?1').bind(c).first<FulfillmentOrder>()) ?? null;
  return mem.fulfillmentOrders.find((o) => o.code === c) ?? null;
}
/** Open orders oldest first; with all, the last 200 of every status newest first. */
export async function listFulfillmentOrders(env: Env, accountId: number, all = false): Promise<FulfillmentOrder[]> {
  if (env.DB) return (await env.DB.prepare(all ? 'SELECT * FROM fulfillment_orders WHERE account_id = ?1 ORDER BY created_at DESC LIMIT 200' : "SELECT * FROM fulfillment_orders WHERE account_id = ?1 AND status = 'open' ORDER BY created_at").bind(accountId).all<FulfillmentOrder>()).results;
  const rows = mem.fulfillmentOrders.filter((o) => o.account_id === accountId && (all || o.status === 'open'));
  return all ? rows.slice(0, 200) : [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at));
}
export async function updateFulfillmentOrder(env: Env, code: string, patch: Partial<Pick<FulfillmentOrder, 'status' | 'shipment_id' | 'notes' | 'shipped_at'>>): Promise<FulfillmentOrder | null> {
  const o = await getFulfillmentOrder(env, code); if (!o) return null;
  const keys = (Object.keys(patch) as (keyof typeof patch)[]);
  if (env.DB) await env.DB.prepare(`UPDATE fulfillment_orders SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(', ')} WHERE code = ?1`).bind(o.code, ...keys.map((k) => patch[k] ?? null)).run();
  else Object.assign(o, Object.fromEntries(keys.map((k) => [k, patch[k] ?? null])));
  return { ...o, ...patch } as FulfillmentOrder;
}
export async function addFee(env: Env, f: Pick<FeeRow, 'account_id' | 'kind' | 'qty' | 'unit_usd' | 'total' | 'ref' | 'by_name'>): Promise<FeeRow> {
  const row: Omit<FeeRow, 'id'> = { ...f, at: now(), statement_id: null };
  if (env.DB) { const r = await env.DB.prepare('INSERT INTO fulfillment_fees (account_id, at, kind, qty, unit_usd, total, ref, by_name) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) RETURNING id').bind(row.account_id, row.at, row.kind, row.qty, row.unit_usd, row.total, row.ref, row.by_name).first<{ id: number }>(); return { id: r!.id, ...row }; }
  const full = { id: mem.seq++, ...row }; mem.fees.push(full); return full;
}
export async function listFees(env: Env, accountId: number): Promise<FeeRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM fulfillment_fees WHERE account_id = ?1 ORDER BY at DESC LIMIT 500').bind(accountId).all<FeeRow>()).results;
  return mem.fees.filter((f) => f.account_id === accountId).sort((a, b) => b.at.localeCompare(a.at));
}
/** Unbilled fees as statement lines, so they ride on the same statement as the labels. Their ids start with FEE-. */
export async function accountOpenFees(env: Env, accountId: number): Promise<UnbilledLine[]> {
  const fees = (await listFees(env, accountId)).filter((f) => !f.statement_id);
  const name: Record<FeeRow['kind'], string> = { pick_pack: 'Pick and pack', receiving: 'Receiving', storage: 'Storage' };
  return fees.map((f) => ({ id: `FEE-${f.id}`, created_at: f.at, carrier: 'Fulfillment', service: `${name[f.kind]} × ${f.qty}`, to: f.ref ?? '', total: f.total })).sort((a, b) => a.created_at.localeCompare(b.created_at));
}

// ---- Pirate Ship benchmark log (to-do T26) -------------------------------------------------------
export async function logBenchmark(env: Env, b: { source: string; zone: number; weight_lb: number; store_price: number | null; benchmark: number }) {
  const row = { ...b, at: now(), at_or_under: b.store_price != null && b.store_price <= b.benchmark ? 1 : 0 };
  if (env.DB) { await env.DB.prepare('INSERT INTO benchmark_log (at, source, zone, weight_lb, store_price, benchmark, at_or_under) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)').bind(row.at, row.source, row.zone, row.weight_lb, row.store_price, row.benchmark, row.at_or_under).run(); return; }
  mem.benchmarks.push({ id: mem.seq++, ...row });
}
export async function benchmarkSummary(env: Env, start: string, end: string): Promise<{ quotes: number; at_or_under: number; share: number; avg_diff: number | null }> {
  type R = { n: number; under: number; diff: number | null };
  let r: R;
  if (env.DB) r = (await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(at_or_under), 0) AS under, AVG(store_price - benchmark) AS diff FROM benchmark_log WHERE at BETWEEN ?1 AND ?2 AND store_price IS NOT NULL').bind(start, end).first<R>())!;
  else { const rows = mem.benchmarks.filter((x) => x.at >= start && x.at <= end && x.store_price != null); r = { n: rows.length, under: rows.filter((x) => x.at_or_under).length, diff: rows.length ? rows.reduce((a, x) => a + (x.store_price! - x.benchmark), 0) / rows.length : null }; }
  return { quotes: r.n, at_or_under: r.under, share: r.n ? Math.round(r.under / r.n * 1000) / 10 : 0, avg_diff: r.diff == null ? null : Math.round(r.diff * 100) / 100 };
}

// ---- merchant returns portal (to-do T22) ------------------------------------------------------------
export function newReturnLinkToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
}
export async function addReturnLink(env: Env, l: { account_id: number; return_to_json: string; service: string | null; max_weight_lb: number; note: string | null }): Promise<ReturnLink> {
  const row = { ...l, token: newReturnLinkToken(), active: 1, created_at: now() };
  if (env.DB) { const r = await env.DB.prepare('INSERT INTO return_links (account_id, token, return_to_json, service, max_weight_lb, note, active, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7) RETURNING id').bind(row.account_id, row.token, row.return_to_json, row.service, row.max_weight_lb, row.note, row.created_at).first<{ id: number }>(); return { id: r!.id, ...row }; }
  const full = { id: mem.seq++, ...row }; mem.returnLinks.push(full); return full;
}
export async function getReturnLink(env: Env, token: string): Promise<ReturnLink | null> {
  if (!/^[0-9a-f]{24}$/.test(token)) return null;
  if (env.DB) return (await env.DB.prepare('SELECT * FROM return_links WHERE token = ?1').bind(token).first<ReturnLink>()) ?? null;
  return mem.returnLinks.find((l) => l.token === token) ?? null;
}
export async function listReturnLinks(env: Env, accountId: number): Promise<ReturnLink[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM return_links WHERE account_id = ?1 ORDER BY id').bind(accountId).all<ReturnLink>()).results;
  return mem.returnLinks.filter((l) => l.account_id === accountId);
}
export async function setReturnLinkActive(env: Env, accountId: number, id: number, active: boolean): Promise<boolean> {
  if (env.DB) return ((await env.DB.prepare('UPDATE return_links SET active = ?3 WHERE id = ?1 AND account_id = ?2').bind(id, accountId, active ? 1 : 0).run()).meta.changes ?? 0) > 0;
  const l = mem.returnLinks.find((x) => x.id === id && x.account_id === accountId); if (!l) return false; l.active = active ? 1 : 0; return true;
}

// ---- customer accounts online (to-do T20) ---------------------------------------------------------
export async function setCustomerName(env: Env, id: string, name: string, phone: string | null) {
  if (env.DB) { await env.DB.prepare('UPDATE customers SET name = ?2, phone = COALESCE(?3, phone) WHERE id = ?1').bind(id, name, phone).run(); return; }
  const c = mem.customers.get(id); if (c) { c.name = name; if (phone) c.phone = phone; }
}
export async function saveCustomerAddress(env: Env, a: { customer_id: string; label: string; address_json: string }): Promise<CustomerAddress> {
  const row = { ...a, created_at: now() };
  if (env.DB) { const r = await env.DB.prepare('INSERT INTO customer_addresses (customer_id, label, address_json, created_at) VALUES (?1, ?2, ?3, ?4) RETURNING id').bind(row.customer_id, row.label, row.address_json, row.created_at).first<{ id: number }>(); return { id: r!.id, ...row }; }
  const full = { id: mem.seq++, ...row }; mem.customerAddresses.push(full); return full;
}
export async function listCustomerAddresses(env: Env, customerId: string): Promise<CustomerAddress[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM customer_addresses WHERE customer_id = ?1 ORDER BY id').bind(customerId).all<CustomerAddress>()).results;
  return mem.customerAddresses.filter((a) => a.customer_id === customerId);
}
export async function getCustomerAddress(env: Env, customerId: string, id: number): Promise<CustomerAddress | null> {
  return (await listCustomerAddresses(env, customerId)).find((a) => a.id === id) ?? null;
}
export async function deleteCustomerAddress(env: Env, customerId: string, id: number): Promise<boolean> {
  if (env.DB) return ((await env.DB.prepare('DELETE FROM customer_addresses WHERE id = ?1 AND customer_id = ?2').bind(id, customerId).run()).meta.changes ?? 0) > 0;
  const n = mem.customerAddresses.length; mem.customerAddresses = mem.customerAddresses.filter((a) => !(a.id === id && a.customer_id === customerId)); return mem.customerAddresses.length < n;
}

// ---- recently tracked (Peter, Nov 14 2026) ------------------------------------------------------------
export interface TrackedRow { id: number; customer_id: string; query: string; carrier: string | null; label: string | null; tracked_at: string }
/** Remember a lookup for a signed-in customer; tracking the same thing again moves it to the top. */
export async function recordTracked(env: Env, t: { customer_id: string; query: string; carrier?: string | null; label?: string | null }): Promise<void> {
  const query = t.query.trim().toUpperCase().slice(0, 40), at = now();
  if (!query) return;
  if (env.DB) {
    await env.DB.prepare(`INSERT INTO customer_tracked (customer_id, query, carrier, label, tracked_at) VALUES (?1, ?2, ?3, ?4, ?5)
      ON CONFLICT (customer_id, query) DO UPDATE SET carrier = COALESCE(excluded.carrier, carrier), label = COALESCE(excluded.label, label), tracked_at = excluded.tracked_at`)
      .bind(t.customer_id, query, t.carrier ?? null, t.label ?? null, at).run();
    return;
  }
  const hit = mem.tracked.find((r) => r.customer_id === t.customer_id && r.query === query);
  if (hit) { hit.tracked_at = at; hit.carrier = t.carrier ?? hit.carrier; hit.label = t.label ?? hit.label; return; }
  mem.tracked.push({ id: mem.seq++, customer_id: t.customer_id, query, carrier: t.carrier ?? null, label: t.label ?? null, tracked_at: at });
}
export async function listTracked(env: Env, customerId: string, limit = 10): Promise<TrackedRow[]> {
  if (env.DB) return (await env.DB.prepare(`SELECT * FROM customer_tracked WHERE customer_id = ?1 ORDER BY tracked_at DESC LIMIT ${Math.min(50, limit)}`).bind(customerId).all<TrackedRow>()).results;
  return mem.tracked.filter((r) => r.customer_id === customerId).sort((a, b) => b.tracked_at.localeCompare(a.tracked_at)).slice(0, limit);
}
export async function removeTracked(env: Env, customerId: string, query: string): Promise<void> {
  const q = query.trim().toUpperCase();
  if (env.DB) { await env.DB.prepare('DELETE FROM customer_tracked WHERE customer_id = ?1 AND query = ?2').bind(customerId, q).run(); return; }
  mem.tracked = mem.tracked.filter((r) => !(r.customer_id === customerId && r.query === q));
}

// ---- passwords and email confirmation (Peter, Nov 14 2026) ---------------------------------------------
export interface LoginRow { customer_id: string; pw_hash: string | null; pw_salt: string | null; pw_iter: number | null; email_verified_at: string | null; updated_at: string }
export async function getLogin(env: Env, customerId: string): Promise<LoginRow | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM customer_logins WHERE customer_id = ?1').bind(customerId).first<LoginRow>()) ?? null;
  return mem.logins.get(customerId) ?? null;
}
/** Set or replace a customer's password hash. Callers must have proven the email first (a link) or be signed in. */
/** Put an email on a customer who had none (phone-only, Dec 5 2026), once the email is proven by its link. */
export async function setCustomerEmail(env: Env, id: string, email: string): Promise<void> {
  const e = normEmail(email);
  if (!e) return;
  if (env.DB) { await env.DB.prepare('UPDATE customers SET email = ?2, consent_email = 1 WHERE id = ?1 AND email IS NULL').bind(id, e).run(); return; }
  const c = mem.customers.get(id); if (c && !c.email) { c.email = e; c.consent_email = 1; }
}
export async function setPasswordHash(env: Env, customerId: string, h: { hash: string; salt: string; iter: number }): Promise<void> {
  const t = now();
  if (env.DB) {
    await env.DB.prepare(`INSERT INTO customer_logins (customer_id, pw_hash, pw_salt, pw_iter, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
      ON CONFLICT (customer_id) DO UPDATE SET pw_hash = excluded.pw_hash, pw_salt = excluded.pw_salt, pw_iter = excluded.pw_iter, updated_at = excluded.updated_at`).bind(customerId, h.hash, h.salt, h.iter, t).run();
    return;
  }
  const r = mem.logins.get(customerId);
  mem.logins.set(customerId, { customer_id: customerId, pw_hash: h.hash, pw_salt: h.salt, pw_iter: h.iter, email_verified_at: r?.email_verified_at ?? null, updated_at: t });
}
/** The customer just proved the email is theirs. */
export async function markEmailVerified(env: Env, customerId: string): Promise<void> {
  const t = now();
  if (env.DB) {
    await env.DB.prepare(`INSERT INTO customer_logins (customer_id, email_verified_at, updated_at) VALUES (?1, ?2, ?2)
      ON CONFLICT (customer_id) DO UPDATE SET email_verified_at = excluded.email_verified_at, updated_at = excluded.updated_at`).bind(customerId, t).run();
    return;
  }
  const r = mem.logins.get(customerId);
  mem.logins.set(customerId, { customer_id: customerId, pw_hash: r?.pw_hash ?? null, pw_salt: r?.pw_salt ?? null, pw_iter: r?.pw_iter ?? null, email_verified_at: t, updated_at: t });
}

// ---- marketing consent (Peter, Nov 14 2026) -----------------------------------------------------------
// Separate from customers.consent_email / consent_sms, which mean receipts and tracking messages.
export interface ConsentRow { id: number; customer_id: string; channel: 'email' | 'sms'; granted: number; contact: string | null; wording: string; source: string; at: string }
/** Log a yes or a no, with the wording the customer saw. Nothing is ever inferred or pre-ticked. */
export async function recordConsent(env: Env, c: { customer_id: string; channel: 'email' | 'sms'; granted: boolean; contact: string | null; wording: string; source: string }): Promise<void> {
  const row = { customer_id: c.customer_id, channel: c.channel, granted: c.granted ? 1 : 0, contact: c.contact, wording: c.wording, source: c.source, at: now() };
  if (env.DB) {
    await env.DB.prepare('INSERT INTO marketing_consents (customer_id, channel, granted, contact, wording, source, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
      .bind(row.customer_id, row.channel, row.granted, row.contact, row.wording, row.source, row.at).run();
    return;
  }
  mem.consents.push({ id: mem.seq++, ...row });
}
/** A customer's current marketing choices: the newest row per channel. Never asked means no. */
export async function marketingConsent(env: Env, customerId: string): Promise<{ email: boolean; sms: boolean }> {
  const rows: ConsentRow[] = env.DB
    ? (await env.DB.prepare('SELECT * FROM marketing_consents WHERE customer_id = ?1 ORDER BY at DESC, id DESC').bind(customerId).all<ConsentRow>()).results
    : mem.consents.filter((r) => r.customer_id === customerId).sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id);
  const latest = (ch: string) => rows.find((r) => r.channel === ch);
  return { email: latest('email')?.granted === 1, sms: latest('sms')?.granted === 1 };
}

// ---- intake photos (to-do T17): the rows; the bytes are in lib/photos.ts -----------------------------
export async function addPhotoRow(env: Env, p: Omit<PhotoRow, 'at'>): Promise<PhotoRow> {
  const row = { ...p, at: now() };
  if (env.DB) await env.DB.prepare('INSERT INTO shipment_photos (id, shipment_id, content_type, bytes, caption, by_name, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)').bind(row.id, row.shipment_id, row.content_type, row.bytes, row.caption, row.by_name, row.at).run();
  else mem.photos.push(row);
  return row;
}
/** A shipment's photos oldest first, or one photo by id. */
export async function listPhotoRows(env: Env, shipmentId: string | null, id?: string): Promise<PhotoRow[]> {
  if (env.DB) return (await (id ? env.DB.prepare('SELECT * FROM shipment_photos WHERE id = ?1').bind(id) : env.DB.prepare('SELECT * FROM shipment_photos WHERE shipment_id = ?1 ORDER BY at, id').bind(shipmentId)).all<PhotoRow>()).results;
  return mem.photos.filter((p) => (id ? p.id === id : p.shipment_id === shipmentId));
}
export async function deletePhotoRow(env: Env, id: string): Promise<boolean> {
  if (env.DB) return ((await env.DB.prepare('DELETE FROM shipment_photos WHERE id = ?1').bind(id).run()).meta.changes ?? 0) > 0;
  const n = mem.photos.length; mem.photos = mem.photos.filter((p) => p.id !== id); return mem.photos.length < n;
}

// ---- pickups (to-do T15) ---------------------------------------------------------------------------
const PU_COLS = ['code', 'account_id', 'account_name', 'created_at', 'scheduled_date', 'window', 'address_json', 'phone', 'packages', 'notes', 'fee_usd', 'status', 'driver', 'on_the_way_at', 'texted_at', 'picked_up_at', 'by_name'] as const;
export function newPickupCode() {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return 'PU-' + Array.from(b, (x) => RT_ALPHABET[x % RT_ALPHABET.length]).join('');
}
export async function createPickup(env: Env, p: Pick<PickupRow, 'code' | 'account_id' | 'account_name' | 'scheduled_date' | 'window' | 'address_json' | 'phone' | 'packages' | 'notes' | 'fee_usd' | 'by_name'>): Promise<PickupRow> {
  const row: Omit<PickupRow, 'id'> = { ...p, created_at: now(), status: 'scheduled', driver: null, on_the_way_at: null, texted_at: null, picked_up_at: null };
  if (env.DB) {
    const r = await env.DB.prepare(`INSERT INTO pickups (${PU_COLS.join(', ')}) VALUES (${PU_COLS.map((_, i) => `?${i + 1}`).join(', ')}) RETURNING id`).bind(...PU_COLS.map((k) => row[k])).first<{ id: number }>();
    return { id: r!.id, ...row };
  }
  const full = { id: mem.seq++, ...row };
  mem.pickups.unshift(full);
  return full;
}
export async function getPickup(env: Env, code: string): Promise<PickupRow | null> {
  const c = code.trim().toUpperCase();
  if (!c) return null;
  if (env.DB) return (await env.DB.prepare('SELECT * FROM pickups WHERE code = ?1').bind(c).first<PickupRow>()) ?? null;
  return mem.pickups.find((x) => x.code === c) ?? null;
}
/** A day's route: morning first, then afternoon, oldest scheduled first. Without a date, every pickup from today on. */
export async function listPickups(env: Env, date?: string): Promise<PickupRow[]> {
  const order = (a: PickupRow, b: PickupRow) => a.scheduled_date.localeCompare(b.scheduled_date) || (a.window === b.window ? 0 : a.window === 'morning' ? -1 : 1) || a.id - b.id;
  if (env.DB) {
    const sql = date ? 'SELECT * FROM pickups WHERE scheduled_date = ?1' : 'SELECT * FROM pickups WHERE scheduled_date >= ?1';
    return (await env.DB.prepare(sql).bind(date ?? now().slice(0, 10)).all<PickupRow>()).results.sort(order);
  }
  const from = now().slice(0, 10);
  return mem.pickups.filter((p) => (date ? p.scheduled_date === date : p.scheduled_date >= from)).sort(order);
}
/** The account's most recent pickup, to prefill the address. */
export async function lastPickupFor(env: Env, accountId: number): Promise<PickupRow | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM pickups WHERE account_id = ?1 ORDER BY id DESC LIMIT 1').bind(accountId).first<PickupRow>()) ?? null;
  return mem.pickups.find((p) => p.account_id === accountId) ?? null;
}
export async function pickupsForAccount(env: Env, accountId: number, limit = 50): Promise<PickupRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM pickups WHERE account_id = ?1 ORDER BY scheduled_date DESC, id DESC LIMIT ?2').bind(accountId, limit).all<PickupRow>()).results;
  return mem.pickups.filter((p) => p.account_id === accountId).slice(0, limit);
}
export async function updatePickup(env: Env, code: string, patch: Partial<Omit<PickupRow, 'id' | 'code' | 'created_at'>>): Promise<PickupRow | null> {
  const p = await getPickup(env, code);
  if (!p) return null;
  const keys = (Object.keys(patch) as (keyof typeof patch)[]).filter((k) => (PU_COLS as readonly string[]).includes(k) && !['code', 'created_at'].includes(k));
  if (!keys.length) return p;
  if (env.DB) await env.DB.prepare(`UPDATE pickups SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(', ')} WHERE code = ?1`).bind(p.code, ...keys.map((k) => patch[k] ?? null)).run();
  else Object.assign(p, Object.fromEntries(keys.map((k) => [k, patch[k] ?? null])));
  return { ...p, ...Object.fromEntries(keys.map((k) => [k, patch[k] ?? null])) } as PickupRow;
}

// ---- claims (to-do T13) ---------------------------------------------------------------------------
const CL_COLS = ['code', 'shipment_id', 'created_at', 'updated_at', 'kind', 'carrier', 'tracking_number', 'declared_usd', 'postage_usd', 'claimed_usd', 'insured', 'customer_name', 'customer_email', 'customer_phone', 'status', 'carrier_claim_number', 'filed_at', 'decided_at', 'carrier_paid_usd', 'customer_refund_usd', 'refund_via', 'refunded_at', 'customer_notified_at', 'closed_at', 'notes', 'by_name'] as const;
export function newClaimCode() {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return 'CL-' + Array.from(b, (x) => RT_ALPHABET[x % RT_ALPHABET.length]).join('');
}
export async function createClaim(env: Env, c: Pick<ClaimRow, 'code' | 'shipment_id' | 'kind' | 'carrier' | 'tracking_number' | 'declared_usd' | 'postage_usd' | 'claimed_usd' | 'insured' | 'customer_name' | 'customer_email' | 'customer_phone' | 'notes' | 'by_name'>): Promise<ClaimRow> {
  const t = now();
  const row: Omit<ClaimRow, 'id'> = { ...c, created_at: t, updated_at: t, status: 'open', carrier_claim_number: null, filed_at: null, decided_at: null, carrier_paid_usd: null, customer_refund_usd: null, refund_via: null, refunded_at: null, customer_notified_at: null, closed_at: null };
  if (env.DB) {
    const r = await env.DB.prepare(`INSERT INTO claims (${CL_COLS.join(', ')}) VALUES (${CL_COLS.map((_, i) => `?${i + 1}`).join(', ')}) RETURNING id`).bind(...CL_COLS.map((k) => row[k])).first<{ id: number }>();
    return { id: r!.id, ...row };
  }
  const full = { id: mem.seq++, ...row };
  mem.claims.unshift(full);
  return full;
}
export async function getClaim(env: Env, code: string): Promise<ClaimRow | null> {
  const c = code.trim().toUpperCase();
  if (!c) return null;
  if (env.DB) return (await env.DB.prepare('SELECT * FROM claims WHERE code = ?1').bind(c).first<ClaimRow>()) ?? null;
  return mem.claims.find((x) => x.code === c) ?? null;
}
/** Open claims newest first; with all, closed ones too. */
export async function listClaims(env: Env, all = false): Promise<ClaimRow[]> {
  if (env.DB) return (await env.DB.prepare(`SELECT * FROM claims ${all ? '' : "WHERE status != 'closed'"} ORDER BY created_at DESC, id DESC`).all<ClaimRow>()).results;
  return mem.claims.filter((x) => all || x.status !== 'closed').sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
}
export async function updateClaim(env: Env, code: string, patch: Partial<Omit<ClaimRow, 'id' | 'code' | 'created_at'>>): Promise<ClaimRow | null> {
  const c = await getClaim(env, code);
  if (!c) return null;
  const p = { ...patch, updated_at: now() };
  const keys = (Object.keys(p) as (keyof typeof p)[]).filter((k) => (CL_COLS as readonly string[]).includes(k) && !['code', 'created_at'].includes(k));
  if (env.DB) await env.DB.prepare(`UPDATE claims SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(', ')} WHERE code = ?1`).bind(c.code, ...keys.map((k) => p[k] ?? null)).run();
  else Object.assign(c, Object.fromEntries(keys.map((k) => [k, p[k] ?? null])));
  return { ...c, ...Object.fromEntries(keys.map((k) => [k, p[k] ?? null])) } as ClaimRow;
}



export async function getDropoff(env: Env, id: number): Promise<Dropoff | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM dropoffs WHERE id = ?1').bind(id).first<Dropoff>()) ?? null;
  return mem.dropoffs.find((d) => d.id === id) ?? null;
}

export async function findDropoffs(env: Env, barcode: string): Promise<Dropoff[]> {
  const b = barcode.replace(/\s+/g, '').toUpperCase();
  if (env.DB) return (await env.DB.prepare('SELECT * FROM dropoffs WHERE barcode = ?1 ORDER BY id DESC').bind(b).all<Dropoff>()).results;
  return mem.dropoffs.filter((d) => d.barcode === b);
}

export async function recentDropoffs(env: Env, limit = 50): Promise<Dropoff[]> {
  if (env.DB) return (await env.DB.prepare(`SELECT * FROM dropoffs ORDER BY id DESC LIMIT ${limit}`).all<Dropoff>()).results;
  return mem.dropoffs.slice(0, limit);
}

/** End of day: every drop-off accepted today that is not yet marked as handed to its carrier. */
export async function markDropoffsHanded(env: Env, carrier: string): Promise<number> {
  const t = now();
  if (env.DB) {
    const r = await env.DB.prepare('UPDATE dropoffs SET handed_to_carrier_at = ?2 WHERE carrier = ?1 AND handed_to_carrier_at IS NULL').bind(carrier, t).run();
    return r.meta.changes ?? 0;
  }
  let n = 0;
  for (const d of mem.dropoffs) if (d.carrier === carrier && !d.handed_to_carrier_at) { d.handed_to_carrier_at = t; n++; }
  return n;
}

/** Bump updated_at without changing status, so a poll that found nothing new is not repeated right away. */
export async function touchShipment(env: Env, id: string) {
  if (env.DB) { await env.DB.prepare('UPDATE shipments SET updated_at = ?2 WHERE id = ?1').bind(id, now()).run(); return; }
  const s = mem.shipments.get(id);
  if (s) s.updated_at = now();
}

export interface ExceptionRow {
  id: string;
  carrier: string;
  service: string;
  tracking_number: string | null;
  status: string;
  to: string;
  created_at: string;
  last_event_at: string | null;
  last_description: string | null;
  reason: 'exception' | 'returned' | 'stuck' | 'not_scanned';
  days: number;
}

const DAY = 86_400_000;
/** Staff list of anything that needs a human: carrier exceptions, returns, no scan after a label, or no movement for a week. */
export async function listExceptions(env: Env): Promise<ExceptionRow[]> {
  const open = await openShipments(env, 500);
  const rows: ExceptionRow[] = [];
  for (const s of open) {
    const events = await listTrackingEvents(env, s.id);
    const moving = events.filter((e) => e.status !== 'label_created');
    const last = moving[0] ?? events[0] ?? null;
    const since = new Date(last?.at ?? s.created_at).getTime();
    const days = Math.floor((Date.now() - since) / DAY);
    let reason: ExceptionRow['reason'] | null = null;
    if (s.status === 'exception') reason = 'exception';
    else if (s.status === 'returned') reason = 'returned';
    else if (!moving.length && days >= 3) reason = 'not_scanned';
    else if (moving.length && days >= 7) reason = 'stuck';
    if (!reason) continue;
    const d = JSON.parse(s.destination_json);
    rows.push({ id: s.id, carrier: s.carrier, service: s.service, tracking_number: s.tracking_number, status: s.status, to: `${d.contact_name}, ${d.city}, ${d.state} ${d.postal_code}`.trim(), created_at: s.created_at, last_event_at: last?.at ?? null, last_description: last?.description ?? null, reason, days });
  }
  const order = { exception: 0, returned: 1, stuck: 2, not_scanned: 3 };
  return rows.sort((a, b) => order[a.reason] - order[b.reason] || b.days - a.days);
}

// ---- contacts and notifications --------------------------------------------------------------
export interface Contacts { email: string | null; phone: string | null; sms_opt_in: boolean }

export async function saveContacts(env: Env, shipmentId: string, c: Contacts) {
  if (env.DB) { await env.DB.prepare('INSERT OR REPLACE INTO shipment_contacts (shipment_id, email, phone, sms_opt_in) VALUES (?1, ?2, ?3, ?4)').bind(shipmentId, c.email, c.phone, c.sms_opt_in ? 1 : 0).run(); return; }
  mem.contacts.set(shipmentId, c);
}

export async function getContacts(env: Env, shipmentId: string): Promise<Contacts | null> {
  if (env.DB) {
    const r = await env.DB.prepare('SELECT email, phone, sms_opt_in FROM shipment_contacts WHERE shipment_id = ?1').bind(shipmentId).first<{ email: string | null; phone: string | null; sms_opt_in: number }>();
    return r ? { email: r.email, phone: r.phone, sms_opt_in: !!r.sms_opt_in } : null;
  }
  return mem.contacts.get(shipmentId) ?? null;
}

export async function notificationSent(env: Env, shipmentId: string, status: string): Promise<boolean> {
  if (env.DB) return !!(await env.DB.prepare('SELECT 1 FROM notifications WHERE shipment_id = ?1 AND status = ?2').bind(shipmentId, status).first());
  return mem.notified.has(`${shipmentId}|${status}`);
}

export async function recordNotification(env: Env, shipmentId: string, status: string, channels: string) {
  if (env.DB) { await env.DB.prepare('INSERT OR IGNORE INTO notifications (shipment_id, status, channels, sent_at) VALUES (?1, ?2, ?3, ?4)').bind(shipmentId, status, channels, now()).run(); return; }
  mem.notified.add(`${shipmentId}|${status}`);
}

export async function getShipment(env: Env, id: string): Promise<ShipmentRow | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM shipments WHERE id = ?1').bind(id).first<ShipmentRow>()) ?? null;
  return mem.shipments.get(id) ?? null;
}

// ---- reports -----------------------------------------------------------------------------------
// Daily shipments and margin, by carrier, busiest hours, returning customers, drop-offs, and the
// rows needed to reconcile against each carrier's invoice. Dates are ISO day strings, inclusive.
export interface ReportLine { shipments: number; revenue: number; cost: number; margin: number }
export interface Report {
  from: string; to: string;
  total: ReportLine;
  by_day: (ReportLine & { day: string })[];
  by_carrier: (ReportLine & { carrier: string })[];
  by_service: (ReportLine & { carrier: string; service: string })[];
  by_hour: { hour: number; shipments: number }[];       // 0..23, shop local time is applied in the browser
  by_weekday: { weekday: number; shipments: number }[]; // 0 Sunday .. 6 Saturday
  status: { status: string; shipments: number }[];
  returning: { customers: number; returning: number; share: number };
  dropoffs: { carrier: string; count: number }[];
  addons: { lines: number; revenue: number; by_item: { name: string; qty: number; revenue: number }[] };
  rows: { id: string; created_at: string; carrier: string; service: string; tracking_number: string | null; provider: string; cost: number; price: number; paid_via: string | null; status: string; email: string | null }[];
}

// ---- the figures an acquirer asks for (to-do T24) -------------------------------------------------
export interface AcquirerFigures {
  by_week: { week: string; shipments: number; revenue: number; margin: number }[];   // week = the Monday, YYYY-MM-DD
  mix: { source: string; shipments: number; revenue: number; share: number }[];      // pos, stripe, account, other
  accounts: { total: ReportLine; share: number; by_account: (ReportLine & { account_id: number; business_name: string })[] };
  claims: { opened: number; refunded: number; refunded_usd: number };
  benchmark: { quotes: number; at_or_under: number; share: number; avg_diff: number | null };  // against Pirate Ship (T26)
}
export async function acquirerFigures(env: Env, from: string, to: string): Promise<AcquirerFigures> {
  const start = `${from}T00:00:00.000Z`, end = `${to}T23:59:59.999Z`;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  type S = { id: string; created_at: string; cost: number; price: number; paid_via: string | null; account_id: number | null; business_name: string | null };
  let ships: S[]; let claims: ClaimRow[];
  if (env.DB) {
    ships = (await env.DB.prepare(`SELECT s.id, s.created_at, s.cost, s.price, s.paid_via, b.account_id, a.business_name FROM shipments s LEFT JOIN shipment_billing b ON b.shipment_id = s.id LEFT JOIN accounts a ON a.id = b.account_id WHERE s.created_at BETWEEN ?1 AND ?2 AND s.status != 'voided'`).bind(start, end).all<S>()).results;
    claims = (await env.DB.prepare('SELECT * FROM claims WHERE created_at BETWEEN ?1 AND ?2 OR (refunded_at BETWEEN ?1 AND ?2)').bind(start, end).all<ClaimRow>()).results;
  } else {
    ships = [...mem.shipments.values()].filter((s) => s.created_at >= start && s.created_at <= end && s.status !== 'voided').map((s) => { const b = mem.billing.get(s.id); const a = b ? mem.accounts.find((x) => x.id === b.account_id) : null; return { id: s.id, created_at: s.created_at, cost: s.cost, price: s.price, paid_via: s.paid_via, account_id: b?.account_id ?? null, business_name: a?.business_name ?? null }; });
    claims = mem.claims.filter((c) => (c.created_at >= start && c.created_at <= end) || (c.refunded_at != null && c.refunded_at >= start && c.refunded_at <= end));
  }
  const line = (): ReportLine => ({ shipments: 0, revenue: 0, cost: 0, margin: 0 });
  const add = (l: ReportLine, s: S) => { l.shipments++; l.revenue += s.price; l.cost += s.cost; l.margin += s.price - s.cost; };
  const round = <T extends ReportLine>(l: T): T => { l.revenue = r2(l.revenue); l.cost = r2(l.cost); l.margin = r2(l.margin); return l; };
  // Weeks, Monday-based, so a trend line has one point per week.
  const monday = (iso: string) => { const d = new Date(iso); const day = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - day); return d.toISOString().slice(0, 10); };
  const weeks = new Map<string, ReportLine>();
  const mix = new Map<string, ReportLine>();
  const accts = new Map<number, ReportLine & { account_id: number; business_name: string }>();
  const total = line(), accountTotal = line();
  for (const s of ships) {
    add(total, s);
    const w = monday(s.created_at); if (!weeks.has(w)) weeks.set(w, line()); add(weeks.get(w)!, s);
    const src = s.account_id != null ? 'account' : s.paid_via === 'stripe' ? 'online' : s.paid_via === 'pos' ? 'counter' : s.paid_via === 'mock' ? 'online' : 'other';
    if (!mix.has(src)) mix.set(src, line()); add(mix.get(src)!, s);
    if (s.account_id != null) { add(accountTotal, s); if (!accts.has(s.account_id)) accts.set(s.account_id, { ...line(), account_id: s.account_id, business_name: s.business_name ?? `#${s.account_id}` }); add(accts.get(s.account_id)!, s); }
  }
  const refunded = claims.filter((c) => c.refunded_at && c.refunded_at >= start && c.refunded_at <= end);
  return {
    by_week: [...weeks].sort(([a], [b]) => a.localeCompare(b)).map(([week, l]) => ({ week, shipments: l.shipments, revenue: r2(l.revenue), margin: r2(l.margin) })),
    mix: [...mix].map(([source, l]) => ({ source, shipments: l.shipments, revenue: r2(l.revenue), share: total.revenue ? r2(l.revenue / total.revenue * 100) : 0 })).sort((a, b) => b.revenue - a.revenue),
    accounts: { total: round(accountTotal), share: total.revenue ? r2(accountTotal.revenue / total.revenue * 100) : 0, by_account: [...accts.values()].map(round).sort((a, b) => b.revenue - a.revenue) },
    claims: { opened: claims.filter((c) => c.created_at >= start && c.created_at <= end).length, refunded: refunded.length, refunded_usd: r2(refunded.reduce((a, c) => a + (c.customer_refund_usd ?? 0), 0)) },
    benchmark: await benchmarkSummary(env, start, end),
  };
}

export async function report(env: Env, from: string, to: string): Promise<Report> {
  const start = `${from}T00:00:00.000Z`, end = `${to}T23:59:59.999Z`;
  let rows: Report['rows'];
  let dropRows: { carrier: string | null }[];
  let emails: { email: string | null; n: number }[];
  let addonRows: { name: string; qty: number; total: number }[];
  if (env.DB) {
    addonRows = (await env.DB.prepare('SELECT name, qty, total FROM order_addons WHERE created_at BETWEEN ?1 AND ?2').bind(start, end).all<{ name: string; qty: number; total: number }>()).results;
    rows = (await env.DB.prepare(
      `SELECT s.id, s.created_at, s.carrier, s.service, s.tracking_number, s.provider, s.cost, s.price, s.paid_via, s.status, c.email
       FROM shipments s LEFT JOIN shipment_contacts c ON c.shipment_id = s.id
       WHERE s.created_at BETWEEN ?1 AND ?2 AND s.status != 'voided' ORDER BY s.created_at`).bind(start, end).all<Report['rows'][number]>()).results;
    dropRows = (await env.DB.prepare('SELECT carrier FROM dropoffs WHERE accepted_at BETWEEN ?1 AND ?2').bind(start, end).all<{ carrier: string | null }>()).results;
    emails = (await env.DB.prepare(`SELECT c.email, COUNT(*) AS n FROM shipment_contacts c JOIN shipments s ON s.id = c.shipment_id WHERE c.email IS NOT NULL AND s.status != 'voided' GROUP BY c.email`).all<{ email: string; n: number }>()).results;
  } else {
    addonRows = mem.orderAddons.filter((l) => l.created_at >= start && l.created_at <= end);
    rows = [...mem.shipments.values()].filter((s) => s.created_at >= start && s.created_at <= end && s.status !== 'voided').sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((s) => ({ id: s.id, created_at: s.created_at, carrier: s.carrier, service: s.service, tracking_number: s.tracking_number, provider: s.provider, cost: s.cost, price: s.price, paid_via: s.paid_via, status: s.status, email: mem.contacts.get(s.id)?.email ?? null }));
    dropRows = mem.dropoffs.filter((d) => d.accepted_at >= start && d.accepted_at <= end);
    const count = new Map<string, number>();
    for (const [id, c] of mem.contacts) if (c.email && mem.shipments.get(id)?.status !== 'voided') count.set(c.email, (count.get(c.email) ?? 0) + 1);
    emails = [...count].map(([email, n]) => ({ email, n }));
  }

  const line = (): ReportLine => ({ shipments: 0, revenue: 0, cost: 0, margin: 0 });
  const add = (l: ReportLine, r: Report['rows'][number]) => { l.shipments++; l.revenue += r.price; l.cost += r.cost; l.margin += r.price - r.cost; };
  const round = (l: ReportLine) => { l.revenue = +l.revenue.toFixed(2); l.cost = +l.cost.toFixed(2); l.margin = +l.margin.toFixed(2); return l; };
  const total = line();
  const byDay = new Map<string, ReportLine>(), byCarrier = new Map<string, ReportLine>(), byService = new Map<string, ReportLine>();
  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, shipments: 0 }));
  const byWeekday = Array.from({ length: 7 }, (_, weekday) => ({ weekday, shipments: 0 }));
  const status = new Map<string, number>();
  for (const r of rows) {
    add(total, r);
    const day = r.created_at.slice(0, 10);
    add(byDay.get(day) ?? byDay.set(day, line()).get(day)!, r);
    add(byCarrier.get(r.carrier) ?? byCarrier.set(r.carrier, line()).get(r.carrier)!, r);
    const sk = `${r.carrier}|${r.service}`;
    add(byService.get(sk) ?? byService.set(sk, line()).get(sk)!, r);
    const d = new Date(r.created_at);
    byHour[d.getUTCHours()].shipments++;
    byWeekday[d.getUTCDay()].shipments++;
    status.set(r.status, (status.get(r.status) ?? 0) + 1);
  }
  const drops = new Map<string, number>();
  for (const d of dropRows) drops.set(d.carrier ?? 'Unknown', (drops.get(d.carrier ?? 'Unknown') ?? 0) + 1);
  const byItem = new Map<string, { qty: number; revenue: number }>();
  for (const l of addonRows) { const e = byItem.get(l.name) ?? { qty: 0, revenue: 0 }; e.qty += l.qty; e.revenue += l.total; byItem.set(l.name, e); }
  const inRange = new Set(rows.map((r) => r.email).filter(Boolean));
  const returning = emails.filter((e) => inRange.has(e.email) && e.n > 1).length;

  return {
    from, to,
    total: round(total),
    by_day: [...byDay].map(([day, l]) => ({ day, ...round(l) })),
    by_carrier: [...byCarrier].map(([carrier, l]) => ({ carrier, ...round(l) })).sort((a, b) => b.revenue - a.revenue),
    by_service: [...byService].map(([k, l]) => ({ carrier: k.split('|')[0], service: k.split('|')[1], ...round(l) })).sort((a, b) => b.shipments - a.shipments),
    by_hour: byHour, by_weekday: byWeekday,
    status: [...status].map(([status, shipments]) => ({ status, shipments })),
    returning: { customers: inRange.size, returning, share: inRange.size ? +(returning / inRange.size).toFixed(3) : 0 },
    dropoffs: [...drops].map(([carrier, count]) => ({ carrier, count })).sort((a, b) => b.count - a.count),
    addons: { lines: addonRows.length, revenue: +addonRows.reduce((a, l) => a + l.total, 0).toFixed(2), by_item: [...byItem].map(([name, e]) => ({ name, qty: e.qty, revenue: +e.revenue.toFixed(2) })).sort((a, b) => b.revenue - a.revenue) },
    rows,
  };
}

// ---- SEO: redirects, special hours, AI visibility log, IndexNow (v1.94.0) -----------------------
export interface SeoRedirectRow { id: number; from_path: string; to_path: string; status: number; note: string | null; hits: number; created_at: string; by_name: string }
export interface SpecialHoursRow { id: number; date: string; closed: number; opens: string | null; closes: string | null; label: string | null; created_at: string; by_name: string }
export interface AiVisibilityRow { id: number; tested_on: string; platform: string; query: string; mentioned: number; position: string | null; competitors: string | null; sources: string | null; notes: string | null; created_at: string; by_name: string }
export interface IndexNowRow { url: string; lastmod: string | null; submitted_at: string; removed: number }

export async function listSeoRedirects(env: Env): Promise<SeoRedirectRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM seo_redirects ORDER BY from_path').all<SeoRedirectRow>()).results;
  return [...mem.seoRedirects].sort((a, b) => a.from_path.localeCompare(b.from_path));
}
export async function findSeoRedirect(env: Env, fromPath: string): Promise<SeoRedirectRow | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM seo_redirects WHERE from_path = ?1').bind(fromPath).first<SeoRedirectRow>()) ?? null;
  return mem.seoRedirects.find((r) => r.from_path === fromPath) ?? null;
}
export async function saveSeoRedirect(env: Env, r: { from_path: string; to_path: string; status: number; note: string | null; by_name: string }): Promise<SeoRedirectRow> {
  const at = now();
  if (env.DB) {
    await env.DB.prepare('INSERT INTO seo_redirects (from_path, to_path, status, note, hits, created_at, by_name) VALUES (?1, ?2, ?3, ?4, 0, ?5, ?6) ON CONFLICT(from_path) DO UPDATE SET to_path = excluded.to_path, status = excluded.status, note = excluded.note, by_name = excluded.by_name')
      .bind(r.from_path, r.to_path, r.status, r.note, at, r.by_name).run();
    return (await findSeoRedirect(env, r.from_path))!;
  }
  const old = mem.seoRedirects.find((x) => x.from_path === r.from_path);
  if (old) { Object.assign(old, r); return old; }
  const row: SeoRedirectRow = { id: mem.seq++, hits: 0, created_at: at, ...r };
  mem.seoRedirects.push(row);
  return row;
}
export async function deleteSeoRedirect(env: Env, id: number): Promise<boolean> {
  if (env.DB) return ((await env.DB.prepare('DELETE FROM seo_redirects WHERE id = ?1').bind(id).run()).meta?.changes ?? 0) > 0;
  const i = mem.seoRedirects.findIndex((r) => r.id === id);
  if (i < 0) return false;
  mem.seoRedirects.splice(i, 1);
  return true;
}
export async function countSeoRedirectHit(env: Env, id: number): Promise<void> {
  if (env.DB) { await env.DB.prepare('UPDATE seo_redirects SET hits = hits + 1 WHERE id = ?1').bind(id).run(); return; }
  const r = mem.seoRedirects.find((x) => x.id === id); if (r) r.hits++;
}

/** The owners' markup per printed product (Counter → Margins); products without a row use their default. */
export interface PrintMarkupRow { product_id: string; mode: 'margin' | 'flat'; value: number; updated_at: string; by_name: string }
export async function listPrintMarkups(env: Env): Promise<PrintMarkupRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM print_markups ORDER BY product_id').all<PrintMarkupRow>()).results;
  return [...mem.printMarkups].sort((a, b) => a.product_id.localeCompare(b.product_id));
}
/** The saved markups as a map, for pricing (src/lib/printPricing.ts). An empty map when the table is missing. */
export async function printMarkupMap(env: Env): Promise<Record<string, { mode: 'margin' | 'flat'; value: number }>> {
  const rows = await listPrintMarkups(env).catch(() => [] as PrintMarkupRow[]);
  return Object.fromEntries(rows.map((r) => [r.product_id, { mode: r.mode, value: Number(r.value) }]));
}
export async function savePrintMarkup(env: Env, r: { product_id: string; mode: 'margin' | 'flat'; value: number; by_name: string }): Promise<void> {
  const at = now();
  if (env.DB) {
    await env.DB.prepare('INSERT INTO print_markups (product_id, mode, value, updated_at, by_name) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(product_id) DO UPDATE SET mode = excluded.mode, value = excluded.value, updated_at = excluded.updated_at, by_name = excluded.by_name')
      .bind(r.product_id, r.mode, r.value, at, r.by_name).run();
    return;
  }
  const old = mem.printMarkups.find((x) => x.product_id === r.product_id);
  if (old) Object.assign(old, { mode: r.mode, value: r.value, updated_at: at, by_name: r.by_name }); else mem.printMarkups.push({ ...r, updated_at: at });
}
export async function deletePrintMarkup(env: Env, productId: string): Promise<boolean> {
  if (env.DB) return ((await env.DB.prepare('DELETE FROM print_markups WHERE product_id = ?1').bind(productId).run()).meta?.changes ?? 0) > 0;
  const i = mem.printMarkups.findIndex((r) => r.product_id === productId);
  if (i < 0) return false;
  mem.printMarkups.splice(i, 1);
  return true;
}

/** Special hours from a date on (YYYY-MM-DD), soonest first. */
export async function listSpecialHours(env: Env, fromDate = ''): Promise<SpecialHoursRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM special_hours WHERE date >= ?1 ORDER BY date').bind(fromDate).all<SpecialHoursRow>()).results;
  return mem.specialHours.filter((r) => r.date >= fromDate).sort((a, b) => a.date.localeCompare(b.date));
}
export async function saveSpecialHours(env: Env, r: { date: string; closed: boolean; opens: string | null; closes: string | null; label: string | null; by_name: string }): Promise<void> {
  const at = now();
  if (env.DB) {
    await env.DB.prepare('INSERT INTO special_hours (date, closed, opens, closes, label, created_at, by_name) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT(date) DO UPDATE SET closed = excluded.closed, opens = excluded.opens, closes = excluded.closes, label = excluded.label, by_name = excluded.by_name')
      .bind(r.date, r.closed ? 1 : 0, r.opens, r.closes, r.label, at, r.by_name).run();
    return;
  }
  const row = { date: r.date, closed: r.closed ? 1 : 0, opens: r.opens, closes: r.closes, label: r.label, by_name: r.by_name };
  const old = mem.specialHours.find((x) => x.date === r.date);
  if (old) Object.assign(old, row); else mem.specialHours.push({ id: mem.seq++, created_at: at, ...row });
}
export async function deleteSpecialHours(env: Env, date: string): Promise<boolean> {
  if (env.DB) return ((await env.DB.prepare('DELETE FROM special_hours WHERE date = ?1').bind(date).run()).meta?.changes ?? 0) > 0;
  const i = mem.specialHours.findIndex((r) => r.date === date);
  if (i < 0) return false;
  mem.specialHours.splice(i, 1);
  return true;
}

export async function listAiVisibility(env: Env, limit = 200): Promise<AiVisibilityRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM ai_visibility_log ORDER BY tested_on DESC, id DESC LIMIT ?1').bind(limit).all<AiVisibilityRow>()).results;
  return [...mem.aiLog].sort((a, b) => b.tested_on.localeCompare(a.tested_on) || b.id - a.id).slice(0, limit);
}
export async function addAiVisibility(env: Env, r: Omit<AiVisibilityRow, 'id' | 'created_at'>): Promise<AiVisibilityRow> {
  const row = { ...r, created_at: now() };
  if (env.DB) {
    const res = await env.DB.prepare('INSERT INTO ai_visibility_log (tested_on, platform, query, mentioned, position, competitors, sources, notes, created_at, by_name) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) RETURNING id')
      .bind(row.tested_on, row.platform, row.query, row.mentioned, row.position, row.competitors, row.sources, row.notes, row.created_at, row.by_name).first<{ id: number }>();
    return { id: res!.id, ...row };
  }
  const full = { id: mem.seq++, ...row };
  mem.aiLog.push(full);
  return full;
}
export async function deleteAiVisibility(env: Env, id: number): Promise<boolean> {
  if (env.DB) return ((await env.DB.prepare('DELETE FROM ai_visibility_log WHERE id = ?1').bind(id).run()).meta?.changes ?? 0) > 0;
  const i = mem.aiLog.findIndex((r) => r.id === id);
  if (i < 0) return false;
  mem.aiLog.splice(i, 1);
  return true;
}

export async function listIndexNow(env: Env): Promise<IndexNowRow[]> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM indexnow_log').all<IndexNowRow>()).results;
  return [...mem.indexnow.values()];
}
export async function recordIndexNow(env: Env, rows: { url: string; lastmod: string | null; removed: boolean }[]): Promise<void> {
  const at = now();
  if (env.DB) {
    const st = env.DB.prepare('INSERT INTO indexnow_log (url, lastmod, submitted_at, removed) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(url) DO UPDATE SET lastmod = excluded.lastmod, submitted_at = excluded.submitted_at, removed = excluded.removed');
    if (rows.length) await env.DB.batch(rows.map((r) => st.bind(r.url, r.lastmod, at, r.removed ? 1 : 0)));
    return;
  }
  for (const r of rows) mem.indexnow.set(r.url, { url: r.url, lastmod: r.lastmod, submitted_at: at, removed: r.removed ? 1 : 0 });
}

// ---- online faxes (Dec 3 2026) ----------------------------------------------------------------------
export type FaxStatus = 'awaiting_payment' | 'sending' | 'sent' | 'failed' | 'cancelled';
export interface FaxRow {
  id: string; customer_id: string; email: string; to_number: string; to_name: string; file_name: string;
  pages: number; held_usd: number; status: FaxStatus;
  stripe_session_id: string | null; payment_intent_id: string | null; faxage_job_id: string | null;
  pages_sent: number | null; charged_usd: number | null; result: string | null; payment_error: string | null;
  created_at: string; authorized_at: string | null; finished_at: string | null;
}
const FAX_COLS = ['id', 'customer_id', 'email', 'to_number', 'to_name', 'file_name', 'pages', 'held_usd', 'status', 'stripe_session_id', 'payment_intent_id', 'faxage_job_id', 'pages_sent', 'charged_usd', 'result', 'payment_error', 'created_at', 'authorized_at', 'finished_at'] as const;

export async function createFax(env: Env, f: Pick<FaxRow, 'id' | 'customer_id' | 'email' | 'to_number' | 'to_name' | 'file_name' | 'pages' | 'held_usd'>): Promise<FaxRow> {
  const row: FaxRow = { ...f, status: 'awaiting_payment', stripe_session_id: null, payment_intent_id: null, faxage_job_id: null, pages_sent: null, charged_usd: null, result: null, payment_error: null, created_at: now(), authorized_at: null, finished_at: null };
  if (env.DB) {
    await env.DB.prepare(`INSERT INTO faxes (${FAX_COLS.join(', ')}) VALUES (${FAX_COLS.map((_, i) => `?${i + 1}`).join(', ')})`).bind(...FAX_COLS.map((c) => row[c])).run();
    return row;
  }
  mem.faxes.push(row);
  return { ...row };
}
export async function getFax(env: Env, id: string): Promise<FaxRow | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM faxes WHERE id = ?1').bind(id).first<FaxRow>()) ?? null;
  const r = mem.faxes.find((x) => x.id === id);
  return r ? { ...r } : null;
}
export async function getFaxByJob(env: Env, jobId: string): Promise<FaxRow | null> {
  if (env.DB) return (await env.DB.prepare('SELECT * FROM faxes WHERE faxage_job_id = ?1').bind(jobId).first<FaxRow>()) ?? null;
  const r = mem.faxes.find((x) => x.faxage_job_id === jobId);
  return r ? { ...r } : null;
}
/** Newest first. With a customer id, only theirs; with a status, only that status. */
export async function listFaxes(env: Env, opts: { customer_id?: string; status?: FaxStatus; limit?: number } = {}): Promise<FaxRow[]> {
  const limit = opts.limit ?? 100;
  if (env.DB) {
    const where: string[] = [], args: unknown[] = [];
    if (opts.customer_id) { args.push(opts.customer_id); where.push(`customer_id = ?${args.length}`); }
    if (opts.status) { args.push(opts.status); where.push(`status = ?${args.length}`); }
    return (await env.DB.prepare(`SELECT * FROM faxes ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ${Math.max(1, Math.min(500, limit))}`).bind(...args).all<FaxRow>()).results;
  }
  return mem.faxes.filter((f) => (!opts.customer_id || f.customer_id === opts.customer_id) && (!opts.status || f.status === opts.status))
    .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit).map((f) => ({ ...f }));
}
/**
 * Move a fax from one status to another and set fields, only if it is still in `from`. True when this
 * call made the move. The guard is what stops a Faxage callback and a poll both capturing one hold.
 */
export async function moveFax(env: Env, id: string, from: FaxStatus | FaxStatus[], to: FaxStatus, set: Partial<Omit<FaxRow, 'id' | 'status'>> = {}): Promise<boolean> {
  const froms = Array.isArray(from) ? from : [from];
  const fields = Object.entries(set).filter(([k]) => (FAX_COLS as readonly string[]).includes(k));
  if (env.DB) {
    const sets = ['status = ?1', ...fields.map(([k], i) => `${k} = ?${i + 2}`)];
    const base = fields.length + 2;
    const r = await env.DB.prepare(`UPDATE faxes SET ${sets.join(', ')} WHERE id = ?${base} AND status IN (${froms.map((_, i) => `?${base + 1 + i}`).join(', ')})`)
      .bind(to, ...fields.map(([, v]) => v), id, ...froms).run();
    return (r.meta?.changes ?? 0) > 0;
  }
  const r = mem.faxes.find((x) => x.id === id);
  if (!r || !froms.includes(r.status)) return false;
  Object.assign(r, Object.fromEntries(fields), { status: to });
  return true;
}
/** Set fields without a status change (payment_error, faxage_job_id). */
export async function updateFax(env: Env, id: string, set: Partial<Omit<FaxRow, 'id' | 'status'>>): Promise<void> {
  const fields = Object.entries(set).filter(([k]) => (FAX_COLS as readonly string[]).includes(k));
  if (!fields.length) return;
  if (env.DB) {
    await env.DB.prepare(`UPDATE faxes SET ${fields.map(([k], i) => `${k} = ?${i + 1}`).join(', ')} WHERE id = ?${fields.length + 1}`).bind(...fields.map(([, v]) => v), id).run();
    return;
  }
  const r = mem.faxes.find((x) => x.id === id);
  if (r) Object.assign(r, Object.fromEntries(fields));
}

// ---- Messages sent (Dec 7 2026): every text and email, for each customer's activity --------------------
export interface MessageRow { id: number; at: string; channel: 'sms' | 'email'; direction: 'out' | 'in'; to_addr: string; customer_id: string | null; subject: string | null; body: string; status: 'sent' | 'mock' | 'failed'; by_name: string | null }
const MESSAGES_DDL = ["CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, channel TEXT NOT NULL, direction TEXT NOT NULL DEFAULT 'out', to_addr TEXT NOT NULL, customer_id TEXT, subject TEXT, body TEXT NOT NULL, status TEXT NOT NULL, by_name TEXT)",
  'CREATE INDEX IF NOT EXISTS messages_to ON messages(to_addr, at)', 'CREATE INDEX IF NOT EXISTS messages_customer ON messages(customer_id, at)'];
/** Record one message. Never throws: a message that went out must not fail because the log did. The table is made on
 *  first use when the live database doesn't have it yet, so no one has to re-run the schema for it. */
export async function logMessage(env: Env, r: Omit<MessageRow, 'id' | 'at'>): Promise<void> {
  const row = { ...r, at: now(), body: r.body.slice(0, 4000), subject: r.subject ? r.subject.slice(0, 300) : null };
  const insert = () => env.DB!.prepare('INSERT INTO messages (at, channel, direction, to_addr, customer_id, subject, body, status, by_name) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)')
    .bind(row.at, row.channel, row.direction, row.to_addr, row.customer_id, row.subject, row.body, row.status, row.by_name).run();
  try {
    if (!env.DB) { mem.messages.unshift({ id: mem.seq++, ...row }); return; }
    try { await insert(); }
    catch (e: any) {
      if (!/no such table/i.test(String(e?.message))) throw e;
      for (const q of MESSAGES_DDL) await env.DB.prepare(q).run();
      await insert();
    }
  } catch (e) { console.error('message log failed', e); }
}
/** A customer's messages, newest first: those stamped with their id, and those sent to their phone or email. */
export async function listMessagesFor(env: Env, c: { id: string; phone: string | null; email: string | null }, limit = 200): Promise<MessageRow[]> {
  const addrs = [c.phone ? phoneKey(c.phone) : null, c.email ? c.email.trim().toLowerCase() : null].filter(Boolean) as string[];
  if (env.DB) {
    try {
      const marks = addrs.map((_, i) => `?${i + 2}`).join(', ');
      return (await env.DB.prepare(`SELECT * FROM messages WHERE customer_id = ?1${addrs.length ? ` OR to_addr IN (${marks})` : ''} ORDER BY id DESC LIMIT ${Math.min(500, limit)}`).bind(c.id, ...addrs).all<MessageRow>()).results;
    } catch (e: any) { if (/no such table/i.test(String(e?.message))) return []; throw e; }
  }
  return mem.messages.filter((m) => m.customer_id === c.id || addrs.includes(m.to_addr)).slice(0, limit);
}
/** +1XXXXXXXXXX from any way a US number is typed, the form messages are stored under. */
export const phoneKey = (p: string) => { const d = p.replace(/\D/g, ''); return d.length === 10 ? `+1${d}` : d.length === 11 && d.startsWith('1') ? `+${d}` : `+${d}`; };
/** Audit rows about any of these targets (a customer id, a box as "#1105"), newest first. */
export async function listAuditFor(env: Env, targets: string[], limit = 200): Promise<AuditRow[]> {
  if (!targets.length) return [];
  if (env.DB) {
    const marks = targets.map((_, i) => `?${i + 1}`).join(', ');
    return (await env.DB.prepare(`SELECT * FROM audit_log WHERE target IN (${marks}) ORDER BY id DESC LIMIT ${Math.min(500, limit)}`).bind(...targets).all<AuditRow>()).results;
  }
  return mem.audit.filter((a) => a.target != null && targets.includes(a.target)).slice(0, limit);
}
/** Every piece of mail logged for a customer, newest first. */
export async function listMailboxItemsForCustomer(env: Env, customerId: string, limit = 200): Promise<MailboxItem[]> {
  if (env.DB) return (await env.DB.prepare(`SELECT * FROM mailbox_items WHERE customer_id = ?1 ORDER BY id DESC LIMIT ${Math.min(500, limit)}`).bind(customerId).all<MailboxItem>()).results;
  return mem.mbItems.filter((x) => x.customer_id === customerId).sort((a, b) => b.id - a.id).slice(0, limit);
}

// ---- Mailboxes paid for online when reserved (Dec 7 2026, Peter: "allow customers to reserve their mailbox online via
// stripe payment. they would still need to provide documentation but i want to go ahead and get them setup with payment").
// One row per Stripe payment, keyed MRP-XXXXX (Stripe's client_reference_id): pending until Stripe says paid, then paid,
// then applied once staff assign the box (box_no). The table is made on first use, like the message log.
export interface MailboxPrepay { code: string; reservation_code: string; customer_id: string; size: string; term: number; amount: number; tax: number; deposit: number; status: 'pending' | 'paid' | 'applied'; stripe_session_id: string | null; payment_ref: string | null; created_at: string; paid_at: string | null; box_no: number | null }
const PREPAY_DDL = ["CREATE TABLE IF NOT EXISTS mailbox_reservation_payments (code TEXT PRIMARY KEY, reservation_code TEXT NOT NULL, customer_id TEXT NOT NULL, size TEXT NOT NULL, term INTEGER NOT NULL, amount REAL NOT NULL, tax REAL NOT NULL DEFAULT 0, deposit REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending', stripe_session_id TEXT, payment_ref TEXT, created_at TEXT NOT NULL, paid_at TEXT, box_no INTEGER)",
  'CREATE INDEX IF NOT EXISTS mailbox_reservation_payments_res ON mailbox_reservation_payments(reservation_code)'];
async function prepayDb<T>(env: Env, run: (db: D1Database) => Promise<T>): Promise<T> {
  try { return await run(env.DB!); }
  catch (e: any) {
    if (!/no such table/i.test(String(e?.message))) throw e;
    for (const q of PREPAY_DDL) await env.DB!.prepare(q).run();
    return run(env.DB!);
  }
}
export async function createPrepay(env: Env, r: Pick<MailboxPrepay, 'reservation_code' | 'customer_id' | 'size' | 'term' | 'amount' | 'tax' | 'deposit'>): Promise<MailboxPrepay> {
  const row: MailboxPrepay = { code: 'MRP-' + Array.from(crypto.getRandomValues(new Uint8Array(6)), (x) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x % 32]).join(''), ...r, status: 'pending', stripe_session_id: null, payment_ref: null, created_at: now(), paid_at: null, box_no: null };
  if (!env.DB) { mem.mbPrepays.push(row); return { ...row }; }
  await prepayDb(env, (db) => db.prepare('INSERT INTO mailbox_reservation_payments (code, reservation_code, customer_id, size, term, amount, tax, deposit, status, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)').bind(row.code, row.reservation_code, row.customer_id, row.size, row.term, row.amount, row.tax, row.deposit, row.status, row.created_at).run());
  return row;
}
export async function getPrepay(env: Env, code: string): Promise<MailboxPrepay | null> {
  if (!env.DB) { const r = mem.mbPrepays.find((x) => x.code === code); return r ? { ...r } : null; }
  return prepayDb(env, async (db) => (await db.prepare('SELECT * FROM mailbox_reservation_payments WHERE code = ?1').bind(code).first<MailboxPrepay>()) ?? null);
}
/** The payment that counts for a reservation: a paid (or applied) one, else null. */
export async function paidPrepayFor(env: Env, reservationCode: string): Promise<MailboxPrepay | null> {
  if (!env.DB) { const r = [...mem.mbPrepays].reverse().find((x) => x.reservation_code === reservationCode && x.status !== 'pending'); return r ? { ...r } : null; }
  return prepayDb(env, async (db) => (await db.prepare("SELECT * FROM mailbox_reservation_payments WHERE reservation_code = ?1 AND status != 'pending' ORDER BY created_at DESC LIMIT 1").bind(reservationCode).first<MailboxPrepay>()) ?? null);
}
/** Mark it paid, once: true only for the call that did it (the webhook and the return page can both arrive). */
export async function claimPrepay(env: Env, code: string, p: { session_id: string | null; payment_ref: string | null }): Promise<boolean> {
  const t = now();
  if (!env.DB) { const r = mem.mbPrepays.find((x) => x.code === code && x.status === 'pending'); if (!r) return false; Object.assign(r, { status: 'paid', stripe_session_id: p.session_id, payment_ref: p.payment_ref, paid_at: t }); return true; }
  const res = await prepayDb(env, (db) => db.prepare("UPDATE mailbox_reservation_payments SET status = 'paid', stripe_session_id = ?1, payment_ref = ?2, paid_at = ?3 WHERE code = ?4 AND status = 'pending'").bind(p.session_id, p.payment_ref, t, code).run());
  return (res.meta?.changes ?? 0) > 0;
}
/** The box was assigned: this payment is its first term. */
export async function applyPrepay(env: Env, code: string, boxNo: number) {
  if (!env.DB) { const r = mem.mbPrepays.find((x) => x.code === code); if (r) Object.assign(r, { status: 'applied', box_no: boxNo }); return; }
  await prepayDb(env, (db) => db.prepare("UPDATE mailbox_reservation_payments SET status = 'applied', box_no = ?1 WHERE code = ?2").bind(boxNo, code).run());
}

// ---- Refundable key deposits (Dec 7 2026, Peter): money held for the customer, never sales. A ledger, one line per
// event: collect (deposit taken), refund (given back, all or part), apply (used toward a key or lock fee, which then
// shows as revenue on mailbox_charges). What is held = collected - refunded - applied. mailbox_id is null between a
// paid online reservation and the box being assigned (ref is then the MRP- payment code). Made on first use.
export interface DepositTx { id: number; customer_id: string; mailbox_id: number | null; box_no: number | null; kind: 'collect' | 'refund' | 'apply'; amount: number; method: string | null; ref: string | null; note: string | null; by_name: string; at: string }
const DEPOSIT_DDL = ['CREATE TABLE IF NOT EXISTS mailbox_deposit_tx (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id TEXT NOT NULL, mailbox_id INTEGER, box_no INTEGER, kind TEXT NOT NULL, amount REAL NOT NULL, method TEXT, ref TEXT, note TEXT, by_name TEXT NOT NULL, at TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS mailbox_deposit_tx_box ON mailbox_deposit_tx(mailbox_id)', 'CREATE INDEX IF NOT EXISTS mailbox_deposit_tx_customer ON mailbox_deposit_tx(customer_id)'];
async function depositDb<T>(env: Env, run: (db: D1Database) => Promise<T>): Promise<T> {
  try { return await run(env.DB!); }
  catch (e: any) {
    if (!/no such table/i.test(String(e?.message))) throw e;
    for (const q of DEPOSIT_DDL) await env.DB!.prepare(q).run();
    return run(env.DB!);
  }
}
export async function addDepositTx(env: Env, r: Omit<DepositTx, 'id' | 'at'> & { at?: string }): Promise<DepositTx> {
  const row = { ...r, amount: Math.round(r.amount * 100) / 100, at: r.at ?? now() };
  if (!env.DB) { const full = { id: mem.seq++, ...row }; mem.depositTx.push(full); return { ...full }; }
  const x = await depositDb(env, (db) => db.prepare('INSERT INTO mailbox_deposit_tx (customer_id, mailbox_id, box_no, kind, amount, method, ref, note, by_name, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) RETURNING id')
    .bind(row.customer_id, row.mailbox_id, row.box_no, row.kind, row.amount, row.method, row.ref, row.note, row.by_name, row.at).first<{ id: number }>());
  return { id: x!.id, ...row };
}
/** Ledger lines, oldest first: all of them, or one box's, or one customer's. */
export async function listDepositTx(env: Env, f: { mailbox_id?: number; customer_id?: string } = {}): Promise<DepositTx[]> {
  if (!env.DB) return mem.depositTx.filter((t) => (f.mailbox_id == null || t.mailbox_id === f.mailbox_id) && (f.customer_id == null || t.customer_id === f.customer_id)).map((t) => ({ ...t }));
  const where = f.mailbox_id != null ? ' WHERE mailbox_id = ?1' : f.customer_id != null ? ' WHERE customer_id = ?1' : '';
  const arg = f.mailbox_id ?? f.customer_id;
  return depositDb(env, async (db) => (await (arg != null ? db.prepare(`SELECT * FROM mailbox_deposit_tx${where} ORDER BY id`).bind(arg) : db.prepare('SELECT * FROM mailbox_deposit_tx ORDER BY id')).all<DepositTx>()).results);
}
/** The deposit paid with an online reservation joins the box once staff assign it. */
export async function attachDepositToBox(env: Env, ref: string, mailboxId: number, boxNo: number) {
  if (!env.DB) { for (const t of mem.depositTx) if (t.ref === ref && t.mailbox_id == null) Object.assign(t, { mailbox_id: mailboxId, box_no: boxNo }); return; }
  await depositDb(env, (db) => db.prepare('UPDATE mailbox_deposit_tx SET mailbox_id = ?1, box_no = ?2 WHERE ref = ?3 AND mailbox_id IS NULL').bind(mailboxId, boxNo, ref).run());
}

// ---- Phone sign-in codes (Dec 16 2026): in D1, which shows a new row at once (KV could lag up to a minute) ----------
const PHONE_CODES_DDL = ['CREATE TABLE IF NOT EXISTS phone_codes (phone TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at INTEGER NOT NULL)'];
async function phoneCodesDb<T>(env: Env, run: (db: D1Database) => Promise<T>): Promise<T> {
  try { return await run(env.DB!); }
  catch (e: any) {
    if (!/no such table/i.test(String(e?.message))) throw e;
    for (const q of PHONE_CODES_DDL) await env.DB!.prepare(q).run();
    return run(env.DB!);
  }
}
const unixNow = () => Math.floor(Date.now() / 1000);
/** The saved code record for a phone, or null when there is none or it has expired. */
export async function getPhoneCode(env: Env, phone: string): Promise<string | null> {
  if (env.DB) {
    const r = await phoneCodesDb(env, (db) => db.prepare('SELECT data, expires_at FROM phone_codes WHERE phone = ?1').bind(phone).first<{ data: string; expires_at: number }>());
    return r && r.expires_at > unixNow() ? r.data : null;
  }
  const r = mem.phoneCodes.get(phone);
  return r && r.expires_at > unixNow() ? r.data : null;
}
/** Save (or replace) a phone's code record for ttl seconds; expired rows of other phones are cleared on the way. */
export async function putPhoneCode(env: Env, phone: string, data: string, ttl: number): Promise<void> {
  const exp = unixNow() + ttl;
  if (env.DB) {
    await phoneCodesDb(env, (db) => db.prepare('INSERT INTO phone_codes (phone, data, expires_at) VALUES (?1, ?2, ?3) ON CONFLICT(phone) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at').bind(phone, data, exp).run());
    await env.DB.prepare('DELETE FROM phone_codes WHERE expires_at < ?1').bind(unixNow()).run().catch(() => {});
    return;
  }
  mem.phoneCodes.set(phone, { data, expires_at: exp });
}
/** Keep the record but change it (a wrong try), without making it last longer. */
export async function updatePhoneCode(env: Env, phone: string, data: string): Promise<void> {
  if (env.DB) { await phoneCodesDb(env, (db) => db.prepare('UPDATE phone_codes SET data = ?1 WHERE phone = ?2').bind(data, phone).run()); return; }
  const r = mem.phoneCodes.get(phone); if (r) r.data = data;
}
export async function deletePhoneCode(env: Env, phone: string): Promise<void> {
  if (env.DB) { await phoneCodesDb(env, (db) => db.prepare('DELETE FROM phone_codes WHERE phone = ?1').bind(phone).run()); return; }
  mem.phoneCodes.delete(phone);
}

// ---- The marketing warehouse (/counter/marketing, Dec 19 2026) ---------------------------------------------------------
// Row 'main' is the whole floor (sections, posts, orders, log) as one JSON text with a version number. A save names the
// version it started from and is refused when someone saved in between, so the page and the store computer can't
// overwrite each other. Row 'key' holds the hash of the store computer's connection key. Made on first use.
export interface MarketingRow { id: string; data: string; version: number; key_hash: string; updated_at: string; updated_by: string }
const MARKETING_DDL = "CREATE TABLE IF NOT EXISTS marketing_floor (id TEXT PRIMARY KEY, data TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, key_hash TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL, updated_by TEXT NOT NULL)";
async function withTable<T>(env: Env, ddl: string, run: (db: D1Database) => Promise<T>): Promise<T> {
  try { return await run(env.DB!); }
  catch (e: any) {
    if (!/no such table/i.test(String(e?.message))) throw e;
    await env.DB!.prepare(ddl).run();
    return run(env.DB!);
  }
}
export async function getMarketing(env: Env, id: 'main' | 'key'): Promise<MarketingRow | null> {
  if (env.DB) return (await withTable(env, MARKETING_DDL, (db) => db.prepare('SELECT * FROM marketing_floor WHERE id = ?1').bind(id).first<MarketingRow>())) ?? null;
  return mem.marketing.get(id) ?? null;
}
/** Save the floor on top of version `base` (0 = there is none yet). Null when someone else saved first. */
export async function saveMarketing(env: Env, data: string, base: number, by: string): Promise<MarketingRow | null> {
  const row: MarketingRow = { id: 'main', data, version: base + 1, key_hash: '', updated_at: now(), updated_by: by };
  if (env.DB) {
    const r = await withTable(env, MARKETING_DDL, (db) => (base === 0
      ? db.prepare("INSERT INTO marketing_floor (id, data, version, updated_at, updated_by) VALUES ('main', ?1, ?2, ?3, ?4) ON CONFLICT(id) DO NOTHING").bind(data, row.version, row.updated_at, by)
      : db.prepare("UPDATE marketing_floor SET data = ?1, version = ?2, updated_at = ?3, updated_by = ?4 WHERE id = 'main' AND version = ?5").bind(data, row.version, row.updated_at, by, base)).run());
    return r.meta.changes ? row : null;
  }
  if ((mem.marketing.get('main')?.version ?? 0) !== base) return null;
  mem.marketing.set('main', row);
  return row;
}
/** Set the store computer's key (its hash), or forget it with ''. */
export async function setMarketingKey(env: Env, keyHash: string, by: string): Promise<void> {
  const row: MarketingRow = { id: 'key', data: '', version: 0, key_hash: keyHash, updated_at: now(), updated_by: by };
  if (env.DB) await withTable(env, MARKETING_DDL, (db) => db.prepare("INSERT INTO marketing_floor (id, key_hash, updated_at, updated_by) VALUES ('key', ?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET key_hash = excluded.key_hash, updated_at = excluded.updated_at, updated_by = excluded.updated_by").bind(keyHash, row.updated_at, by).run());
  else mem.marketing.set('key', row);
}

// ---- Wrong staff PINs (lib/pinGuard.ts, Dec 19 2026): how many lately, per hashed internet address. Made on first use. ----
const PIN_FAILS_DDL = 'CREATE TABLE IF NOT EXISTS pin_fails (key TEXT PRIMARY KEY, n INTEGER NOT NULL, expires_at INTEGER NOT NULL)';
export async function pinFailCounts(env: Env, keys: [string, string]): Promise<Record<string, number>> {
  if (env.DB) {
    const r = await withTable(env, PIN_FAILS_DDL, (db) => db.prepare('SELECT key, n FROM pin_fails WHERE key IN (?1, ?2) AND expires_at > ?3').bind(keys[0], keys[1], unixNow()).all<{ key: string; n: number }>());
    return Object.fromEntries(r.results.map((x) => [x.key, x.n]));
  }
  return Object.fromEntries(keys.map((k) => { const r = mem.pinFails.get(k); return [k, r && r.expires_at > unixNow() ? r.n : 0]; }));
}
/** Count one wrong PIN. The window starts at the first one and is not made longer by the next. */
export async function addPinFail(env: Env, key: string, ttl: number): Promise<void> {
  const t = unixNow();
  if (env.DB) {
    await withTable(env, PIN_FAILS_DDL, (db) => db.prepare('INSERT INTO pin_fails (key, n, expires_at) VALUES (?1, 1, ?2) ON CONFLICT(key) DO UPDATE SET n = CASE WHEN expires_at <= ?3 THEN 1 ELSE n + 1 END, expires_at = CASE WHEN expires_at <= ?3 THEN excluded.expires_at ELSE expires_at END').bind(key, t + ttl, t).run());
    await env.DB.prepare('DELETE FROM pin_fails WHERE expires_at < ?1').bind(t).run();
    return;
  }
  const r = mem.pinFails.get(key);
  mem.pinFails.set(key, r && r.expires_at > t ? { ...r, n: r.n + 1 } : { n: 1, expires_at: t + ttl });
}
