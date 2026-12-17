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
