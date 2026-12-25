const test = require('node:test');
const assert = require('node:assert');
const { catalog, missingProductFields } = require('../api/_lib/catalog');
const checkout = require('../api/checkout');
const capture = require('../api/capture');
const webhook = require('../api/paypal-webhook');
const setupCheck = require('../api/setup-check');
const { Readable } = require('node:stream');
const listProducts = require('../api/products');

const original = structuredClone(catalog);
const realFetch = global.fetch;

function call(handler, body, method = 'POST', req = { method, body, headers: { host: 'shop.test' } }) {
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.code = code; return this; },
    json(data) { this.data = data; return this; },
  };
  return Promise.resolve(handler(req, res)).then(() => res);
}

function makeReady() {
  Object.assign(catalog.store, { shippingCents: 500, contactEmail: 'help@shop.test', returnPolicy: '30 days.' });
  Object.assign(catalog.products[0], {
    priceCents: 2500, size: '30 mL', ingredients: ['Water'], directions: 'Apply to skin.', image: '/x.jpg', labelVerified: true,
  });
}

const ORDER = '/v2/checkout/orders/ABC1';
const VERIFY = 'POST /v1/notifications/verify-webhook-signature';
const SAVE = 'POST /rest/v1/rpc/elite_record_paypal_order';

/**
 * Stands in for PayPal and the database. Replies are keyed by "METHOD path"; a list
 * gives a different reply each time. Every call is recorded.
 */
function mockServices(replies) {
  const calls = [];
  global.fetch = async (url, options) => {
    const { hostname, pathname } = new URL(url);
    assert.ok(['api-m.sandbox.paypal.com', 'zlrtjbydndlvaismsljj.supabase.co'].includes(hostname));
    if (pathname === '/v1/oauth2/token') return { ok: true, json: async () => ({ access_token: 't' }) };
    const key = `${options.method} ${pathname}`;
    calls.push({ key, text: options.body, body: options.body && JSON.parse(options.body) });
    let reply = replies[key] ?? (key === SAVE ? {} : assert.fail(`Unexpected call: ${key}`));
    if (Array.isArray(reply)) reply = reply.length > 1 ? reply.shift() : reply[0];
    const { status = 200, data } = reply;
    return { ok: status < 400, status, json: async () => data, text: async () => JSON.stringify(data) };
  };
  return calls;
}
const order = (status, { country = 'US', capture: captureStatus, customId = 'epl-shop' } = {}) => ({
  data: {
    id: 'ABC1',
    status,
    payer: { email_address: 'buyer@example.com' },
    purchase_units: [{
      custom_id: customId,
      amount: { value: '55.00' },
      items: [{ sku: 'x', name: 'Serum', quantity: '2', unit_amount: { value: '25.00' } }],
      shipping: { address: { country_code: country } },
      payments: captureStatus && { captures: [{ status: captureStatus }] },
    }],
  },
});
const paid = order('COMPLETED', { capture: 'COMPLETED' });
const keys = (calls) => calls.map(({ key }) => key);
const saved = (calls) => calls.filter(({ key }) => key === SAVE).map(({ body }) => body.p_status);

function send(event, headers = {}) {
  const raw = typeof event === 'string' ? event : JSON.stringify(event, null, 2);
  const req = Object.assign(Readable.from([Buffer.from(raw)]), {
    method: 'POST',
    headers: {
      'paypal-auth-algo': 'a', 'paypal-cert-url': 'u', 'paypal-transmission-id': 'i',
      'paypal-transmission-sig': 's', 'paypal-transmission-time': 't', ...headers,
    },
  });
  return call(webhook, undefined, undefined, req);
}
const verified = { [VERIFY]: { data: { verification_status: 'SUCCESS' } } };
const captureEvent = (type) => ({
  id: 'E1', event_type: type, resource: { supplementary_data: { related_ids: { order_id: 'ABC1' } } },
});

test.beforeEach(() => {
  Object.assign(catalog.store, structuredClone(original.store));
  catalog.products.forEach((p, i) => Object.assign(p, structuredClone(original.products[i])));
  process.env.PAYPAL_CLIENT_ID = 'id';
  process.env.PAYPAL_CLIENT_SECRET = 'fake';
  process.env.PAYPAL_WEBHOOK_ID = 'WH1';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_fake';
  delete process.env.SITE_URL;
  global.fetch = () => assert.fail('PayPal should not be called');
});
test.after(() => { global.fetch = realFetch; });

const id = original.products[0].id;

test('an unfinished product cannot be bought', async () => {
  const res = await call(checkout, { items: [{ id: original.products[1].id, quantity: 1 }] });
  assert.equal(res.code, 400);
});

test('a finished product starts PayPal with the server price and real name', async () => {
  makeReady();
  const calls = mockServices({ 'POST /v2/checkout/orders': { data: { links: [{ rel: 'payer-action', href: 'https://paypal.test/pay' }] } } });
  const res = await call(checkout, { items: [{ id, quantity: 2, priceCents: 1 }] });
  assert.equal(res.code, 200);
  assert.equal(res.data.url, 'https://paypal.test/pay');
  const [unit] = calls[0].body.purchase_units;
  assert.equal(unit.amount.value, '55.00');
  assert.equal(unit.amount.breakdown.item_total.value, '50.00');
  assert.equal(unit.amount.breakdown.shipping.value, '5.00');
  assert.equal(unit.items[0].unit_amount.value, '25.00');
  assert.equal(unit.items[0].quantity, '2');
  assert.equal(unit.items[0].name, 'Copper Peptide Face Serum, 30 mL');
  assert.equal(unit.custom_id, 'epl-shop');
  assert.equal(calls[0].body.payment_source.paypal.experience_context.return_url, 'https://shop.test/order-complete.html');
});

test('bad carts are refused', async () => {
  makeReady();
  for (const items of [undefined, [], [{ id: 'nope', quantity: 1 }], [{ id, quantity: 0 }], [{ id, quantity: 1.5 }],
    [{ id, quantity: 11 }], [{ id, quantity: 6 }, { id, quantity: 6 }], [null]]) {
    assert.equal((await call(checkout, { items })).code, 400);
  }
});

test('drug ingredients cannot be sold as a cosmetic or supplement', () => {
  makeReady();
  assert.deepEqual(missingProductFields(catalog.products[0]), []);
  catalog.products[0].ingredients = ['Water', 'BPC-157'];
  assert.deepEqual(missingProductFields(catalog.products[0]), ['not a cosmetic or supplement']);
});

test('checkout stays closed until every key is pasted in', async () => {
  makeReady();
  for (const name of ['PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_WEBHOOK_ID', 'SUPABASE_SECRET_KEY']) {
    const value = process.env[name];
    process.env[name] = 'PASTE_HERE';
    assert.equal((await call(checkout, { items: [{ id, quantity: 1 }] })).code, 503);
    process.env[name] = value;
  }
});

test('a PayPal error is not shown to the shopper', async () => {
  makeReady();
  mockServices({ 'POST /v2/checkout/orders': { status: 401, data: { name: 'secret detail' } } });
  const res = await call(checkout, { items: [{ id, quantity: 1 }] });
  assert.equal(res.code, 502);
  assert.doesNotMatch(res.data.error, /secret/);
});

test('an approved order is charged and saved', async () => {
  const calls = mockServices({ [`GET ${ORDER}`]: [order('APPROVED'), paid], [`POST ${ORDER}/capture`]: {} });
  const res = await call(capture, { orderId: 'ABC1' });
  assert.equal(res.code, 200);
  assert.equal(res.data.status, 'paid');
  assert.deepEqual(calls.at(-1).body, {
    p_paypal_order_id: 'ABC1',
    p_status: 'paid',
    p_total_cents: 5500,
    p_email: 'buyer@example.com',
    p_shipping: { address: { country_code: 'US' } },
    p_items: [{ sku: 'x', name: 'Serum', quantity: 2, price: '25.00' }],
  });
});

test('refreshing the thank-you page does not charge again', async () => {
  const calls = mockServices({ [`GET ${ORDER}`]: paid });
  assert.equal((await call(capture, { orderId: 'ABC1' })).code, 200);
  assert.deepEqual(keys(calls), [`GET ${ORDER}`, SAVE]);
});

test('an order charged by the webhook a moment earlier still succeeds', async () => {
  mockServices({
    [`GET ${ORDER}`]: [order('APPROVED'), paid],
    [`POST ${ORDER}/capture`]: { status: 422, data: { details: [{ issue: 'ORDER_ALREADY_CAPTURED' }] } },
  });
  assert.equal((await call(capture, { orderId: 'ABC1' })).code, 200);
});

test('a paid shopper sees success even if saving fails', async () => {
  mockServices({ [`GET ${ORDER}`]: paid, [SAVE]: { status: 500 } });
  assert.equal((await call(capture, { orderId: 'ABC1' })).code, 200);
});

test('unapproved, foreign-address and non-shop orders are not charged', async () => {
  const cases = [
    [order('PAYER_ACTION_REQUIRED'), 409],
    [order('APPROVED', { country: 'CA' }), 409],
    [order('APPROVED', { country: null }), 409],
    [order('APPROVED', { customId: 'other' }), 404],
  ];
  for (const [reply, code] of cases) {
    const calls = mockServices({ [`GET ${ORDER}`]: reply });
    assert.equal((await call(capture, { orderId: 'ABC1' })).code, code);
    assert.equal(calls.length, 1);
  }
});

test('a declined payment is not reported as paid', async () => {
  const declined = order('COMPLETED', { capture: 'DECLINED' });
  mockServices({ [`GET ${ORDER}`]: [order('APPROVED'), declined], [`POST ${ORDER}/capture`]: {} });
  assert.equal((await call(capture, { orderId: 'ABC1' })).code, 402);
  mockServices({
    [`GET ${ORDER}`]: order('APPROVED'),
    [`POST ${ORDER}/capture`]: { status: 422, data: { details: [{ issue: 'INSTRUMENT_DECLINED' }] } },
  });
  assert.equal((await call(capture, { orderId: 'ABC1' })).code, 402);
});

test('the webhook sends PayPal the untouched message to verify', async () => {
  const raw = '{"id":"E1",  "event_type":"OTHER","resource":{"n":1.10}}';
  const calls = mockServices(verified);
  assert.equal((await send(raw)).code, 200);
  assert.ok(calls[0].text.endsWith(`"webhook_event":${raw}}`));
  assert.equal(calls[0].body.webhook_id, 'WH1');
});

test('forged or unreadable webhook messages change nothing', async () => {
  const calls = mockServices({ [VERIFY]: { data: { verification_status: 'FAILURE' } } });
  assert.equal((await send(captureEvent('PAYMENT.CAPTURE.COMPLETED'))).code, 401);
  assert.deepEqual(keys(calls), [VERIFY]);
  assert.equal((await send(captureEvent('PAYMENT.CAPTURE.COMPLETED'), { 'paypal-transmission-sig': undefined })).code, 401);
  assert.equal((await send('not json')).code, 400);
  assert.equal(calls.length, 1);
});

test('the webhook charges and saves an order when the shopper never comes back', async () => {
  const calls = mockServices({ ...verified, [`GET ${ORDER}`]: [order('APPROVED'), paid], [`POST ${ORDER}/capture`]: {} });
  assert.equal((await send({ id: 'E1', event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id: 'ABC1' } })).code, 200);
  assert.ok(keys(calls).includes(`POST ${ORDER}/capture`));
  assert.deepEqual(saved(calls), ['paid']);
});

test('the webhook records refunds and reversals', async () => {
  const refund = { id: 'E1', event_type: 'PAYMENT.CAPTURE.REFUNDED', resource: { links: [{ rel: 'up', href: 'https://api.paypal.com/v2/payments/captures/CAP1' }] } };
  const lookup = { 'GET /v2/payments/captures/CAP1': { data: captureEvent().resource } };
  for (const [state, expected] of [['REFUNDED', 'refunded'], ['PARTIALLY_REFUNDED', 'paid']]) {
    const calls = mockServices({ ...verified, ...lookup, [`GET ${ORDER}`]: order('COMPLETED', { capture: state }) });
    assert.equal((await send(refund)).code, 200);
    assert.deepEqual(saved(calls), [expected]);
  }
  const calls = mockServices({ ...verified, [`GET ${ORDER}`]: paid });
  await send(captureEvent('PAYMENT.CAPTURE.REVERSED'));
  assert.deepEqual(saved(calls), ['refunded']);
});

test('the webhook ignores other sales on the PayPal account', async () => {
  const calls = mockServices({ ...verified, [`GET ${ORDER}`]: order('COMPLETED', { capture: 'COMPLETED', customId: 'invoice' }) });
  assert.equal((await send(captureEvent('PAYMENT.CAPTURE.COMPLETED'))).code, 200);
  assert.deepEqual(saved(calls), []);
});

test('the webhook asks PayPal to retry when saving fails', async () => {
  mockServices({ ...verified, [`GET ${ORDER}`]: paid, [SAVE]: { status: 500 } });
  assert.equal((await send(captureEvent('PAYMENT.CAPTURE.COMPLETED'))).code, 500);
});

test('odd order ids are refused before reaching PayPal', async () => {
  for (const orderId of [undefined, '', '../x', 'abc', 5]) assert.equal((await call(capture, { orderId })).code, 400);
});

test('the product list marks what can be bought', async () => {
  assert.ok((await call(listProducts, undefined, 'GET')).data.products.every((p) => !p.available));
  makeReady();
  assert.equal((await call(listProducts, undefined, 'GET')).data.products[0].available, true);
});

test('the setup check never shows keys and is off on the live site', async () => {
  const events = [{ name: 'CHECKOUT.ORDER.APPROVED' }];
  mockServices({
    'GET /v1/notifications/webhooks/WH1': { data: { url: 'https://shop.test/api/paypal-webhook', event_types: events } },
    'undefined /rest/v1/elite_orders': { data: [] },
  });
  const res = await call(setupCheck, undefined, 'GET');
  assert.equal(res.data.paypalLogin.ok, true);
  assert.equal(res.data.database.ok, true);
  assert.equal(res.data.webhook.ok, false);
  assert.equal(res.data.webhook.missingEvents.length, 5);
  assert.doesNotMatch(JSON.stringify(res.data), /fake|WH1|"t"/);
  process.env.VERCEL_ENV = 'production';
  assert.equal((await call(setupCheck, undefined, 'GET')).code, 404);
  delete process.env.VERCEL_ENV;
});
