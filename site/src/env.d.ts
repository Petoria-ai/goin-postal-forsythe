/// <reference types="astro/client" />

type KVNamespace = import('@cloudflare/workers-types').KVNamespace;

// The adapter exposes the bindings through this module at runtime; the types package does not declare it.
declare module 'cloudflare:workers' {
  export const env: Env;
}
type D1Database = import('@cloudflare/workers-types').D1Database;

interface Env {
  ORDERS: KVNamespace;
  DB?: D1Database;
  SITE_URL: string;
  STORE_ID?: string;          // short slug of this deployment's store: forsythe, west-carroll
  STORE_JSON?: string;        // this store's facts (site/stores/<slug>.json) for a second store; blank keeps the Forsythe defaults
  COUNTER_PIN?: string;
  ANTHROPIC_API_KEY?: string; // "Design with AI" on business cards (Peter, Nov 15 2026); blank means demo mode, no AI and no cost
  AI_DAILY_LIMIT?: string;    // designs a customer may ask the AI for per day (default 10)
  SESSION_SECRET?: string;    // signs customer login cookies (T20); any long random string. Without it the dev server uses a fixed one
  OWNER_PIN?: string;         // optional second PIN that alone may save price rules; blank means COUNTER_PIN may
  PRINTER_KEY?: string;       // shared secret the counter printer agent sends to /api/print
  RECEIPT_FORMAT?: string;    // "escpos" when the shop has a till-roll receipt printer; blank prints receipts as 4x6 ZPL on the Zebra
  // Customer updates. Blank means log instead of send.
  RESEND_API_KEY?: string; MAIL_FROM?: string; STAFF_EMAIL?: string;
  ANYTIME_API_KEY?: string;   // Anytime Mailbox operator API key, once they give us access (to-do P18); none means the Virtual mail list is kept by hand
  DOCS_KEY?: string;          // locks mailbox holders' ID and 1583 files (lib/mailboxDocs.ts): a long random secret, set once and never changed (changing it makes stored files unreadable)
  TWILIO_ACCOUNT_SID?: string; TWILIO_AUTH_TOKEN?: string; TWILIO_FROM?: string; TWILIO_VERIFY_SID?: string;
  STRIPE_SECRET_KEY?: string;
  // x402, software paying per request (monetization/x402). Live when X402_PAY_TO is set; mock when X402_MOCK=1; off otherwise.
  X402_PAY_TO?: string;       // the store's USDC receiving address (Kraken deposit address on X402_NETWORK)
  X402_NETWORK?: string;      // base (default) or base-sepolia for testing
  X402_FACILITATOR?: string;  // verify/settle service; default PayAI's hosted one
  X402_FACILITATOR_FALLBACK?: string; // tried when the first cannot be reached; default x402.org (Coinbase)
  X402_MOCK?: string;         // "1" accepts X-PAYMENT: mock on the dev server; never set it in production
  STRIPE_WEBHOOK_SECRET?: string;
  // Rates and labels. Easyship is the single-call fallback; each direct carrier switches on when its keys are present.
  EASYSHIP_TOKEN?: string;
  USPS_CLIENT_ID?: string; USPS_CLIENT_SECRET?: string; USPS_CRID?: string; USPS_MID?: string; USPS_MANIFEST_MID?: string; USPS_ACCOUNT_NUMBER?: string; USPS_SANDBOX?: string;
  UPS_CLIENT_ID?: string; UPS_CLIENT_SECRET?: string; UPS_ACCOUNT_NUMBER?: string; UPS_SANDBOX?: string;
  FEDEX_CLIENT_ID?: string; FEDEX_CLIENT_SECRET?: string; FEDEX_ACCOUNT_NUMBER?: string; FEDEX_SANDBOX?: string;
  DHL_TRACKING_KEY?: string; DHL_API_KEY?: string; DHL_API_SECRET?: string; DHL_ACCOUNT_NUMBER?: string; DHL_SANDBOX?: string;
  // Street-address typeahead (v1.74.0): Google Places (New) key; blank means the US Census Bureau geocoder (free, US only). Issue 18.
  GOOGLE_PLACES_KEY?: string;
  // SEO (v1.94.0). INDEXNOW_KEY: 8-128 letters, digits or dashes; served at /indexnow.txt. SEO_TASK_KEY: shared
  // secret the daily IndexNow workflow sends to /api/seo (any long random string). Both blank = IndexNow off.
  INDEXNOW_KEY?: string;
  SEO_TASK_KEY?: string;
  // Online faxing (Dec 3 2026): the Faxage account, normally typed on Counter → Settings instead; set here, these win.
  // None anywhere = mock faxes. FAXAGE_NOTIFY_SECRET (optional; made from the password otherwise) guards /api/fax-callback.
  FAXAGE_USERNAME?: string; FAXAGE_COMPANY?: string; FAXAGE_PASSWORD?: string; FAXAGE_NOTIFY_SECRET?: string;
}

// Build-time, public tracking and verification IDs (src/lib/analytics-config.ts). All optional.
interface ImportMetaEnv {
  readonly PUBLIC_SITE_URL?: string;
  readonly PUBLIC_GTM_ID?: string;
  readonly PUBLIC_GA4_ID?: string;
  readonly PUBLIC_GOOGLE_ADS_ID?: string;
  readonly PUBLIC_GOOGLE_ADS_LABELS?: string;
  readonly PUBLIC_META_PIXEL_ID?: string;
  readonly PUBLIC_GOOGLE_SITE_VERIFICATION?: string;
  readonly PUBLIC_BING_SITE_VERIFICATION?: string;
  readonly PUBLIC_FACEBOOK_DOMAIN_VERIFICATION?: string;
}
