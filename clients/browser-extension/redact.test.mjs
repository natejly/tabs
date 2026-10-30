import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { redact } from './redact.js';

const fixtures = JSON.parse(readFileSync(new URL('./redact.fixtures.json', import.meta.url), 'utf8'));

test('redact matches the shared fixtures (same file as the protocol test)', () => {
  for (const [input, expected] of fixtures) assert.equal(redact(input), expected, input);
});
