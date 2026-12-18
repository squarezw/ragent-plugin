export function prepareFormDraft(actions, fields) {
  if (!Array.isArray(actions) || actions.length > 12) {
    throw new Error('智能体未返回有效的表单草稿。');
  }

  const byId = new Map(fields.map(field => [field.id, field]));
  const used = new Set();
  const entries = [];
  const skipped = [];

  for (const item of actions) {
    const rawId = item?.id;
    const id = typeof rawId === 'string' ? rawId.trim() :
      Number.isSafeInteger(rawId) ? String(rawId) : null;
    const field = byId.get(id);
    if (!field) {
      skipped.push('找不到一个建议对应的表单字段。');
      continue;
    }
    if (used.has(id)) {
      skipped.push('「' + field.label + '」有重复建议，只保留第一项可用值。');
      continue;
    }
    if (field.kind !== item.kind) {
      skipped.push('「' + field.label + '」的操作类型和控件不匹配。');
      continue;
    }

    if (field.kind === 'fill') {
      if (typeof item.value !== 'string') {
        skipped.push('「' + field.label + '」需要文字内容。');
        continue;
      }
      if (item.value.length > field.maxLength) {
        skipped.push('「' + field.label + '」超过 ' + field.maxLength + ' 字符。');
        continue;
      }
      entries.push({ field, text: item.value || '（清空）', action: { kind: 'fill', id, value: item.value } });
    } else {
      const index = typeof item.option === 'string' && /^\d+$/.test(item.option.trim())
        ? Number(item.option) : item.option;
      const option = field.options?.find(option => option.index === index);
      if (!option) {
        skipped.push('「' + field.label + '」的建议选项不在当前下拉列表里。');
        continue;
      }
      entries.push({ field, text: option.label, action: { kind: 'select', id, option: option.index } });
    }
    used.add(id);
  }

  return { entries, skipped: [...new Set(skipped)] };
}

// Semantic matching belongs to the employee. For indirect references require
// independent agreement without revealing the first choice to the reviewer.
export function resolveFieldChoice(fields, edit, choice, reviewedId) {
  const selected = fields.find(f => f.id === String(choice.id));
  if (!selected || (choice.value != null && String(choice.value) !== edit.value)) throw new Error('未核实目标字段或输入值。');
  const exact = fields.filter(f => f.label === edit.label || f.caption === edit.label);
  if (exact.length && (exact.length !== 1 || selected !== exact[0])) throw new Error('字段冲突或存在同名控件，未写入。');
  if ((!exact.length || edit.indirect) && String(reviewedId) !== selected.id) throw new Error('两次目标核对未达成一致，未写入。');
  if (selected.kind === 'fill') return { id: selected.id, kind: 'fill', value: edit.value };
  const options = selected.options.filter(o => o.label.trim() === edit.value);
  if (options.length !== 1) throw new Error('未找到唯一的指定选项。');
  return { id: selected.id, kind: 'select', option: options[0].index };
}

// The planner extracts ordered targets before seeing page content. No field IDs
// survive a write: dependent controls may not exist until the next observation.
export function validateEdits(question, edits) {
  if (!Array.isArray(edits) || !edits.length || edits.length > 12) return null;
  const source = question.replace(/https?:\/\/[^\s，,。！？]+/gi, ' ');
  if (/不要改|不修改|禁止|别改|只读|仅查看|是否|如何|怎么|如果|假如|[?？]/.test(source)) return null;
  const seen = new Set();
  const result = [];
  for (const item of edits) {
    const label = item?.label;
    const value = typeof item?.value === 'number' ? String(item.value) : item?.value;
    if (typeof label !== 'string' || typeof value !== 'string' || !label.trim() || !value.trim() ||
        label.length > 100 || value.length > 8000 || !source.includes(value) || seen.has(label)) return null;
    seen.add(label);
    result.push({label, value, ...(!source.includes(label) ? { indirect: true } : {})});
  }
  return result;
}
