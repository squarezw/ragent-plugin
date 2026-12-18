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

import { resolveFieldChoice, validateEdits } from '../form-draft.mjs';
import { parseBrowserDecision } from '../website-open.mjs';

test('field selection accepts semantic aliases only on independent agreement', () => {
  const fields = [{id:'1',label:'Document body',kind:'fill'},{id:'2',label:'Title',kind:'fill'}];
  const edit = { label:'待处理文档',value:'1234' };
  assert.equal(resolveFieldChoice(fields,edit,{id:'1'},'1').value,'1234');
  assert.throws(()=>resolveFieldChoice(fields,edit,{id:'1'},'2'));
  assert.throws(()=>resolveFieldChoice(fields,edit,{id:'1',value:'wrong'},'1'));
  assert.throws(()=>resolveFieldChoice(fields,edit,{id:'99'},'99'));
});

test('reject duplicate fields, read-only and unrequested values', () => {
  const fields = ['1','2'].map(id=>({id,label:'标题',kind:'fill'}));
  const edit = {label:'标题',value:'测试'};
  assert.throws(()=>resolveFieldChoice(fields, edit, {id:'1'}));
  assert.equal(validateEdits('只读，标题测试',[edit]),null);
  assert.equal(validateEdits('标题改成别的',[edit]),null);
});

test('plain OPEN is not silently upgraded to a write by local keywords', () => {
  const url='https://example.org/';
  const q='打开 '+url+'，将数量改为 4';
  assert.deepEqual(parseBrowserDecision(JSON.stringify({action:'OPEN',url}),q),{action:'OPEN',url,query:null});
});

test('ordered edits retain dependent fields and reject unrequested changes', () => {
  const url = 'https://example.org/#test';
  const q = '打开 ' + url + '，将模式设置为精细，然后将阈值改为 2000';
  const edits = [{label:'模式',value:'精细'},{label:'阈值',value:'2000'}];
  const parse = edits => parseBrowserDecision(JSON.stringify({action:'OPEN',url,edits}),q);
  assert.deepEqual(parse(edits).edit.edits,edits);
  assert.equal(parse([...edits,{label:'其它',value:'4'}]).action,'CLARIFY');
});

test('annotated fields use the same review path as other aliases',()=>{
  const fields=[{id:'1',label:'关键词（逗号分隔）',kind:'fill'}];
  const edit={label:'关键词',value:'123456'};
  assert.throws(()=>resolveFieldChoice(fields, edit, {id:'1'}));
  assert.equal(resolveFieldChoice(fields,edit,{id:'1'},'1').value,'123456');
});

test('a paraphrased target needs agreement even if the router guessed the exact UI label', () => {
  const [edit] = validateEdits('把左侧文章换成春天', [{label:'正文',value:'春天'}]);
  const fields = [{id:'7',label:'正文',kind:'fill'}];
  assert.throws(()=>resolveFieldChoice(fields, edit, {id:'7'}));
  assert.equal(resolveFieldChoice(fields, edit, {id:'7'}, '7').value,'春天');
});
