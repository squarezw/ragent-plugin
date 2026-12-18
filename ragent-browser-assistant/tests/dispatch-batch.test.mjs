import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseBrowserDecision } from '../website-open.mjs';
import { observeBrowserPage } from '../browser-task.mjs';
import { inspectDispatch, runDispatchBatch } from '../dispatch-batch.mjs';
const { JSDOM } = createRequire(import.meta.url)('jsdom');
const url = 'https://app.example/?sharecode=ABC';
const question = '打开管理系统 ' + url + ', 点到领料单与审批，然后点击所有未出库的，审批出库';

test('OPEN retains remaining actions, without changing plain open or fill', () => {
  const parse = (q, extra) => parseBrowserDecision(JSON.stringify({ action: 'OPEN', url, ...extra }), q);
  assert.equal(parse(question,{continueAfterOpen:true}).continueAfterOpen, true);
  assert.equal(parse(question).url, url);
  assert.equal(parse('打开 ' + url).continueAfterOpen, undefined);
  assert.equal(parse(question, { fillAfterOpen: true }).continueAfterOpen, undefined);
});

for (const scenario of ['success', 'cancel', 'unchanged', 'wrong dialog', 'changed amount', 'duplicate']) {
  test('dispatch: ' + scenario, async t => {
    const dom = new JSDOM('<nav><a data-v="req"><span>▣</span>领料单与审批</a></nav><main><table>' +
      '<tr><th>单据号</th><th>金额</th><th>状态</th><th>操作</th></tr>' +
      ['待审批','草稿','已出库'].map((state,i) =>
        '<tr><td>REQ-' + (i+1) + '</td><td>¥1,200</td><td>' + state + '</td><td><button>审批出库</button></td></tr>').join('') +
      '</table></main>', { url, runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    const { window } = dom;
    const doc = window.document;
    const proto = window.HTMLElement.prototype;
    Object.defineProperty(proto, 'innerText', { get() { return this.textContent; } });
    proto.getClientRects = () => [{}];
    proto.scrollIntoView = function () { doc.elementFromPoint = () => this; };
    const observe = window.eval('(' + observeBrowserPage.toString() + ')');
    assert.deepEqual(Array.from(observe(url, '', null, question).items, item => item.label), ['领料单与审批']);
    const inspect = window.eval('(' + inspectDispatch.toString() + ')');
    const clicks = [];
    for (const button of doc.querySelectorAll('button')) button.onclick = () => {
      const row = button.closest('tr');
      clicks.push(row.cells[0].textContent);
      const dialog = doc.createElement('div');
      dialog.className = 'overlay';
      dialog.textContent = '确认出库 ' + (scenario === 'wrong dialog' ? 'REQ-2' : row.cells[0].textContent);
      const confirm = doc.createElement('button');
      confirm.textContent = '确定';
      confirm.onclick = () => {
        if (scenario !== 'unchanged') row.cells[2].textContent = '已出库';
        dialog.remove();
      };
      dialog.append(confirm);
      doc.body.append(dialog);
    };
    if (scenario === 'duplicate') doc.querySelector('td').textContent = 'REQ-2';
    const result = await runDispatchBatch({
      snapshot: inspect(url), inspectRows: action => inspect(url, action), signal: new AbortController().signal,
      progress() {}, waitForPage: async () => {},
      confirmBatch: async summary => {
        assert.match(summary, /¥2,400/);
        if (scenario === 'changed amount') doc.querySelectorAll('td')[1].textContent = '¥4,000';
        return scenario !== 'cancel';
      }
    });
    if (scenario === 'success') {
      assert.deepEqual(clicks, ['REQ-1', 'REQ-2']);
      assert.match(result, /页面已显示出库 2 张/);
    } else if (['unchanged','wrong dialog'].includes(scenario)) {
      assert.deepEqual(clicks, ['REQ-1']);
      assert.match(result, /未自动重试/);
    } else assert.deepEqual(clicks, []);
  });
}

test('side panel hands OPEN to the task runner on the loaded tab and cleans up its group', async t => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const source = readFileSync(new URL('../sidepanel.js', import.meta.url), 'utf8');
  const dom = new JSDOM('<main><p></p></main>');
  t.after(() => dom.window.close());
  const tab = { id: 7, windowId: 1, url };
  const recipient = { appId: 4 };
  const calls = [];
  const sandbox = {
    document: dom.window.document, URL, getActiveTab: () => ({ id: 2, windowId: 1 }),
    chrome: { tabs: { create: async opts => { assert.equal(opts.url, url); return tab; }, group: async () => 5 } },
    waitForWebsite: async () => tab, browserRecipientKey: () => 'workspace',
    handleBrowserTask: async (loaded, instruction, click, background, attachment, fill, target) => {
      assert.equal(loaded, tab);
      assert.equal(instruction, question);
      assert.ok(click && background && !fill);
      assert.equal(target, recipient);
      calls.push('run');
      return '已核对列表';
    },
    finishWebsiteSearchTab: async owned => { assert.equal(owned.taskGroupId, 5); calls.push('finish'); }
  };
  const open = runInNewContext(source.slice(source.indexOf('async function openRequestedWebsite('),
    source.indexOf('async function handleSubmit(')) + '\nopenRequestedWebsite', sandbox);
  const route = parseBrowserDecision(JSON.stringify({ action: 'OPEN', url, continueAfterOpen:true }), question);
  assert.equal(await open(route, sandbox.document.querySelector('p'), null, { question, recipient }), '已核对列表');
  assert.deepEqual(calls, ['run', 'finish']);
  assert.equal(sandbox.lastWebsiteTab.request.question, question);
});

test('sidebar menu activates its exact element once and recognizes same-page selection', t => {
  const dom = new JSDOM('<nav><a><span>▣</span>领料单与审批</a></nav><main>工作台</main>',
    { url, runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { window } = dom;
  const doc = window.document;
  const proto = window.HTMLElement.prototype;
  Object.defineProperty(proto, 'innerText', { get() { return this.textContent; } });
  proto.getClientRects = () => [{}];
  proto.scrollIntoView = () => {};
  const link = doc.querySelector('a');
  const observe = window.eval('(' + observeBrowserPage.toString() + ')');
  const read = target => observe(url, '', target, question);
  let clicks = 0;
  link.onclick = () => { clicks++; link.className = 'on'; };
  doc.elementFromPoint = () => doc.body;
  assert.equal(read(read().items[0]), null);
  doc.elementFromPoint = () => link;
  assert.equal(read(read().items[0]).menuActivated, true);
  assert.equal(read().items[0].current, true);
  assert.equal(read(read().items[0]).alreadyCurrent, true);
  assert.equal(clicks, 1);
});

test('visible menu is not actionable during text-only SPA bootstrap', t => {
  const dom = new JSDOM('<nav><a class="on">总览</a><a>采购</a></nav><main>◌\n\n正在从后端加载数据…</main>',
    { url, runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { window } = dom;
  const proto = window.HTMLElement.prototype;
  Object.defineProperty(proto, 'innerText', { get() { return this.textContent; } });
  proto.getClientRects = () => [{}];
  proto.scrollIntoView = () => {};
  const doc = window.document;
  const link = doc.querySelector('nav a:last-child');
  doc.elementFromPoint = () => link;
  let clicks = 0;
  link.onclick = () => clicks++;
  const observe = window.eval('(' + observeBrowserPage.toString() + ')');
  const read = position => observe(url, '', position, '点到采购');
  const snapshot = read();
  assert.equal(snapshot.busy, true);
  assert.equal(snapshot.activeMenu, '总览');
  assert.deepEqual(Array.from(snapshot.items, item => item.label), ['采购']);
  assert.equal(read(snapshot.items[0]), null);
  assert.equal(clicks, 0);
  doc.querySelector('main').innerHTML = '<h1>总览</h1>数据已加载';
  assert.equal(read().busy, false);
  assert.equal(read(snapshot.items[0]).menuActivated, true);
  assert.equal(clicks, 1);
});
