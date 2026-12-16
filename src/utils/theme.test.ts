import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStoredTheme } from './theme';

test('parseStoredTheme defaults cleanly to dark and accepts light', () => {
  assert.equal(parseStoredTheme(null), 'dark');
  assert.equal(parseStoredTheme(undefined), 'dark');
  assert.equal(parseStoredTheme('unknown'), 'dark');
  assert.equal(parseStoredTheme('dark'), 'dark');
  assert.equal(parseStoredTheme('light'), 'light');
});
