import assert from 'node:assert/strict';
import test from 'node:test';
import { createBrowserAccess, detectRagentAuthCommand } from '../browser-access.mjs';

const tab = { id: 3, windowId: 2, url: 'https://app.example/workbench' };
const recipient = { origin: 'https://agent.example', appId: 7, workspace: 'account/workspace' };
function memory() {
  const values = {};
  return { async get(k) { return { [k]: values[k] }; },
    async set(data) { Object.assign(values, data); }, async remove(k) { delete values[k]; } };
}

test('grants follow a site across tabs and panel reloads, never another window or employee', async () => {
  const storage = memory();
  const access = createBrowserAccess(storage);
  const initial = access.key(tab, recipient);
  assert.equal(await access.allows(initial), false);
  await access.authorize(initial);
  const fresh = createBrowserAccess(storage);
  assert.ok(await fresh.allows({ ...initial, tabId: 5, background: true }));
  for (const changed of [
    access.key({ ...tab, windowId: 5 }, recipient),
    access.key({ ...tab, url: 'https://another.example/workbench' }, recipient),
    access.key({ ...tab, url: 'https://app.example:444/' }, recipient),
    access.key(tab, { ...recipient, appId: 8 }),
    access.key(tab, { ...recipient, workspace: 'other/account' }),
    access.key(tab, { ...recipient, origin: 'https://another-agent.example' })
  ]) assert.equal(await fresh.allows(changed), false);
});

test('A to B to A retains both grants, revoke and browser restart clear access', async () => {
  const access = createBrowserAccess(memory());
  const a = access.key(tab, recipient);
  const b = access.key({ ...tab, url: 'https://other.example/?token=secret' }, recipient);
  await access.authorize(a);
  await access.authorize(b);
  assert.ok(await access.allows(a));
  assert.ok(await access.allows(b));
  assert.doesNotMatch(JSON.stringify(await access.read(2)), /secret|workbench/);
  assert.equal(await createBrowserAccess(memory()).allows(a), false);
  await access.revoke(2);
  assert.equal(await access.allows(a), false);
  assert.equal(await access.allows(b), false);
});

test('only explicit maintenance commands bypass the employee', () => {
  assert.equal(detectRagentAuthCommand('打开 https://api.ragents.net/docs 网站，查看聊天接口要求'), null);
  assert.equal(detectRagentAuthCommand('查看认证状态的接口如何使用'), null);
  assert.equal(detectRagentAuthCommand('/auth'), 'status');
  assert.equal(detectRagentAuthCommand('/auth sync'), 'sync');
  assert.equal(detectRagentAuthCommand('/auth detect'), 'detect');
});
