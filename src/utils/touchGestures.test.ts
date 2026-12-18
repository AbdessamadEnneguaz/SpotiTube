import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyRubberBand,
  computeSheetBackdropOpacity,
  resolveGestureAxis,
  resolvePlayerSwipeAction,
  shouldDismissSheetOnDrag,
} from './touchGestures.ts';

test('resolveGestureAxis respects deadzone and locks axis cleanly', () => {
  assert.equal(resolveGestureAxis({ dx: 3, dy: 2 }), 'none');
  assert.equal(resolveGestureAxis({ dx: 24, dy: 4 }), 'x');
  assert.equal(resolveGestureAxis({ dx: -20, dy: 10 }), 'x');
  assert.equal(resolveGestureAxis({ dx: 12, dy: 20 }), 'y');
  assert.equal(resolveGestureAxis({ dx: 0, dy: -16 }), 'y');
});

test('applyRubberBand passes through small deltas and damps overflow', () => {
  assert.equal(applyRubberBand(40, 100), 40);
  assert.equal(applyRubberBand(-60, 100), -60);
  const posOverflow = applyRubberBand(200, 100, 0.3);
  assert.ok(posOverflow > 100 && posOverflow < 150);
  const negOverflow = applyRubberBand(-200, 100, 0.3);
  assert.ok(negOverflow < -100 && negOverflow > -150);
});

test('resolvePlayerSwipeAction handles next, previous, expand, and cancel', () => {
  assert.equal(
    resolvePlayerSwipeAction({ dx: -72, dy: 0, elapsedMs: 300, lockedAxis: 'x' }),
    'next'
  );
  assert.equal(
    resolvePlayerSwipeAction({ dx: 72, dy: 0, elapsedMs: 300, lockedAxis: 'x' }),
    'previous'
  );
  assert.equal(
    resolvePlayerSwipeAction({ dx: -25, dy: 0, elapsedMs: 45, lockedAxis: 'x' }),
    'next'
  );
  assert.equal(
    resolvePlayerSwipeAction({ dx: 18, dy: 0, elapsedMs: 300, lockedAxis: 'x' }),
    'none'
  );
  assert.equal(
    resolvePlayerSwipeAction({ dx: 0, dy: -60, elapsedMs: 250, lockedAxis: 'y' }),
    'expand'
  );
  assert.equal(
    resolvePlayerSwipeAction({ dx: 0, dy: -20, elapsedMs: 30, lockedAxis: 'y' }),
    'expand'
  );
  assert.equal(
    resolvePlayerSwipeAction({ dx: 0, dy: 40, elapsedMs: 200, lockedAxis: 'y' }),
    'none'
  );
  assert.equal(
    resolvePlayerSwipeAction({ dx: -100, dy: -100, elapsedMs: 100, lockedAxis: 'none' }),
    'none'
  );
});

test('shouldDismissSheetOnDrag checks distance and downward flick velocity', () => {
  assert.equal(shouldDismissSheetOnDrag({ dy: -40, elapsedMs: 100 }), false);
  assert.equal(shouldDismissSheetOnDrag({ dy: 20, elapsedMs: 200 }), false);
  assert.equal(shouldDismissSheetOnDrag({ dy: 100, elapsedMs: 400 }), true);
  assert.equal(shouldDismissSheetOnDrag({ dy: 44, elapsedMs: 80 }), true);
});

test('computeSheetBackdropOpacity clamps smoothly between 0.15 and 1', () => {
  assert.equal(computeSheetBackdropOpacity(-10), 1);
  assert.equal(computeSheetBackdropOpacity(0), 1);
  assert.equal(computeSheetBackdropOpacity(160, 320), 0.5);
  assert.equal(computeSheetBackdropOpacity(900, 320), 0.15);
});
