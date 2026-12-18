import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { createTaskRuntime, taskTimeline, readBrowserRegion } from '../browser-runtime.mjs';
const { JSDOM } = createRequire(import.meta.url)('jsdom');

test('observation receipts reach the next decision and repeated stale targets stop', async () => {
  const events = [];
  const runtime = createTaskRuntime({ goal: '查看接口', signal: new AbortController().signal, publish: t => events.push(t) });
  const snapshot = { details: {}, items: [] };
  runtime.record({ action: 'read', text: 'POST /turns' }, '已读取文档');
  await runtime.decide(async ({ question, steps, tools }) => {
    assert.equal(question, '查看接口');
    assert.equal(steps[0].text, 'POST /turns');
    assert.ok(!tools.includes('fill'));
    return { action: 'scroll', summary: '查看请求参数' };
  }, snapshot);
  assert.deepEqual(events, ['已读取文档', '查看请求参数']);
  await assert.rejects(runtime.decide(async () => ({ action: 'eval' }), snapshot));
  runtime.record({ failure: 'target_unavailable' });
  assert.throws(() => runtime.record({ failure: 'target_unavailable' }));
});

test('timeline is retained when final answer replaces content, and untrusted strings stay text', t => {
  const dom = new JSDOM('<article><div class="message__content"><p></p></div></article>');
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const log = taskTimeline(doc.querySelector('p'));
  log.update('查看表单', 'plan');
  log.update('<img src=x>', 'evidence');
  log.finish();
  doc.querySelector('.message__content').textContent = '完成';
  assert.equal(doc.querySelectorAll('li').length, 2);
  assert.equal(doc.querySelector('img'), null);
});

test('read tool handles long documents and rejects a changed URL', t => {
  const dom = new JSDOM('<main></main>', { url: 'https://docs.example/', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const root = dom.window.document.querySelector('main');
  root.getClientRects = () => [{}];
  root.innerText = 'a'.repeat(10000) + '请求参数';
  const read = dom.window.eval('(' + readBrowserRegion.toString() + ')');
  assert.equal(read('https://other.example/', { action:'read', offset:0 }), null);
  assert.equal(read(dom.window.location.href, { action:'read', offset:10000 }).text, '请求参数');
});

test('repeated identical reads and unadvertised tools stop locally', async () => {
  const runtime = createTaskRuntime({ goal: 'read', signal: new AbortController().signal, publish() {} });
  await assert.rejects(runtime.decide(async () => ({ action: 'fill' }), { details: { hasForm: true }, allowFill: false }));
  const same = { action: 'read', offset: 0, text: 'unchanged' };
  for (let i = 0; i < 3; i++) runtime.record(same);
  assert.throws(() => runtime.record(same), /重复操作/);
});

test('field planning invokes the employee and excludes navigation IDs', async () => {
  const runtime = createTaskRuntime({signal: new AbortController().signal, goal:'更新标题', publish(){}});
  const result = await runtime.decide(async ({tools,details}) => {
    assert.deepEqual(tools,['fill','answer']);
    return {action:'fill', id:details.fields[0].id};
  }, {allowFill:true,details:{hasForm:true,fields:[{id:'1-标题'}]}});
  assert.equal(result.id,'1-标题');
});

test('v2 asks the employee to filter only in the verified section', async () => {
  const runtime = createTaskRuntime({signal:new AbortController().signal,goal:'查看列表',publish(){}});
  await assert.rejects(runtime.decide(async () => ({action:'filter'}), {details:{}}));
  runtime.record({clicked:'列表'});
  const action = await runtime.decide(async ({steps,tools}) => {
    assert.equal(steps[0].clicked,'列表');
    assert.deepEqual(tools,['filter','answer']);
    return {action:'filter'};
  }, {details:{filter:{query:'示例',section:'列表'}}});
  assert.equal(action.action,'filter');
});
