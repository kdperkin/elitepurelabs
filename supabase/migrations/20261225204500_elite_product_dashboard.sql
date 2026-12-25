-- Lets the admin dashboard manage everything the shop shows.
alter table public.elite_products
  alter column price_cents drop not null,
  add column type text not null default 'supplement' check (type in ('supplement', 'cosmetic')),
  add column size text,
  add column ingredients text,
  add column directions text,
  add column image_url text,
  add column label_verified boolean not null default false,
  add column is_demo boolean not null default false;

-- One row of shop-wide settings. Only the server can read or change it.
create table public.elite_shop_settings (
  id boolean primary key default true check (id),
  shipping_cents integer check (shipping_cents >= 0),
  contact_email text,
  policies_reviewed boolean not null default false
);
alter table public.elite_shop_settings enable row level security;
revoke all on public.elite_shop_settings from anon, authenticated;
insert into public.elite_shop_settings default values;

grant select, insert, update, delete on public.elite_products, public.elite_orders to service_role;
grant select, insert, update on public.elite_shop_settings to service_role;
grant select on public.elite_admins, public.elite_customers to service_role;

-- Product photos. Anyone can view them, and only the server can add or remove them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('elite-products', 'elite-products', true, 5242880, array['image/jpeg', 'image/png', 'image/webp']);

-- Orders placed while signed in now show in that customer's order history.
-- This replaces elite_record_paypal_order, which is left in place but no longer used.
create function public.elite_save_order(
  p_paypal_order_id text, p_status text, p_total_cents integer, p_email text, p_shipping jsonb, p_items jsonb,
  p_customer_id uuid default null
) returns void language sql security invoker set search_path = '' as $$
  insert into public.elite_orders (paypal_order_id, status, total_cents, email, shipping, items, customer_id)
  values (p_paypal_order_id, p_status, p_total_cents, p_email, p_shipping, p_items,
    (select id from public.elite_customers where id = p_customer_id))
  on conflict (paypal_order_id) do update set status = case
    when elite_orders.status in ('processing', 'shipped') and excluded.status in ('pending', 'paid')
      then elite_orders.status
    else excluded.status
  end;
$$;
revoke all on function public.elite_save_order(text, text, integer, text, jsonb, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.elite_save_order(text, text, integer, text, jsonb, jsonb, uuid) to service_role;

-- A $1 demo product. Its checkout never charges anyone.
insert into public.elite_products (sku, name, type, description, size, ingredients, directions, price_cents, image_url, label_verified, is_demo, active)
values ('DEMO-001', 'Demo Product (test data)', 'supplement', 'A sample item for testing the shop. It is not a real product and nothing ships.',
  '1 demo item', 'None. This is a demo.', 'None. This is a demo.', 100, '/shop/demo-product.jpg', true, true, true);

-- The five proposed products, hidden until they are finished and published in the dashboard.
insert into public.elite_products (sku, name, type, description) values
  ('EPL-001', 'Copper Peptide Face Serum', 'cosmetic', 'A leave-on facial serum made with copper tripeptide-1 (GHK-Cu). Helps skin look smooth and feel hydrated. For external use only.'),
  ('EPL-002', 'Hair & Scalp Conditioning Serum', 'cosmetic', 'A leave-in serum that conditions hair and helps it look fuller and feel softer. For external use only.'),
  ('EPL-003', 'Collagen Peptides Powder', 'supplement', 'Hydrolyzed collagen peptides in a powder that mixes into drinks and food. A source of protein.'),
  ('EPL-004', 'Glutathione Capsules', 'supplement', 'Reduced L-glutathione in capsule form. Glutathione is made of the amino acids glutamate, cysteine and glycine.'),
  ('EPL-005', 'Nicotinamide Riboside Capsules', 'supplement', 'Nicotinamide riboside, a form of vitamin B3 that the body uses to make NAD+.');

-- A made-up order, so the dashboard has something to show.
insert into public.elite_orders (paypal_order_id, status, total_cents, email, shipping, items)
values ('DEMO-SAMPLE', 'paid', 100, 'sample.customer@example.com',
  '{"name":{"full_name":"Sample Customer (test data)"},"address":{"address_line_1":"123 Example Street","admin_area_2":"Sampletown","admin_area_1":"NC","postal_code":"00000","country_code":"US"}}',
  '[{"sku":"DEMO-001","name":"Demo Product (test data)","quantity":1,"price":"1.00"}]');
