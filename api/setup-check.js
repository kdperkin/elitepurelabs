const { randomUUID } = require('node:crypto');
const { LIVE_URL, SANDBOX_URL, BASE_URL, getAccessToken, paypal } = require('./_lib/paypal');
const { SUPABASE_URL, databaseHeaders, savePhoto, deletePhoto } = require('./_lib/database');
const { orderBody } = require('./_lib/orders');
const { setting, missingSettings } = require('./_lib/settings');
const { WEBHOOK_EVENTS } = require('./_lib/webhook-events');

const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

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

const KEY_NAMES = ['PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_WEBHOOK_ID', 'SUPABASE_SECRET_KEY'];

/** Lists common paste mistakes in a saved value without revealing any of it. */
function pasteHints(name) {
  const value = setting(name);
  if (!value) return ['empty'];
  const hints = [`${value.length} characters`];
  if (/[*•●…]/.test(value)) hints.push('contains hidden-text dots or stars');
  if (/\s/.test(value)) hints.push('contains a space or line break');
  if (/["'=]/.test(value)) hints.push('contains a quote or equals sign');
  if (value.includes('@')) hints.push('looks like an email address');
  if (/^https?:/i.test(value)) hints.push('looks like a web address');
  if (/^(sk|pk|rk|whsec)_/.test(value)) hints.push('looks like a Stripe key');
  if (/^(sb_|eyJ)/.test(value)) hints.push('looks like a Supabase key');
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) hints.push('looks like a record ID');
  if (/^A[\w-]{79}$/.test(value)) hints.push('shaped like a PayPal client ID');
  if (/^E[\w-]{79}$/.test(value)) hints.push('shaped like a PayPal secret');
  const twin = KEY_NAMES.find((other) => other !== name && setting(other) === value);
  if (twin) hints.push(`same value as ${twin}`);
  return hints;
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
  const photos = await attempt(async () => {
    await deletePhoto(await savePhoto(`check-${Date.now()}.png`, 'image/png', TINY_PNG));
    return { ok: true };
  });
  // Starts a $1 order that nobody approves, so no money can move. PayPal drops it by itself.
  const checkout = await attempt(async () => {
    if (!login.token) return { ok: false, problem: 'Needs a working PayPal login first.' };
    const sample = { sku: 'CHECK', name: 'Setup check', size: '', description: 'Checks that PayPal accepts orders.', priceCents: 100 };
    const body = orderBody([[sample, 1]], { shippingCents: 0 }, `https://${req.headers.host}`);
    const order = await paypal('POST', '/v2/checkout/orders', { token: login.token, body, requestId: randomUUID() });
    return { ok: Boolean(order.links?.some(({ rel }) => rel === 'payer-action')), status: order.status };
  });
  return res.status(200).json({
    missing: missingSettings(),
    paypalMode: process.env.PAYPAL_ENV === 'live' ? 'live' : 'sandbox',
    paypalLogin: { ok: login.ok, problem: login.problem, worksInOtherMode: otherMode?.ok },
    webhook,
    checkout,
    database,
    photos,
    hints: Object.fromEntries(KEY_NAMES.map((name) => [name, pasteHints(name)])),
  });
};
