const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const source = fs.readFileSync(path.join(__dirname, '..', 'page-form-driver.mjs'), 'utf8')
  .replace('export async function', 'async function');

function setup(t) {
  const dom = new JSDOM(
    '<label>项目名称 <input value="旧值"></label><label>优先级 <select><option>普通</option><option>紧急</option></select></label>' +
    '<label>密码 <input type="password" value="private"></label>',
    { url: 'https://example.test/form', runScripts: 'outside-only' }
  );
  t.after(() => dom.window.close());
  const win = dom.window;
  Object.defineProperty(win.HTMLElement.prototype, 'offsetParent', { get() { return this.parentElement; } });
  win.eval(source + ';window.driveForm = runPageFormDriver;');
  return {
    win,
    send(message) {
      return win.driveForm('https://example.test/form', message.type === 'capturePageForm' ? null : message);
    }
  };
}

test('a generic form uses labels and options without sharing existing values or password fields', async t => {
  const { send, win } = setup(t);
  const snapshot = await send({ type: 'capturePageForm' });
  assert.equal(snapshot.ok, true);
  assert.deepEqual(Array.from(snapshot.fields, field => field.label), ['项目名称', '优先级']);
  assert.equal(JSON.stringify(snapshot).includes('旧值'), false);
  assert.equal(JSON.stringify(snapshot).includes('private'), false);

  const input = win.document.querySelector('input');
  let changed = 0;
  input.addEventListener('change', () => changed++);
  const filled = await send({ type: 'applyPageFormActions', token: snapshot.token, actions: [
    { id: '1', kind: 'fill', value: '网页助手' },
    { id: '2', kind: 'select', option: 1 }
  ] });
  assert.equal(filled.ok, true);
  assert.deepEqual(Array.from(filled.filled), ['项目名称', '优先级']);
  assert.equal(input.value, '网页助手');
  assert.equal(changed, 1);
  assert.equal(win.document.querySelector('select').value, '紧急');
});

test('changing the page value after preview rejects a stale form action', async t => {
  const { send, win } = setup(t);
  const snapshot = await send({ type: 'capturePageForm' });
  const input = win.document.querySelector('input');
  input.value = '用户修改';
  const response = await send({ type: 'applyPageFormActions', token: snapshot.token, actions: [
    { id: '1', kind: 'fill', value: '不能覆盖' }
  ] });
  assert.equal(response.ok, false);
  assert.match(response.error, /项目名称.*已经变化/);
  assert.equal(input.value, '用户修改');
});


test('rejects an invalid field in the batch before changing any fields', async t => {
  const { send, win } = setup(t);
  const snapshot = await send({ type: 'capturePageForm' });
  const response = await send({ type: 'applyPageFormActions', token: snapshot.token, actions: [
    { id: '1', kind: 'fill', value: '不能改动' },
    { id: '2', kind: 'select', option: 99 }
  ] });
  assert.equal(response.ok, false);
  assert.equal(win.document.querySelector('input').value, '旧值');
});


test('a textarea scaffold is fillable while authored prose stays marked as existing content', async t => {
  const { send, win } = setup(t);
  const scaffold = win.document.createElement('label');
  scaffold.innerHTML = '<span>Markdown 正文</span><textarea>## Workflow\n\n1. ...\n\n## References\n\n...\n\n## Guardrails\n\n- ...</textarea>';
  const authored = win.document.createElement('label');
  authored.innerHTML = '<span>已有正文</span><textarea>## Workflow\n\n1. Review the source notes.\n\n## References\n\n...</textarea>';
  win.document.body.append(scaffold, authored);
  const snapshot = await send({ type: 'capturePageForm' });
  const template = snapshot.fields.find(field => field.label === 'Markdown 正文');
  const existing = snapshot.fields.find(field => field.label === '已有正文');
  assert.equal(template.scaffold, true);
  assert.equal(template.hasValue, false);
  assert.equal(existing.scaffold, false);
  assert.equal(existing.hasValue, true);
  assert.doesNotMatch(JSON.stringify(snapshot), /Review the source notes/);

  const input = scaffold.querySelector('textarea');
  let scrolled = 0;
  let highlighted = 0;
  input.scrollIntoView = () => scrolled++;
  input.animate = () => highlighted++;
  const draft = '## Workflow\n\n1. 提取会议议题与行动项。';
  const result = await send({ type: 'applyPageFormActions', token: snapshot.token, actions: [
    { id: template.id, kind: 'fill', value: draft }
  ] });
  assert.equal(result.ok, true);
  assert.deepEqual(Array.from(result.filled), ['Markdown 正文']);
  assert.equal(input.value, draft);
  assert.equal(scrolled, 1);
  assert.equal(highlighted, 1);
  assert.match(authored.querySelector('textarea').value, /Review the source notes/);
});

test('review flags a field in red without changing its value or blocking submission', async t => {
  const { win, send } = setup(t);
  const input = win.document.querySelector('input');
  const snapshot = await send({ type: 'capturePageForm' });
  const draft = await send({ token: snapshot.token, actions: [{ id: '1', kind: 'fill', value: '差旅' }] });
  assert.equal(draft.reviewFields[0].value, '差旅');
  assert.equal('value' in draft.reviewFields[1], false);
  const reviewed = await send({ token: snapshot.token, issues: [
    { id: '1', reason: '请确认 <金额>' }, { id: '999', reason: '找不到的字段' }
  ] });
  assert.equal(reviewed.marked.length, 1);
  assert.match(input.style.outline, /solid/);
  assert.equal(input.nextElementSibling.textContent, '审核提示：请确认 <金额>');
  assert.equal(input.nextElementSibling.children.length, 0);
  assert.equal(input.value, '差旅');
  assert.equal(input.validity.valid, true);
  input.dispatchEvent(new win.Event('input'));
  assert.equal(input.style.outline, '');
  assert.equal(input.nextElementSibling, null);
});

test('audit can review an empty draft and skips fields edited during review', async t => {
  const { win, send } = setup(t);
  const input = win.document.querySelector('input');
  input.required = true;
  input.value = '';
  const snapshot = await send({ type: 'capturePageForm' });
  const draft = await send({ token: snapshot.token, actions: [] });
  assert.equal(draft.ok, true);
  assert.equal(draft.reviewFields[0].required, true);
  assert.equal(draft.reviewFields[0].missing, true);
  input.value = '用户已经补齐';
  const reviewed = await send({ token: snapshot.token, issues: [{ id: '1', reason: '缺少值' }] });
  assert.equal(reviewed.marked.length, 0);
  assert.deepEqual(Array.from(reviewed.stale), ['项目名称']);
  assert.equal(input.style.outline, '');
});

test('adjacent label, numeric constraints and delayed rollback', async t => {
  const { win, send } = setup(t);
  win.document.body.innerHTML = '<label>工单</label><select><option>A</option></select><label>数量</label><input type="number" min="1" value="2"><label>设备</label><input readonly>';
  const capture = () => send({ type: 'capturePageForm' });
  const { fields, token } = await capture();
  assert.equal(fields.length, 2);
  assert.equal(fields[1].label, '数量');
  const fill = (token, value) => send({ token, actions: [{ id: '2', kind: 'fill', value }] });
  assert.equal((await fill(token, '0')).ok, false);
  const input = win.document.querySelector('input');
  assert.equal(input.value, '2');
  const next = await capture();
  assert.equal((await fill(next.token, '4')).filled.length, 1);
  const verify = () => send({ token: next.token, verify: { id: '2', value: '4' } });
  assert.ok((await verify()).verified);
  assert.equal(win.document.querySelector('select').value, 'A');
  input.value = '2';
  assert.equal((await verify()).ok, false);
});

test('protected controls expose only labels and reject ordinary drafts and overwrites', async t => {
  const { send, win } = setup(t);
  const input = win.document.querySelector('[type=password]');
  const snapshot = await send({ type: 'capturePageForm' });
  const [{ id, label }] = snapshot.protectedFields;
  assert.equal(label, '密码');
  const blocked = await send({ token: snapshot.token, privateEntry: { id, value: 'example' } });
  assert.equal(blocked.ok, false);
  assert.equal(input.value, 'private');
  input.value = '';
  const draft = await send({ token: snapshot.token, actions: [{ id, kind: 'fill', value: 'example' }] });
  assert.ok(!draft.ok || !draft.filled.length);
  assert.equal(input.value, '');
});

test('local entry verifies once without exporting the value or submitting', async t => {
  const { send, win } = setup(t);
  const input = win.document.querySelector('[type=password]');
  input.value = '';
  const snapshot = await send({ type: 'capturePageForm' });
  const action = { token: snapshot.token, privateEntry: { id: snapshot.protectedFields[0].id, value: 'example' } };
  const response = await send(action);
  assert.equal(JSON.stringify(response), '{"ok":true}');
  assert.equal(input.value, 'example');
  assert.equal((await send(action)).ok, false);
});

test('credential literals are quarantined before routing, with no default on ambiguity', async () => {
  const { privateEntry } = await import('../protected-fields.mjs');
  assert.equal(privateEntry('把 123123 填入 apikey').value, '123123');
  assert.equal(privateEntry('API Key 改成 123123').value, '123123');
  assert.equal(privateEntry('密码 1234 5678').value, '');
  assert.equal(privateEntry('有的，是 API Key'), null);
  assert.equal(privateEntry('把文章改为 123123'), null);
});
