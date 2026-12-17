const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');

const source = fs.readFileSync('sidepanel.js', 'utf8');
const start = source.indexOf('async function callDeepSeek(');
const end = source.indexOf('\nasync function classifyPageContext(', start);
assert.ok(start >= 0 && end > start);

test('plugin chat uses a recorded turn and retains chunks, session and references', async () => {
  const saved = [];
  const requests = [];
  const chunks = [];
  const stream = 'event: delta\ndata: {"v":"Hello "}\n\n'
    + 'event: delta\ndata: {"v":"world"}\n\n'
    + 'event: finish\ndata: {"chat_id":42,"references":[{"id":"ref"}]}\n\n'
    + 'event: close\ndata: {}\n\n';
  const sandbox = {
    TextDecoderStream, crypto: require("node:crypto").webcrypto,
    console, workspaceKey: () => "workspace",
    getRagentAuthInfo: async () => ({mode: 'website', origin: 'https://platform.invalid'}),
    storageGet: async () => ({selected_app_id: 1, current_chat_id: 9}),
    storageSet: async value => saved.push(value),
    requestOptions: (_, options) => options,
    fetch: async (url, options) => {
      requests.push({url, body: options.body && JSON.parse(options.body)});
      const run = {run_id:'r1',session_id:'42',status:'running',answer:'',cursor:0};
      if (url.endsWith('/turns')) return Response.json(run);
      if (url.endsWith('/r1')) return Response.json({...run,status:'completed',answer:'Hello world',result:{references:[{id:'ref'}]}});
      assert.ok(url.endsWith('/r1/events?after=0'));
      return new Response(stream);
    },
  };
  vm.runInNewContext(source.slice(start, end) + '\npanelConversation = { key: browserRecipientKey({ origin: "https://platform.invalid", appId: 1, workspace: "workspace" }), id: "9" };', sandbox);
  const result = await sandbox.callDeepSeek('question', {}, chunk => chunks.push(chunk));
  assert.equal(result.answer, 'Hello world');
  assert.deepEqual(chunks, ['Hello ', 'Hello world']);
  assert.equal(result.finishData.references[0].id, 'ref');
  assert.equal(vm.runInNewContext('panelConversation.id', sandbox), '42');
  assert.equal(requests.length, 3);
  assert.ok(requests[0].body.client_request_id);
  assert.equal(requests[0].url, 'https://platform.invalid/api/chat/turns');
  assert.equal(requests[0].body.chat_id, '9');
  assert.equal(requests[0].body.app_id, 1);
});

test('HTTP chat failures remain errors rather than starting another request', async () => {
  let requests = 0;
  const sandbox = {
    TextDecoderStream, crypto: require("node:crypto").webcrypto,
    console, workspaceKey: () => "workspace",
    getRagentAuthInfo: async () => ({mode: 'website', origin: 'https://platform.invalid'}),
    storageGet: async () => ({selected_app_id: 1}),
    requestOptions: (_, options) => options,
    fetch: async () => { requests++; return new Response('Unavailable', {status: 503}); },
  };
  vm.runInNewContext(source.slice(start, end), sandbox);
  await assert.rejects(sandbox.callDeepSeek('question', {}), /503 Unavailable/);
  assert.equal(requests, 1);
});

test('browser planning and verified result reuse the same recorded session across two user requests', async () => {
  const requests = [];
  let chatId;
  const sandbox = {
    crypto: require("node:crypto").webcrypto,
    workspaceKey: () => "workspace",
    getRagentAuthInfo: async () => ({ mode: 'website', origin: 'https://platform.invalid' }),
    storageGet: async () => ({ selected_app_id: 16, current_chat_id: chatId }),
    storageSet: async value => { chatId = value.current_chat_id; },
    requestOptions: (_, options) => options,
    fetch: async (_, options) => {
      const request = JSON.parse(options.body);
      requests.push(request);
      return Response.json({
        run_id: String(requests.length), session_id: '3668', status: 'completed',
        browser_step: request.browser_step, answer: request.browser_result || '{}'
      });
    },
  };
  vm.runInNewContext(source.slice(start, end), sandbox);
  for (const question of ['打开企查查，搜索字节跳动', '搜索北京抖音信息服务有限公司']) {
    await sandbox.callDeepSeek('route JSON', null, null, { browserStep: true, browserQuestion: question });
    await sandbox.callDeepSeek('find search box JSON', null, null, { browserStep: true });
    await sandbox.callDeepSeek(question, null, null, { browserResult: '已核验的搜索结果' });
  }
  assert.deepEqual(requests.map(request => request.chat_id), [undefined, '3668', '3668', '3668', '3668', '3668']);
  assert.deepEqual(requests.filter(request => !request.browser_step).map(request => request.question),
    ['打开企查查，搜索字节跳动', '搜索北京抖音信息服务有限公司']);
});

test('opening a requested business form hands the same attachment to the background form flow', async () => {
  const start = source.indexOf('async function openRequestedWebsite(');
  const end = source.indexOf('async function handleSubmit(', start);
  const url = 'https://forms.example.com/expenses/new';
  const formTab = { id: 7, windowId: 4, url };
  const attachment = { name: 'receipt.pdf', type: 'pdf', data: 'fixture' };
  const calls = [];
  const actions = [];
  const status = { textContent: '', after: () => actions.push('open-button') };
  let loaded = formTab;
  const sandbox = {
    URL,
    getActiveTab: async () => ({ id: 2, windowId: 4 }),
    chrome: { tabs: { create: async options => {
      assert.equal(options.active, false);
      assert.equal(options.windowId, 4);
      return formTab;
    } } },
    document: { createElement: () => ({}) },
    waitForWebsite: async () => loaded,
    handlePageFormRequest: async (...args) => {
      assert.deepEqual(actions, ['open-button']);
      assert.equal(args[2].notice, status);
      calls.push(args);
      return '已填写：金额。';
    }
  };
  vm.runInNewContext(source.slice(start, end), sandbox);
  const formTask = {
    question: '帮我报销', attachment, recipient: { appId: 16 },
    message: { querySelector: () => ({ appendChild: () => actions.push('open-button') }) }
  };
  const result = await sandbox.openRequestedWebsite({ url, fillAfterOpen: true }, status, null, formTask);
  assert.equal(result, '已打开表单。已填写：金额。');
  assert.equal(calls[0][0], formTask.question);
  assert.equal(calls[0][1], attachment);
  assert.equal(calls[0][2].tab, formTab);
  assert.equal(calls[0][2].background, true);
  loaded = { ...formTab, url: 'https://forms.example.com/login' };
  assert.match(await sandbox.openRequestedWebsite({ url, fillAfterOpen: true }, status, null, formTask),
    /尚未填写/);
  assert.equal(calls.length, 1);
  assert.equal(actions.length, 2);
});
