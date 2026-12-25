import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

// This key is meant to be public. The server checks for admin access on every request.
const client = createClient('https://zlrtjbydndlvaismsljj.supabase.co', 'sb_publishable_osye-6eEprMyxkSpbQc0yA_EMN6McJt');
const MAX_PHOTO_SIDE = 1200;
const el = (id) => document.getElementById(id);
let data;
let editing = null;
let deleting = null;

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const money = (cents) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
const toDollars = (cents) => (cents === null ? '' : (cents / 100).toFixed(2));

/** Turns "$25" or "25.00" into cents. An empty box means no price yet. */
function toCents(text, label) {
  const clean = text.replace(/[$,\s]/g, '');
  if (!clean) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) throw new Error(`Please enter ${label} like 25.00.`);
  return Math.round(Number(clean) * 100);
}

async function request(body) {
  const { data: { session } } = await client.auth.getSession();
  if (!session) {
    showSignIn();
    throw new Error('Please sign in again.');
  }
  const response = await fetch('/api/admin', {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${session.access_token}`, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Something went wrong. Please try again.');
  data = result;
  render();
}

/** Runs a button's work, keeps it from being pressed twice, and shows any problem. */
async function run(button, messageBox, work) {
  messageBox.textContent = '';
  button.disabled = true;
  try {
    await work();
  } catch (error) {
    messageBox.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

function showSignIn() {
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  el('sign-in').hidden = false;
  el('dashboard').hidden = true;
  el('sign-out').hidden = true;
}

function productStatus(product) {
  if (!product.active) return ['Hidden from the shop', ''];
  if (product.missing.length) return [`Not on the shop yet. It needs ${product.missing.join(', ')}.`, 'error'];
  if (product.demo && !data.demoAllowed) return ['Demo products only show on the preview site', ''];
  return [product.demo ? 'On the shop now with demo checkout' : 'On the shop now with PayPal checkout', 'live'];
}

function productRow(product) {
  const row = make('div', 'row');
  const photo = make(product.image ? 'img' : 'div', 'thumb');
  if (product.image) Object.assign(photo, { src: product.image, alt: '' });
  const about = make('div');
  about.append(make('strong', '', product.name), make('p', '', `SKU ${product.sku}${product.demo ? ', demo' : ''}`), make('p', ...productStatus(product).reverse()));
  const buttons = make('div', 'buttons');
  const edit = make('button', 'button', 'Edit');
  const remove = make('button', 'plain', 'Delete');
  edit.setAttribute('aria-label', `Edit ${product.name}`);
  remove.setAttribute('aria-label', `Delete ${product.name}`);
  edit.addEventListener('click', () => openEditor(product));
  remove.addEventListener('click', () => {
    deleting = product;
    el('confirm-message').textContent = '';
    el('confirm-text').textContent = `${product.name} will be removed from the shop and the dashboard. Past orders are kept. This can't be undone.`;
    el('confirm').showModal();
  });
  buttons.append(edit, remove);
  row.append(photo, about, make('span', 'price', product.priceCents === null ? 'No price' : money(product.priceCents)), buttons);
  return row;
}

function orderRow(order) {
  const row = make('div', 'row order');
  const about = make('div');
  const items = (order.items || []).map(({ name, quantity }) => `${quantity} × ${name}`).join(', ');
  const { name, address = {} } = order.shipping || {};
  const place = [address.address_line_1, address.address_line_2, address.admin_area_2, address.admin_area_1, address.postal_code];
  about.append(
    make('strong', '', items || 'Order'),
    make('p', '', [new Date(order.created_at).toLocaleString(), order.email].filter(Boolean).join(', ')),
    make('p', '', [name?.full_name, ...place].filter(Boolean).join(', ')),
  );
  if (order.demo) about.append(make('p', 'demo', 'Demo order, no money was charged'));
  const status = make('select');
  status.setAttribute('aria-label', `Status of the order for ${items}`);
  for (const value of data.statuses) status.append(new Option(value[0].toUpperCase() + value.slice(1), value));
  status.value = order.status;
  status.addEventListener('change', () => run(status, el('notice'), async () => {
    try {
      await request({ action: 'updateOrder', id: order.id, status: status.value });
      el('notice').textContent = 'Order updated.';
    } catch (error) {
      status.value = order.status;
      throw error;
    }
  }));
  row.append(about, make('span', 'price', money(order.total_cents)), status);
  return row;
}

function render() {
  el('sign-in').hidden = true;
  el('dashboard').hidden = false;
  el('products').replaceChildren(...(data.products.length ? data.products.map(productRow) : [make('p', '', 'No products yet. Add your first one.')]));
  el('orders').replaceChildren(...(data.orders.length ? data.orders.map(orderRow) : [make('p', '', 'No orders yet.')]));
  const { shipping, contactEmail, policiesReviewed } = el('settings').elements;
  shipping.value = toDollars(data.store.shippingCents);
  contactEmail.value = data.store.contactEmail;
  policiesReviewed.checked = data.store.policiesReviewed;
}

function showPreview(source) {
  el('preview').hidden = !source;
  if (source) el('preview').src = source;
}

function openEditor(product) {
  editing = product;
  const form = el('product');
  form.reset();
  el('editor-title').textContent = product ? 'Edit product' : 'Add product';
  el('editor-message').textContent = '';
  for (const field of ['name', 'sku', 'size', 'description', 'type', 'ingredients', 'directions']) {
    if (product) form.elements[field].value = product[field];
  }
  form.elements.price.value = product ? toDollars(product.priceCents) : '';
  form.elements.labelVerified.checked = Boolean(product?.labelVerified);
  form.elements.active.checked = product ? product.active : true;
  showPreview(product?.image);
  el('editor').showModal();
}

/** Shrinks a photo so it uploads and loads quickly. */
async function shrinkPhoto(file) {
  let picture;
  try {
    picture = await createImageBitmap(file);
  } catch {
    throw new Error('That photo could not be opened. Please use a JPG, PNG or WebP photo.');
  }
  const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(picture.width, picture.height));
  const canvas = make('canvas');
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.88);
}

el('add').addEventListener('click', () => openEditor(null));
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => button.closest('dialog').close());
}

el('product').elements.photo.addEventListener('change', async ({ target }) => {
  el('editor-message').textContent = '';
  try {
    showPreview(target.files[0] ? await shrinkPhoto(target.files[0]) : editing?.image);
  } catch (error) {
    target.value = '';
    showPreview(editing?.image);
    el('editor-message').textContent = error.message;
  }
});

el('product').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target.elements;
  run(event.submitter, el('editor-message'), async () => {
    const product = {
      id: editing?.id,
      priceCents: toCents(form.price.value, 'the price'),
      labelVerified: form.labelVerified.checked,
      active: form.active.checked,
    };
    for (const field of ['name', 'sku', 'size', 'description', 'type', 'ingredients', 'directions']) product[field] = form[field].value;
    const photo = form.photo.files[0] ? await shrinkPhoto(form.photo.files[0]) : undefined;
    await request({ action: 'saveProduct', product, photo });
    el('editor').close();
    const saved = data.products.find(({ sku }) => sku === product.sku.trim());
    const [status] = saved ? productStatus(saved) : [''];
    el('notice').textContent = `${product.name} is saved. ${status}${/\.$/.test(status) ? '' : '.'}`;
    el('notice').scrollIntoView({ block: 'center' });
  });
});

el('delete').addEventListener('click', ({ target }) => run(target, el('confirm-message'), async () => {
  await request({ action: 'deleteProduct', id: deleting.id });
  el('confirm').close();
  el('notice').textContent = `${deleting.name} is deleted.`;
}));

el('settings').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target.elements;
  run(event.submitter, el('notice'), async () => {
    await request({
      action: 'saveSettings',
      settings: {
        shippingCents: toCents(form.shipping.value, 'the shipping price'),
        contactEmail: form.contactEmail.value,
        policiesReviewed: form.policiesReviewed.checked,
      },
    });
    el('notice').textContent = 'Settings saved.';
  });
  el('notice').scrollIntoView({ block: 'center' });
});

el('sign-in-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target.elements;
  run(event.submitter, el('notice'), async () => {
    const { error } = await client.auth.signInWithPassword({ email: form.email.value, password: form.password.value });
    if (error) throw error;
    el('sign-out').hidden = false;
    await request();
    event.target.reset();
  });
});

el('sign-out').addEventListener('click', async () => {
  await client.auth.signOut({ scope: 'local' });
  data = null;
  el('notice').textContent = '';
  for (const id of ['products', 'orders']) el(id).replaceChildren();
  showSignIn();
});

const { data: { session } } = await client.auth.getSession();
if (session) {
  el('sign-out').hidden = false;
  try {
    await request();
  } catch (error) {
    el('sign-in').hidden = false;
    el('notice').textContent = error.message;
  }
} else {
  showSignIn();
}
