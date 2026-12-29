const { database, createAccount, deleteAccount } = require('./_lib/database');

const MIN_PASSWORD = 10;

/** Setup is only for the first admin, and only on preview sites, which Vercel limits to the team. */
async function setupOpen() {
  if (process.env.VERCEL_ENV !== 'preview') return false;
  return (await database('GET', 'elite_admins?select=user_id&limit=1')).length === 0;
}

/** Creates the first dashboard login. */
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  try {
    const open = await setupOpen();
    if (req.method === 'GET') return res.status(200).json({ open });
    if (!open) return res.status(403).json({ error: 'The admin login is already set up. Please sign in.' });

    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Please check the email address.' });
    if (password.length < MIN_PASSWORD) return res.status(400).json({ error: `Please use at least ${MIN_PASSWORD} characters for the password.` });

    let id;
    try {
      id = await createAccount(email, password);
    } catch (error) {
      // An existing account may belong to someone else, so it is never turned into an admin here.
      if (error.code === 'email_exists') return res.status(400).json({ error: 'That email already has a customer account. Please use a different email.' });
      if (error.code === 'weak_password') return res.status(400).json({ error: 'That password is too easy to guess. Please choose another.' });
      throw error;
    }
    try {
      await database('POST', 'elite_admins', { user_id: id });
    } catch (error) {
      await deleteAccount(id);
      throw error;
    }
    return res.status(200).json({ created: true });
  } catch (error) {
    console.error('Admin setup failed:', error.message);
    return res.status(502).json({ error: 'Something went wrong. Please try again.' });
  }
};
