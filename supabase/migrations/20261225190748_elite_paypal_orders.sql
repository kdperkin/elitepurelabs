-- Lets the shop save PayPal orders in the existing elite_orders table.
alter table public.elite_orders
  add column paypal_order_id text unique,
  add column email text,
  add column shipping jsonb,
  add column items jsonb;

alter table public.elite_orders drop constraint elite_orders_status_check;
alter table public.elite_orders add constraint elite_orders_status_check
  check (status in ('pending', 'paid', 'processing', 'shipped', 'cancelled', 'refunded'));

-- Safe to call more than once for the same order. A repeated "paid" message
-- never moves an order back once it is being processed or has shipped.
create function public.elite_record_paypal_order(
  p_paypal_order_id text,
  p_status text,
  p_total_cents integer,
  p_email text,
  p_shipping jsonb,
  p_items jsonb
) returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.elite_orders (paypal_order_id, status, total_cents, email, shipping, items)
  values (p_paypal_order_id, p_status, p_total_cents, p_email, p_shipping, p_items)
  on conflict (paypal_order_id) do update set status = case
    when elite_orders.status in ('processing', 'shipped') and excluded.status in ('pending', 'paid')
      then elite_orders.status
    else excluded.status
  end;
$$;

revoke all on function public.elite_record_paypal_order(text, text, integer, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.elite_record_paypal_order(text, text, integer, text, jsonb, jsonb) to service_role;
