import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { autolinkCandidates } from './rxdb-links.mjs';

const fixture = JSON.parse(await readFile(new URL('./fixtures/github-autolink-render.json', import.meta.url), 'utf8'));

const nonAscii = text => /[^\0-\x7f]/.test(text);
/** GitHub 给 www 自动链接补 http://，其余照写；href 里的非 ASCII 字符按 encodeURI 编码。 */
const asHref = raw => encodeURI(raw.startsWith('www.') ? `http://${raw}` : raw);

test(`裸 URL / www 自动链接的边界与 GitHub 实际渲染一致（${fixture.sampledAt} 用 gh api markdown 取样）`, () => {
  assert.ok(fixture.cases.length >= 20);
  for (const { markdown, hrefs } of fixture.cases) {
    const [first] = autolinkCandidates(markdown);
    assert.ok(first, markdown);
    const githubHref = hrefs[0];
    if (nonAscii(decodeURI(githubHref))) {
      // GitHub 把紧跟的非 ASCII 字符并进了 href：门禁这一侧也必须看到非 ASCII 尾巴，判成坏链接
      assert.ok(nonAscii(first.raw), `${markdown} → ${first.raw}`);
      assert.ok(githubHref.startsWith(asHref(first.raw)), `${markdown}：GitHub 的 href 应以 ${asHref(first.raw)} 开头`);
    } else {
      assert.equal(asHref(first.raw), githubHref, markdown);
    }
  }
});

test('被吞进同一个 href 的第二个 URL 拆出来单独返回', () => {
  const base = 'https://github.com/aiao-io/rxdb';
  assert.deepEqual(
    autolinkCandidates(`参考 ${base}/blob/x/a.md，${base}/blob/main/b.md 与 ${base}/pull/1,${base}/pull/2`).map(
      c => c.raw
    ),
    [`${base}/blob/x/a.md，`, `${base}/blob/main/b.md`, `${base}/pull/1`, `${base}/pull/2`]
  );
});
