export type AppThemeMode = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'kiddwave_theme_v1';

export function parseStoredTheme(raw: string | null | undefined): AppThemeMode {
  return raw === 'light' ? 'light' : 'dark';
}

export function loadThemeMode(): AppThemeMode {
  try {
    if (typeof window === 'undefined') return 'dark';
    return parseStoredTheme(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'dark';
  }
}

export function saveThemeMode(mode: AppThemeMode): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

export function applyThemeModeToDocument(mode: AppThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const isDark = mode === 'dark';
  if (isDark) {
    root.classList.add('dark');
    root.style.colorScheme = 'dark';
  } else {
    root.classList.remove('dark');
    root.style.colorScheme = 'light';
  }
  try {
    const win = window as unknown as {
      KiddwaveAndroid?: { setAppTheme?: (dark: boolean) => void };
      SpotiTubeAndroid?: { setAppTheme?: (dark: boolean) => void };
    };
    const bridge = win.KiddwaveAndroid ?? win.SpotiTubeAndroid;
    bridge?.setAppTheme?.(isDark);
  } catch {
    // Ignore outside Android wrapper
  }
}
