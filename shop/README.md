# Elite Pure Lab shop

The shop page is `/shop.html`. PayPal hosts the payment page, so card details never touch this site.

## Files
- `shop/products.json`: products, prices and store settings. This is the only file to edit for day-to-day changes. It is publicly readable, so keep supplier names and costs out of it.
- `shop.html`, `order-complete.html`, `shop/shop.css`, `shop/shop.js`, `shop/order.js`: the pages shoppers see
- `api/products.js`, `api/checkout.js`, `api/capture.js`: the server side, run by Vercel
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
You need a PayPal Business account. In the [PayPal developer dashboard](https://developer.paypal.com/dashboard/), open Apps & Credentials and create an app to get a client ID and secret. Start with the Sandbox ones.

In Vercel, open the project's Settings, then Environment Variables, and add:
- `PAYPAL_CLIENT_ID` and `PAYPAL_CLIENT_SECRET`. Never put the secret in a file or a message.
- `PAYPAL_ENV`: leave it out while testing. Set it to `live` when you switch to the Live keys.
- `SITE_URL`: the live address, such as `https://example.com`

Redeploy after adding them.

## Good to know
- The shopper is charged when PayPal sends them back to the site. If they close the browser before that, they aren't charged and there is no order.
- Orders to a country outside `shipToCountries` are refused without a charge.
- Sales tax is not calculated or added.
- Paid orders and shipping addresses appear in PayPal. They are not yet copied into the site's customer order history.
