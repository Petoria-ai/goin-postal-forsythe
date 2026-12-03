export const prerender = false;
import type { APIRoute } from 'astro';
import { env } from '../../lib/env';
import { authenticate, atLeast } from '../../lib/auth';
import { json } from '../../lib/validate';
import { logAudit } from '../../shipping/store';
import { siteSettings, setOnlineLabels, setOnlineFax } from '../../lib/siteSettings';
import { cleanFaxageLogin, saveFaxageLogin, removeFaxageLogin } from '../../lib/faxage';

// The owners' site switches, from /counter/settings (Peter, Nov 14 2026).
//  get:           every switch and who last changed it. Any staff PIN can look.
//  online_labels: turn online shipping (prices and labels) on or off ({ on: true|false }). Owner PIN only, and audited.
//  online_fax:    turn online faxing (/fax, through Faxage) on or off ({ on: true|false }). Owner PIN only, and audited.
//  faxage_save:   the Faxage login ({ company, username, password }); the password is locked and never sent back.
//  faxage_remove: forget the saved login (faxing goes back to pretend). Both owner PIN only, and audited.
export const POST: APIRoute = async ({ request }) => {
  try {
    const b: any = await request.json();
    const user = await authenticate(env, String(b.pin ?? ''));
    if (!user) return json({ error: 'Wrong PIN' }, 401);
    if (b.action === 'get') return json({ settings: await siteSettings(env), can_change: atLeast(user, 'owner') });
    if (b.action === 'online_labels') {
      if (!atLeast(user, 'owner')) return json({ error: 'Only an owner PIN can change this.' }, 403);
      if (typeof b.on !== 'boolean') throw new Error('on must be true or false');
      await setOnlineLabels(env, b.on, user.name);
      await logAudit(env, { id: user.id, name: user.name }, 'settings.online_labels', b.on ? 'on' : 'off', b.on ? 'Shipping prices and labels online' : 'No shipping prices online; ship in the store');
      return json({ settings: await siteSettings(env), can_change: true });
    }
    if (b.action === 'online_fax') {
      if (!atLeast(user, 'owner')) return json({ error: 'Only an owner PIN can change this.' }, 403);
      if (typeof b.on !== 'boolean') throw new Error('on must be true or false');
      await setOnlineFax(env, b.on, user.name);
      await logAudit(env, { id: user.id, name: user.name }, 'settings.online_fax', b.on ? 'on' : 'off', b.on ? 'Customers can send faxes online' : 'No online faxing; fax in the store');
      return json({ settings: await siteSettings(env), can_change: true });
    }
    if (b.action === 'faxage_save' || b.action === 'faxage_remove') {
      if (!atLeast(user, 'owner')) return json({ error: 'Only an owner PIN can change this.' }, 403);
      if (b.action === 'faxage_remove') {
        await removeFaxageLogin(env, user.name);
        await logAudit(env, { id: user.id, name: user.name }, 'settings.faxage_remove', 'faxage', 'Faxage login removed');
      } else {
        const l = cleanFaxageLogin(b);
        if (typeof l === 'string') return json({ error: l }, 400);
        await saveFaxageLogin(env, l, user.name);
        await logAudit(env, { id: user.id, name: user.name }, 'settings.faxage_save', 'faxage', `Faxage login saved (company ${l.company}, user ${l.username})`);
      }
      return json({ settings: await siteSettings(env), can_change: true });
    }
    throw new Error('Unknown action');
  } catch (e: any) {
    return json({ error: e.message }, 400);
  }
};
