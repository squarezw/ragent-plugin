export function matchesDispatchRequest(question, page) {
  return /(?:所有|全部|每一?张|逐[一张条]).{0,12}未出库/.test(question) &&
    /审批出库/.test(question) && !/不要|禁止|暂不|别点|仅查看|只看|不审批|不出库/.test(question) &&
    page.text.includes('审批出库');
}

// Executed in the same isolated document for both observation and action.
// No model-provided selector, code or identifier is used.
export function inspectDispatch(url, action) {
  if (location.href !== url) return null;
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible' &&
    !el.closest('[hidden], [inert], [aria-hidden="true"]');
  const text = el => el.innerText.trim().replace(/\s+/g, ' ');
  const rows = [];
  const buttons = new Map();
  for (const table of document.querySelectorAll('table')) {
    if (!visible(table)) continue;
    const headers = Array.from(table.rows[0]?.cells || [], text);
    const id = headers.findIndex(h => /^(单据号|领料单号|单号)$/.test(h));
    const state = headers.indexOf('状态');
    const amount = headers.indexOf('金额');
    if (Math.min(id, state, amount) < 0) continue;
    for (const tr of Array.from(table.rows).slice(1)) {
      if (!visible(tr)) continue;
      const cells = Array.from(tr.cells, text);
      const key = cells[id];
      if (!key) continue;
      const candidates = [...tr.querySelectorAll('button')].filter(b => visible(b) &&
        !b.disabled && !b.closest('form,[aria-disabled="true"]') && text(b) === '审批出库' &&
        (!b.dataset.approve || b.dataset.approve === key));
      if (candidates.length === 1) buttons.set(key, candidates[0]);
      rows.push({ key, state: cells[state], amount: cells[amount], fingerprint: JSON.stringify(cells),
        actionable: candidates.length === 1 });
    }
  }
  const dialogs = [...document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],.overlay,.modal')]
    .filter(el => visible(el) && text(el));
  const dialog = dialogs.at(-1);
  if (!action) return { rows, dialog: !!dialog };
  const matching = rows.filter(r => r.key === action.row.key);
  if (matching.length !== 1 || matching[0].fingerprint !== action.row.fingerprint) return false;
  let button;
  if (action.type === 'open' && !dialog) button = buttons.get(action.row.key);
  if (action.type === 'confirm' && dialog) {
    const body = text(dialog);
    const ids = body.match(/[A-Za-z]+-\d[\w-]*/g) || [];
    if (!ids.includes(action.row.key) || ids.some(id => id !== action.row.key && rows.some(r => r.key === id)) ||
        !body.includes('出库') || /删除|撤销|驳回|付款|批量/.test(body)) return false;
    const options = [...dialog.querySelectorAll('button')].filter(b => visible(b) && !b.disabled &&
      !b.closest('form,[aria-disabled="true"]') && /^(确认|确定|确认出库|确认审批|确认审批出库|审批出库)$/.test(text(b)));
    if (options.length === 1) button = options[0];
  }
  if (!button) return false;
  button.scrollIntoView({ block: 'center', behavior: 'instant' });
  const rect = button.getBoundingClientRect();
  if (!button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))) return false;
  button.click();
  return true;
}

export async function runDispatchBatch({ snapshot, inspectRows, confirmBatch, progress, signal, waitForPage }) {
  const rows = snapshot.rows;
  const targets = rows.filter(row => ['待审批', '草稿', '未出库'].includes(row.state));
  const counts = [...new Set(rows.map(r => r.state))].map(state =>
    state + ' ' + rows.filter(r => r.state === state).length + ' 张').join('，');
  const overview = '当前列表共 ' + rows.length + ' 张，' + counts + '。';
  if (!targets.length) return overview + '未找到可处理的未出库单据。';
  if (snapshot.dialog || new Set(rows.map(r => r.key)).size !== rows.length ||
      targets.some(r => !r.actionable || !/^[A-Za-z]+-\d[\w-]*$/.test(r.key) ||
        !/^[¥￥]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(r.amount))) {
    return overview + '存在弹窗、重复单号或无法核对的单据，未执行审批。';
  }
  const total = targets.reduce((sum, r) => sum + Math.round(Number(r.amount.replace(/[¥￥,]/g, '')) * 100), 0);
  const summary = overview + '\n拟审批出库 ' + targets.length + ' 张，合计 ¥' +
    (total / 100).toLocaleString('zh-CN') + '。出库可能扣减库存。\n' +
    targets.map(r => [r.key, r.state, r.amount].join(' · ')).join('\n');
  if (!await confirmBatch(summary, signal)) return summary + '\n未执行审批。';
  const done = [];
  let current;
  try {
    for (const row of targets) {
      current = row.key;
      signal.throwIfAborted();
      progress('正在核对 ' + current + '，已核对出库 ' + done.length + '/' + targets.length + ' 张…');
      if (!await inspectRows({ type: 'open', row })) throw new Error('单据或操作按钮已变化');
      let confirmed = false;
      let stable = 0;
      for (let attempt = 0; attempt < 32; attempt++) {
        await waitForPage();
        signal.throwIfAborted();
        const next = await inspectRows();
        if (!next) throw new Error('页面不可用');
        if (next.dialog && !confirmed) {
          if (!await inspectRows({ type: 'confirm', row })) throw new Error('弹窗无法与该单据对应');
          confirmed = true;
          progress('已确认 ' + current + ' 的出库弹窗，正在核对状态。');
          continue;
        }
        const matches = next.rows.filter(r => r.key === current);
        stable = !next.dialog && matches.length === 1 && matches[0].state === '已出库' ? stable + 1 : 0;
        if (stable === 3) break;
      }
      if (stable < 3) throw new Error('页面未持续显示已出库');
      done.push(current);
      progress(current + ' 页面状态已变为已出库。', 'evidence');
    }
    const final = await inspectRows();
    const missing = done.find(key => final?.rows.filter(r => r.key === key && r.state === '已出库').length !== 1);
    if (missing) {
      current = missing;
      throw new Error('最终复核时状态发生变化');
    }
    return summary + '\n页面已显示出库 ' + done.length + ' 张。仅核对了页面状态，未独立核验后台库存。';
  } catch (error) {
    return summary + '\n已停止。先前页面显示已出库：' + (done.join('、') || '无') +
      '。请复核 ' + current + '，' + error.message + '。未自动重试。';
  }
}
