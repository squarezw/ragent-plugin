import { validateEdits } from './form-draft.mjs';

function publicUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

export function parseBrowserDecision(answer, question, previousSearch = null, platformOrigin = null) {
  const intents = ['CHAT', 'PAGE', 'CLICK', 'FORM', 'CONTINUE_PAGE'];
  if (intents.includes(answer)) return { action: answer };
  let decision;
  try {
    const fenced = /^\s*\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60\s*$/i.exec(answer);
    decision = JSON.parse(fenced?.[1] || answer);
  } catch {
    return { action: 'UNAVAILABLE' };
  }
  if (decision?.action === 'CLICK' && decision.fillAfterClick === true) return { action: 'CLICK', fillAfterClick: true };
  if (intents.includes(decision?.action)) return { action: decision.action };
  if (decision?.action === 'CLARIFY') {
    return { action: 'CLARIFY', message: typeof decision.message === 'string' ? decision.message.slice(0, 200) : '' };
  }
  if (!['OPEN', 'SEARCH_FOLLOW_UP'].includes(decision?.action)) return { action: 'UNAVAILABLE' };

  const query = typeof decision.query === 'string' ? decision.query.trim() : '';
  const normalize = text => text.normalize('NFKC').toLowerCase().replace(/\\s+/g, '');
  const request = normalize(question);
  const previousTitles = previousSearch?.titles || [];
  const normalizedQuery = normalize(query);
  const namesPreviousResult = previousTitles.some(title => {
    const name = normalize(title);
    return name.length >= 4 && request.includes(name);
  });
  const usesPreviousTerm = query && previousTitles.some(title => normalize(title) === normalizedQuery);
  const validQuery = !!query && query.length <= 300 &&
    (request.includes(normalizedQuery) || usesPreviousTerm);
  if (query && !validQuery) return { action: 'CLARIFY', message: '请确认要搜索的关键词。' };

  const siteMention = typeof decision.siteMention === 'string' ? normalize(decision.siteMention) : '';
  const explicitWebsite = siteMention && request.includes(siteMention) && !normalizedQuery.includes(siteMention);
  if (decision.action === 'SEARCH_FOLLOW_UP' || (previousSearch && query && namesPreviousResult && !explicitWebsite)) {
    const site = previousSearch && publicUrl(previousSearch.siteUrl);
    if (!site || !validQuery) return { action: 'CLARIFY', message: '请确认要继续搜索的网站和关键词。' };
    return { action: 'OPEN', url: site.href, query, followUp: true };
  }

  const url = publicUrl(decision.url);
  if (!url) return { action: 'CLARIFY' };
  const suppliedUrls = [...question.matchAll(/https?:\/\/[^\s，,。！？]+/gi)]
    .map(match => publicUrl(match[0].replace(/[.)!?]+$/, ''))).filter(Boolean);
  if (suppliedUrls.length && !suppliedUrls.some(supplied => supplied.href === url.href)) return { action: 'CLARIFY' };
  const onPlatform = url.origin === publicUrl(platformOrigin)?.origin;
  if (!suppliedUrls.length && !onPlatform && (
    url.protocol !== 'https:' || url.port || !url.hostname.includes('.') ||
    /^(?:\d+\.)+\d+$|\.(?:local|localhost|internal|test)$/i.test(url.hostname)
  )) return { action: 'CLARIFY' };

  if (!suppliedUrls.length && (url.search || url.hash) && (!onPlatform || query)) {
    if (!validQuery || !explicitWebsite) return { action: 'CLARIFY' };
    // The model chose the site. Run its search through live page controls.
    return { action: 'OPEN', url: new URL('/', url).href, query };
  }

  const section = decision.section || decision.edit?.section;
  if (section && (typeof section !== 'string' || !question.includes(section))) return { action: 'CLARIFY' };
  if (section && query) return { action: 'OPEN', url: url.href, query: null, continueAfterOpen: true, search: { section, query } };
  if (!query && (decision.edits || decision.edit)) {
    const edits = validateEdits(question, decision.edits || [decision.edit]);
    if (!edits) return { action: 'CLARIFY', message: '请提供每个要修改的字段名和对应的新值。' };
    return { action: 'OPEN', url: url.href, query: null, continueAfterOpen: true, edit: { edits, section } };
  }
  const continueAfterOpen = !query && decision.continueAfterOpen === true;
  return { action: 'OPEN', url: url.href, query: query || null,
    ...(continueAfterOpen ? { continueAfterOpen: true } : {}),
    ...(!query && !continueAfterOpen && decision.fillAfterOpen === true ? { fillAfterOpen: true } : {}) };
}

function sameWebsiteOrigin(actual, expected) {
  return actual.origin === expected.origin || (
    actual.protocol === expected.protocol && actual.port === expected.port &&
    actual.hostname.replace(/^www\./, '') === expected.hostname.replace(/^www\./, '')
  );
}

export async function waitForWebsite(tabId, origin) {
  const site = new URL(origin);
  for (let attempt = 0; attempt < 60; attempt++) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete' && tab.url && /^https?:\/\//.test(tab.url)) {
      const actual = new URL(tab.url);
      if (!sameWebsiteOrigin(actual, site)) return null;
      return tab;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  return null;
}
