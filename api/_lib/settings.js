const REQUIRED = ['PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_WEBHOOK_ID', 'SUPABASE_SECRET_KEY'];

/** Reads a Vercel environment variable. The PASTE_HERE placeholder counts as empty. */
function setting(name) {
  const value = process.env[name]?.trim();
  return value && value !== 'PASTE_HERE' ? value : undefined;
}

const missingSettings = () => REQUIRED.filter((name) => !setting(name));

module.exports = { setting, missingSettings };
