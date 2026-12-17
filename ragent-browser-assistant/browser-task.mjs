import { inspectDispatch, runDispatchBatch } from './dispatch-batch.mjs';

// Runs in Chrome's isolated world. Model references never become selectors or code.
export function observeBrowserPage(expectedUrl, platformOrigin, position, question) {
  if (location.href !== expectedUrl) return null;
  const samePlatform = location.origin === platformOrigin;
  const blocked = /删除|清空|退出|登出|注销|付款|支付|提交|保存|发布|启用|禁用|发送|下载|delete|remove|logout|sign\s*out|checkout|submit|save|publish|download/i;
  const clean = (value, limit = 160) => (value || '').replace(/\s+/g, ' ').trim().slice(0, limit);
  const visible = element => {
    const style = getComputedStyle(element);
    return element.getClientRects().length > 0 && style.visibility === 'visible' &&
      style.pointerEvents !== 'none' && !element.closest('[inert], [aria-hidden="true"], [aria-disabled="true"]');
  };
  const normalize = value => (value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const request = normalize(question);
  const selectors = ['a[href]', 'nav a:not([href])', 'nav button', 'aside button', '[role="menuitem"]', '[role="tab"]', 'main button', 'main [role="button"]', '[role="dialog"] button'];
  if (samePlatform) {
    selectors.push('button[data-sidebar="menu-button"]');
    if (location.pathname === '/datasets') selectors.push('main div.bg-card.cursor-pointer .font-semibold');
  }
  const items = [];
  for (const element of document.querySelectorAll(selectors.join(','))) {
    if (element.matches(':disabled, [aria-haspopup]:not([aria-haspopup="false"]):not([aria-haspopup="dialog"])') || !visible(element)) continue;
    const menu = element.matches('nav a:not([href]), nav button, aside button, [role="menuitem"], [role="tab"]');
    const directText = menu && Array.from(element.childNodes).filter(node => node.nodeType === 3)
      .map(node => node.textContent.trim()).join('');
    const label = clean(element.getAttribute('aria-label') || directText || element.innerText);
    if (/审批出库|确认出库|确认审批|^出库$/.test(label) || element.hasAttribute('data-approve')) continue;
    if (!label || blocked.test(label)) continue;
    let kind;
    let href;
    if (menu && !element.hasAttribute('href') && !element.closest('form') && request.includes(normalize(label))) {
      kind = element.classList.contains('active') || element.getAttribute('aria-current') === 'page' ? 'navigation' : 'menu';
    } else if (element instanceof HTMLAnchorElement && element.hasAttribute('href')) {
      const destination = new URL(element.href);
      if (destination.origin !== location.origin || blocked.test(destination.pathname) ||
          element.hasAttribute('download') || !['', '_self', '_blank'].includes(element.target.toLowerCase())) continue;
      href = destination.href;
      kind = 'link';
    } else if (element.matches('button[data-sidebar="menu-button"]') && !element.form) {
      kind = 'navigation';
    } else if (element.matches('button') && !element.form && /^(上一页|下一页|Previous page|Next page)$/i.test(label)) {
      kind = 'pagination';
    } else if (element.matches('button, [role="button"]') && !element.closest('form') &&
        !element.matches('[type="submit"], [type="reset"]') && normalize(label).length > 1 &&
        request.includes(normalize(label))) {
      kind = 'button';
    } else if (location.pathname === '/datasets' && element.closest('.bg-card.cursor-pointer') && !element.closest('button,a')) {
      kind = 'directory';
    }
    if (!kind) continue;
    const current = kind === 'navigation' && (element.classList.contains('active') || element.dataset.active === 'true' ||
      ['page', 'true'].includes(element.getAttribute('aria-current')));
    items.push({ element, label, kind, href, current, opensNewTab: element.target?.toLowerCase() === '_blank' });
  }

  const relevance = item => {
    const label = normalize(item.label);
    return label.length > 1 && request.includes(label) ? label.length : 0;
  };
  items.sort((first, second) => relevance(second) - relevance(first));
  items.splice(120);

  if (position) {
    const entry = items[position.id - 1];
    if (!entry || entry.label !== position.label || entry.kind !== position.kind || entry.href !== position.href ||
        items.some(item => item.label === entry.label && item.kind === entry.kind &&
          (entry.href ? item.href !== entry.href : item !== entry))) return null;
    if (entry.current) return { alreadyCurrent: true };
    if (entry.opensNewTab) return { openInCurrentTab: entry.href };
    const { element } = entry;
    element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !element.contains(hit) ||
        (entry.kind === 'directory' && hit.closest('button, a, input, [role="button"]'))) return null;
    return { x, y };
  }

  const dialog = Array.from(document.querySelectorAll('dialog[open], [role="dialog"]')).filter(visible).at(-1);
  const content = dialog || Array.from(document.querySelectorAll('main, [role="main"]'))
    .find(element => element.getClientRects().length && !element.querySelector('main, [role="main"]')) || document.body;
  const text = (content?.innerText || '').trim();
  const fields = Array.from(content.querySelectorAll(
    'input:not([type]), input[type="text"], textarea, [contenteditable="true"], select'
  )).filter(element => visible(element) && !element.matches(':disabled, [readonly]') &&
    !element.closest('[role="search"], [role="searchbox"]'));
  const hasForm = fields.length >= 2 || fields.some(element => element.matches('textarea, [contenteditable="true"]'));
  return {
    title: clean(document.title),
    route: location.pathname,
    hasForm,
    busy: content.matches('[aria-busy="true"]') ||
      Array.from(content.querySelectorAll('[aria-busy="true"], [role="progressbar"], .animate-spin'))
        .some(element => element.getClientRects().length && getComputedStyle(element).visibility === 'visible'),
    headings: Array.from(content?.querySelectorAll('h1,h2,[role="heading"]') || [])
      .filter(element => element.getClientRects().length && getComputedStyle(element).visibility === 'visible')
      .slice(0, 6).map(element => clean(element.innerText)).filter(Boolean),
    text: text.slice(0, 10000),
    truncated: text.length > 10000,
    items: items.map(({ label, kind, href, current }, index) => ({ id: index + 1, label, kind, href, current }))
  };
}

export function hasChromeDebugger() {
  const api = chrome.debugger;
  return !!(api?.onDetach?.addListener && api.attach && api.detach && api.sendCommand);
}

export async function runBrowserTask({ tab, platformOrigin, question, signal, plan, progress, confirmBatch, background = false, allowFill = false }) {
  if (!hasChromeDebugger()) {
    throw new Error('当前 Chrome 未提供调试接口。请在 chrome://extensions 开启开发者模式、重新加载 RAgent 浏览器助手，再重新打开侧栏。');
  }
  const origin = new URL(tab.url).origin;
  const target = { tabId: tab.id };
  const stopped = new AbortController();
  const taskDeadline = AbortSignal.timeout(180000);
  const taskSignal = AbortSignal.any([signal, stopped.signal, taskDeadline]);
  let attached = false;
  const detach = source => {
    if (source.tabId !== tab.id) return;
    attached = false;
    stopped.abort(new Error('Chrome 已结束浏览器控制。'));
  };
  chrome.debugger.onDetach.addListener(detach);

  async function currentTab() {
    taskSignal.throwIfAborted();
    const active = background ? await chrome.tabs.get(tab.id)
      : (await chrome.tabs.query({ active: true, windowId: tab.windowId }))[0];
    if (active?.id !== tab.id || (background && active.windowId !== tab.windowId) || !active.url || new URL(active.url).origin !== origin) {
      throw new Error('标签页或站点已变化，浏览器任务已停止。');
    }
    taskSignal.throwIfAborted();
    return active;
  }

  async function inspect(active, position, documentId) {
    taskSignal.throwIfAborted();
    const [frame] = await chrome.scripting.executeScript({
      target: documentId ? { tabId: tab.id, documentIds: [documentId] } : target,
      func: observeBrowserPage,
      args: [active.url, platformOrigin, position, question]
    });
    taskSignal.throwIfAborted();
    return frame;
  }

  const waitForPage = () => new Promise(resolve => setTimeout(resolve, 250));
  const sameContent = (first, second) => first.text === second.text &&
    JSON.stringify(first.headings) === JSON.stringify(second.headings);

  try {
    if ((await currentTab()).url !== tab.url) throw new Error('初始网页已变化，请重新发起任务。');
    await chrome.debugger.attach(target, '1.3');
    attached = true;
    let active = await currentTab();
    let frame = await inspect(active, null);
    const steps = [];
    const currentItems = new Set();
    for (let turn = 0; turn < 8; turn++) {
      for (let attempt = 0; attempt < 32 &&
        (active.status === 'loading' || !frame?.result?.text || frame.result.busy); attempt++) {
        await waitForPage();
        active = await currentTab();
        frame = active.status === 'loading' ? null : await inspect(active, null);
      }
      const page = frame?.result;
      if (!page?.text || page.busy || !frame.documentId) throw new Error('当前网页仍未提供可读取的内容。');
      progress('正在查看网页' + (page.title ? '「' + page.title + '」' : '') + '…');
      const requestedMenu = page.items.filter(item => item.kind === 'menu' && item.label.length > 1 &&
        question.includes('点到' + item.label) && !steps.some(step => step.clicked === item.label));
      if (!requestedMenu.length && confirmBatch && /(?:所有|全部|每一?张|逐[一张条]).{0,12}未出库/.test(question) &&
          /审批出库/.test(question) && !/不要|禁止|暂不|别点|仅查看|只看|不审批|不出库/.test(question) &&
          page.text.includes('审批出库')) {
        const inspectRows = async (action = null) => {
          const live = await currentTab();
          if (live.url !== active.url) throw new Error('单据页已切换。');
          const [result] = await chrome.scripting.executeScript({
            target: { tabId: tab.id, documentIds: [frame.documentId] },
            func: inspectDispatch, args: [active.url, action]
          });
          taskSignal.throwIfAborted();
          return result?.result;
        };
        const snapshot = await inspectRows();
        if (snapshot?.rows.length) return await runDispatchBatch({
          snapshot, inspectRows, confirmBatch, progress, signal: taskSignal, waitForPage
        });
      }
      const { items, ...details } = page;
      const decision = requestedMenu.length === 1 ? { action: 'click', id: requestedMenu[0].id } : await plan({ question, details, steps, items: items.filter(item => !item.current || !currentItems.has(item.label))
        .map(({ id, label, kind, current }) => ({ id, label, kind, current })) }, taskSignal);
      taskSignal.throwIfAborted();
      if (decision?.action === 'fill' && allowFill && !background && page.hasForm) {
        const latest = await currentTab();
        if (latest.url !== active.url || !(await inspect(latest, null, frame.documentId))?.result?.hasForm) {
          throw new Error('表单已变化，请重新发起任务。');
        }
        return { fillPage: { tab: latest, documentId: frame.documentId } };
      }
      if (decision?.action === 'answer' && typeof decision.text === 'string' && decision.text.trim()) {
        const latest = await currentTab();
        const refreshed = await inspect(latest, null);
        if (!refreshed?.result || refreshed.result.busy || latest.url !== active.url ||
            refreshed.documentId !== frame.documentId ||
            JSON.stringify(refreshed.result.headings) !== JSON.stringify(page.headings)) {
          active = latest;
          frame = refreshed;
          continue;
        }
        return decision.text.trim();
      }
      const id = typeof decision?.id === 'string' && /^\d+$/.test(decision.id.trim())
        ? Number(decision.id) : decision?.id;
      const entry = decision?.action === 'click' && items.find(item => item.id === id && (!item.current || !currentItems.has(item.label)));
      if (!entry) {
        throw new Error(items.length
          ? '智能体没有选中本页的有效链接或按钮，未执行点击。'
          : '当前页面没有识别到可打开的链接或按钮。');
      }
      const live = await currentTab();
      if (live.url !== active.url) throw new Error('网页已变化，未执行待处理的点击。');
      const positioned = await inspect(live, entry, frame.documentId);
      if (!positioned?.result) throw new Error('目标已经变化、重复或被遮挡，未点击。');
      if ((await currentTab()).url !== live.url) throw new Error('点击前网页已变化。');
      if (positioned.result.alreadyCurrent) {
        currentItems.add(entry.label);
        steps.push({ alreadyCurrent: entry.label, route: page.route });
        continue;
      }
      progress('正在点击「' + entry.label + '」…');
      taskSignal.throwIfAborted();
      if (positioned.result.openInCurrentTab) {
        const destination = new URL(positioned.result.openInCurrentTab);
        if (destination.origin !== origin || destination.href !== entry.href) throw new Error('页面链接已变化。');
        await chrome.tabs.update(tab.id, { url: destination.href });
      } else {
        const { x, y } = positioned.result;
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
        taskSignal.throwIfAborted();
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      }
      const positionedDocument = frame.documentId;
      let confirmed = false;
      let candidate;
      for (let attempt = 0; attempt < 32; attempt++) {
        await waitForPage();
        active = await currentTab();
        frame = active.status === 'loading' ? null : await inspect(active, null);
        const next = frame?.result;
        if (!next?.text || next.busy) {
          candidate = null;
          continue;
        }
        const activated = entry.kind === 'navigation' && !entry.current &&
          next.items.some(item => item.kind === entry.kind && item.label === entry.label && item.current);
        const headingsChanged = entry.kind === 'navigation' && next.headings?.length &&
          JSON.stringify(next.headings) !== JSON.stringify(page.headings) && next.text !== page.text;
        const changed = active.url !== live.url || frame.documentId !== positionedDocument ||
          (['button', 'menu', 'pagination'].includes(entry.kind) && !sameContent(next, page)) ||
          (activated && !sameContent(next, page)) || headingsChanged;
        if (!changed || sameContent(next, page) || (entry.href && active.url !== entry.href)) {
          candidate = null;
          continue;
        }
        if (candidate?.url === active.url && candidate.documentId === frame.documentId &&
            sameContent(candidate.page, next)) {
          confirmed = true;
          break;
        }
        candidate = { url: active.url, documentId: frame.documentId, page: next };
      }
      if (!confirmed) throw new Error('已点击「' + entry.label + '」，但未读到已加载的目标页正文。');
      steps.push({ clicked: entry.label, route: frame.result.route, headings: frame.result.headings });
      progress('已点击「' + entry.label + '」，已核对页面变化。');
    }
    throw new Error('已到达本轮操作步数上限。');
  } catch (error) {
    if (taskDeadline.aborted && taskSignal.reason === taskDeadline.reason) {
      throw new Error('浏览器任务已达到 3 分钟上限。');
    }
    if (taskSignal.aborted) throw new Error('浏览器任务已停止。');
    throw error;
  } finally {
    chrome.debugger.onDetach.removeListener(detach);
    if (attached) {
      await chrome.debugger.detach(target).catch(() => {});
    }
  }
}
