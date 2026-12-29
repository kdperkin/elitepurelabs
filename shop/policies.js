(async function () {
  'use strict';
  try {
    const { store } = await (await fetch('/api/products')).json();
    document.getElementById('draft').hidden = store.policiesReviewed;
    if (store.contactEmail) {
      const link = document.createElement('a');
      link.href = 'mailto:' + store.contactEmail;
      link.textContent = store.contactEmail;
      document.querySelector('.contact').replaceChildren('Questions? Email ', link, '.');
    }
  } catch { /* The policies still read fine without the email address. */ }
})();
