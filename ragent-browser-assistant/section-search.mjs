// Serialized into the task document. Never submit a form or use a global header search.
export function filterSection(url, section, query, check) {
  if (location.href !== url) return null;
  const root = document.querySelector('main, [role="main"]') || document.body;
  const visible = e => e.getClientRects().length && getComputedStyle(e).visibility === 'visible' &&
    !e.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"],nav,header');
  const heading = [...root.querySelectorAll('h1,h2,[role=heading]')].some(e => visible(e) && e.innerText.trim().startsWith(section));
  const selected = [...document.querySelectorAll('nav .on,nav .active,[aria-current=page],[aria-selected=true],[data-active=true]')].some(e => e.getClientRects().length && e.innerText.includes(section));
  if (!heading && !selected) return null;
  const fields = [...root.querySelectorAll('input:not([type]),input[type=text],input[type=search]')]
    .filter(e => visible(e) && !e.matches(':disabled,[readonly]') &&
      !/password|one-time-code|cc-/i.test(e.autocomplete) &&
      (e.matches('[type=search],[role=searchbox]') || /搜索|查找|查询|search|filter/i.test(
        [e.placeholder,e.getAttribute('aria-label'),e.labels?.[0]?.innerText].join(' '))));
  if (fields.length !== 1) return { count: fields.length };
  const field = fields[0];
  const rows = [...root.querySelectorAll('tbody tr, [role=row]')].filter(e => visible(e) && !e.querySelector('th,[role=columnheader]'));
  if (!check) {
    field.focus();
    if (!field.isConnected || field.disabled || field.readOnly) return null;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,query);
    field.dispatchEvent(new Event('input',{ bubbles:true, composed:true }));
    return { count:1, rows:rows.length };
  }
  const matches = rows.filter(r => r.innerText.toLowerCase().includes(query.toLowerCase())).length;
  return { count:1, retained:field.value === query, rows:rows.length, matches };
}
