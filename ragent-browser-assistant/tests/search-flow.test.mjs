import { taskTimeline } from '../browser-runtime.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { runWebsiteSearch, createWebsiteSearchTab, finishWebsiteSearchTab } from '../website-search-task.mjs';
import { searchPrompt, renderSearchAnswer, renderSearchSources } from '../search-answer.mjs';
const { JSDOM } = createRequire(import.meta.url)('jsdom');
const panel = readFileSync(new URL('../sidepanel.js', import.meta.url), 'utf8');
const open = panel.slice(panel.indexOf('async function openRequestedWebsite('), panel.indexOf('async function handleSubmit('));
const query = '最新的 ai 模型';
const url = 'https://engine.example/';
const question = '打开搜索引擎查一下' + query + '并做比较';

for (const scenario of ['answer', 'timeout', 'challenge', 'deny', 'stop']) {
  test('search through side panel and release task group: ' + scenario, async t => {
    const dom = new JSDOM('<main><p></p></main>');
    const { document } = dom.window;
    const status = document.querySelector('p');
    const controllerLog = [];
    const original = globalThis.chrome;
    let page;
    function load(html, href) {
      page?.window.close();
      page = new JSDOM(html, { url: href, runScripts: 'outside-only' });
      const proto = page.window.HTMLElement.prototype;
      proto.getClientRects = () => [{}];
      Object.defineProperty(proto, 'innerText', { get() { return this.textContent; } });
    }
    t.after(() => { globalThis.chrome = original; page.window.close(); dom.window.close(); });
    load('<form role="search" action="/search"><textarea name="q" role="combobox"></textarea><input type="hidden" name="token" value="secret"></form>', url);
    const tab = { id: 2, windowId: 1, groupId: 3, status: 'complete', url };
    const previous = { id: 1, windowId: 1 };
    const chrome = globalThis.chrome = {
      debugger: { onDetach: { addListener() {}, removeListener() {} } },
      tabs: {
        create: async opts => { assert.equal(opts.active, false); return tab; },
        group: async () => 3, query: async () => [previous], get: async () => ({ ...tab }),
        update: async (id, opts) => {
          assert.equal(id, 2);
          assert.equal(opts.url, url + 'search?' + new URLSearchParams({ q: query }));
          controllerLog.push('navigate');
          tab.url = opts.url;
          load(scenario === 'challenge' ? '<form id="captcha-form"></form>' :
            '<main><article><a href="https://vendor.example/release"><h3>Model A</h3></a><p>New release</p></article>' +
            '<article><a href="https://other.example/"><h3>Model B</h3></a><p>Earlier release</p></article>' +
            '<a href="javascript:alert(1)"><h3>Unsafe link</h3></a></main>', tab.url);
        },
        ungroup: async id => { assert.equal(id, tab.id); controllerLog.push('ungroup'); }
      },
      scripting: { executeScript: async ({ func, args }) => [{ documentId: 'test',
        result: page.window.eval('(' + func.toString() + ')')(...args) }] }
    };
    let controller;
    const context = {
      chrome, document, URL, taskTimeline, AbortController, AbortSignal, searchPrompt, renderSearchAnswer, renderSearchSources,
      createWebsiteSearchTab, finishWebsiteSearchTab, runWebsiteSearch,
      hasChromeDebugger: () => true, getRagentAuthInfo: () => ({ origin: 'https://platform.example' }),
      storageGet: () => ({ selected_app_id: 1 }), workspaceKey: () => 'w', browserRecipientKey: () => 'key',
      getActiveTab: () => previous, finishBrowserAccess() {}, revokeBrowserAccess: () => controller.abort(),
      confirmBrowserAccess: async (tab, recipient, name, status, ctrl) => { controller = ctrl; return scenario !== 'deny'; },
      callDeepSeek: async (prompt, _, chunk, options) => {
        controllerLog.push('analyze');
        assert.equal(options.browserStep, true);
        assert.equal(options.browserRecipient.appId, 1);
        const payload = JSON.parse(prompt.split('\n').at(-1));
        assert.equal(payload.question, question);
        assert.deepEqual(payload.sources.map(s => s.snippet), ['New release', 'Earlier release']);
        if (scenario === 'timeout') throw new Error('timeout');
        if (scenario === 'stop') [...document.querySelectorAll('button')].find(node => node.textContent === '停止').click();
        return { answer: JSON.stringify({ answer: 'Conclusion [1]', columns: ['Model','Source'], rows: [['<img>', '[1]']] }) };
      }
    };
    const run = vm.runInNewContext(open + '\nopenRequestedWebsite', context);
    const record = await run({ query, url }, status, null, { question });
    assert.equal(controllerLog.at(-1), 'ungroup');
    assert.equal(document.querySelector('img'), null);
    if (scenario === 'answer') {
      assert.deepEqual(controllerLog, ['navigate', 'analyze', 'ungroup']);
      assert.match(record, /Conclusion.*\[1\]/);
      assert.equal(document.querySelector('td').textContent, '<img>');
      assert.equal(document.querySelectorAll('details a').length, 2);
      assert.match(record, /vendor.example/);
    } else if (scenario === 'timeout') {
      assert.equal(document.querySelector('details').open, true);
      assert.match(document.body.textContent, /New release/);
    } else if (scenario === 'challenge') {
      assert.match(record, /人工验证/);
      assert.equal(context.lastWebsiteTab.pending, true);
      assert.deepEqual(controllerLog, ['navigate', 'ungroup']);
    } else if (scenario === 'deny') assert.deepEqual(controllerLog, ['ungroup']);
    else assert.match(record, /已停止/);
  });
}
