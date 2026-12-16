import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDrawerDragOffset, resolveDrawerSnapState } from './libraryDrawer';

test('computeDrawerDragOffset clamps open drawer leftward drag cleanly', () => {
  assert.equal(
    computeDrawerDragOffset({ startX: 200, currentX: 120, isOpen: true, drawerWidth: 300 }),
    -80
  );
  assert.equal(
    computeDrawerDragOffset({ startX: 200, currentX: 280, isOpen: true, drawerWidth: 300 }),
    0
  );
  assert.equal(
    computeDrawerDragOffset({ startX: 200, currentX: -500, isOpen: true, drawerWidth: 300 }),
    -300
  );
});

test('computeDrawerDragOffset tracks rightward edge pull when drawer starts closed', () => {
  assert.equal(
    computeDrawerDragOffset({ startX: 8, currentX: 108, isOpen: false, drawerWidth: 300 }),
    -200
  );
  assert.equal(
    computeDrawerDragOffset({ startX: 8, currentX: 400, isOpen: false, drawerWidth: 300 }),
    0
  );
  assert.equal(
    computeDrawerDragOffset({ startX: 8, currentX: -20, isOpen: false, drawerWidth: 300 }),
    -300
  );
});

test('resolveDrawerSnapState closes on sufficient leftward swipe or fast flick', () => {
  assert.equal(
    resolveDrawerSnapState({ startX: 260, endX: 160, isOpen: true, drawerWidth: 300 }),
    false
  );
  assert.equal(
    resolveDrawerSnapState({ startX: 260, endX: 245, isOpen: true, drawerWidth: 300 }),
    true
  );
  assert.equal(
    resolveDrawerSnapState({
      startX: 260,
      endX: 235,
      isOpen: true,
      drawerWidth: 300,
      velocityPxPerMs: -0.5,
    }),
    false
  );
});

test('resolveDrawerSnapState opens on sufficient rightward edge swipe or fast flick', () => {
  assert.equal(
    resolveDrawerSnapState({ startX: 10, endX: 110, isOpen: false, drawerWidth: 300 }),
    true
  );
  assert.equal(
    resolveDrawerSnapState({ startX: 10, endX: 30, isOpen: false, drawerWidth: 300 }),
    false
  );
  assert.equal(
    resolveDrawerSnapState({
      startX: 10,
      endX: 35,
      isOpen: false,
      drawerWidth: 300,
      velocityPxPerMs: 0.48,
    }),
    true
  );
});
