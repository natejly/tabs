import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeLf, peaks, restoreEndings, shebangLang, slugOf } from '../renderer/src/lib/fileText'

test('restoreEndings keeps CRLF, mixed endings and new lines', () => {
  assert.equal(restoreEndings('a\nb\n', 'a\nb\nc\n'), 'a\nb\nc\n')
  assert.equal(restoreEndings('a\r\nb\r\n', 'a\nx\nb\n'), 'a\r\nx\r\nb\r\n')
  const mixed = 'a\r\nb\nc\r\nd'
  assert.equal(restoreEndings(mixed, normalizeLf(mixed)), mixed)
  assert.equal(restoreEndings(mixed, 'a\nb\nc\nD'), 'a\r\nb\nc\r\nD')
})
test('peaks scales to the loudest bar; slugOf numbers repeats; shebangLang reads the interpreter', () => {
  assert.deepEqual(peaks(new Float32Array([0, 0.5, -1, 0.25]), 2), [0.5, 1])
  const seen = new Map<string, number>()
  assert.deepEqual(['Intro & Setup', 'Intro & Setup', 'Ünï 2'].map((t) => slugOf(t, seen)), ['intro--setup', 'intro--setup-1', 'ünï-2'])
  assert.equal(shebangLang('#!/usr/bin/env python3\nx'), 'python')
  assert.equal(shebangLang('#!/bin/zsh -e\n'), 'bash')
  assert.equal(shebangLang('#!/usr/bin/env -S node --x\n'), 'typescript')
  assert.equal(shebangLang('plain'), '')
})
