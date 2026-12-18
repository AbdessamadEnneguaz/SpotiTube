export type GestureAxis = 'none' | 'x' | 'y';

export interface AxisLockInput {
  dx: number;
  dy: number;
  thresholdPx?: number;
}

/**
 * Determine horizontal vs vertical drag intent once movement passes a small deadzone.
 * Prevents accidental horizontal skips while vertically scrolling a list.
 */
export function resolveGestureAxis({
  dx,
  dy,
  thresholdPx = 7,
}: AxisLockInput): GestureAxis {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < thresholdPx && absY < thresholdPx) {
    return 'none';
  }
  return absX >= absY * 1.15 ? 'x' : 'y';
}

/**
 * Apply subtle logarithmic rubber-band resistance beyond a soft travel limit.
 */
export function applyRubberBand(
  delta: number,
  maxFreeTravel: number,
  resistance = 0.32
): number {
  const safeLimit = Math.max(20, maxFreeTravel);
  const abs = Math.abs(delta);
  if (abs <= safeLimit) return delta;
  const overflow = abs - safeLimit;
  const damped = safeLimit + Math.min(48, overflow * resistance);
  return delta < 0 ? -damped : damped;
}

export type PlayerSwipeAction = 'none' | 'next' | 'previous' | 'expand';

export interface PlayerSwipeInput {
  dx: number;
  dy: number;
  elapsedMs: number;
  lockedAxis: GestureAxis;
}

/**
 * Decide which PlayerBar action fires when the user releases a finger drag.
 * Swipe left -> next track; swipe right -> previous track; swipe up -> expand player.
 */
export function resolvePlayerSwipeAction({
  dx,
  dy,
  elapsedMs,
  lockedAxis,
}: PlayerSwipeInput): PlayerSwipeAction {
  const dt = Math.max(16, elapsedMs);
  const vx = dx / dt;
  const vy = dy / dt;

  if (lockedAxis === 'x') {
    if (dx <= -56 || vx <= -0.36) return 'next';
    if (dx >= 56 || vx >= 0.36) return 'previous';
    return 'none';
  }

  if (lockedAxis === 'y') {
    if (dy <= -46 || vy <= -0.34) return 'expand';
    return 'none';
  }

  return 'none';
}

export interface SheetDismissInput {
  dy: number;
  elapsedMs: number;
  thresholdPx?: number;
}

/**
 * Decide whether a bottom sheet or fullscreen modal header swipe-down dismisses it.
 */
export function shouldDismissSheetOnDrag({
  dy,
  elapsedMs,
  thresholdPx = 88,
}: SheetDismissInput): boolean {
  if (dy <= 0) return false;
  const dt = Math.max(16, elapsedMs);
  const vy = dy / dt;
  return dy >= thresholdPx || (dy >= 34 && vy >= 0.42);
}

/**
 * Compute backdrop opacity interpolation (1 -> 0.15) while dragging a sheet downward.
 */
export function computeSheetBackdropOpacity(
  dragY: number,
  fadeDistancePx = 320
): number {
  if (dragY <= 0) return 1;
  const safeDist = Math.max(120, fadeDistancePx);
  return Math.max(0.15, Math.min(1, 1 - dragY / safeDist));
}

/**
 * Trigger subtle tactile feedback on Android APK bridge or Web Vibration API.
 * Safe no-op when unsupported or restricted.
 */
export function triggerHapticTap(): void {
  if (typeof window === 'undefined') return;
  try {
    const win = window as unknown as {
      KiddwaveAndroid?: { performHaptic?: () => void };
      SpotiTubeAndroid?: { performHaptic?: () => void };
    };
    const nativeBridge = win.KiddwaveAndroid ?? win.SpotiTubeAndroid;
    if (typeof nativeBridge?.performHaptic === 'function') {
      nativeBridge.performHaptic();
      return;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(10);
    }
  } catch {
    // Ignore haptic failures
  }
}
