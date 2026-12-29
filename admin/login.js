import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const client = createClient('https://zlrtjbydndlvaismsljj.supabase.co', 'sb_publishable_osye-6eEprMyxkSpbQc0yA_EMN6McJt');
const el = (id) => document.getElementById(id);
const form = el('login');
let settingUp = false;

/** Before the first admin exists, this page creates that login instead. */
async function checkSetup() {
  const response = await fetch('/api/admin-setup').catch(() => null);
  settingUp = Boolean(response?.ok && (await response.json()).open);
  el('title').textContent = settingUp ? 'Create your admin login' : 'Admin login';
  el('submit').textContent = settingUp ? 'Create login' : 'Sign in';
  el('intro').hidden = !settingUp;
  el('repeat').hidden = !settingUp;
  el('help').hidden = settingUp;
  form.elements.repeat.required = settingUp;
  form.elements.password.autocomplete = settingUp ? 'new-password' : 'current-password';
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const { email, password, repeat } = form.elements;
  el('message').textContent = '';
  el('submit').disabled = true;
  try {
    if (settingUp) {
      if (password.value !== repeat.value) throw new Error('The two passwords do not match.');
      const response = await fetch('/api/admin-setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.value, password: password.value }),
      });
      if (!response.ok) throw new Error((await response.json()).error);
      settingUp = false;
    }
    const { error } = await client.auth.signInWithPassword({ email: email.value.trim(), password: password.value });
    if (error) throw error;
    location.replace('/admin/');
  } catch (error) {
    el('message').textContent = error.message;
    el('submit').disabled = false;
  }
});

await checkSetup();
