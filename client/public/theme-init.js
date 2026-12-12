// AUD-054: apply the persisted dashboard theme before first paint
// (no stored choice = follow prefers-color-scheme in styles.css).
try {
  var theme = localStorage.getItem('oma.theme');
  if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
  var locale = localStorage.getItem('oma.locale');
  if (locale === 'te' || locale === 'hi' || locale === 'en') document.documentElement.lang = locale;
} catch (e) { /* storage unavailable: system preference applies */ }
