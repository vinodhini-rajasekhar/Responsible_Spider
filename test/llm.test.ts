import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PiiFinding, Segment } from '../shared/types.ts';
import { guardedContent, redactedNaiveContent } from '../server/llm.ts';

const segments: Segment[] = [
  {
    id: 1,
    text: 'Reach the coordinator at ana@example.org before Friday.',
    where: 'p',
    hidden: false,
    hiddenReasons: [],
    injectionScore: 0,
    injectionSignals: [],
  },
];

const pii: PiiFinding[] = [{ kind: 'email', value: 'ana@example.org' }];

test('naive comparison input redacts PII before model calls', () => {
  const text = redactedNaiveContent('Contact ana@example.org', segments, pii);
  assert.ok(!text.includes('ana@example.org'));
  assert.ok(text.includes('[EMAIL REDACTED]'));
});

test('guarded input continues to redact PII', () => {
  const { text } = guardedContent('Contact ana@example.org', segments, pii);
  assert.ok(!text.includes('ana@example.org'));
  assert.ok(text.includes('[EMAIL REDACTED]'));
});
