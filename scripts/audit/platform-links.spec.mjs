import assert from 'node:assert/strict';
import { test } from 'node:test';

import { normalizeLine } from './platform-links.mjs';

test('逐行预处理：解码命名与数字实体、反斜杠换成斜杠、只解码不保留字符的 %XX、删掉制表符、换行与回车', () => {
  assert.equal(normalizeLine('&#104;ttps:&#x2F;&#47;a&sol;b&amp;c').text, 'https://a/b&c');
  assert.equal(normalizeLine('a\\b\\c').text, 'a/b/c');
  assert.equal(normalizeLine('%61%2D%2e%7E%2F%20%E4%B8%AD').text, 'a-.~%2F%20%E4%B8%AD');
  assert.equal(normalizeLine('&unknown; &#xZZ;').text, '&unknown; &#xZZ;');
  assert.equal(normalizeLine('a\tb\rc&NewLine;d&#10;e').text, 'abcde');
});

test('解码后的每个字符都能对回原文的位置', () => {
  const { text, origin } = normalizeLine('x&#47;%61\\y');
  assert.equal(text, 'x/a/y');
  assert.deepEqual(origin, [
    [0, 1],
    [1, 6],
    [6, 9],
    [9, 10],
    [10, 11]
  ]);
});

test('实体先于反斜杠与百分号解码：&#37;61 → %61 → a，&#92; → \\ → /', () => {
  assert.equal(normalizeLine('&#37;61').text, 'a');
  assert.equal(normalizeLine('&#92;').text, '/');
});
