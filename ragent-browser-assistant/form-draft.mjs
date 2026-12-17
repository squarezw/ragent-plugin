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

// An unambiguous literal edit can use the existing draft driver without generating other values.
export function literalEdit(question) {
  const text = question.replace(/https?:\/\/[^\s，,。！？]+/gi, ' ').normalize('NFKC').trim();
  if (/不要|禁止|别改|不修改|是否|如何|怎么|如果|假如|[?？]/.test(text)) return null;
  const match = /(?:^|[,。;\n]|然后|并)\s*(?:请)?(?:把|将)?\s*([^,。;\n]{1,50}?)\s*(?:修改为|改为|改成|设置为|设为|填入|填写为)\s*(?:([-+]?\d+(?:\.\d+)?)|[“"]([^"”\n]{1,200})[”"])\s*[。!]*$/u.exec(text);
  if (!match) return null;
  return { label: match[1].trim(), value: match[2] ?? match[3] };
}

export function matchEdit(edit, fields) {
  const normalize = s => s.normalize('NFKC').replace(/\s+/g, '').replace(/[:*]+$/, '');
  const matches = fields.filter(f => normalize(f.label) === normalize(edit.label));
  if (matches.length > 1) throw new Error('找到多个「' + edit.label + '」，请指定要修改的记录。');
  const field = matches[0];
  if (!field) return null;
  if (field.kind === 'fill') return { id: field.id, kind: 'fill', value: edit.value };
  const options = field.options.filter(option => option.label.trim() === edit.value);
  if (options.length !== 1) throw new Error('无法唯一确定「' + edit.label + '」对应的选项。');
  return { id: field.id, kind: 'select', option: options[0].index };
}

// Resolve a single user-specified value against live labels. The planner only chooses
// a validated field ID, never a replacement value from the page.
export function requestedField(question, fields) {
  const text = question.replace(/https?:\/\/[^\s，,。！？]+/gi, ' ').normalize('NFKC');
  if (/不要修改|不要改|禁止|别改|不修改|是否|如何|怎么|如果|假如|[?？]|只读|仅查看|不要填|不允许|无需|不能|勿改|不改|别填|请勿/.test(text)) return null;
  const candidates = [];
  for (const field of fields) {
    const label = field.label.normalize('NFKC').replace(/[:*\s]+$/, '');
    if (!label || !text.includes(label)) continue;
    const before = text.slice(0, text.indexOf(label));
    if (/(?:不要|不许|禁止|别|勿)[^,。;\n]*$/.test(before)) continue;
    const rest = text.slice(text.indexOf(label) + label.length);
    const m = /^\s*(?:字段|输入框)?\s*(?:修改|调整|更改|改|设置|设|填|输入|换|调)(?:为|成|至|到|入|写为|写)?\s*[:=]?\s*(?:([-+]?\d+(?:\.\d+)?)|[“"]([^"”\n]{1,200})[”"])\s*(?:[。!]$|$|[,;\n]\s*(?:请)?(?:不要提交|不提交|无需提交|只需核对|并核对|核对结果)[。!]?$)/u.exec(rest);
    if (m) candidates.push({ label: field.label, value: m[1] ?? m[2] });
  }
  return candidates.length === 1 ? candidates[0] : null;
}

// The router sees only the user's request, before any untrusted page is read.
export function userEdit(question, proposed) {
  const source = question.replace(/https?:\/\/[^\s，,。！？]+/gi, ' ');
  if (/不要改|不修改|禁止|别改|只读|仅查看|是否|如何|怎么|如果|假如|[?？]/.test(source)) return null;
  const literal = literalEdit(question);
  if (literal) return literal;
  const { label, value } = proposed || {};
  if (typeof label !== 'string' || typeof value !== 'string' || !label.trim() || !value.trim() ||
      label.length > 100 || value.length > 8000 || !source.includes(label) || !source.includes(value)) return null;
  return { label, value };
}

export function resolveFieldChoice(fields, edit, choice) {
  const selected = fields.find(f => f.id === String(choice.id));
  if (!selected || (choice.value != null && String(choice.value) !== edit.value)) throw new Error('未核实目标字段或输入值。');
  const norm = value => value.normalize('NFKC').toLowerCase().replace(/[\s:*：]/g, '');
  const target = norm(edit.label);
  // Keep the original names in snapshots. A shorter name is useful only if
  // it uniquely identifies the same element that the employee chose.
  function score(field) {
    let best = 0;
    for (const name of [field.label, field.caption]) {
      if (!name) continue;
      const full = norm(name);
      if (!full) continue;
      const base = full.replace(/(?:\([^()]*\)|\[[^\[\]]*\]|【[^【】]*】)+$/u, '');
      if (full === target) return 4;
      if (base && base === target) best = Math.max(best, 3);
      else if (target.includes(full)) best = Math.max(best, 2);
      else if (base.length >= 2 && target.includes(base)) best = Math.max(best, 1);
    }
    return best;
  }
  const scores = fields.map(score);
  const best = Math.max(...scores);
  const matches = fields.filter((_, i) => scores[i] === best);
  if (!best || matches.length !== 1 || matches[0] !== selected) {
    throw new Error('无法唯一核实「' + edit.label + '」对应的控件，本步未写入。');
  }
  return matchEdit({ label: selected.label, value: edit.value }, [selected]);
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
        label.length > 100 || value.length > 8000 || !source.includes(label) || !source.includes(value) || seen.has(label)) return null;
    seen.add(label);
    result.push({label, value});
  }
  return result;
}
