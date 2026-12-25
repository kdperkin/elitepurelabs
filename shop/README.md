# Elite Pure Lab shop

The shop page is `/shop.html`. PayPal hosts the payment page, so card details never touch this site.

## Files
- `shop/products.json`: products, prices and store settings. This is the only file to edit for day-to-day changes. It is publicly readable, so keep supplier names and costs out of it.
- `shop.html`, `order-complete.html`, `shop/shop.css`, `shop/shop.js`, `shop/order.js`: the pages shoppers see
- `api/`: the server side, run by Vercel. `checkout.js` starts an order, `capture.js` takes the payment, and `paypal-webhook.js` receives updates from PayPal.
- `supabase/migrations/`: the database change that stores orders, already applied
- `tests/checkout.test.js`: run with `node --test tests/checkout.test.js`

## Opening a product for sale
A product says "Coming soon" until all of these are filled in:
- `priceCents`: the price in cents, so 2500 is $25.00
- `size`, `directions` and `image`
- `ingredients`: the full list, copied from the finished product's label
- `labelVerified`: set to `true` once you have checked the listing against the real label

The store settings `shippingCents` (0 for free shipping), `contactEmail` and `returnPolicy` must be filled in too.

Only cosmetics and supplements taken by mouth belong here. Injectable, prescription and unapproved drug products do not.

## Connecting PayPal
The key slots already exist in Vercel, under the project's Settings, then Environment Variables. Each one marked `PASTE_HERE` needs a real value. Checkout stays closed until all four are filled in. Never put these values in a file or a message.

1. In the [PayPal developer dashboard](https://developer.paypal.com/dashboard/), switch to Live, open Apps & Credentials, and create an app. Copy its client ID and secret into `PAYPAL_CLIENT_ID` and `PAYPAL_CLIENT_SECRET`.
2. In the same app, add a webhook with the address `https://elitepurelabs.vercel.app/api/paypal-webhook` and these events:
   - Checkout order approved
   - Payment capture completed, pending, denied, refunded and reversed

   Copy the webhook ID into `PAYPAL_WEBHOOK_ID`.
3. In Supabase, open the Business Websites project, then Settings, then API Keys. Copy a secret key (it starts with `sb_secret_`) into `SUPABASE_SECRET_KEY`.
4. Redeploy the site in Vercel. New values only apply after a redeploy.

To check the keys, open `/api/setup-check` on a preview site. It shows whether each key works without showing the key, and it is switched off on the live site.

`PAYPAL_ENV` is set to `live`, so every order charges real money, including orders placed on a preview site. To practice without real money, use a Sandbox app's three values, set `PAYPAL_ENV` to `sandbox`, and redeploy.

If the site moves to its own domain, update `SITE_URL` and the webhook address.

## Good to know
- Orders are saved in the Supabase table `elite_orders` with the items, email and shipping address. The status is `pending`, `paid`, `refunded` or `cancelled`. You can set `processing` or `shipped` yourself, and later payment messages won't undo it. A partial refund leaves the order as `paid`.
- Shoppers check out as guests, so orders do not show in the order history on the account page yet.
- If a shopper approves the payment but closes the browser, the webhook still completes the order.
- Orders to a country outside `shipToCountries` are refused without a charge.
- Sales tax is not calculated or added.
- PayPal's webhook simulator can't pass the signature check. Test with a small real order and refund it, or a sandbox order.
