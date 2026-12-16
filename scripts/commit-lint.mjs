#!/usr/bin/env node

/**
 * scripts/commit-lint.mjs
 *
 * 提交文案校验器，移植自 aiao-io/rxdb 的同名脚本，按本仓库裁剪。
 *
 * 三种模式：
 *   1. `commit-lint.mjs --message=…`  校验一条现成的文案。CI 用它校验 **PR 标题**；
 *   2. `commit-lint.mjs --range=A..B` 校验区间内**每一条**非 merge commit。CI 用它校验 **PR 内的全部提交**；
 *   3. `commit-lint.mjs <msg-file>`   git commit-msg 钩子：读文件里的那一条。
 *   没有任何输入时报用法并以 2 退出。rxdb 那边的「无参时比较 aiao-io/rxdb 上游」与分支白名单
 *   服务于它的 husky 钩子，本仓库没有，删掉了。
 *
 * CI（.github/workflows/pr-title.yml）1 和 2 都跑：仓库同时允许 squash、merge commit 与 rebase merge，
 * squash 的标题设置是 COMMIT_OR_PR_TITLE（PR 只有一个提交时用那个提交的标题），所以落进 main 的可能是
 * PR 标题，也可能是 PR 里任何一个提交的标题，两样都要合规。
 *
 * 校验规则：首行必须是 `<type>(<scope>)!?: subject` 或 `<type>!?: subject`（scope 可省略），
 * type / scope 取自 commit-convention.mjs；唯一的例外是 GitHub「Revert」按钮生成的 `Revert "…"`。
 * rxdb 还放行 `wip` / `Release` 开头的文案，那是给它本地 husky 钩子的中间提交用的；本仓库没有 husky，
 * 留着只会让 `WIP`、`Release xxx` 这样的标题混进 main，删掉了。
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import convention from './commit-convention.mjs';

/** GitHub「Revert」按钮生成的标题与提交说明：`Revert "<原标题>"`，整行就是这个形状。 */
const GITHUB_REVERT = /^Revert ".+"$/;

/**
 * 把不可见空白可视化，方便调试 commit msg 里的隐藏字符（中文输入法常见问题）。
 * @param {string} text 原始 commit message 第一行
 * @returns {string} 替换后的可读字符串
 */
export function visualizeWhitespace(text) {
  return text
    .replace(/ /g, '·') // Space → ·
    .replace(/\t/g, '→') // Tab → →
    .replace(/\n/g, '↵\n'); // Newline → ↵
}

/**
 * 用 type / scope 清单构造首行校验正则。
 *
 * 锚点是关键：`^…$` 保证 `[skip ci] fix(web): x` 这类前后缀不会被放行。scope 整段可省略
 * （Conventional Commits 本来就允许，本仓库历史里也有 `chore: …`），写了就必须在清单里。
 *
 * @param {{value: string}[]} types type 列表
 * @param {{value: string}[]} scopes scope 列表
 * @returns {RegExp} 匹配单行的锚定正则
 */
export function buildSubjectRegex(types, scopes) {
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const typeAlt = types.map(type => escape(type.value)).join('|');
  const scopeAlt = scopes.map(scope => escape(scope.value)).join('|');

  // 冒号后必须恰好一个 ASCII 空格再接非空描述，与 nx release 的 ConventionalCommitRegex（`: (?<description>.+)`）一致；
  // `feat(x):描述`、冒号后跟全角空格或制表符的标题，nx 会归成 __INVALID__（不升版，`!` 也会丢失）。
  return new RegExp(`^(?:${typeAlt})(?:\\((?:${scopeAlt})\\))?!?: \\S.*$`);
}

/**
 * 校验一条 commit message。
 *
 * @param {string} message 完整 commit message（可含 body）
 * @param {{types: {value: string}[], scopes: {value: string}[]}} config type / scope 清单
 * @returns {{ok: true} | {ok: false, firstLine: string}} 失败时带回首行，供调用方渲染错误
 */
export function validateCommitMessage(message, config) {
  const firstLine = message.split('\n')[0].trim();

  if (GITHUB_REVERT.test(firstLine)) return { ok: true };

  if (buildSubjectRegex(config.types, config.scopes).test(firstLine)) return { ok: true };

  return { ok: false, firstLine };
}

/**
 * 解析 `--flag=value` 或 `--flag value` 形式的选项。
 *
 * @param {string[]} argv 完整 argv
 * @param {string} flag 选项名，含前导 `--`
 * @param {string} hint 缺值时的报错示例
 * @returns {string | null} 选项值；未传返回 null
 */
export function parseOption(argv, flag, hint) {
  const index = argv.findIndex(arg => arg === flag || arg.startsWith(`${flag}=`));
  if (index === -1) return null;

  const value = argv[index].startsWith(`${flag}=`) ? argv[index].slice(flag.length + 1) : argv[index + 1];
  if (!value) throw new Error(`${flag} 需要一个参数，例如 ${hint}`);
  return value;
}

/**
 * 解析 `--range=A..B` 或 `--range A..B`。
 *
 * @param {string[]} argv 完整 argv
 * @returns {string | null} 区间字符串；未传返回 null
 */
export const parseRange = argv => parseOption(argv, '--range', '--range=main..HEAD');

/**
 * 解析 `--message=…` 或 `--message …`。
 *
 * @param {string[]} argv 完整 argv
 * @returns {string | null} 待校验文案；未传返回 null
 */
export const parseMessage = argv => parseOption(argv, '--message', '--message="feat(web): 标题"');

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });

/**
 * 解析 `%H %B%x00` 格式的 git log 输出。
 *
 * 用 NUL 分隔而不是换行：commit message 本身是多行的，换行分隔会把一条拆成多条。
 *
 * @param {string} raw `git log --pretty=format:%H %B%x00` 的原始输出
 * @returns {{sha: string, message: string}[]} 由新到旧
 */
export function parseCommitLog(raw) {
  return raw
    .split('\0')
    .map(chunk => chunk.trim())
    .filter(Boolean)
    .map(chunk => {
      const separator = chunk.indexOf(' ');
      // 空 message 的提交 trim 完只剩一个 sha，找不到分隔空格。
      // 不特判的话 slice(0, -1) 会砍掉 sha 最后一位，再把整个 sha 当成 message
      // 送去校验 —— 报出来的是「40 位十六进制不合规」，完全指不到真正的毛病。
      if (separator === -1) return { sha: chunk, message: '' };
      return { sha: chunk.slice(0, separator), message: chunk.slice(separator + 1).trim() };
    });
}

/**
 * 列出区间内所有非 merge commit 的完整 message。
 *
 * @param {string} range 形如 `main..HEAD`
 * @returns {{sha: string, message: string}[]} 由新到旧
 */
export function listCommitsInRange(range) {
  return parseCommitLog(git('log', '--no-merges', '--pretty=format:%H %B%x00', range));
}

/**
 * 渲染一条失败信息（保留原有的可视化空白输出，中文输入法的全角空格全靠它）。
 * @param {string} firstLine 违规提交的首行
 * @param {string} message 完整 message
 * @param {string} allowedTypes 供提示的 type 列表
 * @param {string} allowedScopes 供提示的 scope 列表
 */
function reportFailure(firstLine, message, allowedTypes, allowedScopes) {
  console.log(
    '[Error]: Oh no! 😦 Your commit message does not follow the convention.\n' +
      '-------------------------------------------------------------------\n' +
      'First line (with visible whitespace):\n' +
      `  ${visualizeWhitespace(firstLine)}\n` +
      '-------------------------------------------------------------------\n' +
      'Full message:\n' +
      message +
      '\n-------------------------------------------------------------------' +
      '\n\n 👉️ Convention: type(scope): subject'
  );
  console.log('\nRequired format:');
  console.log('  type(scope): subject');
  console.log('  BLANK LINE');
  console.log('  body (optional)');
  console.log('\n');
  console.log(`✅ Allowed types: ${allowedTypes}`);
  console.log(`✅ Allowed scopes (optional): ${allowedScopes}`);
  console.log('✅ Allowed exception: Revert "<original title>" (generated by GitHub)');
  console.log(
    '\n📝 EXAMPLES:\n' +
      '  feat(web): add box selection to the canvas\n' +
      '  fix(agent)!: breaking change should have exclamation mark\n' +
      '  chore: housekeeping without a scope\n'
  );
}

const main = () => {
  console.log('🐟🐟🐟 Validating git commit message 🐟🐟🐟');

  const allowedTypes = convention.types.map(type => type.value).join('|');
  const allowedScopes = convention.scopes.map(scope => scope.value).join('|');

  // ---- CI 模式（PR 标题）：单条现成文案 ---------------------------------
  const message = parseMessage(process.argv);
  if (message !== null) {
    const result = validateCommitMessage(message, convention);
    if (result.ok) {
      console.log(`Commit ACCEPTED 👍  ${message}`);
      return 0;
    }
    console.log('PR 标题可能成为 squash merge 后落在 main 上的提交说明，必须合规。\n');
    reportFailure(result.firstLine, message, allowedTypes, allowedScopes);
    return 1;
  }

  const range = parseRange(process.argv);

  // ---- 区间模式：逐条校验 -----------------------------------------------
  if (range !== null) {
    const commits = listCommitsInRange(range);
    if (commits.length === 0) {
      console.log(`区间 ${range} 内没有非 merge commit，跳过。`);
      return 0;
    }

    const failures = commits.filter(commit => !validateCommitMessage(commit.message, convention).ok);
    console.log(`区间 ${range}：${commits.length} 条 commit，${failures.length} 条不合规。`);

    for (const commit of failures) {
      console.log(`\n❌ ${commit.sha.slice(0, 8)}`);
      reportFailure(commit.message.split('\n')[0].trim(), commit.message, allowedTypes, allowedScopes);
    }

    if (failures.length > 0) return 1;
    console.log('Commit ACCEPTED 👍');
    return 0;
  }

  // ---- commit-msg 钩子：读文件里的那一条（git 写进去的 `#` 注释行不算文案）--------
  const commitMsgFile = process.argv[2];
  if (!commitMsgFile) {
    console.error('用法：commit-lint.mjs --message=<文案> | --range=<A..B> | <commit-msg 文件>');
    return 2;
  }
  const gitMessage = fs
    .readFileSync(commitMsgFile, 'utf8')
    .split('\n')
    .filter(line => !line.startsWith('#'))
    .join('\n')
    .trim();

  const result = validateCommitMessage(gitMessage, convention);
  if (result.ok) {
    console.log('Commit ACCEPTED 👍');
    return 0;
  }

  reportFailure(result.firstLine, gitMessage, allowedTypes, allowedScopes);
  return 1;
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
