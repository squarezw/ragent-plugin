chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {

  if (!message || !message.type) {
    console.log('[助手] 消息格式错误');
    return undefined;
  }

  // 新增：获取ragent认证信息
  if (message.type === 'getRagentAuth') {
    getRagentAuthFromBackground().then(authData => {
      sendResponse({ ok: true, authData });
    }).catch(error => {
      console.error('[助手] 获取ragent认证信息失败:', error);
      sendResponse({ ok: false, error: error?.message || 'get_ragent_auth_error' });
    });
    return true;
  }

  // 新增：注入认证信息到当前页面
  if (message.type === 'injectAuthHeader' && message.authData) {
    try {
      const success = injectAuthToCurrentPage(message.authData);
      sendResponse({ ok: success, injected: success });
    } catch (error) {
      console.error('[助手] 注入认证信息失败:', error);
      sendResponse({ ok: false, error: error?.message || 'inject_auth_error' });
    }
    return true;
  }

// 新增：手动同步ragent认证信息
if (message.type === 'syncRagentAuth') {
  getRagentAuthFromBackground().then(authData => {
    if (authData) {
      const success = injectAuthToCurrentPage(authData);
      sendResponse({ ok: true, authData, injected: success });
    } else {
      sendResponse({ ok: false, error: 'No ragent auth data found' });
    }
  }).catch(error => {
    console.error('[助手] 同步ragent认证信息失败:', error);
    sendResponse({ ok: false, error: error?.message || 'sync_auth_error' });
  });
  return true;
}

// 新增：获取当前页面的认证头信息
if (message.type === 'getCurrentPageAuthHeader') {
  try {
    // 尝试从localStorage获取认证信息
    const authToken = localStorage.getItem('authToken') ||
                     localStorage.getItem('token') ||
                     localStorage.getItem('access_token') ||
                     localStorage.getItem('authorization');

    if (authToken) {
      const authHeader = authToken.startsWith('Bearer ') ? authToken : `Bearer ${authToken}`;
      sendResponse({
        ok: true,
        authData: {
          authHeader: authHeader,
          authType: 'Bearer',
          authValue: authToken,
          domain: window.location.hostname,
          timestamp: Date.now(),
          url: window.location.href
        }
      });
    } else {
      // 尝试从sessionStorage获取
      const sessionAuthToken = sessionStorage.getItem('authToken') ||
                              sessionStorage.getItem('token') ||
                              sessionStorage.getItem('access_token') ||
                              sessionStorage.getItem('authorization');

      if (sessionAuthToken) {
        const authHeader = sessionAuthToken.startsWith('Bearer ') ? sessionAuthToken : `Bearer ${sessionAuthToken}`;
        sendResponse({
          ok: true,
          authData: {
            authHeader: authHeader,
            authType: 'Bearer',
            authValue: sessionAuthToken,
            domain: window.location.hostname,
            timestamp: Date.now(),
            url: window.location.href
          }
        });
      } else {
        sendResponse({ ok: false, error: 'No auth token found in storage' });
      }
    }
  } catch (error) {
    console.error('[助手] 获取当前页面认证信息失败:', error);
    sendResponse({ ok: false, error: error?.message || 'get_current_auth_error' });
  }
  return true;
}

  return undefined;
});

// 获取ragents.net的认证信息（通过background script）
function getRagentAuthFromBackground() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'getRagentAuth' }, (response) => {
      if (response && response.ok && response.authData) {
        resolve(response.authData);
      } else {
        resolve(null);
      }
    });
  });
}

// 注入认证信息到当前页面
function injectAuthToCurrentPage(authData) {
  if (!authData || !authData.authHeader) {
    console.log('[认证注入] 无效的认证数据');
    return false;
  }

  console.log('[认证注入] 开始注入认证信息到当前页面:', {
    domain: authData.domain,
    authType: authData.authType,
    url: authData.url
  });

  // 方法1：修改fetch请求
  const originalFetch = window.fetch;
  window.fetch = function(...args) {
    const [url, options = {}] = args;

    // 添加Authorization头
    if (!options.headers) {
      options.headers = {};
    }
    options.headers['Authorization'] = authData.authHeader;

    console.log('[认证注入] 修改fetch请求:', url, options);
    return originalFetch.apply(this, [url, options]);
  };

  // 方法2：修改XMLHttpRequest
  const originalXHROpen = XMLHttpRequest.prototype.open;
  const originalXHRSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function(method, url, ...args) {
    this._url = url;
    return originalXHROpen.apply(this, [method, url, ...args]);
  };

  XMLHttpRequest.prototype.send = function(data) {
    if (this._url) {
      this.setRequestHeader('Authorization', authData.authHeader);
      console.log('[认证注入] 修改XHR请求:', this._url);
    }
    return originalXHRSend.apply(this, [data]);
  };

  // 方法3：创建全局认证函数
  window.__ragentAuthHeader = authData.authHeader;
  window.__ragentAuthType = authData.authType;

  console.log('[认证注入] 认证信息注入完成');
  return true;
}
