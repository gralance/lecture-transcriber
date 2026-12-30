// XSS：所有把資料放進 innerHTML 的 escape 函式都要處理 & < > " '
import test from 'node:test';
import assert from 'node:assert/strict';
import { esc as webEsc } from '../js/common.js';
import { esc as pubEsc, md } from '../../public/common.js';
import { exportSession } from '../js/export.js';

const EVIL = `<img src=x onerror="alert(1)">'&`;
const SAFE = '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;&amp;';

test('esc（web / 個人版）跳脫 HTML 特殊字元與兩種引號', () => {
  for (const esc of [webEsc, pubEsc]) {
    assert.equal(esc(EVIL), SAFE);
    assert.equal(esc(null), '');
    assert.equal(esc(42), '42');
  }
});

test('md() 筆記：內容先跳脫，只產生白名單標籤', () => {
  const html = md(`# ${EVIL}\n- **${EVIL}**\n\`<script>\``);
  assert.ok(!/<img|<script/i.test(html), html);
  assert.match(html, /<h1>&lt;img/);
});

test('web 匯出 PDF（列印頁）：標題、課程、逐字稿都被跳脫', () => {
  const S = { title: EVIL, course: EVIL, createdAt: '2026-01-01T00:00:00Z', duration: 1, lines: [{ i: 0, start: 0, en: EVIL, zh: EVIL }] };
  const r = exportSession(S, 'pdf', { lang: 'both' });
  assert.ok(!r.data.includes('<img'), 'no raw <img>');
  assert.ok(r.data.includes(SAFE));
});
