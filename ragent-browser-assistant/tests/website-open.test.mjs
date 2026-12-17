import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { parseBrowserDecision, waitForWebsite } from '../website-open.mjs';
import { finishWebsiteSearchTab, createWebsiteSearchTab, inspectSearchPage, runWebsiteSearch } from '../website-search-task.mjs';
import { observeBrowserPage } from '../browser-task.mjs';
const { JSDOM } = createRequire(import.meta.url)('jsdom');

test('the agent selects websites without a built-in provider list', () => {
  for (const [question, url] of [
    ['打开维基百科', 'https://www.wikipedia.org/'],
    ['打开 Google', 'https://www.google.com/'],
    ['打开百度', 'https://www.baidu.com/']
  ]) {
    assert.deepEqual(parseBrowserDecision(JSON.stringify({ action: 'OPEN', url }), question),
      { action: 'OPEN', url, query: null });
  }
  assert.deepEqual(parseBrowserDecision('{"action":"CHAT"}', '你好'), { action: 'CHAT' });
});

test('search routing respects the user supplied site and query', () => {
  const query = 'ai 新闻';
  const base = { action: 'OPEN', url: 'https://www.baidu.com/', query };
  const parse = (changes, question = '打开 baidu 网页，搜索 ai 新闻') =>
    parseBrowserDecision(JSON.stringify({ ...base, ...changes }), question);
  assert.deepEqual(parse({}), base);
  assert.equal(parse({ query: 'unknown' }).action, 'CLARIFY');
  assert.equal(parse({ url: 'https://user:secret@example.com' }).action, 'CLARIFY');
  assert.equal(parse({ url: 'https://127.0.0.1' }).action, 'CLARIFY');
  assert.equal(parse({}, '打开 https://example.com').action, 'CLARIFY');
});

test('a model-generated search link uses the selected site entry, preserving explicit user URLs', () => {
  const parse = (value, question) => parseBrowserDecision(JSON.stringify(value), question);
  const route = { action: 'OPEN', url: 'https://www.qcc.com/web/search?key=字节跳动',
    query: '字节跳动', siteMention: '企查查' };
  const question = '打个企查查搜索字节跳动';
  assert.deepEqual(parse(route, question), { action: 'OPEN', url: 'https://www.qcc.com/', query: '字节跳动' });
  assert.equal(parse(route, '打开 https://www.qcc.com/web/search?key=字节跳动').url, new URL(route.url).href);
  assert.equal(parse({ ...route, url: 'https://127.0.0.1/web/search?key=字节跳动' }, question).action, 'CLARIFY');
  assert.equal(parse({ ...route, query: undefined }, question).action, 'CLARIFY');
});

test('navigation accepts the www redirect but rejects a different site', async t => {
  const original = globalThis.chrome;
  let url = 'https://www.site.example/';
  globalThis.chrome = { tabs: { get: async () => ({ status: 'complete', url }) } };
  t.after(() => { globalThis.chrome = original; });
  assert.equal((await waitForWebsite(5, 'https://site.example')).url, url);
  url = 'https://other.example/';
  assert.equal(await waitForWebsite(5, 'https://site.example'), null);
});

test('groups a new tab, uses Chrome mouse and keyboard input, and verifies visible results', async t => {
  const origin = 'https://test.example';
  const url = origin + '/';
  const result = origin + '/search?q=AI';
  const field = { id: 1, label: 'Search', name: 'q', type: 'text' };
  const button = { id: 1, label: 'Search', fields: [1] };
  let current = url;
  const input = [];
  const original = globalThis.chrome;
  let browserGroup;
  let detached = false;
  globalThis.chrome = {
    tabs: {
      create: async () => ({ id: 6 }),
      group: async options => { browserGroup = options; },
      get: async () => ({ id: 6, url: current, status: 'complete', active: true })
    },
    scripting: {
      executeScript: async ({ args, target }) => {
        assert.equal(target.tabId, 6);
        const mode = args[1];
        if (mode === 'observe') return [{ documentId: 'home', result: { fields: [field], buttons: [button] } }];
        if (mode === 'results') return [{ result: { title: 'AI Search', titles: ['Example result'] } }];
        assert.deepEqual(target.documentIds, ['home']);
        return [{ result: (mode === 'position' || mode === 'submit') ? { x: 2, y: 4 } : true }];
      }
    },
    debugger: {
      onDetach: { addListener() {}, removeListener() {} },
      attach: async () => {},
      detach: async () => { detached = true; },
      sendCommand: async (_, method, args) => {
        input.push([method, args]);
        if (method === 'Input.dispatchMouseEvent' && args.type === 'mouseReleased' && input.length > 4) current = result;
      }
    }
  };
  t.after(() => { globalThis.chrome = original; });
  const tab = await createWebsiteSearchTab(url);
  const verified = await runWebsiteSearch({ tab, query: 'AI', signal: new AbortController().signal,
    progress() {}, choose: async candidates => {
      assert.deepEqual(candidates, { fields: [field], buttons: [button] });
      return { field: 1, button: 1 };
    } });
  assert.deepEqual(browserGroup, { tabIds: [6] });
  assert.deepEqual(input.map(([method]) => method), [
    'Input.dispatchMouseEvent', 'Input.dispatchMouseEvent', 'Input.dispatchMouseEvent',
    'Input.insertText', 'Input.dispatchMouseEvent', 'Input.dispatchMouseEvent', 'Input.dispatchMouseEvent'
  ]);
  assert.deepEqual(verified, { url: result, title: 'AI Search', titles: ['Example result'], contextTitles: ['Example result'], resultCount: null });
  assert.equal(detached, true);
});


test('a results page can report a count and ordinary card links', () => {
  const dom = new JSDOM(
    '<main><input value="字节跳动"><a href="/pricing">企业套餐</a><div>为您找到 <span>348</span> 条相关结果</div>' +
    '<article><a href="/firm/123" target="_blank">北京抖音信息服务有限公司</a></article></main>',
    { url: 'https://directory.example/web/search', runScripts: 'outside-only' }
  );
  try {
    const { window } = dom;
    window.HTMLElement.prototype.getClientRects = () => [{}];
    Object.defineProperty(window.HTMLElement.prototype, 'innerText', { get() { return this.textContent; } });
    const inspect = window.eval('(' + inspectSearchPage.toString() + ')');
    const data = inspect(window.location.href, 'results', null, '字节跳动');
    assert.equal(data.resultCount, 348);
    assert.equal(data.queryInControl, true);
    assert.deepEqual(Array.from(data.titles), ['北京抖音信息服务有限公司']);

    const observe = window.eval('(' + observeBrowserPage.toString() + ')');
    const request = '打开北京抖音信息服务有限公司信息并查看';
    const snapshot = observe(window.location.href, 'https://platform.example', null, request);
    const entry = snapshot.items[0];
    assert.equal(entry.label, '北京抖音信息服务有限公司');
    assert.equal(observe(window.location.href, 'https://platform.example', entry, request).openInCurrentTab,
      'https://directory.example/firm/123');
  } finally {
    dom.window.close();
  }
});


test('follow-up search uses the last verified website instead of an unrequested engine', () => {
  const company = '北京抖音信息服务有限公司';
  const context = { siteUrl: 'https://www.qcc.com/', query: '字节跳动', titles: [company] };
  const parse = (decision, question, previous = context) =>
    parseBrowserDecision(JSON.stringify(decision), question, previous);
  const modelOpenedOtherSite = { action: 'OPEN', url: 'https://www.baidu.com/', query: company };

  assert.deepEqual(parse(modelOpenedOtherSite, '搜索这家' + company), {
    action: 'OPEN', url: context.siteUrl, query: company, followUp: true
  });
  assert.deepEqual(parse({ action: 'SEARCH_FOLLOW_UP', query: company }, '继续搜索这家公司'), {
    action: 'OPEN', url: context.siteUrl, query: company, followUp: true
  });
  assert.equal(parse({ ...modelOpenedOtherSite, siteMention: '百度' }, '用百度搜索' + company).url, 'https://www.baidu.com/');
  assert.equal(parse({ action: 'SEARCH_FOLLOW_UP', query: company }, '继续搜索这家公司', null).action, 'CLARIFY');
});


test('finishing a search keeps the result tab and only ungroups it from its task group', async t => {
  const original = globalThis.chrome;
  const previousTab = { id: 2, windowId: 4 };
  const taskTab = { id: 6, windowId: 4, taskGroupId: 11 };
  let groupId = 11;
  let active = taskTab;
  let saved = previousTab;
  const calls = [];
  globalThis.chrome = { tabs: {
    query: async options => { assert.equal(options.windowId, 4); return [active]; },
    get: async id => {
      if (id === taskTab.id) return { ...taskTab, groupId };
      assert.equal(id, 2);
      if (!saved) throw new Error('Tab closed');
      return saved;
    },
    update: async (id, options) => calls.push(['activate', id, options.active]),
    ungroup: async id => calls.push(['ungroup', id])
  } };
  t.after(() => { globalThis.chrome = original; });
  await finishWebsiteSearchTab(taskTab, previousTab);
  assert.deepEqual(calls.splice(0), [['activate', 2, true], ['ungroup', 6]]);
  active = { id: 8, windowId: 4 };
  await finishWebsiteSearchTab(taskTab, previousTab);
  assert.deepEqual(calls.splice(0), [['ungroup', 6]]);
  active = taskTab;
  saved = null;
  await finishWebsiteSearchTab(taskTab, previousTab);
  assert.deepEqual(calls.splice(0), [['ungroup', 6]]);
  groupId = 12;
  await finishWebsiteSearchTab(taskTab, previousTab);
  assert.deepEqual(calls, []);
});


test('explicitly named non-submit buttons are available for page interaction', () => {
  const dom = new JSDOM('<main><button>新建 Skill</button><button>发布</button><form><button>新建记录</button></form></main>',
    { url: 'https://example.com/', runScripts: 'outside-only' });
  try {
    const { window } = dom;
    window.HTMLElement.prototype.getClientRects = () => [{}];
    Object.defineProperty(window.HTMLElement.prototype, 'innerText', { get() { return this.textContent; } });
    const inspect = window.eval('(' + observeBrowserPage.toString() + ')');
    const observation = inspect(window.location.href, window.location.origin, null, '点击新建 Skill、新建记录、发布');
    assert.deepEqual(Array.from(observation.items, item => item.label), ['新建 Skill']);
  } finally {
    dom.window.close();
  }
});

test('a configured business form opens without a URL or site name in the user request', () => {
  const url = 'https://forms.example/expense/new';
  assert.deepEqual(parseBrowserDecision(JSON.stringify({ action: 'OPEN', url }), '帮我报销'),
    { action: 'OPEN', url, query: null });
});


test('open-and-fill is retained for form URLs and ignored for search destinations', () => {
  const url = 'https://forms.example.com/expense/new';
  const route = { action: 'OPEN', url, fillAfterOpen: true };
  assert.deepEqual(parseBrowserDecision(JSON.stringify(route), '帮我报销'),
    { action: 'OPEN', url, query: null, fillAfterOpen: true });
  assert.deepEqual(parseBrowserDecision(JSON.stringify({ ...route, query: '差旅' }), '搜索差旅'),
    { action: 'OPEN', url, query: '差旅' });
});

test('a business entry on the connected local platform can be opened by intent', () => {
  const url = 'http://127.0.0.1:3000/demo/business-trip-form';
  const answer = JSON.stringify({ action: 'OPEN', url, fillAfterOpen: true });
  assert.deepEqual(parseBrowserDecision(answer, '帮我报销', null, 'http://127.0.0.1:3000'),
    { action: 'OPEN', url, query: null, fillAfterOpen: true });
  assert.equal(parseBrowserDecision(answer, '帮我报销', null, 'http://127.0.0.1:3001').action, 'CLARIFY');
  assert.equal(parseBrowserDecision(answer, '帮我报销', null, 'https://ragents.net').action, 'CLARIFY');
  assert.equal(parseBrowserDecision(answer, '帮我报销', null, null).action, 'CLARIFY');
});

test('Enter accepts a focused search combobox but rejects edits and ordinary textareas', t => {
  const url = 'https://www.google.com/';
  const dom = new JSDOM('<form role="search" action="/search"><textarea name="q" role="combobox"></textarea></form>',
    { url, runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { window } = dom;
  window.HTMLElement.prototype.getClientRects = () => [{}];
  const inspect = window.eval('(' + inspectSearchPage.toString() + ')');
  const query = '最新的 ai 模型';
  const field = window.document.querySelector('textarea');
  const enter = () => inspect(url, 'enter', { field: 1, button: null }, query);
  inspect(url, 'observe', null, query);
  field.value = query;
  field.focus();
  assert.equal(enter(), true);
  field.blur();
  assert.equal(enter(), false);
  field.focus();
  field.value += ' changed';
  assert.equal(enter(), false);
  field.value = query;
  field.form.removeAttribute('role');
  assert.equal(enter(), false);
  field.form.setAttribute('role', 'search');
  field.removeAttribute('role');
  assert.equal(enter(), false);
});

test('search keeps the original field when suggestions hide the button and recovers missed focus', t => {
  const url = 'https://search.example/';
  const dom = new JSDOM('<form role="search"><textarea name="q" role="combobox"></textarea><button>Search</button></form>',
    { url, runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { window } = dom;
  const { document } = window;
  window.HTMLElement.prototype.getClientRects = () => [{}];
  const inspect = window.eval('(' + inspectSearchPage.toString() + ')');
  const field = document.querySelector('textarea');
  const button = document.querySelector('button');
  button.setAttribute('aria-label', 'Search');
  const target = { field: 1, button: 1 };
  const run = mode => inspect(url, mode, target, 'AI');
  assert.equal(run('observe').buttons.length, 1);
  button.hidden = true;
  document.elementFromPoint = () => document.body;
  assert.equal(run('prepare'), false);
  document.elementFromPoint = () => field;
  assert.equal(run('prepare'), true);
  assert.equal(document.activeElement, field);
  field.value = 'AI';
  assert.equal(run('check'), true);
  assert.equal(run('submit'), null);
  assert.equal(run('enter'), true);
  field.remove();
  assert.equal(run('prepare'), null);
});
