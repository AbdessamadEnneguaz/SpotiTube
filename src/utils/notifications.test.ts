import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createToastItem,
  dismissToast,
  enqueueToast,
  ToastItem,
} from './notifications';

test('enqueueToast caps visible list at maxItems and keeps newest', () => {
  let list: ToastItem[] = [];
  for (let i = 1; i <= 5; i += 1) {
    list = enqueueToast(
      list,
      createToastItem({ title: `Notice ${i}`, variant: 'info', now: 1000 + i }),
      3
    );
  }
  assert.equal(list.length, 3);
  assert.deepEqual(
    list.map((x) => x.title),
    ['Notice 3', 'Notice 4', 'Notice 5']
  );
});

test('enqueueToast coalesces consecutive eq toasts cleanly', () => {
  let list = enqueueToast(
    [],
    createToastItem({ title: 'EQ: Pop', variant: 'eq', now: 100 })
  );
  list = enqueueToast(
    list,
    createToastItem({ title: 'EQ: Bass Boost', variant: 'eq', now: 200 })
  );
  assert.equal(list.length, 1);
  assert.equal(list[0].title, 'EQ: Bass Boost');
});

test('dismissToast removes targeted toast without affecting others', () => {
  const a = createToastItem({ id: 't1', title: 'Liked track', variant: 'favorite' });
  const b = createToastItem({ id: 't2', title: 'Added to queue', variant: 'queue' });
  const list = enqueueToast(enqueueToast([], a), b);
  const next = dismissToast(list, 't1');
  assert.equal(next.length, 1);
  assert.equal(next[0].id, 't2');
});
