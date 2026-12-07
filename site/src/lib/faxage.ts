// Faxage (faxage.com), the fax line behind online faxing (Dec 3 2026). Its API is one HTTPS endpoint that
// takes a form POST with the account's username, company number and password plus an `operation`.
// Only two operations are used here:
//   sendfax  faxno, recipname, tagname, tagnumber, faxfilenames[], faxfiledata[] (base64), url_notify
//            answers "JOBID: <n>" or "ERR<nn>: <message>"
//   status   jobid (pagecount=1 adds the page count) answers one tab-separated line per job:
//            jobid, commid, destname, destnum, shortstatus, longstatus, sendtime, completetime, xmittime, pagecount
//            where shortstatus is pending, success or failure
// Faxage also POSTs to url_notify when a job finishes. That callback is only used as a nudge: the
// route asks `status` itself before acting, so a forged callback cannot mark a fax as sent.
//
// This file was written while faxage.com could not be reached, from the published operation names.
// Check the parameter names and the status column order against Faxage's API PDF (faxage.com/docs.php)
// before going live; the parsing below finds shortstatus by its value so a column shift does not break it.
// The Faxage login is typed in by an owner on Counter → Settings (Peter, Dec 3 2026: "i want it on the website"):
// company number and username in site_settings, the password locked like the Gelato key (lib/serviceKeys.ts,
// service "faxage"), never shown again. FAXAGE_COMPANY, FAXAGE_USERNAME and FAXAGE_PASSWORD on the server win.
// With no login anywhere the store runs a mock: jobs "succeed" on the first status check, except numbers
// ending in 0000, which "fail" (busy), for testing a released hold.
import { store } from '../data/store';
import { getSetting, setSetting } from '../shipping/store';
import { saveServiceKey, serviceKey, serviceKeyInfo, removeServiceKey } from './serviceKeys';

export const FAXAGE_URL = 'https://api.faxage.com/httpsfax.php';
export type FaxageLogin = { company: string; username: string; password: string };

/** The Faxage login to use: the server's, else the one saved on the website, else none (mock). */
export async function faxageLogin(env: Env): Promise<FaxageLogin | null> {
  if (env.FAXAGE_USERNAME && env.FAXAGE_COMPANY && env.FAXAGE_PASSWORD) return { company: env.FAXAGE_COMPANY, username: env.FAXAGE_USERNAME, password: env.FAXAGE_PASSWORD };
  const company = (await getSetting(env, 'faxage_company'))?.value;
  const username = (await getSetting(env, 'faxage_username'))?.value;
  if (!company || !username) return null;
  const password = await serviceKey(env, 'faxage').catch(() => null);
  return password ? { company, username, password } : null;
}
export const faxageLive = async (env: Env) => !!(await faxageLogin(env));

/** What the Settings page may know: where the login is from, company and username, who saved it. Never the password. */
export async function faxageInfo(env: Env) {
  if (env.FAXAGE_USERNAME && env.FAXAGE_COMPANY && env.FAXAGE_PASSWORD) return { source: 'server' as const, company: env.FAXAGE_COMPANY, username: env.FAXAGE_USERNAME, at: null, by: null };
  const k = await serviceKeyInfo(env, 'faxage');
  const company = (await getSetting(env, 'faxage_company'))?.value || null;
  const username = (await getSetting(env, 'faxage_username'))?.value || null;
  if (!k.last4 || !company || !username) return { source: null, company, username, at: null, by: null };
  return { source: 'site' as const, company, username, at: k.at, by: k.by };
}

/** Checks a login typed on the Settings page. */
export function cleanFaxageLogin(b: any): FaxageLogin | string {
  const company = String(b?.company ?? '').trim();
  const username = String(b?.username ?? '').trim();
  const password = String(b?.password ?? '');
  if (!/^\d{1,12}$/.test(company)) return 'The company number is digits only (it is on the Faxage admin page).';
  if (!/^[^\s]{1,80}$/.test(username)) return 'Type the Faxage username (no spaces).';
  if (!password || password.length > 200 || /[\r\n]/.test(password)) return 'Type the Faxage password.';
  return { company, username, password };
}
export async function saveFaxageLogin(env: Env, l: FaxageLogin, by: string) {
  await saveServiceKey(env, 'faxage', l.password, by);
  await setSetting(env, 'faxage_company', l.company, by);
  await setSetting(env, 'faxage_username', l.username, by);
}
export async function removeFaxageLogin(env: Env, by: string) {
  await removeServiceKey(env, 'faxage');
  await setSetting(env, 'faxage_username', '', by);
}

/** The key Faxage's callback must carry: FAXAGE_NOTIFY_SECRET, else one made from the password (nothing to set up). */
export async function faxNotifyKey(env: Env): Promise<string | null> {
  if (env.FAXAGE_NOTIFY_SECRET) return env.FAXAGE_NOTIFY_SECRET;
  const l = await faxageLogin(env);
  if (!l) return null;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`gp-fax-notify:${l.company}:${l.password}`)));
  return [...h.slice(0, 16)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export type FaxResult = { state: 'pending' } | { state: 'success'; pages: number | null; detail: string } | { state: 'failure'; detail: string };

async function call(env: Env, params: Record<string, string | string[]>): Promise<string> {
  const l = await faxageLogin(env);
  if (!l) throw new Error('No Faxage login saved (Counter → Settings).');
  const body = new URLSearchParams({ username: l.username, company: l.company, password: l.password });
  for (const [k, v] of Object.entries(params)) for (const x of Array.isArray(v) ? v : [v]) body.append(k, x);
  const res = await fetch(FAXAGE_URL, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  const text = (await res.text()).trim();
  if (!res.ok) throw new Error(`Faxage answered HTTP ${res.status}`);
  return text;
}

/** Parse a sendfax answer: the job id, or throw with Faxage's error. */
export function parseSendAnswer(text: string): string {
  const m = /JOBID:\s*(\d+)/i.exec(text);
  if (m) return m[1];
  throw new Error(`Faxage refused the fax: ${text.slice(0, 200) || 'no answer'}`);
}

/** Parse a status answer for one job. */
export function parseStatusAnswer(text: string): FaxResult {
  const err = /^ERR\d*:\s*(.*)$/im.exec(text);
  if (err) throw new Error(`Faxage status error: ${err[1]}`);
  const line = text.split(/\r?\n/).find((l) => l.includes('\t')) ?? text;
  const cols = line.split('\t').map((c) => c.trim());
  // Seen in client libraries: jobid, commid, destname, shortstatus, longstatus, sendtime, completetime, xmittime
  // (pagecount last when asked). The word is matched, not the column, and sent/failed are taken as success/failure.
  const i = cols.findIndex((c) => /^(pending|success|sent|failure|failed)$/i.test(c));
  if (i < 0) return { state: 'pending' };
  const short = ({ sent: 'success', failed: 'failure' } as Record<string, string>)[cols[i].toLowerCase()] ?? cols[i].toLowerCase();
  const detail = cols[i + 1] || short;
  if (short === 'pending') return { state: 'pending' };
  if (short === 'failure') return { state: 'failure', detail };
  const last = cols[cols.length - 1];
  const pages = cols.length >= i + 6 && /^\d+$/.test(last) ? Number(last) : null;
  return { state: 'success', pages, detail };
}

export const FAXAGE_MISSING = 'Faxing is not connected yet: an owner adds the Faxage login on Counter → Settings.';

/** Hand a document to Faxage. Returns the job id. */
/** files go out in order as one fax (the cover page first when there is one); pages is the whole fax. */
export async function sendFax(env: Env, f: { id: string; to_number: string; to_name: string; files: { name: string; data_b64: string }[]; pages: number }): Promise<string> {
  // Pretend faxes only on a computer's own copy (Dec 7 2026): on the live site they marked a fax sent and charged the card.
  if (!(await faxageLive(env)) && !/^http:\/\//.test(String(env.SITE_URL ?? ''))) throw new Error(FAXAGE_MISSING);
  if (!(await faxageLive(env))) return `MOCK${f.to_number.endsWith('0000') ? 'FAIL' : ''}-${f.id}-${f.pages}`;
  // Faxage can only call back a public address, so not from the dev server on a PC (the page and the 15-minute poll check instead).
  const key = /^https:\/\//.test(env.SITE_URL ?? '') ? await faxNotifyKey(env) : null;
  const notify = key ? `${env.SITE_URL}/api/fax-callback?key=${encodeURIComponent(key)}` : '';
  const text = await call(env, {
    operation: 'sendfax',
    faxno: f.to_number,
    recipname: f.to_name.slice(0, 32),
    tagname: store.name.slice(0, 32),
    tagnumber: store.phone.replace(/\D/g, '').slice(-10),
    'faxfilenames[]': f.files.map((x) => x.name),
    'faxfiledata[]': f.files.map((x) => x.data_b64),
    ...(notify ? { url_notify: notify } : {}),
  });
  console.log(`[faxage] sendfax ${f.id}: ${text.slice(0, 200)}`);
  return parseSendAnswer(text);
}

/** Where a job stands. */
export async function faxStatus(env: Env, jobId: string): Promise<FaxResult> {
  if (jobId.startsWith('MOCK')) {
    if (jobId.startsWith('MOCKFAIL-')) return { state: 'failure', detail: 'Busy or no answer (mock)' };
    return { state: 'success', pages: Number(jobId.split('-').pop()) || null, detail: 'Sent (mock)' };
  }
  const text = await call(env, { operation: 'status', jobid: jobId, pagecount: '1' });
  // Faxage's own words, in the server log (the PowerShell window on a PC), so the first real faxes can be checked.
  console.log(`[faxage] status ${jobId}: ${text.slice(0, 300).replace(/\t/g, ' | ')}`);
  return parseStatusAnswer(text);
}
