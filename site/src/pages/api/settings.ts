export const prerender = false;
import type { APIRoute } from 'astro';
import { env } from '../../lib/env';
import { authenticate, atLeast } from '../../lib/auth';
import { json } from '../../lib/validate';
import { logAudit } from '../../shipping/store';
import { siteSettings, setOnlineLabels, setOnlineFax } from '../../lib/siteSettings';
import { cleanFaxageLogin, saveFaxageLogin, removeFaxageLogin } from '../../lib/faxage';
import { saveStripeKeys, removeStripeKeys } from '../../lib/stripe';
import { setPrintShop, previewToken, PREVIEW_COOKIE } from '../../lib/printGate';

// The owners' site switches, from /counter/settings (Peter, Nov 14 2026).
//  get:           every switch and who last changed it. Any staff PIN can look.
//  online_labels: turn online shipping (prices and labels) on or off ({ on: true|false }). Owner PIN only, and audited.
//  online_fax:    turn online faxing (/fax, through Faxage) on or off ({ on: true|false }). Owner PIN only, and audited.
//  faxage_save:   the Faxage login ({ company, username, password }); the password is locked and never sent back.
//  faxage_remove: forget the saved login (faxing goes back to pretend). Both owner PIN only, and audited.
//  stripe_save:   { key?, webhook? } the Stripe secret key (checked with Stripe first) and webhook signing secret.
//  print_shop:    show or hide the print shop from customers ({ on }). Owner PIN only, audited (lib/printGate.ts).
//  print_preview: { on } any staff PIN: this browser sees the print shop while it is hidden (a cookie), or stops.
//  stripe_remove: forget both (payments go back to pretend). Owner PIN only, audited; keys are never sent back.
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
    if (b.action === 'print_shop') {
      if (!atLeast(user, 'owner')) return json({ error: 'Only an owner PIN can change this.' }, 403);
      if (typeof b.on !== 'boolean') throw new Error('on must be true or false');
      await setPrintShop(env, b.on, user.name);
      await logAudit(env, { id: user.id, name: user.name }, 'settings.print_shop', b.on ? 'on' : 'off', b.on ? 'Print shop shown to customers' : 'Print shop hidden from customers');
      return json({ settings: await siteSettings(env), can_change: true });
    }
    if (b.action === 'print_preview') {
      const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
      const value = b.on ? await previewToken(env, user.name) : '';
      const res = json({ settings: await siteSettings(env), can_change: atLeast(user, 'owner'), preview: !!b.on });
      res.headers.append('Set-Cookie', `${PREVIEW_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${b.on ? 31_536_000 : 0}`);
      return res;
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
    if (b.action === 'stripe_save' || b.action === 'stripe_remove') {
      if (!atLeast(user, 'owner')) return json({ error: 'Only an owner PIN can change this.' }, 403);
      if (b.action === 'stripe_remove') {
        await removeStripeKeys(env);
        await logAudit(env, { id: user.id, name: user.name }, 'settings.stripe_remove', 'stripe', 'Stripe keys removed');
      } else {
        const problem = await saveStripeKeys(env, b, user.name);
        if (problem) return json({ error: problem }, 400);
        await logAudit(env, { id: user.id, name: user.name }, 'settings.stripe_save', 'stripe', `Stripe ${b.key ? 'secret key' : ''}${b.key && b.webhook ? ' and ' : ''}${b.webhook ? 'webhook secret' : ''} saved`);
      }
      return json({ settings: await siteSettings(env), can_change: true });
    }
    throw new Error('Unknown action');
  } catch (e: any) {
    return json({ error: e.message }, 400);
  }
};
