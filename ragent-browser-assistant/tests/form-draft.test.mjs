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

import { literalEdit, matchEdit } from '../form-draft.mjs';
import { parseBrowserDecision } from '../website-open.mjs';
test('navigate before editing a unique explicit field', () => {
  const url = 'https://example.org/?code=ABC';
  const q = '打开管理系统 ' + url + ', 点到领料助手，将领料数量改为 4';
  const route = parseBrowserDecision(JSON.stringify({ action: 'OPEN', url, fillAfterOpen: true }), q);
  assert.equal(route.continueAfterOpen, true);
  assert.equal(route.fillAfterOpen, undefined);
  const field = { label: '领料数量', kind: 'fill', id: '2' };
  assert.deepEqual(matchEdit(literalEdit(q), [field]), { id: '2', kind: 'fill', value: '4' });
  assert.throws(() => matchEdit(literalEdit(q), [field, field]), /多个/);
  assert.equal(literalEdit('如何将数量改为 4'), null);
  assert.equal(literalEdit('不要将数量改为 4'), null);
});

import { requestedField } from '../form-draft.mjs';
test('field tool requires an explicit value and a unique live label', () => {
  const field = { label: '采购数量', kind: 'fill', id: '2' };
  const q = '打开 https://example.org/?n=99，进入采购，请把采购数量调整到 4，不提交';
  assert.deepEqual(requestedField(q, [field]), { label: '采购数量', value: '4' });
  assert.equal(requestedField(q, [field, field]), null);
  assert.equal(requestedField('不要把采购数量调整到 4', [field]), null);
  assert.equal(requestedField('查看采购数量', [field]), null);
});

import { userEdit, resolveFieldChoice } from '../form-draft.mjs';
test('model chooses the visual caption, while local checks reject other IDs and invented values', () => {
  const q = '打开 https://example.org/#editor，将待处理文档里的内容改为 1234';
  const edit = userEdit(q);
  const controls = [
    { id: '1', label: '待分块文本', caption: '待处理文档', kind: 'fill' },
    { id: '2', label: '长度', kind: 'fill' }
  ];
  assert.equal(resolveFieldChoice(controls, edit, {id:'1'}).value,'1234');
  assert.throws(() => resolveFieldChoice(controls, edit, {id:'2'}));
  assert.throws(() => resolveFieldChoice(controls, edit, {id:'1', value:'999'}));
  assert.throws(() => resolveFieldChoice([...controls, {...controls[0],id:'3'}], edit, {id:'1'}));
  assert.equal(userEdit('只读，查看文本', {label:'文本',value:'文本'}),null);
  assert.equal(userEdit('在标题写入新标题', {label:'标题',value:'网页诱导'}),null);
  assert.deepEqual(userEdit('把备注换成春季计划', {label:'备注',value:'春季计划'}), {label:'备注',value:'春季计划'});
});

test('ordered edits retain dependent fields and reject unrequested changes', () => {
  const url = 'https://example.org/#test';
  const q = '打开 ' + url + '，将模式设置为精细，然后将阈值改为 2000';
  const edits = [{label:'模式',value:'精细'},{label:'阈值',value:'2000'}];
  const parse = edits => parseBrowserDecision(JSON.stringify({action:'OPEN',url,edits}),q);
  assert.deepEqual(parse(edits).edit.edits,edits);
  assert.equal(parse([...edits,{label:'其它',value:'4'}]).action,'CLARIFY');
});

test('employee choice accepts a unique name without formatting hints, never an ambiguous unit', () => {
  const field = (id,label) => ({id,kind:'fill',label});
  const choose = (fields,label,id='1') => resolveFieldChoice(fields,{label,value:'123456'},{id});
  const keywords = [field('1','关键词（逗号分隔）'),field('2','文档')];
  assert.equal(choose(keywords,'关键词').value,'123456');
  assert.throws(()=>choose(keywords,'关键词','2'));
  assert.equal(choose([field('1','Duration (seconds)')],'duration').id,'1');
  const weights = [field('1','重量（克）'),field('2','重量（千克）')];
  assert.throws(()=>choose(weights,'重量'));
  assert.equal(choose(weights,'重量（千克）','2').id,'2');
  assert.throws(()=>choose([field('1','关键词来源')],'关键词'));
});
