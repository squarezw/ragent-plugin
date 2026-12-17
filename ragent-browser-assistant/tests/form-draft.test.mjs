import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareFormDraft } from '../form-draft.mjs';

const fields = [
  { id: '1', kind: 'fill', label: '名称', maxLength: 30 },
  { id: '2', kind: 'fill', label: '描述', maxLength: 25 },
  { id: '3', kind: 'select', label: '优先级', options: [{ index: 1, label: '高' }] }
];

test('draft keeps compatible actions and explains incompatible fields', () => {
  const { entries, skipped } = prepareFormDraft([
    { id: 1, kind: 'fill', value: 'browser-helper' },
    { id: '2', kind: 'fill', value: 'x'.repeat(26) },
    { id: '3', kind: 'select', option: '1' },
    { id: 88, kind: 'fill', value: 'unknown' }
  ], fields);
  assert.deepEqual(entries.map(entry => entry.action), [
    { id: '1', kind: 'fill', value: 'browser-helper' },
    { id: '3', kind: 'select', option: 1 }
  ]);
  assert.match(skipped.join(' '), /描述.*25/);
  assert.match(skipped.join(' '), /找不到/);
});

test('draft accepts the first valid action per field and rejects wrong kinds', () => {
  const { entries, skipped } = prepareFormDraft([
    { id: '1', kind: 'select', option: 1 },
    { id: '1', kind: 'fill', value: 'first' },
    { id: 1, kind: 'fill', value: 'second' }
  ], fields);
  assert.deepEqual(entries.map(entry => entry.text), ['first']);
  assert.match(skipped.join(' '), /操作类型.*重复建议/);
});
