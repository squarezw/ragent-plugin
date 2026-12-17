import assert from 'node:assert/strict';
import test from 'node:test';
import { parseBrowserDecision } from '../website-open.mjs';
const url = 'https://example.org/?code=ABC';
function route(text, args) {
  return parseBrowserDecision(JSON.stringify({action:'OPEN', url, ...args}), '打开管理系统\n' + url + ', ' + text);
}
test('section search preserves navigation from a structured model decision', () => {
  for (const text of ['在维修工单里搜索框里输入李强','在维修工单栏目中，然后点搜索框搜索李强']) {
    const result = route(text,{query:'李强',section:'维修工单'});
    assert.equal(result.continueAfterOpen,true);
    assert.equal(result.query,null);
    assert.deepEqual(result.search,{ section:'维修工单',query:'李强' });
  }
  assert.deepEqual(route('进入客户列表，搜索王芳',{section:'客户列表',query:'王芳'}).search,{section:'客户列表',query:'王芳'});
  assert.deepEqual(route('客户资料页查王芳',{section:'客户资料',query:'王芳'}).search,{section:'客户资料',query:'王芳'});
});
test('simple search stays on site and invented query is rejected', () => {
  assert.equal(route('搜索王芳',{query:'王芳'}).query,'王芳');
  assert.equal(route('在客户列表中搜索王芳',{query:'李强'}).action,'CLARIFY');
});

import { filterSection } from '../section-search.mjs';
import { JSDOM } from 'jsdom';
test('filter receipt preserves row count before synchronous input handlers', t => {
  const dom = new JSDOM('<main><h1>列表</h1><input type="search"><table><tbody><tr><td>A</td></tr><tr><td>B</td></tr></tbody></table></main>', {url,runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const {window:w}=dom;
  Object.defineProperty(w.HTMLElement.prototype,'innerText',{get(){return this.textContent;}});
  w.HTMLElement.prototype.getClientRects=()=>[{}];
  w.document.querySelector('input').oninput=()=>w.document.querySelector('tr:last-child').remove();
  const run=w.eval('('+filterSection.toString()+')');
  assert.equal(run(url,'列表','A',false).rows,2);
  assert.equal(run(url,'列表','A',true).matches,1);
});
