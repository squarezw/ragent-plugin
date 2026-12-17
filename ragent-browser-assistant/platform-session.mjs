// Website cookies remain HttpOnly and are never copied into extension storage.
export function platformOrigin(value) {
  const url = new URL(value);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('平台地址必须是 HTTPS 源地址（本地测试可使用 HTTP）。');
  }
  return url.origin;
}

export const WORKSPACE_HEADER = 'X-Workspace-Tenant-ID';

// An account tenant is the default until the user selects a workspace.
export function accountTenantId(auth) {
  const value = auth?.userInfo?.tenant_id;
  return /^[1-9]\d*$/.test(String(value ?? '')) && Number.isSafeInteger(Number(value)) ? String(value) : null;
}

export function workspaceKey(auth) {
  return JSON.stringify([auth.origin, String(auth.userInfo?.id), auth.workspaceId || accountTenantId(auth)]);
}

export async function getWorkspaces(auth, fetcher = fetch) {
  const response = await fetcher(auth.origin + '/api/workspace/context', requestOptions(auth, { cache: 'no-store' }));
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`获取工作空间失败 (${response.status})`);
  const data = await response.json();
  if (!Array.isArray(data.tenants)) throw new Error('工作空间列表格式异常');
  return data.tenants;
}

export function requestOptions(auth, options = {}) {
  if (!auth) throw new Error('请重新连接平台账户。');
  const headers = new Headers(options.headers);
  if (auth.mode === 'website') headers.delete('Authorization');
  else if (auth.authHeader) headers.set('Authorization', auth.authHeader);
  const tenantId = auth.workspaceId || accountTenantId(auth);
  if (tenantId) headers.set(WORKSPACE_HEADER, tenantId);
  else headers.delete(WORKSPACE_HEADER);
  return { ...options, headers, credentials: auth.mode === 'website' ? 'include' : 'omit', redirect: 'error' };
}

export async function websiteAccount(host, fetcher = fetch) {
  const origin = platformOrigin(host);
  const methods = await fetcher(`${origin}/api/auth/methods`, { credentials: 'include', cache: 'no-store', redirect: 'error' });
  if (!methods.ok) throw new Error('无法检查平台登录方式，请稍后重试。');
  const config = await methods.json();
  if (config.oidcEnabled === false) return null;
  if (!(config.oidcEnabled === true || (config.oidcEnabled === undefined && typeof config.signedOut === 'boolean'))) throw new Error('平台返回了无效登录配置。');
  if (config.signedOut) throw new Error('平台已退出，请打开平台重新登录。');
  const response = await fetcher(`${origin}/api/user/me`, { credentials: 'include', cache: 'no-store', redirect: 'error' });
  if (!response.ok) throw new Error('请在平台网页完成登录，再点击“连接已登录账户”。网页保持打开可自动续期；当前对话会保留。');
  const user = await response.json();
  if (user.id == null) throw new Error('平台返回了无效账户。');
  return { mode: 'website', origin, domain: new URL(origin).hostname, userInfo: user, timestamp: Date.now(), authType: 'Website session' };
}
