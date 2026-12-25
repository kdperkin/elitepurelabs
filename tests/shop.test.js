const test = require('node:test');
const assert = require('node:assert');
const { missingProductFields } = require('../api/_lib/catalog');
const admin = require('../api/admin');
const checkout = require('../api/checkout');
const capture = require('../api/capture');
const webhook = require('../api/paypal-webhook');
const setupCheck = require('../api/setup-check');
const { Readable } = require('node:stream');
const listProducts = require('../api/products');

const realFetch = global.fetch;

function call(handler, body, method = 'POST', req = { method, body, headers: { host: 'shop.test', ...signIn } }) {
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.code = code; return this; },
    json(data) { this.data = data; return this; },
  };
  return Promise.resolve(handler(req, res)).then(() => res);
}

const USER = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const demoId = '33333333-3333-4333-8333-333333333333';
let signIn = {};
let rows;
let settings;

const ORDER = '/v2/checkout/orders/ABC1';
const VERIFY = 'POST /v1/notifications/verify-webhook-signature';
const SAVE = 'POST /rest/v1/rpc/elite_save_order';

/**
 * Stands in for PayPal and the database. Replies are keyed by "METHOD path"; a list
 * gives a different reply each time. Every call is recorded.
 */
function mockServices(replies) {
  const calls = [];
  global.fetch = async (url, options) => {
    const { hostname, pathname, search } = new URL(url);
    assert.ok(['api-m.sandbox.paypal.com', 'zlrtjbydndlvaismsljj.supabase.co'].includes(hostname));
    if (pathname === '/v1/oauth2/token') return { ok: true, json: async () => ({ access_token: 't' }) };
    if (options.method === 'GET' && !replies[`GET ${pathname}`]) {
      const standIn = {
        '/auth/v1/user': { id: USER },
        '/rest/v1/elite_products': rows,
        '/rest/v1/elite_shop_settings': [settings],
        '/rest/v1/elite_orders': [],
      }[pathname];
      if (standIn) return { ok: true, status: 200, json: async () => standIn, text: async () => JSON.stringify(standIn) };
    }
    const key = `${options.method} ${pathname}`;
    calls.push({ key, search, text: options.body, body: typeof options.body === 'string' ? JSON.parse(options.body) : undefined });
    let reply = replies[key] ?? (key === SAVE || pathname.startsWith('/storage/v1/object/elite-products/') ? {} : assert.fail(`Unexpected call: ${key}`));
    if (Array.isArray(reply)) reply = reply.length > 1 ? reply.shift() : reply[0];
    const { status = 200, data } = reply;
    return { ok: status < 400, status, json: async () => data, text: async () => (data === undefined ? '' : JSON.stringify(data)) };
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
  signIn = {};
  settings = { shipping_cents: 500, contact_email: 'help@shop.test', policies_reviewed: false };
  const row = {
    id, sku: 'S1', name: 'Face Serum', type: 'cosmetic', description: 'A serum.', size: '30 mL', ingredients: 'Water',
    directions: null, price_cents: 2500, image_url: '/x.jpg', label_verified: true, active: true, is_demo: false,
  };
  rows = [row, { ...row, id: demoId, sku: 'DEMO-001', name: 'Demo Product', price_cents: 100, is_demo: true }];
  process.env.PAYPAL_CLIENT_ID = 'id';
  process.env.PAYPAL_CLIENT_SECRET = 'fake';
  process.env.PAYPAL_WEBHOOK_ID = 'WH1';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_fake';
  delete process.env.SITE_URL;
  delete process.env.VERCEL_ENV;
  global.fetch = () => assert.fail('PayPal should not be called');
});
test.after(() => { global.fetch = realFetch; });

const buy = (quantity, priceCents = 2500, productId = id) => ({ items: [{ id: productId, quantity }], subtotalCents: quantity * priceCents });

test('hidden and unfinished products cannot be bought or seen', async () => {
  for (const change of [{ active: false }, { price_cents: null }, { image_url: null }, { ingredients: '' }, { label_verified: false }]) {
    const [before] = rows;
    rows[0] = { ...before, ...change };
    mockServices({});
    assert.equal((await call(checkout, buy(1))).code, 400);
    assert.deepEqual((await call(listProducts, undefined, 'GET')).data.products.map((p) => p.id), [demoId]);
    rows[0] = before;
  }
});

test('real products wait for a shipping price and support email', async () => {
  settings.contact_email = null;
  mockServices({});
  assert.equal((await call(checkout, buy(1))).code, 400);
});

test('a published product starts PayPal with the saved price and real name', async () => {
  const calls = mockServices({ 'POST /v2/checkout/orders': { data: { links: [{ rel: 'payer-action', href: 'https://paypal.test/pay' }] } } });
  const res = await call(checkout, buy(2));
  assert.equal(res.code, 200);
  assert.equal(res.data.url, 'https://paypal.test/pay');
  const [unit] = calls[0].body.purchase_units;
  assert.equal(unit.amount.value, '55.00');
  assert.equal(unit.amount.breakdown.item_total.value, '50.00');
  assert.equal(unit.amount.breakdown.shipping.value, '5.00');
  assert.equal(unit.items[0].unit_amount.value, '25.00');
  assert.equal(unit.items[0].name, 'Face Serum, 30 mL');
  assert.equal(unit.items[0].sku, 'S1');
  assert.equal(unit.custom_id, 'epl-shop');
  assert.equal(calls[0].body.payment_source.paypal.experience_context.return_url, 'https://shop.test/order-complete.html');
});

test('a price changed in the dashboard is used at once and shown before paying', async () => {
  rows[0].price_cents = 3000;
  const calls = mockServices({ 'POST /v2/checkout/orders': { data: { links: [{ rel: 'approve', href: 'https://paypal.test/pay' }] } } });
  const stale = await call(checkout, buy(1, 2500));
  assert.equal(stale.code, 409);
  assert.equal(stale.data.refresh, true);
  assert.equal(calls.length, 0);
  assert.equal((await call(checkout, buy(1, 3000))).code, 200);
  assert.equal(calls[0].body.purchase_units[0].items[0].unit_amount.value, '30.00');
});

test('a signed-in shopper is linked to the order', async () => {
  signIn = { authorization: 'Bearer abc' };
  const calls = mockServices({ 'POST /v2/checkout/orders': { data: { links: [{ rel: 'approve', href: 'https://paypal.test/pay' }] } } });
  await call(checkout, buy(1));
  const label = calls[0].body.purchase_units[0].custom_id;
  assert.equal(label, `epl-shop:${USER}`);
  const later = mockServices({ [`GET ${ORDER}`]: order('COMPLETED', { capture: 'COMPLETED', customId: label }) });
  assert.equal((await call(capture, { orderId: 'ABC1' })).code, 200);
  assert.equal(later.at(-1).body.p_customer_id, USER);
});

test('the demo product saves a sample order and never contacts PayPal', async () => {
  settings.shipping_cents = null;
  const calls = mockServices({});
  const res = await call(checkout, buy(1, 100, demoId));
  assert.equal(res.data.url, '/order-complete.html?demo=1');
  assert.deepEqual(keys(calls), [SAVE]);
  assert.match(calls[0].body.p_paypal_order_id, /^DEMO-/);
  assert.equal(calls[0].body.p_total_cents, 100);
});

test('the demo product stays off the live site and out of real orders', async () => {
  mockServices({});
  const mixed = { items: [{ id, quantity: 1 }, { id: demoId, quantity: 1 }], subtotalCents: 2600 };
  assert.equal((await call(checkout, mixed)).code, 400);
  process.env.VERCEL_ENV = 'production';
  assert.equal((await call(checkout, buy(1, 100, demoId))).code, 400);
  assert.deepEqual((await call(listProducts, undefined, 'GET')).data.products.map((p) => p.id), [id]);
});

test('bad carts are refused', async () => {
  mockServices({});
  for (const items of [undefined, [], [{ id: 'nope', quantity: 1 }], [{ id, quantity: 0 }], [{ id, quantity: 1.5 }],
    [{ id, quantity: 11 }], [{ id, quantity: 6 }, { id, quantity: 6 }], [null]]) {
    assert.equal((await call(checkout, { items })).code, 400);
  }
});

test('drugs and injectables cannot be sold as a cosmetic or supplement', () => {
  const product = { sku: 'S', name: 'Serum', description: 'd', type: 'cosmetic', ingredients: 'Copper Tripeptide-1, Glutathione', priceCents: 100, image: '/x', labelVerified: true };
  assert.deepEqual(missingProductFields(product), []);
  for (const change of [{ name: 'RETA 10 mg' }, { ingredients: 'BPC-157' }, { ingredients: 'Semaglutide' }, { size: '5 mg vial' }, { directions: 'Inject daily' }]) {
    assert.match(missingProductFields({ ...product, ...change })[0], /can't be sold here/);
  }
});

test('only an admin can use the dashboard', async () => {
  const save = { action: 'saveProduct', product: { name: 'A', sku: 'B' } };
  assert.equal((await call(admin, save)).code, 401);
  signIn = { authorization: 'Bearer abc' };
  let calls = mockServices({ 'GET /rest/v1/elite_admins': { data: [] } });
  assert.equal((await call(admin, save)).code, 403);
  calls = mockServices({ 'GET /auth/v1/user': { status: 401, data: {} } });
  assert.equal((await call(admin, save)).code, 401);
  assert.ok(!keys(calls).some((key) => /POST|PATCH|DELETE/.test(key)));
});

const asAdmin = (replies) => {
  signIn = { authorization: 'Bearer abc' };
  return mockServices({ 'GET /rest/v1/elite_admins': { data: [{ user_id: USER }] }, ...replies });
};
const PHOTO = 'data:image/png;base64,iVBORw0KGgo=';
const PHOTO_URL = 'https://zlrtjbydndlvaismsljj.supabase.co/storage/v1/object/public/elite-products/old.jpg';

test('an admin can add a product with a photo', async () => {
  const calls = (asAdmin({ 'POST /rest/v1/elite_products': { status: 201, data: [{}] } }));
  const res = await call(admin, { action: 'saveProduct', photo: PHOTO, product: { name: ' New ', sku: 'N1', priceCents: 1999, active: true, isDemo: true } });
  assert.equal(res.code, 200);
  const { body } = calls.find(({ key }) => key === 'POST /rest/v1/elite_products');
  assert.equal(body.name, 'New');
  assert.equal(body.price_cents, 1999);
  assert.match(body.image_url, /\/public\/elite-products\/[\w-]+\.png$/);
  assert.equal('is_demo' in body, false);
});

test('editing a product replaces its photo and keeps it when none is sent', async () => {
  rows[0].image_url = PHOTO_URL;
  let calls = (asAdmin({ 'PATCH /rest/v1/elite_products': { data: [{}] } }));
  assert.equal((await call(admin, { action: 'saveProduct', photo: PHOTO, product: { id, name: 'A', sku: 'B' } })).code, 200);
  assert.ok(keys(calls).includes('DELETE /storage/v1/object/elite-products/old.jpg'));
  calls = (asAdmin({ 'PATCH /rest/v1/elite_products': { data: [{}] } }));
  await call(admin, { action: 'saveProduct', product: { id, name: 'A', sku: 'B' } });
  const change = calls.find(({ key }) => key.startsWith('PATCH'));
  assert.equal(change.search, `?id=eq.${id}`);
  assert.equal('image_url' in change.body, false);
  assert.ok(!keys(calls).some((key) => key.includes('storage')));
});

test('dashboard mistakes get a clear message', async () => {
  asAdmin({ 'POST /rest/v1/elite_products': { status: 409, data: { code: '23505' } } });
  const good = { name: 'A', sku: 'B' };
  const cases = [
    [{ action: 'saveProduct', product: good }, /already uses that SKU/],
    [{ action: 'saveProduct', product: { ...good, name: ' ' } }, /name/],
    [{ action: 'saveProduct', product: { ...good, priceCents: -1 } }, /price/],
    [{ action: 'saveProduct', product: { ...good, priceCents: 1.5 } }, /price/],
    [{ action: 'saveProduct', product: { ...good, id: '1&or=(x)' } }, /could not find/],
    [{ action: 'saveProduct', product: good, photo: 'data:image/svg+xml;base64,AAAA' }, /photo/],
    [{ action: 'deleteProduct' }, /could not find/],
    [{ action: 'updateOrder', id, status: 'free' }, /status/],
    [{ action: 'saveSettings', settings: { contactEmail: 'nope' } }, /email/],
    [{ action: 'constructor' }, /Unknown/],
  ];
  for (const [body, message] of cases) {
    const res = await call(admin, body);
    assert.equal(res.code, 400);
    assert.match(res.data.error, message);
  }
});

test('the dashboard says what a product still needs', async () => {
  rows[0].price_cents = null;
  settings.contact_email = null;
  asAdmin({});
  const { products, orders } = (await call(admin, undefined, 'GET')).data;
  assert.deepEqual(products[0].missing, ['a price of at least $0.50', 'a support email in Shop settings']);
  assert.deepEqual(products[1].missing, []);
  assert.deepEqual(orders, []);
});

test('an admin can delete a product, update an order and save settings', async () => {
  const calls = (asAdmin({
    'DELETE /rest/v1/elite_products': { data: [{ image_url: PHOTO_URL }] },
    'PATCH /rest/v1/elite_orders': { data: [{}] },
    'PATCH /rest/v1/elite_shop_settings': { data: [{}] },
  }));
  assert.equal((await call(admin, { action: 'deleteProduct', id })).code, 200);
  assert.equal((await call(admin, { action: 'updateOrder', id, status: 'shipped' })).code, 200);
  assert.equal((await call(admin, { action: 'saveSettings', settings: { shippingCents: 0, contactEmail: 'a@b.co' } })).code, 200);
  assert.ok(keys(calls).includes('DELETE /storage/v1/object/elite-products/old.jpg'));
  assert.equal(calls.find(({ key }) => key === 'PATCH /rest/v1/elite_shop_settings').body.shipping_cents, 0);
});

test('checkout stays closed until every key is pasted in', async () => {
  for (const name of ['PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_WEBHOOK_ID', 'SUPABASE_SECRET_KEY']) {
    const value = process.env[name];
    process.env[name] = 'PASTE_HERE';
    assert.equal((await call(checkout, buy(1))).code, 503);
    process.env[name] = value;
  }
});

test('a PayPal error is not shown to the shopper', async () => {
  mockServices({ 'POST /v2/checkout/orders': { status: 401, data: { name: 'secret detail' } } });
  const res = await call(checkout, buy(1));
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
    p_customer_id: null,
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

test('the setup check never shows keys and is off on the live site', async () => {
  const events = [{ name: 'CHECKOUT.ORDER.APPROVED' }];
  mockServices({
    'GET /v1/notifications/webhooks/WH1': { data: { url: 'https://shop.test/api/paypal-webhook', event_types: events } },
    'undefined /rest/v1/elite_orders': { data: [] },
  });
  const res = await call(setupCheck, undefined, 'GET');
  assert.equal(res.data.paypalLogin.ok, true);
  assert.equal(res.data.database.ok, true);
  assert.equal(res.data.photos.ok, true);
  assert.equal(res.data.webhook.ok, false);
  assert.equal(res.data.webhook.missingEvents.length, 5);
  assert.doesNotMatch(JSON.stringify(res.data), /fake|WH1|"t"/);
  process.env.VERCEL_ENV = 'production';
  assert.equal((await call(setupCheck, undefined, 'GET')).code, 404);
});

test('the first admin can be created on a preview site only, and only once', async () => {
  const adminSetup = require('../api/admin-setup');
  const input = { email: 'ceo@shop.test', password: 'long enough' };
  const none = { 'GET /rest/v1/elite_admins': { data: [] } };
  const CREATE = 'POST /auth/v1/admin/users';
  for (const env of [undefined, 'production']) {
    if (env) process.env.VERCEL_ENV = env;
    const calls = mockServices(none);
    assert.equal((await call(adminSetup, input)).code, 403);
    assert.deepEqual(calls, []);
  }
  process.env.VERCEL_ENV = 'preview';
  let calls = mockServices({ 'GET /rest/v1/elite_admins': { data: [{ user_id: USER }] } });
  assert.equal((await call(adminSetup, input)).code, 403);
  assert.ok(!keys(calls).includes(CREATE));

  calls = mockServices({ ...none, [CREATE]: { data: { id: USER } }, 'POST /rest/v1/elite_admins': { status: 201, data: [{}] } });
  assert.equal((await call(adminSetup, { ...input, password: 'short' })).code, 400);
  assert.equal((await call(adminSetup, input)).code, 200);
  assert.equal(calls.at(-1).body.user_id, USER);

  mockServices({ ...none, [CREATE]: { status: 422, data: { code: 422, error_code: 'email_exists' } } });
  assert.match((await call(adminSetup, input)).data.error, /different email/);

  calls = mockServices({ ...none, [CREATE]: { data: { id: USER } }, 'POST /rest/v1/elite_admins': { status: 500 }, [`DELETE /auth/v1/admin/users/${USER}`]: {} });
  assert.equal((await call(adminSetup, input)).code, 502);
  assert.equal(keys(calls).at(-1), `DELETE /auth/v1/admin/users/${USER}`);
});
