export function createBrowserAccess(onChange = () => {}) {
  let grant = null;

  return {
    get scope() { return grant; },
    key(tab, recipient) {
      return {
        tabId: tab.id,
        windowId: tab.windowId,
        site: new URL(tab.url).origin,
        recipient: JSON.stringify([recipient.origin, recipient.appId, recipient.workspace])
      };
    },
    allows(scope) {
      return !!grant && grant.tabId === scope.tabId && grant.windowId === scope.windowId &&
        grant.site === scope.site && grant.recipient === scope.recipient &&
        !!grant.background === !!scope.background;
    },
    authorize(scope) {
      grant = scope;
      onChange(grant);
    },
    revoke() {
      grant = null;
      onChange(null);
    }
  };
}
