// DLP before chat routing. Never use a model response as a credential value.
export function privateEntry(text) {
  const name = /api[ _-]*key|access[ _-]*token|密码|密钥|password|secret[ _-]*key/i;
  const match = name.exec(text);
  if (!match) return null;
  // Quarantine token-like literals in either order, irrespective of the user's verbs.
  const remainder = (text.slice(0, match.index) + ' ' + text.slice(match.index + match[0].length))
    .replace(/https?:\/\/[^\s，。]+/g, ' ');
  const tokens = remainder.match(/[a-zA-Z0-9_+./=~!@#$%^&*-]{4,}/g) || [];
  if (!tokens.length || (tokens.every(token => /^[a-zA-Z]{4,11}$/.test(token)) &&
      /[?？]$/.test(text))) return null;
  // Ambiguous instructions require local entry. Never guess between multiple values.
  return { label: match[0], value: tokens.length === 1 && /^\d+$/.test(tokens[0]) ? tokens[0] : '' };
}

export const normalizeLabel = s => s.normalize('NFKC').toLowerCase().replace(/[\s_-]/g, '');
