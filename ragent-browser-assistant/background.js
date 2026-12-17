'use strict';

chrome.runtime.onInstalled.addListener(async () => {
  try {
    await chrome.sidePanel.setOptions({ enabled: true, path: 'sidepanel.html' });
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (error) {
    console.warn('[助手] 配置侧栏失败:', error);
  }
});

// 移除自动监听功能，只使用手动配置的认证信息

// 监听来自content script的消息
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'getAuthHeader') {
    const tabId = sender.tab?.id;
    if (tabId) {
      chrome.storage.local.get([`auth_${tabId}`], (result) => {
        const authData = result[`auth_${tabId}`];
        sendResponse({
          ok: true,
          authData: authData || null
        });
      });
      return true; // 保持消息通道开放
    }
  }

  // Platform authentication belongs to the extension context. Never send a
  // platform bearer token (or website session) into arbitrary content scripts.
  if (message.type === 'getRagentAuth' || message.type === 'injectAuthToPage') {
    sendResponse({ ok: false, error: 'Platform credentials cannot be injected into webpages' });
    return false;
  }

  if (message.type === 'clearAuthData') {
    const tabId = sender.tab?.id;
    if (tabId) {
      chrome.storage.local.remove([`auth_${tabId}`], () => {
        sendResponse({ ok: true });
      });
      return true;
    }
  }

  // 新增：清除ragent认证信息
  if (message.type === 'clearRagentAuth') {
    chrome.storage.sync.remove(['ragent_auth_info'], () => {
      sendResponse({ ok: true });
    });
    return true;
  }
});
