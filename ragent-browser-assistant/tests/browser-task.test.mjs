import assert from 'node:assert/strict';
import test from 'node:test';
import { runBrowserTask } from '../browser-task.mjs';

const origin = 'http://127.0.0.1:3000';
const tab = { id: 4, windowId: 1, url: origin + '/apps', status: 'complete' };
const pages = [
  { route: '/apps', text: '数字员工', items: [{ id: 1, kind: 'navigation', label: '知识库' }] },
  { route: '/datasets', text: '知识库', items: [{ id: 2, kind: 'directory', label: '简历' }] },
  { route: '/knowledge', text: '第一页：测试文件.pdf', items: [] }
];

function mockChrome(t, observedPages = pages, { sameUrl = false, readPage = index => observedPages[index] } = {}) {
  let stage = 0;
  let listener;
  let presses = 0;
  let releases = 0;
  let detaches = 0;
  let attachments = 0;
  const original = globalThis.chrome;
  globalThis.chrome = {
    tabs: { query: async () => [{ ...tab, url: origin + observedPages[sameUrl ? 0 : stage].route }] },
    scripting: {
      executeScript: async ({ target, args }) => {
        assert.equal(target.tabId, tab.id);
        assert.equal(args[0], origin + observedPages[sameUrl ? 0 : stage].route);
        const position = args[2];
        if (position) {
          assert.deepEqual(target.documentIds, ['document-' + (sameUrl ? 0 : stage)]);
          assert.deepEqual(position, observedPages[stage].items[0]);
          return [{ result: position.current ? { alreadyCurrent: true } : { x: 30, y: 40 } }];
        }
        return [{ documentId: 'document-' + (sameUrl ? 0 : stage), result: readPage(stage) }];
      }
    },
    debugger: {
      onDetach: {
        addListener: callback => { listener = callback; },
        removeListener: callback => {
          assert.equal(listener, callback);
          listener = null;
        }
      },
      attach: async target => { assert.equal(target.tabId, tab.id); attachments++; },
      sendCommand: async (_, method, action) => {
        assert.equal(method, 'Input.dispatchMouseEvent');
        if (action.type === 'mousePressed') presses++;
        else { releases++; stage++; }
      },
      detach: async () => { detaches++; }
    }
  };
  t.after(() => {
    if (original === undefined) delete globalThis.chrome;
    else globalThis.chrome = original;
  });
  return {
    cancelInChrome: () => listener({ tabId: tab.id }, 'canceled_by_user'),
    counts: () => ({ attachments, presses, releases, detaches })
  };
}

test('browser task clicks each verified target and answers from the updated page', async t => {
  const chrome = mockChrome(t);
  const answer = await runBrowserTask({
    tab, platformOrigin: origin, question: '告诉我简历知识库第一页的内容',
    signal: new AbortController().signal, progress() {},
    plan: async ({ items, details, steps }) => {
      if (items.length) return { action: 'click', id: String(items[0].id) };
      assert.deepEqual(steps.map(step => step.clicked), ['知识库', '简历']);
      return { action: 'answer', text: details.text };
    }
  });
  assert.equal(answer, pages[2].text);
  assert.deepEqual(chrome.counts(), { attachments: 1, presses: 2, releases: 2, detaches: 1 });
});

test('Chrome cancel blocks an action returned after the debug session ends', async t => {
  const chrome = mockChrome(t);
  await assert.rejects(runBrowserTask({
    tab, platformOrigin: origin, question: '打开知识库',
    signal: new AbortController().signal, progress() {},
    plan: async () => {
      chrome.cancelInChrome();
      return { action: 'click', id: 1 };
    }
  }), /浏览器任务已停止/);
  assert.deepEqual(chrome.counts(), { attachments: 1, presses: 0, releases: 0, detaches: 0 });
});

test('browser task reports missing Chrome debugger before reading or attaching', async t => {
  const original = globalThis.chrome;
  globalThis.chrome = {};
  t.after(() => { globalThis.chrome = original; });
  await assert.rejects(runBrowserTask({
    tab, platformOrigin: origin, question: '打开知识库',
    signal: new AbortController().signal, progress() {},
    plan() { assert.fail('should not call the model'); }
  }), /当前 Chrome 未提供调试接口/);
});

test('same-URL sidebar navigation continues from the new heading and page content', async t => {
  const observed = [
    { ...pages[0], headings: ['数字员工'] },
    { ...pages[1], route: '/apps', headings: ['知识库管理'], text: '魔Z公司（9 个知识库）' }
  ];
  const chrome = mockChrome(t, observed, { sameUrl: true });
  const answer = await runBrowserTask({
    tab, platformOrigin: origin, question: '查看有多少知识库',
    signal: new AbortController().signal, progress() {},
    plan: async ({ steps, details }) => steps.length
      ? { action: 'answer', text: details.text }
      : { action: 'click', id: 1 }
  });
  assert.equal(answer, observed[1].text);
  assert.equal(chrome.counts().releases, 1);
});

test('an already active sidebar item proceeds from the open page without clicking again', async t => {
  const text = '魔Z公司（9 个知识库）';
  const observed = [{ ...pages[0], text, items: [{ ...pages[0].items[0], current: true }] }];
  const chrome = mockChrome(t, observed);
  const answer = await runBrowserTask({
    tab, platformOrigin: origin, question: '打开知识库并查看数量',
    signal: new AbortController().signal, progress() {},
    plan: async ({ steps, items, details }) => {
      if (!steps.length) return { action: 'click', id: 1 };
      assert.equal(steps[0].alreadyCurrent, '知识库');
      assert.equal(items.length, 0);
      return { action: 'answer', text: details.text };
    }
  });
  assert.equal(answer, text);
  assert.equal(chrome.counts().releases, 0);
});

test('waits through an updated URL with stale content and file loading before planning', async t => {
  const list = { ...pages[1], headings: ['知识库管理'], text: '魔Z公司', items: [
    { id: 2, kind: 'directory', label: '简历' },
  ] };
  const detail = { ...pages[2], headings: ['简历'], text: '简历\n文件数量：453\n测试文件.pdf' };
  const observed = [list, detail];
  let newRouteReads = 0;
  const chrome = mockChrome(t, observed, {
    readPage(stage) {
      if (!stage) return list;
      newRouteReads++;
      if (newRouteReads === 1) return { ...list, route: detail.route };
      if (newRouteReads === 2) return { ...detail, busy: true, text: '简历\n加载中' };
      return detail;
    }
  });
  const answer = await runBrowserTask({
    tab: { ...tab, url: origin + list.route }, platformOrigin: origin,
    question: '打开简历知识库看看里面的内容', signal: new AbortController().signal, progress() {},
    plan: async ({ steps, details }) => {
      if (!steps.length) return { action: 'click', id: 2 };
      assert.deepEqual(details.headings, ['简历']);
      assert.match(details.text, /文件数量：453/);
      return { action: 'answer', text: details.text };
    }
  });
  assert.equal(answer, detail.text);
  assert.equal(chrome.counts().releases, 1);
});


test('a requested page button can open a form and hand off the observed document for drafting', async t => {
  const observed = [
    { ...pages[0], items: [{ id: 1, kind: 'button', label: '新建 Skill' }] },
    { route: '/example/new', text: '名称\n描述\n正文', hasForm: true, items: [] },
  ];
  const chrome = mockChrome(t, observed);
  const result = await runBrowserTask({
    tab, platformOrigin: origin, question: '点击新建 Skill 并填写草稿', allowFill: true,
    signal: new AbortController().signal, progress() {},
    plan: async ({ steps }) => steps.length ? { action: 'fill' } : { action: 'click', id: 1 }
  });
  assert.equal(result.fillPage.tab.url, origin + '/example/new');
  assert.equal(result.fillPage.documentId, 'document-1');
  assert.deepEqual(chrome.counts(), { attachments: 1, presses: 1, releases: 1, detaches: 1 });
});

test('a selected menu with a stable table continues while unrelated text changes', async t => {
  const menu = { id: 1, label: '领料单与审批', kind: 'menu', current: false };
  const start = { ...pages[0], items: [menu], tableState: [] };
  const list = { ...start, items: [{ ...menu, current: true }], tableState: [[25, '单据号', 'REQ-1']] };
  let clock = 0;
  const browser = mockChrome(t, [start, list], { sameUrl: true,
    readPage: index => index ? { ...list, text: '单据列表 时间 ' + (++clock) } : start });
  const answer = await runBrowserTask({
    tab, platformOrigin: origin, question: '点到领料单与审批',
    signal: AbortSignal.timeout(3500), progress() {},
    plan: async ({ steps, details }) => {
      if (!steps.length) return { action: 'click', id: menu.id };
      assert.equal(steps.length, 1);
      assert.equal(details.tableState, undefined);
      return { action: 'answer', text: '已进入列表' };
    }
  });
  assert.equal(answer, '已进入列表');
  assert.equal(browser.counts().releases, 1);
});

test('dashboard refresh does not establish that a requested menu opened', async t => {
  const menu = { id: 1, label: '库存管理', kind: 'menu', current: false };
  const start = { ...pages[0], items: [menu], text: '总览' };
  const dashboard = { ...start, text: '总览 数据已加载' };
  const ready = { ...start, items: [{ ...menu, current: true }], text: '库存管理 明细' };
  let reads = 0;
  const browser = mockChrome(t, [start, ready], { sameUrl: true,
    readPage: index => index ? (++reads <= 3 ? dashboard : ready) : start });
  await runBrowserTask({
    tab, platformOrigin: origin, question: '点到库存管理，查看明细',
    signal: AbortSignal.timeout(4000), progress() {},
    plan: async ({ details }) => {
      if (details.text === start.text) return { action: 'click', id: menu.id };
      assert.equal(details.text, ready.text);
      return { action: 'answer', text: '已读取明细' };
    }
  });
  assert.equal(browser.counts().releases, 1);
});

test('v2 does not accept a completion claim before dispatching an edit', async t => {
  mockChrome(t, [pages[0]]);
  let calls = 0;
  await assert.rejects(runBrowserTask({
    tab, platformOrigin:origin, question:'将数量改为 4', editIntent:{edits:[{label:'数量',value:'4'}]}, signal:new AbortController().signal,
    progress(){}, plan:async () => { calls++; return {action:'answer',text:'已完成'}; }
  }), /未执行指定操作/);
  assert.equal(calls,2);
});

test('initial Chrome error page retries one background URL without replaying actions', async t => {
  mockChrome(t);
  let attempts = 0;
  let requests = 0;
  globalThis.chrome.tabs.get = async () => tab;
  globalThis.chrome.tabs.update = async (id, opts) => {
    assert.equal(id, tab.id);
    assert.equal(opts.url, tab.url);
    requests++;
  };
  const inspect = globalThis.chrome.scripting.executeScript;
  globalThis.chrome.scripting.executeScript = async input => {
    if (!attempts++) throw new Error('Frame with ID 0 is showing error page');
    return inspect(input);
  };
  const result = await runBrowserTask({tab, question:'查看页面', background:true, platformOrigin:origin,
    signal:new AbortController().signal, progress(){}, plan:async()=>({action:'answer',text:'已读取'})});
  assert.equal(result,'已读取');
  assert.equal(requests,1);
});
