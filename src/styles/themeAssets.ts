export type InterfaceTheme = 'classic' | 'elegant' | 'vault' | 'handwritten' | 'hud' | 'instrument' | 'studio3d';

// The original HUD and handwritten sheets precede the base CSS. Keep this
// cascade order even after the user switches themes several times.
function installBaseStyle(theme: 'handwritten' | 'hud', css: string) {
  if (document.head.querySelector(`style[data-theme="${theme}"]`)) return;
  const style = document.createElement('style');
  style.dataset.theme = theme;
  style.textContent = css;
  document.head.insertBefore(style, document.head.querySelector('style, link[rel="stylesheet"]'));
}

// Never delay startup or offline rendering for an optional web font.
function requestFont(theme: 'handwritten' | 'vault') {
  if (!navigator.onLine || document.head.querySelector(`link[data-font="${theme}"]`)) return;
  const font = document.createElement('link');
  font.rel = 'stylesheet';
  font.dataset.font = theme;
  const family = theme === 'handwritten' ? 'Caveat:wght@400;500;600;700' : 'Share+Tech+Mono';
  font.href = `https://fonts.googleapis.com/css2?family=${family}&display=swap`;
  font.onerror = () => font.remove();
  document.head.append(font);
}

export async function loadThemeAssets(theme: InterfaceTheme) {
  switch (theme) {
    case 'classic':
      break;
    case 'elegant':
      await import('./elegant-theme.css');
      break;
    case 'vault':
      requestFont(theme);
      break;
    case 'handwritten':
      installBaseStyle(theme, (await import('./handdrawn.css?inline')).default);
      requestFont(theme);
      break;
    case 'hud':
      installBaseStyle(theme, (await import('./hud-theme.css?inline')).default);
      break;
    case 'instrument':
      await import('./instrument.css');
      break;
    case 'studio3d':
      await import('./studio3d.css');
      break;
  }
}
