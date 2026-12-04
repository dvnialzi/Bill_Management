(() => {
  const storageKey = 'billbook-theme';
  const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  let preference;

  try {
    preference = localStorage.getItem(storageKey);
  } catch {
    // The control still works for this visit when browser storage is disabled.
  }

  function applyTheme() {
    const dark = preference === 'dark' || (preference !== 'light' && systemTheme.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]').content = dark ? '#101814' : '#f6f7f2';
    document.getElementById('theme')?.setAttribute('aria-pressed', String(dark));
  }

  applyTheme();
  systemTheme.addEventListener?.('change', applyTheme);
  document.addEventListener('DOMContentLoaded', () => {
    applyTheme();
    document.getElementById('theme').addEventListener('click', () => {
      preference = root.dataset.theme === 'dark' ? 'light' : 'dark';
      applyTheme();
      try {
        localStorage.setItem(storageKey, preference);
      } catch {
        // The current theme can still be used without browser storage.
      }
    });
  });
})();
