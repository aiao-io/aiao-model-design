/**
 * scripts/audit/rxdb-links.mjs
 *
 * 找出需求文档里指向 aiao-io/rxdb 的链接，并按登记的固定提交判定。
 *
 * 链接用 GFM 解析器提取，不用手写正则切 Markdown：GitHub 会渲染成链接的写法，门禁就查到同样的链接。
 *   - `link` / `image` / `definition` 节点：行内链接、图片、引用式定义、`<…>` 自动链接直接取 `url`；
 *   - GFM 的裸 URL / www 自动链接也是 `link` 节点。GitHub 渲染时要遇到空白或 `<` 才结束，紧跟在后面的全角标点、
 *     中文正文都会并进 href（fixtures/github-autolink-render.json 是 gh api markdown 的实测）。所以对它的源文本：
 *     在每个 URL 起点切开（被吞进同一个 href 的第二个 URL 单独检查），遇到空白或 `<` 结束，再去掉结尾的 ASCII 标点；
 *     切出来的 rxdb URL 还带着非 ASCII 尾巴，就是 GitHub 上的坏链接，报出来并提示怎么改；
 *   - `html` 节点取 `href` / `src` 属性；
 *   - `code` / `inlineCode` 节点与 frontmatter 的字符串值不会渲染成链接，同样按文本规则补扫。
 * 文本规则（代码与 frontmatter，不会被渲染成链接）：在每个 github.com / raw.githubusercontent.com 起点（协议、`//`、
 * `www.` 可选）开始，遇到空白、任何非 ASCII 字符、`<`、`>`、引号、反引号或下一个 URL 的起点就截止，再去掉结尾的
 * ASCII 标点（`)`、`]` 按括号配平）。
 *
 * 判定统一用 `new URL()`：协议相对的 `//…` 按 https 补全，host 转小写、`www.` 视为同一 host，分类看归一化后的
 * `pathname`（`pull/275/../../blob/main/a.md`、`%2e%2e` 这类伪装会还原成真正指向的文件），路径前两段（不区分大小写）
 * 必须是 aiao-io/rxdb。文件引用（`blob` / `tree` / `raw`，含不带路径的 `tree/<ref>`，以及 raw.githubusercontent.com）
 * 必须钉登记过的提交；仓库根、`pull/<N>`（及白名单子页 files / commits / checks）、`issues/<N>`、`commit/<40 位 SHA>`
 * 放行；其余一律报「无法识别」。
 */

import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { visit } from 'unist-util-visit';
import { parseDocument, visit as visitYaml } from 'yaml';

const HOSTS = new Set(['github.com', 'raw.githubusercontent.com']);

/** `pull/<N>` 后面允许的 GitHub 子页（只多一段）；`issues/<N>` 不带子页。 */
const PULL_SUBPAGES = new Set(['files', 'commits', 'checks']);

/** 文本里 URL 的起点：带协议或 `//` 时前面不限；省略协议时 host 前面不能是字母数字、`.`、`-`、`/`。 */
const TEXT_URL_START =
  /(?:(?:https?:)?\/\/(?:www\.)?|(?<![A-Za-z0-9./-])(?:www\.)?)(?:github\.com|raw\.githubusercontent\.com)\//gi;

/** 文本 URL 在这些字符处截止：空白、任何非 ASCII 字符、尖括号、引号、反引号。 */
const TEXT_URL_STOP = /[\s<>"'`]|[^\0-\x7f]/;

/** URL 结尾反复去掉的 ASCII 标点与 markdown 强调符号。 */
const TRAILING_PUNCTUATION = /[.,;:!?*_'"]$/;

/** HTML 片段里的 href / src 属性值。 */
const HTML_URL_ATTRIBUTE = /\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

const lineAt = (text, offset) => text.slice(0, offset).split('\n').length;

/** 去掉 URL 结尾的标点；`)`、`]` 只在 URL 里没有对应左括号时才去掉（GFM 的括号配平规则）。 */
function trimUrlTail(url) {
  const count = (text, char) => text.split(char).length - 1;
  let trimmed = url;
  for (;;) {
    const last = trimmed.at(-1);
    const unbalanced =
      (last === ')' && count(trimmed, ')') > count(trimmed, '(')) ||
      (last === ']' && count(trimmed, ']') > count(trimmed, '['));
    if (last === undefined || (!TRAILING_PUNCTUATION.test(last) && !unbalanced)) return trimmed;
    trimmed = trimmed.slice(0, -1);
  }
}

/** 从每个 github URL 起点切到 `stop` 命中的字符或下一个起点，去掉结尾标点，返回 `{ raw, index }`。 */
function splitUrls(text, stop) {
  const starts = [...text.matchAll(TEXT_URL_START)].map(match => match.index);
  return starts.map((start, i) => {
    const limit = starts[i + 1] ?? text.length;
    let end = start;
    while (end < limit && !stop.test(text[end])) end++;
    return { raw: trimUrlTail(text.slice(start, end)), index: start };
  });
}

/** 文本规则：代码与 frontmatter 里的 URL，遇到空白、非 ASCII、尖括号、引号、反引号截止。 */
const textUrls = text => splitUrls(text, TEXT_URL_STOP);

/** 自动链接规则：照 GitHub 的渲染，只在空白或 `<` 处结束，非 ASCII 字符留在 URL 里。 */
const autolinkUrls = text => splitUrls(text, /[\s<]/);

const NON_ASCII = /[^\0-\x7f]/;

/**
 * 判定一个 URL。不是 aiao-io/rxdb 的返回 null。
 *
 * @returns {'ok' | 'unpinned' | 'unknown' | null}
 */
export function classifyRxdbUrl(raw, rxdbCommits) {
  const hostFirst = /^(?:www\.)?(?:github\.com|raw\.githubusercontent\.com)\//i.test(raw);
  const value =
    raw.startsWith('//') ? `https:${raw}`
    : hostFirst ? `https://${raw}`
    : raw;
  if (!/^https?:\/\//i.test(value)) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    // 看着像 github 链接却解析不了：不能当成「与 rxdb 无关」放过
    return /^https?:\/\/(?:www\.)?(?:github\.com|raw\.githubusercontent\.com)\//i.test(value) ? 'unknown' : null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (!HOSTS.has(host)) return null;
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments[0]?.toLowerCase() !== 'aiao-io' || segments[1]?.toLowerCase() !== 'rxdb') return null;
  const rest = segments.slice(2);
  if (host === 'raw.githubusercontent.com') return rxdbCommits.includes(rest[0]) ? 'ok' : 'unpinned';
  if (rest.length === 0) return 'ok';
  const [kind, ref] = [rest[0].toLowerCase(), rest[1]];
  if (['blob', 'tree', 'raw'].includes(kind)) return rxdbCommits.includes(ref) ? 'ok' : 'unpinned';
  if (kind === 'pull' && /^\d+$/.test(ref) && (rest.length === 2 || (rest.length === 3 && PULL_SUBPAGES.has(rest[2]))))
    return 'ok';
  if (kind === 'issues' && rest.length === 2 && /^\d+$/.test(ref)) return 'ok';
  if (kind === 'commit' && rest.length === 2 && /^[0-9a-f]{40}$/.test(ref)) return 'ok';
  return 'unknown';
}

/** frontmatter 的位置：`---` 之间的 YAML 正文与它在全文里的起点。 */
function frontmatterOf(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  return match ? { yaml: match[1], start: match[0].indexOf(match[1]), end: match[0].length } : null;
}

/** 列出文档里所有候选 URL：`{ raw, offset }`，offset 是在全文里的位置。 */
function candidateUrls(text) {
  const found = [];
  const frontmatter = frontmatterOf(text);
  let body = text;
  if (frontmatter) {
    const doc = parseDocument(frontmatter.yaml);
    if (doc.errors.length > 0) return { found, invalidFrontmatter: true };
    visitYaml(doc, {
      Scalar(_key, node) {
        if (typeof node.value === 'string')
          for (const { raw } of textUrls(node.value)) found.push({ raw, offset: frontmatter.start + node.range[0] });
      }
    });
    // 保留换行与长度，解析器给出的位置仍然对应原文
    body = text.slice(0, frontmatter.end).replace(/[^\n]/g, ' ') + text.slice(frontmatter.end);
  }
  const tree = fromMarkdown(body, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  visit(tree, node => {
    const start = node.position?.start.offset;
    if (start === undefined) return;
    const source = body.slice(start, node.position.end.offset);
    if (node.type === 'link' && !/^[[<]/.test(source))
      for (const { raw, index } of autolinkUrls(source)) found.push({ raw, offset: start + index, autolink: true });
    else if (['link', 'image', 'definition'].includes(node.type)) found.push({ raw: node.url, offset: start });
    else if (node.type === 'html')
      for (const match of node.value.matchAll(HTML_URL_ATTRIBUTE))
        found.push({ raw: match[1] ?? match[2] ?? match[3], offset: start + match.index });
    else if (node.type === 'code' || node.type === 'inlineCode') {
      const valueStart = node.type === 'code' ? body.indexOf(node.value, start) : start;
      for (const { raw, index } of textUrls(node.value))
        found.push({ raw, offset: (valueStart < 0 ? start : valueStart) + index });
    }
  });
  return { found, invalidFrontmatter: false };
}

/**
 * 裸 URL / www 自动链接切出来的 URL（每个 URL 起点各一条，带着 GitHub 会并进 href 的非 ASCII 尾巴）。
 *
 * @param {string} markdown Markdown 正文
 * @returns {{ raw: string, offset: number }[]}
 */
export function autolinkCandidates(markdown) {
  return candidateUrls(markdown)
    .found.filter(item => item.autolink)
    .map(({ raw, offset }) => ({ raw, offset }));
}

/** 判定一条候选：自动链接带着非 ASCII 尾巴、且确实是 rxdb 链接时判成坏链接。 */
function verdict({ raw, autolink }, rxdbCommits) {
  if (!autolink || !NON_ASCII.test(raw)) return classifyRxdbUrl(raw, rxdbCommits);
  const head = trimUrlTail(raw.slice(0, raw.search(NON_ASCII)));
  return classifyRxdbUrl(head, rxdbCommits) === null ? null : 'broken';
}

/**
 * 找出文档里没钉登记提交的 rxdb 文件链接、无法识别的 rxdb 链接，以及 GitHub 上会渲染成坏链接的 rxdb 裸 URL。
 *
 * @param {{ rel: string, text: string }} doc 文档（rel 用于报错）
 * @param {string[]} rxdbCommits 登记过的 rxdb 固定提交
 * @returns {string[]} 形如 `README.md:12: 指向 aiao-io/rxdb 的文件链接必须钉登记过的固定提交 → <URL>`
 */
export function rxdbLinkProblems(doc, rxdbCommits) {
  const { found, invalidFrontmatter } = candidateUrls(doc.text);
  if (invalidFrontmatter) return [`${doc.rel}:1: frontmatter 无法解析为 YAML，其中的 rxdb 链接无法检查`];
  return found
    .sort((a, b) => a.offset - b.offset)
    .flatMap(item => {
      const { raw, offset } = item;
      const kind = verdict(item, rxdbCommits);
      const where = `${doc.rel}:${lineAt(doc.text, offset)}`;
      if (kind === 'broken')
        return [
          `${where}: 坏链接（在 URL 后加空格，或改用 <…> / [文字](URL) 写法）：GitHub 会把紧跟在 URL 后面的非 ASCII 字符一起渲染进链接 → ${raw}`
        ];
      if (kind === 'unpinned') return [`${where}: 指向 aiao-io/rxdb 的文件链接必须钉登记过的固定提交 → ${raw}`];
      if (kind === 'unknown')
        return [
          `${where}: 无法识别的 aiao-io/rxdb 链接（文件链接要钉登记的提交；只放行仓库根、pull/<N>、issues/<N>、commit/<40 位 SHA>）→ ${raw}`
        ];
      return [];
    });
}
