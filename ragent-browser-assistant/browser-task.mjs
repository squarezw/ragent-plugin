import { filterSection } from './section-search.mjs';
import { runPageFormDriver } from './page-form-driver.mjs';
import { resolveFieldChoice, validateEdits } from './form-draft.mjs';
import { createTaskRuntime, readBrowserRegion } from './browser-runtime.mjs';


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
  const dialog = Array.from(document.querySelectorAll('dialog[open], [role="dialog"]')).filter(visible).at(-1);
  const content = dialog || Array.from(document.querySelectorAll('main, [role="main"]'))
    .find(element => element.getClientRects().length && !element.querySelector('main, [role="main"]')) || document.body;
  const text = (content?.innerText || '').trim();
  // Some SPAs render the navigation shell before wiring up its handlers.
  const placeholder = text.length < 100 && !content.querySelector('h1,h2,table,input,select,textarea') &&
    /^(?:正在.{0,20}(?:加载|获取|读取|初始化)|加载中|请稍候|loading\b|initializing\b)/i.test(text.replace(/^[^\p{L}\p{N}]+/u, ''));
  const busy = placeholder || content.matches('[aria-busy="true"]') ||
      Array.from(content.querySelectorAll('[aria-busy="true"], [role="progressbar"], .animate-spin'))
        .some(element => element.getClientRects().length && getComputedStyle(element).visibility === 'visible');
  if (position && busy) return null;
  let activeMenu = '';
  const items = [];
  for (const element of document.querySelectorAll(selectors.join(','))) {
    if (element.matches(':disabled, [aria-haspopup]:not([aria-haspopup="false"]):not([aria-haspopup="dialog"])') || !visible(element)) continue;
    const menu = element.matches('nav a:not([href]), nav button, aside button, [role="menuitem"], [role="tab"]');
    const directText = menu && Array.from(element.childNodes).filter(node => node.nodeType === 3)
      .map(node => node.textContent.trim()).join('');
    const label = clean(element.getAttribute('aria-label') || directText || element.innerText);
    if (/审批出库|确认出库|确认审批|^出库$|^确认$|^确定$|^同意$|^批准$|^approve$|^confirm$/i.test(label) || element.hasAttribute('data-approve')) continue;
    if (!label || blocked.test(label)) continue;
    const selected = element.matches('.active, .on, [aria-selected="true"], [data-state="active"], [aria-current="page"], [aria-current="true"]') ||
      element.dataset.active === 'true';
    if (menu && selected) activeMenu = label;
    let kind;
    let href;
    if (menu && !element.hasAttribute('href') && !element.closest('form') && request.includes(normalize(label))) {
      kind = 'menu';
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
    const current = (kind === 'navigation' || kind === 'menu') && selected;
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
    // For same-document anchors, activate the validated element before layout can shift.
    if (entry.kind === 'menu' && element.matches('nav a:not([href])')) {
      element.click();
      return { menuActivated: true };
    }
    return { x, y };
  }

  const fields = Array.from(content.querySelectorAll(
    'input:not([type]), input[type="text"], input[type="number"], input[type="date"], textarea, [contenteditable="true"], select'
  )).filter(element => visible(element) && !element.matches(':disabled, [readonly]') &&
    !element.closest('[role="search"], [role="searchbox"]'));
  const hasForm = fields.length > 0;
  return {
    title: clean(document.title),
    route: location.pathname,
    hasForm,
    busy,
    activeMenu,
    headings: Array.from(content?.querySelectorAll('h1,h2,[role="heading"]') || [])
      .filter(element => element.getClientRects().length && getComputedStyle(element).visibility === 'visible')
      .slice(0, 6).map(element => clean(element.innerText)).filter(Boolean),
    tableState: Array.from(content.querySelectorAll('table, [role="grid"], [role="table"]'))
      .filter(visible).slice(0, 4).map(table => {
        const rows = table.querySelectorAll('tr, [role="row"]');
        return [rows.length, clean(rows[0]?.innerText), clean(rows[1]?.innerText)];
      }),
    text: text.slice(0, 10000),
    truncated: text.length > 10000,
    items: items.map(({ label, kind, href, current }, index) => ({ id: index + 1, label, kind, href, current }))
  };
}

export function hasChromeDebugger() {
  const api = chrome.debugger;
  return !!(api?.onDetach?.addListener && api.attach && api.detach && api.sendCommand);
}

export async function runBrowserTask({ tab, platformOrigin, question, signal, plan, progress, search = null, editIntent = null, background = false, allowFill = false }) {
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
    let frame;
    try {
      frame = await inspect(active, null);
    } catch (error) {
      // Only retry an extension-created initial GET, never a user tab or a write.
      if (!background || !/Frame with ID 0 is showing error page/i.test(error.message) ||
          (await currentTab()).url !== tab.url) throw error;
      progress('网站暂时没有响应，正在重新打开任务网址。', 'warning');
      await chrome.tabs.update(tab.id, { url: tab.url });
      for (let attempt = 0; attempt < 40 && !frame; attempt++) {
        await waitForPage();
        active = await currentTab();
        if (active.status !== 'complete') continue;
        try {
          frame = await inspect(active, null);
        } catch (retry) {
          if (!/Frame with ID 0 is showing error page/i.test(retry.message)) throw retry;
          if (attempt >= 4) throw new Error('重新打开后网站仍返回错误页，未执行网页操作。');
        }
      }
    }
    const runtime = createTaskRuntime({ goal: question, signal: taskSignal, publish: progress });
    const steps = runtime.receipts;
    const currentItems = new Set();
    const queue = editIntent?.edits ? validateEdits(question, editIntent.edits) : [];
    if (!queue) throw new Error('填写计划与原始指令不一致。');
    const completed = [];
    const destination = search?.section || editIntent?.section;
    for (let turn = 0; turn < 24; turn++) {
      for (let attempt = 0; attempt < 80 &&
        (active.status === 'loading' || !frame?.result?.text || frame.result.busy); attempt++) {
        if (attempt === 0) progress('网页正在加载，等待正文就绪后再操作。');
        await waitForPage();
        active = await currentTab();
        frame = active.status === 'loading' ? null : await inspect(active, null);
      }
      const edit = queue[0];
      const page = frame?.result;
      if (!page?.text || page.busy || !frame.documentId) throw new Error('当前网页仍未提供可读取的内容。');
      if (!steps.length) progress(page.title ? '已打开「' + page.title + '」。' : '已读取当前网页。', 'evidence');
      const atDestination = !destination ||
        page.items.some(item => item.current && item.label === destination) || page.headings?.some(h => h === destination || h.startsWith(destination + ' '));
      const filter = search && atDestination ? async () => {
        const run = async check => {
          const live = await currentTab();
          if (live.url !== active.url) throw new Error('搜索页面已切换。');
          const [reply] = await chrome.scripting.executeScript({
            target: { tabId: tab.id, documentIds: [frame.documentId] },
            func: filterSection, args: [live.url, destination, search.query, check]
          });
          taskSignal.throwIfAborted();
          if (reply?.result?.count !== 1) throw new Error('在「' + destination + '」没有找到唯一可用的搜索框。');
          return reply.result;
        };
        progress('已进入「' + destination + '」，正在搜索「' + search.query + '」。', 'plan');
        const before = await run(false);
        let result;
        for (let i = 0; i < 12; i++) {
          await waitForPage();
          result = await run(true);
          if (result.retained && result.matches && result.rows === result.matches && i > 0) break;
        }
        if (!result.retained) throw new Error('搜索框没有保留输入的关键词。');
        const verified = result.matches && result.matches === result.rows;
        return '已在「' + destination + '」搜索框输入「' + search.query + '」。' +
          (verified ? '当前可见 ' + result.matches + ' 条匹配记录（筛选前 ' + before.rows + ' 条）。' : '已核对输入值，尚未确认筛选结果。');
      } : null;
      let fieldTool;
      if (!search && atDestination && page.hasForm && edit) {
        const apply = async payload => {
          const live = await currentTab();
          if (live.url !== active.url) throw new Error('表单页面已切换。');
          const [reply] = await chrome.scripting.executeScript({
            target: { tabId: tab.id, documentIds: [frame.documentId] },
            func: runPageFormDriver, args: [live.url, payload]
          });
          taskSignal.throwIfAborted();
          if (!reply?.result?.ok || reply.result.error) throw new Error(reply?.result?.error || '无法核对表单。');
          return reply.result;
        };
        const { fields, token } = await apply(null);
        const assignment = edit;
        if (assignment && fields.length) {
          fieldTool = {
            assignment,
            fields: fields.map(({ id, label, caption, type, kind, options }) => ({ id, label, caption, type: type || kind, options: options?.map(o => o.label) })),
            async execute(choice) {
              let reviewedId;
              if (assignment.indirect || !fields.some(f => f.label === assignment.label || f.caption === assignment.label)) {
                progress('正在结合页面上下文复核目标控件。');
                const review = await runtime.decide(plan, {
                  allowFill: true, items: [], details: { hasForm: true, review: true, headings: page.headings,
                    currentEdit: { value: assignment.value }, fields: [...this.fields].reverse() }
                });
                if (review.action === 'fill') reviewedId = review.id;
              }
              const action = resolveFieldChoice(fields, assignment, choice, reviewedId);
              const selected = fields.find(f => f.id === action.id);
              const label = selected.caption && assignment.label.includes(selected.caption) ? selected.caption : selected.label;
              progress('数字员工已选择「' + label + '」，正在填写。', 'plan');
              const response = await apply({ token, actions: [action] });
              if (response.filled.length !== 1) throw new Error('网页没有确认输入，已停止。');
              await waitForPage();
              const checked = await apply({ token, verify: { id: action.id, value: assignment.value } });
              if (!checked.verified) throw new Error('无法核对修改结果。');
              progress('已重新读取「' + label + '」并核对内容。', 'evidence');
              return '已将「' + label + '」改为 ' + assignment.value + '，并已回读确认。未提交表单。';
            }
          };
        }
      }
      const { items, tableState, ...details } = page;
      const canFill = !!fieldTool || (allowFill && !background);
      if (fieldTool) {
        details.fields = fieldTool.fields;
        details.currentEdit = fieldTool.assignment;
        progress('已识别 ' + fieldTool.fields.length + ' 个可编辑控件，正在请数字员工选择目标。');
      }
      if (filter) details.filter = { section: destination, query: search.query };
      const available = items.filter(item => !item.current && !currentItems.has(item.label))
        .map(({ id, label, kind, current }) => ({ id, label, kind, current }));
      const decision = await runtime.decide(plan, { details, allowFill: canFill, items: fieldTool || filter ? [] : available });
      if (decision.action === 'filter' && filter) {
        const result = await filter();
        runtime.record({ action: 'filter', result }, result);
        return result;
      }
      taskSignal.throwIfAborted();
      if (['read', 'scroll', 'wait'].includes(decision.action)) {
        const live = await currentTab();
        if (live.url !== active.url) throw new Error('网页已切换，请重新观察。');
        const action = decision.action;
        if (action === 'wait') {
          progress('等待页面更新…');
          await new Promise(resolve => setTimeout(resolve, 800));
        } else {
          const offset = Number.isSafeInteger(decision.offset) && decision.offset >= 0 ? decision.offset : 0;
          const direction = decision.direction === 'up' ? 'up' : 'down';
          const [read] = await chrome.scripting.executeScript({
            target: { tabId: tab.id, documentIds: [frame.documentId] },
            func: readBrowserRegion, args: [active.url, { action, offset, direction }]
          });
          taskSignal.throwIfAborted();
          if (!read?.result) throw new Error('页面已变化，未获取指定内容。');
          const evidence = read.result;
          runtime.record({ action, ...evidence }, action === 'read'
            ? (evidence.text ? '已读取' + (offset ? '后续' : '页面') + '正文' +
              (page.headings?.length ? '，包括「' + page.headings.slice(0, 2).join('」「') + '」' : '') + '。' : '没有更多正文。')
            : evidence.moved ? '已滚动网页，正在重新读取。' : '页面未继续滚动。');
          if (action === 'scroll') await waitForPage();
        }
        active = await currentTab();
        frame = await inspect(active, null);
        if (action === 'wait') runtime.record({ action, changed: !!frame?.result && !sameContent(page, frame.result) },
          frame?.result && !sameContent(page, frame.result) ? '页面已更新。' : '暂未观察到页面变化。');
        continue;
      }
      if (decision.action === 'fill' && fieldTool) {
        let result;
        try {
          result = await fieldTool.execute(decision);
        } catch (error) {
          if (!completed.length) throw error;
          throw new Error(completed.join(' ') + ' 后续步骤未完成。' + error.message);
        }
        runtime.record({ action: 'fill', result });
        completed.push(result);
        queue.shift();
        if (!queue.length) return completed.join('\n');
        progress('已核对第 ' + completed.length + ' 项，正在重新读取页面。', 'evidence');
        const previousDocument = frame.documentId;
        active = await currentTab();
        frame = await inspect(active, null, previousDocument);
        if (frame?.documentId !== previousDocument) throw new Error('页面已跳转，未继续填写。');
        continue;
      }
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
        if (edit || search || fieldTool) {
          if (!steps.some(step => step.failure === 'missing_action')) {
            runtime.record({ failure: 'missing_action', dispatched: false }, '还没有操作回执，正在重新核对目标。');
            active = latest;
            frame = refreshed;
            continue;
          }
          throw new Error('数字员工未执行指定操作，未确认结果。');
        }
        return decision.text.trim();
      }
      const id = typeof decision?.id === 'string' && /^\d+$/.test(decision.id.trim())
        ? Number(decision.id) : decision?.id;
      const current = decision.action === 'click' && items.find(item => item.id === id && item.current);
      if (current && !currentItems.has(current.label)) {
        currentItems.add(current.label);
        runtime.record({ alreadyCurrent: current.label, route: page.route }, '已在「' + current.label + '」。');
        continue;
      }
      const entry = decision?.action === 'click' && available.some(item => item.id === id) && items.find(item => item.id === id);
      if (!entry) {
        throw new Error(items.length
          ? '智能体没有选中本页的有效链接或按钮，未执行点击。'
          : '当前页面没有识别到可打开的链接或按钮。');
      }
      const live = await currentTab();
      if (live.url !== active.url) throw new Error('网页已变化，未执行待处理的点击。');
      progress('正在定位「' + entry.label + '」…');
      const positioned = await inspect(live, entry, frame.documentId);
      if (!positioned?.result) {
        runtime.record({ failure: 'target_unavailable', target: entry.label, dispatched: false },
          '目标已变化或被遮挡，未点击。正在重新观察。');
        active = await currentTab();
        frame = await inspect(active, null);
        continue;
      }
      if ((await currentTab()).url !== live.url) throw new Error('点击前网页已变化。');
      if (positioned.result.alreadyCurrent) {
        currentItems.add(entry.label);
        runtime.record({ alreadyCurrent: entry.label, route: page.route }, '已在「' + entry.label + '」。');
        continue;
      }
      progress('正在核对「' + entry.label + '」的页面内容…');
      taskSignal.throwIfAborted();
      if (positioned.result.openInCurrentTab) {
        const destination = new URL(positioned.result.openInCurrentTab);
        if (destination.origin !== origin || destination.href !== entry.href) throw new Error('页面链接已变化。');
        await chrome.tabs.update(tab.id, { url: destination.href });
      } else if (!positioned.result.menuActivated) {
        const { x, y } = positioned.result;
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
        taskSignal.throwIfAborted();
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      }
      const positionedDocument = frame.documentId;
      let confirmed = false;
      let candidate;
      let retriedMenu = false;
      for (let attempt = 0; attempt < 32; attempt++) {
        await waitForPage();
        active = await currentTab();
        frame = active.status === 'loading' ? null : await inspect(active, null);
        const next = frame?.result;
        if (!next?.text || next.busy) {
          candidate = null;
          continue;
        }
        const activated = ['navigation', 'menu'].includes(entry.kind) && !entry.current &&
          next.items.some(item => item.kind === entry.kind && item.label === entry.label && item.current);
        // A dashboard can finish loading after a click and replace the requested view.
        if (entry.kind === 'menu' && !activated && !next.headings?.some(h => h.includes(entry.label)) &&
            !next.text.trimStart().startsWith(entry.label) && next.items.some(i => i.kind === 'menu' && i.label === entry.label)) {
          candidate = null;
          if (attempt >= 6 && !retriedMenu && positioned.result.menuActivated &&
              frame.documentId === positionedDocument && active.url === live.url &&
              next.activeMenu && next.activeMenu !== entry.label) {
            retriedMenu = true;
            progress('页面仍在其他栏目，正在重新定位「' + entry.label + '」。');
            await inspect(active, entry, frame.documentId);
          }
          continue;
        }
        const headingsChanged = entry.kind === 'navigation' && next.headings?.length &&
          JSON.stringify(next.headings) !== JSON.stringify(page.headings) && next.text !== page.text;
        const tableReady = activated && next.tableState?.some(([count]) => count > 1) &&
          JSON.stringify(next.tableState) !== JSON.stringify(page.tableState);
        const changed = active.url !== live.url || frame.documentId !== positionedDocument ||
          (['button', 'menu', 'pagination'].includes(entry.kind) && !sameContent(next, page)) ||
          (activated && !sameContent(next, page)) || headingsChanged;
        if ((!tableReady && (!changed || sameContent(next, page))) || (entry.href && active.url !== entry.href)) {
          candidate = null;
          continue;
        }
        if (candidate?.url === active.url && candidate.documentId === frame.documentId &&
            (tableReady ? JSON.stringify(candidate.page.tableState) === JSON.stringify(next.tableState)
              : sameContent(candidate.page, next))) {
          confirmed = true;
          break;
        }
        candidate = { url: active.url, documentId: frame.documentId, page: next };
      }
      if (!confirmed) {
        const last = frame?.result;
        const reason = !last?.text || last.busy ? '页面仍在加载' :
          last.activeMenu && entry.kind === 'menu' && last.activeMenu !== entry.label ?
            '当前栏目仍为「' + last.activeMenu + '」' :
          sameContent(last, page) ? '页面内容没有变化' : '页面仍在变化，无法确认目标';
        throw new Error('尝试打开「' + entry.label + '」后，' + reason + '。' + (retriedMenu ? '已再次定位，未继续操作。' : '已停止，未重复操作。'));
      }
      if (entry.kind === 'menu' || entry.kind === 'navigation') currentItems.add(entry.label);
      runtime.record({ clicked: entry.label, route: frame.result.route, headings: frame.result.headings },
        '已点击「' + entry.label + '」，已核对页面变化。');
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
