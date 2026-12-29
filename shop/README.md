# Elite Pure Lab shop

- `/shop.html` is the shop. PayPal hosts the payment page, so card details never touch this site.
- `/admin/` is the CEO dashboard for products, prices, photos, orders and shop settings.
- `/policies.html` holds the returns, shipping, privacy and terms pages. They are drafts until a lawyer reviews them.

## Files
- `shop.html`, `order-complete.html`, `policies.html` and `shop/`: the pages shoppers see
- `admin/`: the dashboard
- `api/`: the server side, run by Vercel. `products.js` lists what is on sale, `checkout.js` starts an order, `capture.js` takes the payment, `paypal-webhook.js` receives updates from PayPal, and `admin.js` serves the dashboard.
- `supabase/migrations/`: the database changes, already applied
- `tests/shop.test.js`: run with `node --test tests/shop.test.js`

## Managing products
Products live in the Supabase table `elite_products`. Saving one in the dashboard changes the shop and checkout right away, including the price. A shopper with an old price in the cart is shown the new one before paying.

A product shows on the shop when "Show on the shop" is ticked and it has a name, SKU, price, description, photo and ingredient list, and the label check is ticked. Real products also need a shipping price and support email in Shop settings. The dashboard says what is missing.

Only cosmetics and supplements taken by mouth belong here. Injectable, prescription and unapproved drug products are refused by the server.

The preview site and the live site share one database, so a change made in either dashboard shows on both.

## Dashboard login
The login page is `/admin/login.html`. While there are no admins, that page on a preview site offers to create the first one. Preview sites are only open to the Vercel team, so keep Vercel's deployment protection on. The live site never offers this, and it closes for good once an admin exists.

## Giving someone else dashboard access
They create an account at `/account.html?mode=signup` and confirm their email. Then add their user ID from Supabase (Authentication, Users) to the `elite_admins` table. Never add someone who hasn't confirmed their email.

## Demo product
The $1 demo product places a sample order without contacting PayPal. It only appears on preview sites. Delete it in the dashboard when you are done with it.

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
- Shoppers can check out as guests. If they are signed in, the order also shows in their order history on the account page.
- If a shopper approves the payment but closes the browser, the webhook still completes the order.
- Orders to a country outside `SHIP_TO_COUNTRIES` in `api/_lib/catalog.js` are refused without a charge.
- Sales tax is not calculated or added.
- PayPal's webhook simulator can't pass the signature check. Test with a small real order and refund it, or a sandbox order.
- Stock is not tracked. Untick "Show on the shop" when a product sells out.
