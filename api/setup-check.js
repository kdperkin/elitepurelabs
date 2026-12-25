const { LIVE_URL, SANDBOX_URL, BASE_URL, getAccessToken, paypal } = require('./_lib/paypal');
const { SUPABASE_URL, databaseHeaders } = require('./_lib/orders');
const { setting, missingSettings } = require('./_lib/settings');
const { WEBHOOK_EVENTS } = require('./_lib/webhook-events');

async function attempt(check) {
  try {
    return await check();
  } catch (error) {
    return { ok: false, problem: error.message };
  }
}

/** Describes the kind of Supabase key without revealing any of it. */
function databaseKeyKind() {
  const key = setting('SUPABASE_SECRET_KEY') || '';
  if (key.startsWith('sb_secret_')) return 'secret';
  if (key.startsWith('sb_publishable_')) return 'publishable';
  if (!key.startsWith('eyJ')) return 'not a Supabase API key';
  try {
    const { role } = JSON.parse(Buffer.from(key.split('.')[1], 'base64url'));
    return role === 'service_role' ? 'older secret' : 'older public';
  } catch {
    return 'damaged older key';
  }
}

/** Tests the saved keys without showing them. Only answers on preview sites, never on the live one. */
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.VERCEL_ENV === 'production') return res.status(404).json({ error: 'Not found.' });

  const login = await attempt(async () => ({ ok: true, token: await getAccessToken() }));
  const otherMode = login.ok ? undefined : await attempt(async () => {
    await getAccessToken(BASE_URL === LIVE_URL ? SANDBOX_URL : LIVE_URL);
    return { ok: true };
  });
  const webhook = await attempt(async () => {
    if (!login.token) return { ok: false, problem: 'Needs a working PayPal login first.' };
    const saved = await paypal('GET', `/v1/notifications/webhooks/${encodeURIComponent(setting('PAYPAL_WEBHOOK_ID'))}`, { token: login.token });
    const names = saved.event_types.map(({ name }) => name);
    const missingEvents = names.includes('*') ? [] : WEBHOOK_EVENTS.filter((name) => !names.includes(name));
    return { ok: saved.url.endsWith('/api/paypal-webhook') && !missingEvents.length, url: saved.url, missingEvents };
  });
  const database = await attempt(async () => {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/elite_orders?select=paypal_order_id&limit=1`, {
      headers: databaseHeaders(),
    });
    if (response.ok) return { ok: true };
    const { code, message } = await response.json().catch(() => ({}));
    return { ok: false, keyKind: databaseKeyKind(), problem: `The database returned ${response.status}: ${code || message}` };
  });
  return res.status(200).json({
    missing: missingSettings(),
    paypalMode: process.env.PAYPAL_ENV === 'live' ? 'live' : 'sandbox',
    paypalLogin: { ok: login.ok, problem: login.problem, worksInOtherMode: otherMode?.ok },
    webhook,
    database,
  });
};
