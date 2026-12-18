// Grants survive closing the panel, but not a browser restart. Never store page text or URLs with paths.
export const accessKey = windowId => 'browserSites:' + windowId;
export const identityKeys = ['selected_app_id', 'selected_app_workspace', 'plugin_workspace',
  'ragent_host', 'ragent_website_session', 'ragent_auth_info'];

export function createBrowserAccess(storage) {
  const key = (tab, recipient) => {
    const site = new URL(tab.url);
    if (!['http:', 'https:'].includes(site.protocol) || !Number.isInteger(tab.windowId) ||
        !recipient.origin || !recipient.appId || !recipient.workspace) throw new Error('无法确认网页或数字员工，已停止。');
    return { tabId: tab.id, windowId: tab.windowId, site: site.origin,
      recipient: JSON.stringify([recipient.origin, recipient.appId, recipient.workspace]) };
  };
  async function read(windowId) {
    const name = accessKey(windowId);
    return (await storage.get(name))[name] || {};
  }
  return {
    key, read,
    async allows(scope) {
      const grant = await read(scope.windowId);
      return grant.recipient === scope.recipient && grant.sites.includes(scope.site);
    },
    async authorize(scope) {
      const old = await read(scope.windowId);
      const sites = old.recipient === scope.recipient ? old.sites : [];
      await storage.set({ [accessKey(scope.windowId)]: {
        recipient: scope.recipient, sites: [...new Set([...sites, scope.site])]
      } });
    },
    revoke: windowId => storage.remove(accessKey(windowId))
  };
}

export function detectRagentAuthCommand(question) {
  const match = /^\/auth(?:\s+(status|sync|detect))?$/i.exec(question.trim());
  return match ? (match[1] || 'status').toLowerCase() : null;
}
