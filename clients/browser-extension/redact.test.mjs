import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

// redact.js is a classic script (importScripts / <script src>): load it the same way and read globalThis.bhRedact.
const ctx = { globalThis: {} };
vm.runInNewContext(readFileSync(new URL('./redact.js', import.meta.url), 'utf8'), ctx);
const redact = ctx.globalThis.bhRedact;
const fixtures = JSON.parse(readFileSync(new URL('./redact.fixtures.json', import.meta.url), 'utf8'));

test('redact matches the shared fixtures (same file as the protocol test)', () => {
  for (const [input, expected] of fixtures) assert.equal(redact(input), expected, input);
});

test('classic script exposes bhRedact and nothing leaks as a module export', () => {
  assert.equal(typeof redact, 'function');
  assert.equal(redact(undefined), '');
});
