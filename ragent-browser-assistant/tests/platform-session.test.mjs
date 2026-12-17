import test from 'node:test';
import assert from 'node:assert/strict';
import { platformOrigin, requestOptions, websiteAccount } from '../platform-session.mjs';
const host = 'https://platform.example.invalid';
const reply = value => ({ ok: true, json: async () => value });
test('origin validation rejects credentials, remote HTTP, paths and active schemes', () => {
  for (const value of ['http://example.invalid', 'https://user:pass@example.invalid', host+'/path', host+'?x=1', 'javascript:alert(1)']) assert.throws(() => platformOrigin(value));
  assert.equal(platformOrigin('http://127.0.0.1:3000/'), 'http://127.0.0.1:3000');
});
test('website mode never forwards Authorization and refuses redirects', () => {
  const options=requestOptions({ mode:'website' }, { method:'POST', body:'unchanged', headers:{ Authorization:'Bearer secret' } });
  assert.equal(options.headers.has('Authorization'),false);
  assert.equal(options.credentials,'include');
  assert.equal(options.redirect,'error');
  assert.equal(options.body,'unchanged');
});
test('explicit website logout blocks /me even when an old cookie exists', async () => {
  let calls=0;
  await assert.rejects(websiteAccount(host,async()=>{calls++;return reply({oidcEnabled:true,signedOut:true});}),/已退出/);
  assert.equal(calls,1);
});
test('expired login is visible and never submits credentials or replays a write', async () => {
  const calls=[];
  await assert.rejects(websiteAccount(host,async(url,options)=>{calls.push({url,options});return calls.length===1?reply({oidcEnabled:true}):{ok:false};}),/当前对话会保留/);
  assert.equal(calls.length,2);
  assert.ok(calls.every(x=>!x.options.method && !x.options.body));
});
test('valid account response contains metadata only and legacy mode is explicit', async () => {
  let calls=0;
  const auth=await websiteAccount(host,async()=>++calls===1?reply({oidcEnabled:true}):reply({id:7,username:'fixture'}));
  assert.equal(auth.mode,'website');assert.equal(auth.userInfo.id,7);assert.equal(auth.authHeader,undefined);
  assert.equal(await websiteAccount(host,async()=>reply({oidcEnabled:false})),null);
});
test('requests carry the account tenant as workspace header', () => {
  for (const auth of [{ mode:'website', userInfo:{ id:7, tenant_id:3 } }, { authHeader:'Bearer t', userInfo:{ id:7, tenant_id:'3' } }]) {
    assert.equal(requestOptions(auth).headers.get('X-Workspace-Tenant-ID'),'3');
  }
});
test('missing or invalid tenant never invents a workspace header', () => {
  for (const tenant_id of [null, undefined, 0, -1, '3x', 1.5]) {
    const options=requestOptions({ mode:'website', userInfo:{ id:7, tenant_id } }, { headers:{ 'X-Workspace-Tenant-ID':'9' } });
    assert.equal(options.headers.has('X-Workspace-Tenant-ID'),false);
  }
});

test('workspace selection scopes both list and chat without changing account identity', async () => {
  const { getWorkspaces, workspaceKey } = await import('../platform-session.mjs');
  const auth = { mode: 'website', origin: host, userInfo: { id: 2, tenant_id: 1 } };
  const tenants = await getWorkspaces(auth, async (url, options) => {
    assert.equal(url, host + '/api/workspace/context');
    assert.equal(options.credentials, 'include');
    return reply({ tenants: [{ id: 1 }, { id: 6 }] });
  });
  const selected = { ...auth, workspaceId: String(tenants[1].id) };
  for (const method of ['GET', 'POST']) {
    assert.equal(requestOptions(selected, { method }).headers.get('X-Workspace-Tenant-ID'), '6');
  }
  assert.notEqual(workspaceKey(auth), workspaceKey(selected));
  await assert.rejects(getWorkspaces(auth, async () => ({ status: 403 })), /403/);
});

test('unified platform reports signedOut without a mode flag', async () => {
  const account = await websiteAccount(host, async url =>
    reply(url.endsWith('/methods') ? { signedOut: false } : { id: 7 }));
  assert.equal(account.userInfo.id, 7);
  await assert.rejects(websiteAccount(host, async () => reply({ signedOut: true })), /已退出/);
  await assert.rejects(websiteAccount(host, async () => reply({})), /无效登录配置/);
});
