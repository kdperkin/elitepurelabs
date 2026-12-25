const test = require('node:test');
const assert = require('node:assert');
const { catalog, missingProductFields } = require('../api/_lib/catalog');
const checkout = require('../api/checkout');
const capture = require('../api/capture');
const listProducts = require('../api/products');

const original = structuredClone(catalog);
const realFetch = global.fetch;

function call(handler, body, method = 'POST') {
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.code = code; return this; },
    json(data) { this.data = data; return this; },
  };
  return Promise.resolve(handler({ method, body, headers: { host: 'shop.test' } }, res)).then(() => res);
}

function makeReady() {
  Object.assign(catalog.store, { shippingCents: 500, contactEmail: 'help@shop.test', returnPolicy: '30 days.' });
  Object.assign(catalog.products[0], {
    priceCents: 2500, size: '30 mL', ingredients: ['Water'], directions: 'Apply to skin.', image: '/x.jpg', labelVerified: true,
  });
}

/** Stands in for PayPal. Replies are keyed by "METHOD path"; every call is recorded. */
function mockPayPal(replies) {
  const calls = [];
  global.fetch = async (url, options) => {
    const { hostname, pathname } = new URL(url);
    assert.equal(hostname, 'api-m.sandbox.paypal.com');
    if (pathname === '/v1/oauth2/token') return { ok: true, json: async () => ({ access_token: 't' }) };
    const key = `${options.method} ${pathname.replace('/v2/checkout/orders', '')}`;
    calls.push({ key, body: options.body && JSON.parse(options.body) });
    const { status = 200, data } = replies[key];
    return { ok: status < 400, status, json: async () => data };
  };
  return calls;
}
const captured = (status) => ({ status: 'COMPLETED', purchase_units: [{ payments: { captures: [{ status }] } }] });
const approved = (country) => ({ status: 'APPROVED', purchase_units: [{ shipping: { address: { country_code: country } } }] });

test.beforeEach(() => {
  Object.assign(catalog.store, structuredClone(original.store));
  catalog.products.forEach((p, i) => Object.assign(p, structuredClone(original.products[i])));
  process.env.PAYPAL_CLIENT_ID = 'id';
  process.env.PAYPAL_CLIENT_SECRET = 'fake';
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
  const calls = mockPayPal({ 'POST ': { data: { links: [{ rel: 'payer-action', href: 'https://paypal.test/pay' }] } } });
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

test('checkout stays closed without PayPal keys', async () => {
  makeReady();
  delete process.env.PAYPAL_CLIENT_SECRET;
  assert.equal((await call(checkout, { items: [{ id, quantity: 1 }] })).code, 503);
});

test('a PayPal error is not shown to the shopper', async () => {
  makeReady();
  mockPayPal({ 'POST ': { status: 401, data: { name: 'secret detail' } } });
  const res = await call(checkout, { items: [{ id, quantity: 1 }] });
  assert.equal(res.code, 502);
  assert.doesNotMatch(res.data.error, /secret/);
});

test('an approved order is charged', async () => {
  const calls = mockPayPal({ 'GET /ABC1': { data: approved('US') }, 'POST /ABC1/capture': { data: captured('COMPLETED') } });
  const res = await call(capture, { orderId: 'ABC1' });
  assert.equal(res.code, 200);
  assert.equal(res.data.status, 'COMPLETED');
  assert.equal(calls.length, 2);
});

test('refreshing the thank-you page does not charge again', async () => {
  const calls = mockPayPal({ 'GET /ABC1': { data: captured('COMPLETED') } });
  assert.equal((await call(capture, { orderId: 'ABC1' })).code, 200);
  assert.equal(calls.length, 1);
});

test('unapproved orders and addresses we do not ship to are not charged', async () => {
  for (const order of [{ status: 'PAYER_ACTION_REQUIRED' }, approved('CA'), approved(undefined)]) {
    const calls = mockPayPal({ 'GET /ABC1': { data: order } });
    assert.equal((await call(capture, { orderId: 'ABC1' })).code, 409);
    assert.equal(calls.length, 1);
  }
});

test('a declined payment is not reported as paid', async () => {
  mockPayPal({ 'GET /ABC1': { data: approved('US') }, 'POST /ABC1/capture': { data: captured('DECLINED') } });
  assert.equal((await call(capture, { orderId: 'ABC1' })).code, 402);
  mockPayPal({
    'GET /ABC1': { data: approved('US') },
    'POST /ABC1/capture': { status: 422, data: { details: [{ issue: 'INSTRUMENT_DECLINED' }] } },
  });
  assert.equal((await call(capture, { orderId: 'ABC1' })).code, 402);
});

test('odd order ids are refused before reaching PayPal', async () => {
  for (const orderId of [undefined, '', '../x', 'abc', 5]) assert.equal((await call(capture, { orderId })).code, 400);
});

test('the product list marks what can be bought', async () => {
  assert.ok((await call(listProducts, undefined, 'GET')).data.products.every((p) => !p.available));
  makeReady();
  assert.equal((await call(listProducts, undefined, 'GET')).data.products[0].available, true);
});
