// Browser actions are typed data. The employee never supplies executable JS or selectors.
export function createTaskRuntime({ signal, publish, goal, limit = 24 }) {
  const receipts = [];
  const allowed = new Set(['answer', 'click', 'read', 'scroll', 'wait', 'fill']);
  let lastFailure;
  let unchanged = 0;
  return {
    receipts,
    async decide(planner, snapshot) {
      signal.throwIfAborted();
      if (receipts.length >= limit) throw new Error('已达到任务步骤上限。');
      const tools = snapshot.details.filter ? ['filter', 'answer'] : (snapshot.details.fields?.length && snapshot.allowFill ? ['fill', 'answer'] : [...allowed]).filter(name => name !== 'fill' || (snapshot.details.hasForm && snapshot.allowFill));
      // Bound the amount of older page content sent back on each decision.
      const steps = receipts.map((step, i) => {
        if (step.action !== 'read' || i >= receipts.length - 3) return step;
        const { text, ...metadata } = step;
        return metadata;
      });
      const action = await planner({ question: goal, ...snapshot, steps, tools }, signal);
      signal.throwIfAborted();
      if (!tools.includes(action?.action)) throw new Error('数字员工返回了不支持的网页操作。');
      if (action.action !== 'answer' && typeof action.summary === 'string' && action.summary.trim()) {
        publish(action.summary.trim().slice(0, 120), 'plan');
      }
      return action;
    },
    record(data, message) {
      signal.throwIfAborted();
      if (data.failure && lastFailure === data.failure) throw new Error('再次观察后仍无法定位目标，未重复执行。');
      const previous = receipts.at(-1);
      const repeatedRead = data.action === 'read' && previous?.action === 'read' &&
        previous.offset === data.offset && previous.text === data.text;
      unchanged = repeatedRead || data.changed === false || data.moved === false ? unchanged + 1 : 0;
      if (unchanged >= 3) throw new Error('多次观察没有新内容，已停止重复操作。请检查目标页面。');
      lastFailure = data.failure;
      receipts.push({ ...data, step: receipts.length + 1 });
      if (message) publish(message, data.failure ? 'warning' : 'evidence');
    }
  };
}

// Chrome serializes this function into the isolated world. Only visible text is returned.
export function readBrowserRegion(url, action) {
  if (location.href !== url) return null;
  const root = document.querySelector('dialog[open], [role="dialog"]:not([aria-hidden="true"])') ||
    document.querySelector('main, [role="main"]') || document.body;
  if (!root?.getClientRects().length) return null;
  if (action.action === 'scroll') {
    const area = root.scrollHeight > root.clientHeight && /auto|scroll/.test(getComputedStyle(root).overflowY)
      ? root : document.scrollingElement;
    const before = area.scrollTop;
    area.scrollBy({ top: Math.round(area.clientHeight * 0.8) * (action.direction === 'up' ? -1 : 1), behavior: 'instant' });
    return { moved: area.scrollTop !== before, offset: area.scrollTop };
  }
  const text = root.innerText.trim();
  const start = action.offset;
  return { text: text.slice(start, start + 6000), offset: start,
    next: start + 6000 < text.length ? start + 6000 : null };
}

export function taskTimeline(status) {
  const doc = status.ownerDocument;
  const host = status.closest('.message__content') || status;
  const history = doc.createElement('details');
  history.className = 'task-history';
  history.open = true;
  const title = doc.createElement('summary');
  const list = doc.createElement('ol');
  list.setAttribute('aria-live', 'polite');
  history.append(title, list);
  const update = (text, kind = 'action') => {
    if (!text || list.lastElementChild?.textContent === text) return;
    const scroller = host.closest('#conversation, .conversation');
    const follow = scroller && scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 90;
    if (!history.isConnected) host.before(history);
    const item = doc.createElement('li');
    item.className = 'task-' + kind;
    item.textContent = text;
    list.append(item);
    title.textContent = '任务记录 · ' + list.childElementCount;
    if (follow) scroller.scrollTop = scroller.scrollHeight;
  };
  return { update, finish() { if (list.childElementCount > 5) history.open = false; } };
}
