export interface DrawerDragInput {
  startX: number;
  currentX: number;
  isOpen: boolean;
  drawerWidth: number;
}

/**
 * Compute clamped horizontal translation (px) while dragging the Library drawer.
 * When open (0px resting), dragging left translates negative toward -drawerWidth.
 * When closed (-drawerWidth resting), dragging right translates toward 0.
 */
export function computeDrawerDragOffset({
  startX,
  currentX,
  isOpen,
  drawerWidth,
}: DrawerDragInput): number {
  const safeWidth = Math.max(180, drawerWidth);
  const delta = currentX - startX;
  if (isOpen) {
    return Math.max(-safeWidth, Math.min(0, delta));
  }
  return Math.max(-safeWidth, Math.min(0, -safeWidth + Math.max(0, delta)));
}

export interface DrawerSnapInput {
  startX: number;
  endX: number;
  isOpen: boolean;
  drawerWidth: number;
  velocityPxPerMs?: number;
}

/**
 * Determine whether the Library drawer should snap open or closed on release,
 * accounting for both drag distance (>25% of width or 56px) and flick velocity.
 */
export function resolveDrawerSnapState({
  startX,
  endX,
  isOpen,
  drawerWidth,
  velocityPxPerMs = 0,
}: DrawerSnapInput): boolean {
  const safeWidth = Math.max(180, drawerWidth);
  const delta = endX - startX;
  const threshold = Math.min(84, Math.max(48, safeWidth * 0.24));

  if (isOpen) {
    if (velocityPxPerMs <= -0.35 || delta <= -threshold) {
      return false;
    }
    return true;
  }

  if (velocityPxPerMs >= 0.35 || delta >= threshold) {
    return true;
  }
  return false;
}
