export type ToastVariant =
  | 'info'
  | 'success'
  | 'warning'
  | 'eq'
  | 'offline'
  | 'favorite'
  | 'queue';

export interface ToastItem {
  id: string;
  title: string;
  subtitle?: string;
  variant: ToastVariant;
  thumbnail?: string;
  actionLabel?: string;
  actionId?: 'open_queue' | 'open_vault' | 'open_eq' | 'open_lyrics';
  createdAt: number;
}

export interface CreateToastInput {
  id?: string;
  title: string;
  subtitle?: string;
  variant?: ToastVariant;
  thumbnail?: string;
  actionLabel?: string;
  actionId?: ToastItem['actionId'];
  now?: number;
}

let toastSeq = 0;

export function createToastItem(input: CreateToastInput): ToastItem {
  toastSeq += 1;
  const now = input.now ?? Date.now();
  return {
    id: input.id || `kw-toast-${now}-${toastSeq}`,
    title: input.title.trim().slice(0, 120),
    subtitle: input.subtitle ? input.subtitle.trim().slice(0, 160) : undefined,
    variant: input.variant || 'info',
    thumbnail: input.thumbnail,
    actionLabel: input.actionLabel,
    actionId: input.actionId,
    createdAt: now,
  };
}

/**
 * Adds a toast into the active stack (capped to `maxItems`).
 * Coalesces rapid consecutive EQ or status updates of the same variant cleanly.
 */
export function enqueueToast(
  current: ToastItem[],
  incoming: ToastItem,
  maxItems = 3
): ToastItem[] {
  const withoutDuplicate = current.filter((item) => {
    if (incoming.variant === 'eq' && item.variant === 'eq') return false;
    if (item.title === incoming.title && item.subtitle === incoming.subtitle) return false;
    return true;
  });
  const next = [...withoutDuplicate, incoming];
  if (next.length <= maxItems) return next;
  return next.slice(next.length - maxItems);
}

export function dismissToast(current: ToastItem[], id: string): ToastItem[] {
  return current.filter((item) => item.id !== id);
}

/**
 * Dispatches an OS-level notification inside the Android APK wrapper or when
 * the web app is hidden and notification permission was granted.
 */
export function dispatchSystemAlertNotification(title: string, body: string): void {
  if (typeof window === 'undefined') return;
  const safeTitle = title.trim().slice(0, 100);
  const safeBody = body.trim().slice(0, 180);
  if (!safeTitle) return;

  try {
    const win = window as unknown as {
      KiddwaveAndroid?: { showLocalNotification?: (t: string, b: string) => void };
      SpotiTubeAndroid?: { showLocalNotification?: (t: string, b: string) => void };
    };
    const bridge = win.KiddwaveAndroid?.showLocalNotification
      ? win.KiddwaveAndroid
      : win.SpotiTubeAndroid?.showLocalNotification
        ? win.SpotiTubeAndroid
        : null;
    if (bridge?.showLocalNotification) {
      bridge.showLocalNotification(safeTitle, safeBody);
      return;
    }
  } catch {
    // ignore native bridge error
  }

  if (
    typeof document !== 'undefined' &&
    document.hidden &&
    'Notification' in window &&
    Notification.permission === 'granted' &&
    'serviceWorker' in navigator
  ) {
    void navigator.serviceWorker.ready
      .then((reg) =>
        reg.showNotification(safeTitle, {
          body: safeBody,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: 'kiddwave-alert',
          silent: true,
        })
      )
      .catch(() => {});
  }
}
