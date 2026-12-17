/**
 * scripts/audit/platform-links.mjs
 *
 * 需求文档里指向平台仓库的引用必须钉登记过的提交。平台仓库是 aiao-io/aiao（0.0.30 起）与拆仓来源 aiao-io/rxdb
 * （0.0.29 及更早），每个仓库各有一份登记的提交。门禁在原文上逐行做 fail closed 扫描，不解析 Markdown /
 * HTML：文档里（含模板、frontmatter、代码块）出现的每一处 `github.com/aiao-io/<平台仓库>` 或
 * `raw.githubusercontent.com/aiao-io/<平台仓库>` 都检查，不论写法，也不论 GitHub 会不会把它渲染成链接。
 *
 * 1. 预处理（逐行，保证行号准确）：解码 HTML 实体（命名与数字）→ 删掉制表符、换行、回车（浏览器解析 URL 时会删，
 *    换行只可能来自 `&NewLine;` / `&#10;` 这类实体）→
 *    `\` 换成 `/` → `%XX` 里属于 ASCII 字母、数字、`-._~` 的解码回原字符。只在这份副本上扫描，报错显示原文。
 * 2. 找主机：主机比较前按浏览器的规则归一化（全角字符、`。`、软连字符、百分号编码的 UTF-8 都会被浏览器还原成
 *    ASCII 主机名），之后必须恰好是 `github.com`、`www.github.com` 或 `raw.githubusercontent.com`（前面不能紧挨字母、
 *    数字、`.`、`-`，末尾可带一个 `.`，可带端口），后面紧跟 `/`。协议有无都匹配；每处主机单独判定。
 * 3. 读路径段：连续的 `/` 折叠；段一直读到边界字符为止。边界是 `/`、ASCII 空白、`?`、`#` 与 ASCII 定界符
 *    ``< > " ' ` ( ) [ ] { } |``，段里的非 ASCII 字符和 `%` 都算段的一部分；判定前对每段做百分号解码。
 *    前两段（不区分大小写）是 aiao-io / 登记的平台仓库名才算平台仓库，`rxdb-test`、`aiao.git`、`aiao-desktop` 不算。
 * 4. 点段：从主机后的 `/` 一直到 ASCII 空白、`?`、`#` 为止（定界符不截断：GitHub 的裸 URL 自动链接会把
 *    `'`、`)`、`>` 等一并放进 href），只要出现 `.` / `..`（含解码后的 `%2e`），且原路径或解析点段后的路径属于平台仓库，
 *    就报错。
 * 5. 判定：仓库根放行；`blob` / `tree` / `raw` / `blame` 与 raw.githubusercontent.com 的 ref 必须是登记过的 40 位
 *    SHA（登记在该仓库名下；只有模板允许写成 `<…>` 或 `XXX`）；`pull/<N>`（及子页 files / commits / checks）、`issues/<N>`、
 *    `commit/<40 位 SHA>`、`actions/runs/<N>` 放行；其余一律报「无法识别」。
 */

import { Buffer } from 'node:buffer';
import { domainToASCII } from 'node:url';

import { decodeHTML } from 'entities';

const HOSTS = new Set(['github.com', 'www.github.com', 'raw.githubusercontent.com']);
const RAW_HOST = 'raw.githubusercontent.com';
const FILE_KINDS = new Set(['blob', 'tree', 'raw', 'blame']);
const PULL_SUBPAGES = new Set(['files', 'commits', 'checks']);
const DELIMITERS = new Set(['<', '>', '"', "'", '`', '(', ')', '[', ']', '{', '}', '|']);
const ENTITY = /&(?:#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);?/y;
const UNRESERVED = /^[A-Za-z0-9._~-]$/;
const HEX = /^[0-9A-Fa-f]{2}$/;
const DIGITS = /^[0-9]+$/;
const SHA = /^[0-9a-f]{40}$/i;
const PLACEHOLDER_REF = /^(?:<[^<>\s/]+>|XXX)$/;
const REPO_NAME_CHAR = /^[A-Za-z0-9._-]$/;
/** 报错片段往前带上协议、`//`、userinfo 时允许的字符。 */
const SCHEME_CHAR = /^[A-Za-z0-9+.:/@%_~-]$/;

const FIX_PIN = '把 ref 换成 PLATFORM_COMMITS 里为该仓库登记的 40 位 SHA';
const FIX_PAGE =
  '只放行仓库根、pull/<N>（及 /files、/commits、/checks）、issues/<N>、commit/<40 位 SHA>、actions/runs/<N>；' +
  '文件引用要钉登记的提交。URL 后紧跟的文字会被读进路径：在 URL 后加空格，或改用 <URL>、[文字](URL)';
const FIX_DOT = '请写成不含 . / .. 的规范路径';

/**
 * 逐行预处理：解码 HTML 实体、删掉制表符 / 换行 / 回车、`\` 换成 `/`、解码不保留字符的 `%XX`。
 *
 * @param line 原文的一行
 * @returns `text` 是预处理后的副本；`origin[i]` 是 `text[i]` 在原文里对应的 `[起, 止)` 区间
 */
export function normalizeLine(line) {
  return decodeUnreserved(cleanSeparators(decodeEntities(line)));
}

/**
 * 检查一份文档里每一处平台仓库引用。
 *
 * @param doc `rel` 为报错用的相对路径，`text` 为原文；`rel` 以 `.template.md` 结尾的模板允许 ref 写占位符
 * @param platformCommits 平台仓库名（aiao-io 下，小写）→ 该仓库登记过的固定提交（40 位小写 SHA）
 * @returns 报错，每条形如 `文件:行号: 说明 → 原文片段`
 */
export function platformLinkProblems(doc, platformCommits) {
  const commits = new Map(Object.entries(platformCommits).map(([repo, shas]) => [repo, new Set(shas)]));
  const options = { commits, allowPlaceholders: doc.rel.endsWith('.template.md') };
  return doc.text
    .split('\n')
    .flatMap((line, index) =>
      lineProblems(line, options).map(({ message, snippet }) => `${doc.rel}:${index + 1}: ${message} → ${snippet}`)
    );
}

function lineProblems(line, options) {
  const { text, origin } = normalizeLine(line);
  return hostMatches(text).flatMap(match => {
    const finding = judge(text, match, options);
    const { start } = match;
    if (!finding) return [];
    let from = start;
    while (from > 0 && SCHEME_CHAR.test(text[from - 1])) from--;
    return [{ message: finding.message, snippet: line.slice(origin[from][0], origin[finding.end - 1][1]) }];
  });
}

/** 预处理后的一行里每一处主机：`start` 是主机起点，`path` 是主机（及端口）后面那个 `/` 的位置。 */
function hostMatches(text) {
  const view = hostView(text);
  const matches = [];
  for (let k = 0; k < view.chars.length; k++) {
    if (!isHostChar(view.chars[k]) || (k > 0 && isHostChar(view.chars[k - 1]))) continue;
    let end = k;
    while (end < view.chars.length && isHostChar(view.chars[end])) end++;
    const run = view.chars.slice(k, end).join('');
    const host = run.endsWith('.') ? run.slice(0, -1) : run;
    const path = HOSTS.has(host) ? pathStart(text, end < view.chars.length ? view.at[end] : text.length) : -1;
    if (path !== -1) matches.push({ start: view.at[k], path, raw: host === RAW_HOST });
    k = end - 1;
  }
  return matches;
}

function isHostChar(c) {
  return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c === '.' || c === '-';
}

/** 主机后面可带 `:端口`，然后必须是 `/`；返回 `/` 的位置，不是则 -1。 */
function pathStart(text, from) {
  let i = from;
  if (text[i] === ':') {
    i++;
    while (text[i] >= '0' && text[i] <= '9') i++;
  }
  return text[i] === '/' ? i : -1;
}

/**
 * 主机比较用的视图：逐字符按浏览器的主机名规则（UTS #46）映射，百分号编码先按 UTF-8 解码。
 * `chars[k]` 是映射后的单个 UTF-16 单元，`at[k]` 是它来自 `text` 的位置；被浏览器忽略的字符（如软连字符）不进视图。
 */
function hostView(text) {
  const chars = [];
  const at = [];
  const push = (value, index) => {
    for (const unit of value) {
      for (let j = 0; j < unit.length; j++) {
        chars.push(unit[j]);
        at.push(index);
      }
    }
  };
  for (let i = 0; i < text.length;) {
    const run = percentRunEnd(text, i);
    if (run > i) {
      for (const ch of percentDecode(text.slice(i, run))) push(foldHostChar(ch), i);
      i = run;
      continue;
    }
    const ch = String.fromCodePoint(text.codePointAt(i));
    push(foldHostChar(ch), i);
    i += ch.length;
  }
  return { chars, at };
}

const foldCache = new Map();

/** 单个字符按浏览器的主机名映射：能映射成 ASCII 就返回映射结果（被忽略的字符返回空串），否则原样返回。 */
function foldHostChar(ch) {
  if (ch.charCodeAt(0) < 0x80) return ch.toLowerCase();
  if (!foldCache.has(ch)) {
    const mapped = domainToASCII(`a${ch}b`);
    const ascii = mapped.startsWith('a') && mapped.endsWith('b') && !mapped.startsWith('xn--');
    foldCache.set(ch, ascii ? mapped.slice(1, -1) : ch);
  }
  return foldCache.get(ch);
}

function judge(text, { path, raw }, options) {
  const read = readSegments(text, path, options.allowPlaceholders);
  const segments = read.segments.map(percentDecode);
  const span = dotSpan(text, path);
  const repo = platformRepo(segments, options.commits);
  const dotRepo = repo ?? platformRepo(span.resolved, options.commits);
  if (span.hasDot && dotRepo)
    return { message: `点段出现在 aiao-io/${dotRepo} 引用的路径里，无法确定指向哪里，${FIX_DOT}`, end: span.end };
  if (!repo) return null;
  const kind = classify(segments, read.segments, raw, repo, options);
  if (kind === 'unpinned')
    return { message: `指向 aiao-io/${repo} 文件的引用必须钉登记过的提交，${FIX_PIN}`, end: read.end };
  if (kind === 'unknown') return { message: `无法识别的 aiao-io/${repo} 引用：${FIX_PAGE}`, end: read.end };
  return null;
}

/** owner 是 aiao-io，repo 段开头的仓库名字符恰好是某个登记的平台仓库名（不区分大小写）；返回该仓库名，否则 null。 */
function platformRepo(segments, commits) {
  if (segments.length < 2 || segments[0].toLowerCase() !== 'aiao-io') return null;
  let name = '';
  for (const ch of segments[1]) {
    if (!REPO_NAME_CHAR.test(ch)) break;
    name += ch;
  }
  name = name.toLowerCase();
  return commits.has(name) ? name : null;
}

function classify(segments, rawSegments, rawHost, repo, { commits, allowPlaceholders }) {
  if (segments[1].toLowerCase() !== repo) return 'unknown';
  const rest = segments.slice(2);
  const pinned = index =>
    commits.get(repo).has(rest[index]) || (allowPlaceholders && PLACEHOLDER_REF.test(rawSegments[index + 2] ?? '')) ?
      'ok'
    : 'unpinned';
  if (rest.length === 0) return 'ok';
  if (rawHost) return pinned(0);
  return pageKind(rest, pinned);
}

function pageKind(rest, pinned) {
  const [kind, id, sub] = rest;
  if (FILE_KINDS.has(kind.toLowerCase())) return pinned(1);
  if (kind === 'pull' && DIGITS.test(id ?? '') && (rest.length === 2 || (rest.length === 3 && PULL_SUBPAGES.has(sub))))
    return 'ok';
  if (kind === 'issues' && rest.length === 2 && DIGITS.test(id)) return 'ok';
  if (kind === 'commit' && rest.length === 2 && SHA.test(id)) return 'ok';
  if (kind === 'actions' && id === 'runs' && rest.length === 3 && DIGITS.test(sub)) return 'ok';
  return 'unknown';
}

/**
 * 从主机后的 `/` 起读路径段：连续的 `/` 折叠，段读到边界字符为止。模板里允许段内出现 `<占位>`。
 * 返回原样的段（未解码）与读到的位置。
 */
function readSegments(text, from, allowPlaceholders) {
  const segments = [];
  let i = from;
  while (i < text.length) {
    if (text[i] === '/') {
      i++;
      continue;
    }
    const start = i;
    i = segmentEnd(text, i, allowPlaceholders);
    if (i === start) break;
    segments.push(text.slice(start, i));
  }
  return { segments, end: i };
}

function segmentEnd(text, from, allowPlaceholders) {
  let i = from;
  while (i < text.length && text[i] !== '/' && text[i] !== '?' && text[i] !== '#' && !isSpace(text[i])) {
    if (text[i] === '<' && allowPlaceholders) {
      const close = placeholderEnd(text, i);
      if (close === -1) break;
      i = close;
      continue;
    }
    if (DELIMITERS.has(text[i])) break;
    i++;
  }
  return i;
}

/** `<…>` 占位符（中间不含空白、`/`、尖括号）的结束位置，不是占位符返回 -1。 */
function placeholderEnd(text, from) {
  for (let i = from + 1; i < text.length; i++) {
    if (text[i] === '>') return i > from + 1 ? i + 1 : -1;
    if (text[i] === '<' || text[i] === '/' || isSpace(text[i])) return -1;
  }
  return -1;
}

/**
 * 点段检查的范围：从主机后的 `/` 到 ASCII 空白、`?`、`#` 为止。返回是否出现点段、按 URL 规则解析点段后
 * （再折叠空段）的路径，以及范围终点。
 */
function dotSpan(text, from) {
  let end = from;
  while (end < text.length && !isSpace(text[end]) && text[end] !== '?' && text[end] !== '#') end++;
  const stack = [];
  let hasDot = false;
  for (const piece of text
    .slice(from + 1, end)
    .split('/')
    .map(percentDecode)) {
    if (piece === '.' || piece === '..') {
      hasDot = true;
      if (piece === '..') stack.pop();
      continue;
    }
    stack.push(piece);
  }
  return { hasDot, resolved: stack.filter(Boolean), end };
}

function isSpace(c) {
  return c === ' ' || c === '\n' || c === '\f' || c === '\v';
}

/** 一串连续 `%XX` 的终点；`from` 处不是 `%XX` 时返回 `from`。 */
function percentRunEnd(text, from) {
  let i = from;
  while (text[i] === '%' && HEX.test(text.slice(i + 1, i + 3))) i += 3;
  return i;
}

/** 把 `%XX` 按 UTF-8 解码一次；不成对的字节变成 U+FFFD，不会抛错。 */
function percentDecode(value) {
  if (!value.includes('%')) return value;
  const bytes = [];
  for (let i = 0; i < value.length;) {
    if (value[i] === '%' && HEX.test(value.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(value.slice(i + 1, i + 3), 16));
      i += 3;
      continue;
    }
    const ch = String.fromCodePoint(value.codePointAt(i));
    bytes.push(...Buffer.from(ch, 'utf8'));
    i += ch.length;
  }
  return Buffer.from(bytes).toString('utf8');
}

/** 解码 HTML 实体，每个解出的字符都对回实体在原文里的整个区间。 */
function decodeEntities(line) {
  const units = [];
  for (let i = 0; i < line.length;) {
    ENTITY.lastIndex = i;
    const entity = line[i] === '&' ? ENTITY.exec(line) : null;
    const decoded = entity ? decodeHTML(entity[0]) : null;
    if (decoded !== null && decoded !== entity[0]) {
      pushUnits(units, decoded, i, i + entity[0].length);
      i += entity[0].length;
      continue;
    }
    units.push({ ch: line[i], from: i, to: i + 1 });
    i++;
  }
  return units;
}

function cleanSeparators(units) {
  return units.flatMap(unit => {
    if (unit.ch === '\t' || unit.ch === '\n' || unit.ch === '\r') return [];
    return [unit.ch === '\\' ? { ...unit, ch: '/' } : unit];
  });
}

function decodeUnreserved(units) {
  const out = [];
  for (let i = 0; i < units.length; i++) {
    const hex = units[i].ch === '%' ? `${units[i + 1]?.ch ?? ''}${units[i + 2]?.ch ?? ''}` : '';
    const ch = HEX.test(hex) ? String.fromCharCode(Number.parseInt(hex, 16)) : '';
    if (UNRESERVED.test(ch)) {
      out.push({ ch, from: units[i].from, to: units[i + 2].to });
      i += 2;
      continue;
    }
    out.push(units[i]);
  }
  return { text: out.map(unit => unit.ch).join(''), origin: out.map(unit => [unit.from, unit.to]) };
}

function pushUnits(units, value, from, to) {
  for (let j = 0; j < value.length; j++) units.push({ ch: value[j], from, to });
}
