import { waitForWebsite } from './website-open.mjs';

// A single injected function keeps observation and element revalidation in the same world.
export function inspectSearchPage(expectedUrl, mode, target, query) {
  if (location.href !== expectedUrl) return null;
  const visible = element => element.getClientRects().length > 0 && !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
    getComputedStyle(element).visibility === 'visible';
  const clean = value => (value || '').trim().replace(/\s+/g, ' ').slice(0, 140);
  if (mode === 'results') {
    const content = document.querySelector('main, [role="main"]') || document.body;
    const body = (content?.innerText || '').slice(0, 18000);
    const countPattern = /(?:为您)?找到\s*([\d,，]+)\s*(?:条|项|个)\s*(?:相关)?结果|共\s*([\d,，]+)\s*(?:条|项|个)\s*(?:相关)?结果|([\d,]+)\s+(?:search\s+)?results\b/i;
    const count = body.match(countPattern);
    const resultCount = count ? Number((count[1] || count[2] || count[3]).replace(/[,，]/g, '')) : null;
    const headings = Array.from(content?.querySelectorAll('h2, h3, [role="heading"]') || []);
    const sources = [];
    const titles = [];
    for (const heading of headings) {
      if (!visible(heading) || heading.closest('nav, footer, [role="listbox"], [role="navigation"]')) continue;
      const link = heading.closest('a[href]') || heading.querySelector('a[href]');
      const title = clean(heading.innerText);
      if (!link || !title || !/^https?:$/.test(link.protocol) || link.username || link.password ||
          sources.some(source => source.url === link.href)) continue;
      // Stop before a common ancestor would mix different results into one snippet.
      let snippet = '';
      let node = heading.parentElement;
      for (let depth = 0; node && depth < 7; depth++, node = node.parentElement) {
        if (node === document.body || node.querySelectorAll('h2, h3, [role="heading"]').length > 1) break;
        const text = (node.innerText || '').replace(heading.innerText, '').replace(/\s+/g, ' ').trim();
        if (text.length > 1600) break;
        if (text.length > snippet.length) snippet = text.slice(0, 520);
        if (node === content || node.matches('article, li, [role="article"]')) break;
      }
      titles.push(title);
      sources.push({ title, url: link.href, snippet });
      if (sources.length === 12) break;
    }
    if (!titles.length && resultCount > 0) {
      const marker = Array.from(content.querySelectorAll('p, span, div')).find(element =>
        visible(element) && countPattern.test(element.innerText || '') &&
        !Array.from(element.children).some(child => countPattern.test(child.innerText || '')));
      for (const link of content.querySelectorAll('a[href]')) {
        if (!visible(link) || link.closest('nav, header, footer, [role="navigation"]') ||
            !/^https?:$/.test(link.protocol) || link.username || link.password || link.origin !== location.origin ||
            link.pathname === location.pathname ||
            (marker && !(marker.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING))) continue;
        const title = clean(link.innerText);
        if (title.length >= 4 && !titles.includes(title)) {
          titles.push(title);
          const card = link.closest('article, li, [role="article"]');
          const snippet = (card?.innerText || '').replace(link.innerText, '').replace(/\s+/g, ' ').trim().slice(0, 520);
          sources.push({ title, url: link.href, snippet });
        }
        if (titles.length === 12) break;
      }
    }
    const normalize = value => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
    const expectedQuery = normalize(query || '');
    const queryInControl = !!expectedQuery && Array.from(document.querySelectorAll(
      'input[type="search"], input[type="text"], input:not([type]), textarea'
    )).some(element => visible(element) && normalize(element.value) === expectedQuery);
    const challenge = location.pathname.startsWith('/sorry/') || !!document.querySelector('form#captcha-form') ||
      /unusual traffic from your computer network|检测到您的计算机网络中存在异常流量/i.test(body);
    return { challenge, sources, title: clean(document.title), titles: titles.slice(0, 4), contextTitles: titles.slice(0, 12), resultCount, queryInControl };
  }

  function usableForm(element) {
    const form = element.form;
    return !form || (form.method === 'get' && (!form.target || form.target === '_self') &&
      new URL(form.action).origin === location.origin);
  }
  function usable(element) {
    return element.isConnected && visible(element) &&
      !element.matches(':disabled, [readonly], [aria-disabled="true"]') && usableForm(element);
  }

  if (mode === 'observe') {
    const fields = [];
    const buttons = [];
    for (const element of document.querySelectorAll('input[type="search"], input[type="text"], input:not([type]), textarea')) {
      if (!usable(element) || /(password|one-time-code|cc-|otp)/i.test(element.autocomplete || '')) continue;
      const label = clean(element.getAttribute('aria-label') || Array.from(element.labels || [], tag => tag.textContent).join(' ') ||
        element.placeholder || element.title);
      if (!(label || element.name || element.id)) continue;
      fields.push({ element, id: fields.length + 1, label, name: element.name, type: element.type });
      if (fields.length === 30) break;
    }
    function closeTo(field, button) {
      if (field.form !== button.form) return false;
      if (button.form) return true;
      let parent = field.parentElement;
      for (let depth = 0; parent && parent !== document.body && depth < 5; depth++) {
        if (parent.contains(button)) return true;
        parent = parent.parentElement;
      }
      return false;
    }
    for (const element of document.querySelectorAll('button, input[type="submit"], [role="button"]')) {
      if (!usable(element)) continue;
      const label = clean(element.getAttribute('aria-label') || element.innerText || element.value);
      if (!label || /删除|登出|退出|注销|付款|支付|发送|购买|delete|logout|sign\s*out|pay\b|send\b|buy\b/i.test(label)) continue;
      const nearby = fields.filter(field => closeTo(field.element, element)).map(field => field.id);
      if (!nearby.length) continue;
      buttons.push({ element, id: buttons.length + 1, label, fields: nearby });
      if (buttons.length === 40) break;
    }
    globalThis.__mouqiSearchObservation = { fields, buttons };
    // Only derive a simple GET search from the actual page. Never forward hidden fields.
    const routes = fields.filter(({ element }) => {
      const form = element.form;
      if (!form || !form.matches('[role="search"]') || element.name !== 'q') return false;
      const action = new URL(form.action);
      return action.pathname === '/search' && !action.username && !action.password &&
        !action.search && !action.hash && !form.querySelector('input[type="password"], input[type="file"]');
    });
    return {
      ...(routes.length === 1 ? { simpleSearch: true } : {}),
      fields: fields.map(({ element, ...field }) => field),
      buttons: buttons.map(({ element, ...button }) => button)
    };
  }

  const snapshot = globalThis.__mouqiSearchObservation;
  const field = snapshot?.fields[target.field - 1];
  const button = snapshot?.buttons[target.button - 1];
  if (!field || !usable(field.element) || (mode === 'submit' && (
    !button || !button.fields.includes(field.id) || !usable(button.element) ||
    button.element.form !== field.element.form
  ))) return null;
  const element = mode === 'submit' && button ? button.element : field.element;
  if (mode === 'prepare') {
    // Focusing the field can hide the original submit button.
    if (document.activeElement !== element) {
      if (!centerPoint(element)) return false;
      element.focus({ preventScroll: true });
    }
    if (document.activeElement !== element) return false;
    element.select();
    return document.activeElement === element;
  }
  if (mode === 'value') return element.value === query;
  if (mode === 'check') return document.activeElement === element && element.value === query;
  if (mode === 'enter') {
    if (document.activeElement !== element || element.value !== query || !element.form) return false;
    return element instanceof HTMLInputElement ||
      (element instanceof HTMLTextAreaElement && element.form.matches('[role="search"]') &&
        element.matches('[role="combobox"], [role="searchbox"]'));
  }

  element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  function centerPoint(node) {
    const rect = node.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    return document.elementFromPoint(x, y) === node ? { x, y } : null;
  }
  const point = centerPoint(element);
  if (!point) return null;
  element.animate?.([
    { outline: '3px solid #2563eb', outlineOffset: '4px' },
    { outline: '3px solid transparent', outlineOffset: '8px' }
  ], { duration: 650, easing: 'ease-out' });
  return point;
}

function matchesSearchQuery(url, query) {
  const resultUrl = new URL(url);
  const normalize = value => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const expected = normalize(query);
  return [...resultUrl.searchParams.values(), ...resultUrl.pathname.split('/')]
    .some(value => {
      try { return normalize(decodeURIComponent(value)) === expected; }
      catch { return false; }
    });
}

export async function runWebsiteSearch({ tab, query, signal, choose, progress, resume = false }) {
  const origin = new URL(tab.url).origin;
  const target = { tabId: tab.id };
  const detached = new AbortController();
  const debuggerApi = chrome.debugger;
  if (!debuggerApi) throw new Error('Chrome 调试权限不可用，本次未执行网页搜索。');
  const deadline = AbortSignal.timeout(75000);
  const taskSignal = AbortSignal.any([signal, detached.signal, deadline]);
  let attached = false;

  const resultTabIds = new Set();
  const newTabIds = new Set();
  const openedUrls = new Set();
  const onCreated = opened => {
    if (opened.windowId !== tab.windowId || opened.id == null) return;
    newTabIds.add(opened.id);
    if (opened.openerTabId === tab.id) resultTabIds.add(opened.id);
  };
  const onBrowserEvent = (source, method, details) => {
    if (source.tabId !== tab.id || method !== 'Page.windowOpen' || !details?.userGesture) return;
    try {
      const url = new URL(details.url, tab.url);
      if (url.origin === origin && matchesSearchQuery(url.href, query)) openedUrls.add(url.href);
    } catch {
      // Chrome may report a blank or incomplete popup URL.
    }
  };

  const onDetach = source => {
    if (source.tabId === tab.id) {
      attached = false;
      detached.abort();
    }
  };
  async function requireInitialPage() {
    taskSignal.throwIfAborted();
    const current = await chrome.tabs.get(tab.id);
    if (current.windowId !== tab.windowId || current.url !== tab.url) throw new Error('网页已切换，已停止搜索。');
    taskSignal.throwIfAborted();
  }
  async function inspect(mode, field, documentId) {
    await requireInitialPage();
    const [frame] = await chrome.scripting.executeScript({
      target: documentId ? { ...target, documentIds: [documentId] } : target,
      func: inspectSearchPage,
      args: [tab.url, mode, field, query]
    });
    taskSignal.throwIfAborted();
    return frame;
  }
  async function send(method, parameters) {
    await requireInitialPage();
    return debuggerApi.sendCommand(target, method, parameters);
  }

  debuggerApi.onDetach.addListener(onDetach);
  try {
    await requireInitialPage();
    const verifyChallenge = result => {
      if (result?.challenge) throw new Error('网站需要人工验证。请打开任务网页完成验证，再发送“继续”。');
    };
    if (resume) {
      const existing = (await inspect('results', null))?.result;
      verifyChallenge(existing);
      if (matchesSearchQuery(tab.url, query) && existing && (existing.titles.length || existing.resultCount === 0)) {
        return { url: tab.url, title: existing.title, titles: existing.titles,
          sources: existing.sources || [], contextTitles: existing.contextTitles || existing.titles, resultCount: existing.resultCount ?? null };
      }
    }
    progress('正在查看网站的搜索控件…');
    const snapshot = await inspect('observe', null);
    if (!snapshot?.documentId || !snapshot.result?.fields.length) {
      throw new Error('网页没有展示可操作的搜索框。');
    }
    let direct = false;
    let baseline;
    let retryEnter;
    if (snapshot.result.simpleSearch && !matchesSearchQuery(tab.url, query)) {
      direct = true;
      const destination = new URL('/search', origin);
      destination.searchParams.set('q', query);
      progress('已确认站内搜索地址，正在打开「' + query + '」的结果页…');
      await requireInitialPage();
      await chrome.tabs.update(tab.id, { url: destination.href });
    } else {
      await debuggerApi.attach(target, '1.3');
      attached = true;
      const selection = await choose(snapshot.result, taskSignal);
      const field = snapshot.result.fields.find(item => item.id === selection?.field);
      const button = snapshot.result.buttons.find(item => item.id === selection?.button);
      if (!field || (selection?.button != null && !button?.fields.includes(field.id))) {
        throw new Error('未能确认可用的搜索控件。');
      }
      const selected = { field: field.id, button: button?.id ?? null };
      async function clickPoint(point) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
      }
      const position = await inspect('position', selected, snapshot.documentId);
      if (!position?.result) throw new Error('搜索框已变化或被遮挡。');
      progress('正在网页上输入「' + query + '」…');
      await clickPoint(position.result);
      for (let attempt = 0; ; attempt++) {
        const prepared = await inspect('prepare', selected, snapshot.documentId);
        if (prepared?.result) break;
        if (prepared?.result == null) throw new Error('搜索框已变化或不可用。');
        if (attempt === 2) throw new Error('搜索框被遮挡或无法获得焦点。');
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      await send('Input.insertText', { text: query });
      if (!(await inspect('check', selected, snapshot.documentId))?.result) throw new Error('无法确认搜索词已输入。');
      baseline = (await inspect('results', selected, snapshot.documentId))?.result;
      chrome.tabs.onCreated?.addListener(onCreated);
      if (debuggerApi.onEvent) {
        debuggerApi.onEvent.addListener(onBrowserEvent);
        await send('Page.enable', {});
      }
      async function pressEnter() {
        const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
        await send('Input.dispatchKeyEvent', { ...enter, type: 'keyDown', text: '\r' });
        taskSignal.throwIfAborted();
        const current = await chrome.tabs.get(tab.id).catch(() => null);
        if (current?.url === tab.url) await send('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' });
      }
      progress('正在提交搜索并核对结果页…');
      const submit = button && await inspect('submit', selected, snapshot.documentId);
      if (submit?.result) {
        await clickPoint(submit.result);
      } else if ((await inspect('enter', selected, snapshot.documentId))?.result) {
        await pressEnter();
      } else {
        throw new Error('无法确认搜索按钮或回车提交条件，已暂停搜索。');
      }

      if (submit?.result) retryEnter = async () => {
        if (!(await inspect('value', selected, snapshot.documentId))?.result) return;
        const input = await inspect('position', selected, snapshot.documentId);
        if (!input?.result) return;
        await clickPoint(input.result);
        if ((await inspect('enter', selected, snapshot.documentId))?.result) {
          progress('点击后页面仍停留在输入框，正在尝试回车搜索…');
          await pressEnter();
        }
      };
    }

    let observedNavigation = false;
    for (let attempt = 0; attempt < 72; attempt++) {
      taskSignal.throwIfAborted();
      if (openedUrls.size) {
        const newTabs = await Promise.all([...newTabIds].map(id => chrome.tabs.get(id).catch(() => null)));
        const matches = newTabs.filter(item => item && (openedUrls.has(item.url) || openedUrls.has(item.pendingUrl)));
        if (matches.length === 1) resultTabIds.add(matches[0].id);
      }
      for (const tabId of [tab.id, ...resultTabIds]) {
        const current = await chrome.tabs.get(tabId).catch(() => null);
        if (!current?.url || current.windowId !== tab.windowId) continue;
        if (current.status === 'loading' || current.url !== tab.url) observedNavigation = true;
        if (current.status !== 'complete' || current.url === 'about:blank') continue;
        if (new URL(current.url).origin !== origin) {
          if (tabId === tab.id) throw new Error('网页跳转到了另一个站点，已停止。');
          continue;
        }
        if (/^\/sorry\//.test(new URL(current.url).pathname) || /验证码|安全验证|captcha|verify you are human/i.test(current.title || '')) {
          throw new Error('站点要求人工安全验证，已暂停搜索。请打开任务网页完成验证，再发送“继续”。');
        }
        if (direct && current.url === tab.url) continue;
        const [frame] = await chrome.scripting.executeScript({
          target: { tabId }, func: inspectSearchPage, args: [current.url, 'results', null, query]
        });
        taskSignal.throwIfAborted();
        const result = frame?.result;
        verifyChallenge(result);
        const hasEvidence = result && (result.titles.length || result.resultCount === 0 || (attempt >= 12 && result.resultCount > 0));
        const changed = tabId !== tab.id || current.url !== tab.url || (baseline &&
          (baseline.resultCount !== result?.resultCount || JSON.stringify(baseline.titles) !== JSON.stringify(result?.titles)));
        if (hasEvidence && changed && (matchesSearchQuery(current.url, query) || result.queryInControl)) {
          return { url: current.url, title: result.title, titles: result.titles,
            ...(result.sources ? { sources: result.sources } : {}), contextTitles: result.contextTitles || result.titles, resultCount: result.resultCount ?? null,
            ...(tabId !== tab.id ? { resultTabId: tabId } : {}) };
        }
      }
      if (attempt === 11 && retryEnter && !observedNavigation && !resultTabIds.size) await retryEnter();
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    if (direct && !observedNavigation) throw new Error('搜索地址已打开，但站点仍停留在原页面。');
    throw new Error(observedNavigation
      ? '搜索后页面有变化，但未找到与关键词对应的结果。'
      : '关键词已输入，但未观察到搜索结果页。');
  } catch (error) {
    if (deadline.aborted && taskSignal.reason === deadline.reason) throw new Error('浏览器搜索超时。');
    if (taskSignal.aborted) throw new Error('浏览器搜索已停止。');
    throw error;
  } finally {
    chrome.tabs.onCreated?.removeListener(onCreated);
    debuggerApi.onEvent?.removeListener(onBrowserEvent);
    debuggerApi.onDetach.removeListener(onDetach);
    if (attached) await debuggerApi.detach(target).catch(() => {});
  }
}

export async function createWebsiteSearchTab(url, windowId) {
  const tab = await chrome.tabs.create({ url, active: false, windowId });
  if (!tab.id) throw new Error('Chrome 没有创建网站标签页。');
  const taskGroupId = await chrome.tabs.group({ tabIds: [tab.id] });
  let loaded;
  try {
    loaded = await waitForWebsite(tab.id, new URL(url).origin);
    return loaded && { ...loaded, taskGroupId };
  } finally {
    if (!loaded) await finishWebsiteSearchTab({ ...tab, taskGroupId });
  }
}

export async function finishWebsiteSearchTab(tab, previousTab) {
  if (previousTab?.id != null && previousTab.id !== tab.id && previousTab.windowId === tab.windowId) {
    const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
    if (active?.id === tab.id) {
      const original = await chrome.tabs.get(previousTab.id).catch(() => null);
      if (original?.windowId === tab.windowId) {
        const [stillActive] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
        if (stillActive?.id === tab.id) {
          await chrome.tabs.update(original.id, { active: true }).catch(() => {});
        }
      }
    }
  }
  const taskTab = await chrome.tabs.get(tab.id).catch(() => null);
  if (taskTab && taskTab.groupId === tab.taskGroupId && tab.taskGroupId >= 0) {
    await chrome.tabs.ungroup(tab.id);
  }
}
