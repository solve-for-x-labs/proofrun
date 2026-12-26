// Sync color-scheme meta before first paint without inline scripts (strict MV3 CSP).
try {
  const saved = localStorage.getItem("proofrun-ext-theme");
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta && (saved === "light" || saved === "dark")) {
    meta.content = saved;
  }
} catch {}
