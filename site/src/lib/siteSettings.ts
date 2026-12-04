import { getSetting, setSetting, type SettingRow } from '../shipping/store';
import { faxageInfo } from './faxage';
import { keysReady } from './serviceKeys';
import { stripeInfo } from './stripe';
import { PRINT_SHOP } from './printGate';

// The owners' site switches (Peter, Nov 14 2026), flipped at /counter/settings.
//
// online_labels: does the website do shipping at all?
//   'on'  - the Ship page quotes and takes the card through Stripe, as William built it.
//   'off' - no shipping prices online: /ship shows the in-store page, /api/rates answers staff PINs only
//           (the Queue's walk-up quote), /api/orders refuses, and the home page talks about the counter.
//           The default when the switch has never been set, because the owners chose to keep online
//           labels on the sideline for now (FOR-WILLIAM D19, TODO P7/P8). Business accounts' API keys
//           (/api/v1) are not affected.
export const ONLINE_LABELS = 'online_labels';

export async function onlineLabelsOn(env: Env): Promise<boolean> {
  return (await getSetting(env, ONLINE_LABELS))?.value === 'on';
}

export async function setOnlineLabels(env: Env, on: boolean, by: string): Promise<SettingRow> {
  return setSetting(env, ONLINE_LABELS, on ? 'on' : 'off', by);
}

// online_fax: can signed-in customers send faxes from /fax (Peter, Dec 3 2026)?
//   'on'  - /fax takes a document and a number, holds the card, and Faxage sends it (lib/faxFlow.ts).
//   'off' - /fax says to fax at the counter and /api/fax refuses new faxes. Faxes already sending still
//           finish and settle. The default, until the Faxage keys are in.
export const ONLINE_FAX = 'online_fax';

export async function onlineFaxOn(env: Env): Promise<boolean> {
  return (await getSetting(env, ONLINE_FAX))?.value === 'on';
}

export async function setOnlineFax(env: Env, on: boolean, by: string): Promise<SettingRow> {
  return setSetting(env, ONLINE_FAX, on ? 'on' : 'off', by);
}

/** What /counter/settings shows: each switch, its value and who last changed it. */
export async function siteSettings(env: Env) {
  const view = (row: SettingRow | null) => ({ on: row?.value === 'on', updated_at: row?.updated_at ?? null, updated_by: row?.updated_by ?? null });
  const print = await getSetting(env, PRINT_SHOP);
  return { print_shop: { ...view(print), on: print?.value !== 'off' }, online_labels: view(await getSetting(env, ONLINE_LABELS)), online_fax: view(await getSetting(env, ONLINE_FAX)), faxage: { ...(await faxageInfo(env)), can_save: keysReady(env) }, stripe: { ...(await stripeInfo(env)), can_save: keysReady(env) } };
}
