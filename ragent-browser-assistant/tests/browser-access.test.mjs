import assert from 'node:assert/strict';
import test from 'node:test';
import { createBrowserAccess } from '../browser-access.mjs';

const tab = { id: 3, windowId: 2, url: 'https://app.example/workbench' };
const recipient = { origin: 'https://agent.example', appId: 7, workspace: 'account/workspace' };

test('a browser grant covers the same tab, origin and recipient across page changes', () => {
  const access = createBrowserAccess();
  const initial = access.key(tab, recipient);
  assert.equal(access.allows(initial), false);
  access.authorize(initial);
  assert.equal(access.allows(access.key({ ...tab, url: 'https://app.example/forms/new' }, recipient)), true);
  for (const changed of [
    access.key({ ...tab, id: 4 }, recipient),
    access.key({ ...tab, windowId: 5 }, recipient),
    access.key({ ...tab, url: 'https://another.example/workbench' }, recipient),
    access.key(tab, { ...recipient, appId: 8 }),
    access.key(tab, { ...recipient, workspace: 'other/account' }),
    access.key(tab, { ...recipient, origin: 'https://another-agent.example' })
  ]) assert.equal(access.allows(changed), false);
});

test('revocation and a new side panel do not inherit the previous grant', () => {
  const notifications = [];
  const access = createBrowserAccess(value => notifications.push(value));
  const scope = access.key(tab, recipient);
  access.authorize(scope);
  assert.equal(createBrowserAccess().allows(scope), false);
  access.revoke();
  assert.equal(access.allows(scope), false);
  assert.deepEqual(notifications, [scope, null]);
});
