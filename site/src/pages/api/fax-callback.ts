export const prerender = false;
import type { APIRoute } from 'astro';
import { env } from '../../lib/env';
import { getFaxByJob } from '../../shipping/store';
import { refreshFax } from '../../lib/faxFlow';
import { faxNotifyKey } from '../../lib/faxage';

// Faxage calls this when a fax finishes (url_notify, set by lib/faxage.ts with ?key= from faxNotifyKey).
// Nothing in the callback is trusted beyond the job id: refreshFax asks Faxage's status operation itself
// before capturing or releasing the hold.
async function handle(request: Request, url: URL): Promise<Response> {
  const want = await faxNotifyKey(env);
  if (!want || url.searchParams.get('key') !== want) return new Response('Not allowed', { status: 403 });
  let job = url.searchParams.get('jobid') ?? '';
  if (!job && request.method === 'POST') {
    const text = await request.text();
    const form = new URLSearchParams(text);
    job = form.get('jobid') ?? '';
    if (!job) { try { job = String(JSON.parse(text).jobid ?? ''); } catch {} }
  }
  if (!/^\d+$/.test(job)) return new Response('ok');
  const fax = await getFaxByJob(env, job);
  if (fax) await refreshFax(env, fax.id);
  return new Response('ok');
}
export const POST: APIRoute = ({ request, url }) => handle(request, url);
export const GET: APIRoute = ({ request, url }) => handle(request, url);
