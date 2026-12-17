// Executed in the selected document's Chrome isolated world.
export async function runPageFormDriver(expectedUrl, payload = null) {
  if (location.href !== expectedUrl) return { ok: false, error: '网页已变化，请重新发起表单任务。' };

  function isVisible(element) {
    const style = window.getComputedStyle(element);
    return element.offsetParent !== null &&
           style.display !== 'none' &&
           style.visibility !== 'hidden' &&
           style.opacity !== '0';
  }

  // Keep element references and original values in the page document.

  function describePageFormField(element, protectedOnly = false) {
    if (!element.isConnected || !isVisible(element) || element.matches(':disabled, [readonly]') ||
        element.closest('[inert], [aria-hidden="true"], [aria-disabled="true"], [aria-readonly="true"]')) return null;
    const textInput = element instanceof HTMLTextAreaElement ||
      (element instanceof HTMLInputElement && ['text', 'number', 'search', 'date'].includes(element.type));
    if (protectedOnly) {
      if (!(element instanceof HTMLInputElement && element.type === 'password')) return null;
    } else if (!textInput && !(element instanceof HTMLSelectElement && !element.multiple)) return null;
    if (/(one-time-code|cc-|otp)/i.test(element.autocomplete || '') ||
        (!protectedOnly && /password/i.test(element.autocomplete || ''))) return null;

    const labelledBy = (element.getAttribute('aria-labelledby') || '').split(/\s+/)
      .map(id => document.getElementById(id)?.textContent || '').join(' ').trim();
    const sibling = element.previousElementSibling;
    const adjacentLabel = sibling?.matches('label:not([for])') && !sibling.control &&
      !sibling.querySelector('input,select,textarea,button') && isVisible(sibling)
      ? sibling.textContent.trim() : '';
    const label = (element.getAttribute('aria-label')?.trim() || labelledBy ||
      Array.from(element.labels || [], item => {
        const copy = item.cloneNode(true);
        copy.querySelectorAll('input, textarea, select, button').forEach(control => control.remove());
        return copy.textContent.trim();
      }).filter(Boolean).join(' ') ||
      adjacentLabel || element.placeholder?.trim() || '').replace(/\s+/g, ' ').slice(0, 120);
    if (!label) return null;
    if (protectedOnly) return { label };
    const description = { label, kind: textInput ? 'fill' : 'select', required: element.required };
    // Capture short visual captions separately from accessible names, never existing values.
    const previous = element.previousElementSibling;
    const captionRow = previous?.matches('label') ? previous.previousElementSibling : previous;
    if (captionRow && isVisible(captionRow) && !captionRow.matches('input,textarea,select,button')) {
      const copy = captionRow.cloneNode(true);
      copy.querySelectorAll('button,a,input,textarea,select,svg,[aria-hidden="true"]').forEach(e => e.remove());
      const caption = copy.textContent.trim().replace(/\s+/g, ' ');
      if (caption && caption.length <= 64 && caption !== label) description.caption = caption;
    }
    if (textInput) {
      description.type = element instanceof HTMLTextAreaElement ? 'textarea' : element.type;
      const limit = description.type === 'textarea' ? 8000 : 500;
      description.maxLength = element.maxLength >= 0 ? Math.min(element.maxLength, limit) : limit;
    } else {
      description.options = Array.from(element.options).flatMap((option, index) =>
        option.matches(':disabled') || option.hidden ? [] : [{ index, label: option.label.slice(0, 100) }]
      ).slice(0, 40);
    }
    return description;
  }

  function isPlaceholderTemplate(element) {
    if (!(element instanceof HTMLTextAreaElement) || element.value !== element.defaultValue) return false;
    const lines = element.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const heading = /^#{1,6}\s+\S/;
    const placeholder = /^(?:(?:[-*+]|\d+[.)])\s+)?(?:\.{3}|…+)$/;
    return lines.some(line => heading.test(line)) && lines.some(line => placeholder.test(line)) &&
      lines.every(line => heading.test(line) || placeholder.test(line));
  }

  function capturePageForm() {
    const targets = new Map();
    const protectedFields = [];
    const protectedTargets = new Map();
    for (const input of document.querySelectorAll('input[type="password"]')) {
      const description = describePageFormField(input, true);
      if (!description) continue;
      const id = 'protected-' + protectedFields.length;
      protectedFields.push({ id, ...description });
      protectedTargets.set(id, { input, label: description.label });
    }
    const fields = [];
    for (const element of document.querySelectorAll('input, textarea, select')) {
      const field = describePageFormField(element);
      if (!field) continue;
      const id = String(fields.length + 1);
      targets.set(id, { element, field, value: element.value, selectedIndex: element.selectedIndex });
      const scaffold = isPlaceholderTemplate(element);
      fields.push({ id, ...field, scaffold, hasValue: field.kind === 'fill' && !!element.value.trim() && !scaffold });
      if (fields.length === 40) break;
    }
    const token = crypto.getRandomValues(new Uint32Array(4)).join("-");
    globalThis.__mouqiFormSnapshot = { token, url: location.href, targets, protectedTargets };
    return {
      token, origin: location.origin, fields, protectedFields,
      context: {
        title: document.title.slice(0, 160),
        headings: Array.from(document.querySelectorAll('h1, h2, [role="heading"]'))
          .filter(isVisible).slice(0, 8).map(element => (element.innerText || element.textContent || '').trim().slice(0, 120))
      }
    };
  }

  async function applyPageFormActions({ token, actions }) {
    const snapshot = globalThis.__mouqiFormSnapshot;
    if (!snapshot || snapshot.token !== token || snapshot.url !== location.href) {
      throw new Error('页面已经变化，请重新发送操作指令。');
    }
    if (!Array.isArray(actions) || actions.length > 12 ||
        new Set(actions.map(action => action?.id)).size !== actions.length) {
      throw new Error('填写方案无效或包含重复字段。');
    }
    delete globalThis.__mouqiFormSnapshot;
    const filledIds = new Set();
    function resultForReview(filled, error) {
      const reviewFields = [];
      for (const [id, target] of snapshot.targets) {
        const { element, field } = target;
        if (!describePageFormField(element)) continue;
        target.value = element.value;
        target.selectedIndex = element.selectedIndex;
        reviewFields.push({
          id, label: field.label, required: field.required, filled: filledIds.has(id),
          missing: !element.value.trim(),
          ...(filledIds.has(id) ? { value: element.value,
            ...(element instanceof HTMLSelectElement ? { selectedLabel: element.selectedOptions[0]?.label } : {}) } : {})
        });
      }
      globalThis.__mouqiFormSnapshot = { ...snapshot, review: true };
      return { filled, error, reviewFields };
    }

    function prepare(action) {
      const target = snapshot.targets.get(action?.id);
      if (!target || target.field.kind !== action.kind) throw new Error('指令不适用于这个字段。');
      const { element, field } = target;
      if (location.href !== snapshot.url || JSON.stringify(describePageFormField(element)) !== JSON.stringify(field) ||
          element.value !== target.value || element.selectedIndex !== target.selectedIndex) {
        throw new Error('「' + field.label + '」已经变化，请重新发送操作指令。');
      }
      if (action.kind === 'select') {
        if (!field.options.some(option => option.index === action.option)) throw new Error('该选项不可用。');
        return { element, field, value: action.option, property: 'selectedIndex', prototype: HTMLSelectElement.prototype };
      }
      if (typeof action.value !== 'string' || action.value.length > field.maxLength) {
        throw new Error('「' + field.label + '」的内容超出长度要求。');
      }
      const prototype = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      const probe = element.cloneNode(false);
      probe.value = action.value;
      if (probe.value !== action.value || !probe.validity.valid) {
        throw new Error('「' + field.label + '」的内容不符合字段格式。');
      }
      return { element, field, value: action.value, property: 'value', prototype };
    }

    // Validate the entire plan before any field is edited.
    actions.forEach(prepare);
    const filled = [];
    try {
      for (const action of actions) {
        const { element, field, value, property, prototype } = prepare(action);
        if (typeof element.scrollIntoView === 'function') {
          element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
          element.animate?.([
            { outline: '3px solid #2563eb', outlineOffset: '3px' },
            { outline: '3px solid #2563eb', outlineOffset: '3px', offset: 0.65 },
            { outline: '3px solid transparent', outlineOffset: '6px' }
          ], { duration: 620, easing: 'ease-out' });
          await new Promise(resolve => setTimeout(resolve, 140));
          prepare(action);
        }
        Object.getOwnPropertyDescriptor(prototype, property).set.call(element, value);
        element.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        if (!element.isConnected || element[property] !== value) {
          throw new Error('页面更新后无法确认「' + field.label + '」的值。');
        }
        filled.push(field.label);
        filledIds.add(action.id);
      }
      return resultForReview(filled);
    } catch (error) {
      return resultForReview(filled, error.message);
    }
  }

  function markReviewIssues({ token, issues }) {
    const snapshot = globalThis.__mouqiFormSnapshot;
    if (!snapshot?.review || snapshot.token !== token || snapshot.url !== location.href) {
      throw new Error('表单已变化，无法标记审核结果。');
    }
    if (!Array.isArray(issues) || issues.length > 40) throw new Error('审核结果格式无效。');
    delete globalThis.__mouqiFormSnapshot;
    for (const { element } of snapshot.targets.values()) element.dispatchEvent(new Event('mouqi-clear-review'));
    const marked = [];
    const stale = [];
    for (const issue of issues) {
      const target = snapshot.targets.get(String(issue?.id));
      const reason = typeof issue?.reason === 'string' ? issue.reason.trim().slice(0, 220) : '';
      if (!target || !reason) continue;
      const { element, field } = target;
      if (!describePageFormField(element) || element.value !== target.value || element.selectedIndex !== target.selectedIndex) {
        stale.push(field.label);
        continue;
      }
      const before = [element.style.outline, element.style.outlineOffset];
      element.style.outline = '2px solid #dc2626';
      element.style.outlineOffset = '1px';
      const hint = document.createElement('span');
      hint.style.cssText = 'display:block;color:#b91c1c;font-size:12px;margin-top:4px;';
      hint.textContent = '审核提示：' + reason;
      element.after(hint);
      const clear = () => {
        if (element.style.outline.includes('rgb(220, 38, 38)') || element.style.outline.includes('#dc2626')) {
          [element.style.outline, element.style.outlineOffset] = before;
        }
        hint.remove();
        for (const event of events) element.removeEventListener(event, clear);
      };
      const events = ['input', 'change', 'mouqi-clear-review'];
      for (const event of events) element.addEventListener(event, clear);
      marked.push({ label: field.label, reason });
    }
    return { marked, stale };
  }

  try {
    if (payload?.privateEntry) {
      const snapshot = globalThis.__mouqiFormSnapshot;
      const { id, value } = payload.privateEntry;
      const target = snapshot?.protectedTargets?.get(id);
      if (!target || snapshot.token !== payload.token || snapshot.url !== location.href ||
          location.protocol !== 'https:' || typeof value !== 'string' || !value || value.length > 4096 ||
          target.input.value || describePageFormField(target.input, true)?.label !== target.label) {
        return { ok: false, error: '受保护字段已变化、已有内容或网页不安全，未写入。' };
      }
      delete globalThis.__mouqiFormSnapshot;
      const input = target.input;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 300));
      return { ok: location.href === expectedUrl && describePageFormField(input, true)?.label === target.label &&
        input.value === value && input.validity.valid };
    }
    if (payload?.verify) {
      const snapshot = globalThis.__mouqiFormSnapshot;
      const target = snapshot?.targets.get(payload.verify.id);
      if (!snapshot?.review || snapshot.token !== payload.token || !target ||
          JSON.stringify(describePageFormField(target.element)) !== JSON.stringify(target.field) ||
          target.element.value !== target.value || target.element.selectedIndex !== target.selectedIndex) {
        throw new Error('网页已更新，无法确认字段仍为指定值，未重复填写。');
      }
      const value = target.field.kind === 'select' ? target.element.selectedOptions[0]?.label : target.element.value;
      if (value !== payload.verify.value || !target.element.validity.valid) throw new Error('网页未保留指定值。');
      return { ok: true, verified: true };
    }
    if (payload?.issues) return { ok: true, ...markReviewIssues(payload) };
    return { ok: true, ...(payload ? await applyPageFormActions(payload) : capturePageForm()) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}
