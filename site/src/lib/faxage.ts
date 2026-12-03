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
// Without FAXAGE_USERNAME, FAXAGE_COMPANY and FAXAGE_PASSWORD the store runs a mock: jobs "succeed" on
// the first status check, except numbers ending in 0000, which "fail" (busy), for testing a released hold.
import { store } from '../data/store';

export const FAXAGE_URL = 'https://api.faxage.com/httpsfax.php';
export const faxageLive = (env: Env) => !!(env.FAXAGE_USERNAME && env.FAXAGE_COMPANY && env.FAXAGE_PASSWORD);

export type FaxResult = { state: 'pending' } | { state: 'success'; pages: number | null; detail: string } | { state: 'failure'; detail: string };

async function call(env: Env, params: Record<string, string | string[]>): Promise<string> {
  const body = new URLSearchParams({ username: env.FAXAGE_USERNAME!, company: env.FAXAGE_COMPANY!, password: env.FAXAGE_PASSWORD! });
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

/** Hand a document to Faxage. Returns the job id. */
export async function sendFax(env: Env, f: { id: string; to_number: string; to_name: string; file_name: string; data_b64: string; pages: number }): Promise<string> {
  if (!faxageLive(env)) return `MOCK${f.to_number.endsWith('0000') ? 'FAIL' : ''}-${f.id}-${f.pages}`;
  const notify = env.FAXAGE_NOTIFY_SECRET ? `${env.SITE_URL}/api/fax-callback?key=${encodeURIComponent(env.FAXAGE_NOTIFY_SECRET)}` : '';
  const text = await call(env, {
    operation: 'sendfax',
    faxno: f.to_number,
    recipname: f.to_name.slice(0, 32),
    tagname: store.name.slice(0, 32),
    tagnumber: store.phone.replace(/\D/g, '').slice(-10),
    'faxfilenames[]': [f.file_name],
    'faxfiledata[]': [f.data_b64],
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
