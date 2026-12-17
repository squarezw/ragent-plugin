// Preserve both arguments even when an older router only returns a query.
export function sectionSearch(question, decision) {
  const text = question.replace(/https?:\/\/[^\s，,。！？]+/gi, ' ').trim();
  const match = /(?:在|进入|点到|点击)\s*[「“]?([^，,。；;\n」”]{2,36}?)[」”]?(?:栏目|页面|模块)?(?:中|里|内|下|，|,|然后|再)\s*[,，]?\s*(?:然后|再)?(?:点击|点)?(?:在)?(?:搜索框|查询框|搜索栏)?(?:里|中|内)?\s*(?:输入|搜索|查找|查询)\s*[：:]?\s*[「“"]?([^」”"。，,；;\n]+)[」”"]?[。]?$/u.exec(text);
  const section = (match?.[1] || decision.section || '').trim();
  const query = (decision.query || match?.[2] || '').trim();
  if (!section || !query || query.length > 300 || !text.includes(section) || !text.includes(query) ||
      /不要|禁止|别搜|无需|如何|怎么|[?？]/.test(text)) return null;
  return { section, query };
}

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
