import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { parseFrontmatter } from '../audit/requirements-consistency.mjs';
import { PLATFORM_INDEX } from '../check-requirements.mjs';

/**
 * 从 aiao-io/rxdb 的固定提交生成平台故事镜像索引（requirements/external/rxdb-platform-stories.json）。
 *
 * 用法：node scripts/requirements/sync-rxdb-platform-stories.mjs --rxdb <aiao-io/rxdb 本地检出> [--commit <sha>]
 * 默认提交是拆仓时的 rxdb 0.0.29 发布提交；换提交时同步更新需求文档里指向 rxdb 的固定提交链接。
 */
const DEFAULT_COMMIT = '3e75ddd35af44a056dc4794555642fde17c15e35';
const STORY_FILE = /^requirements\/stories\/(?:[\w-]+\/)*(US-\d+)-[^/]+\.md$/;

const { values } = parseArgs({
  options: { rxdb: { type: 'string' }, commit: { type: 'string', default: DEFAULT_COMMIT } }
});
if (!values.rxdb) throw new Error('缺少 --rxdb <aiao-io/rxdb 本地检出路径>');

const git = (...args) => execFileSync('git', ['-C', path.resolve(values.rxdb), ...args], { encoding: 'utf8' });
const commit = git('rev-parse', '--verify', `${values.commit}^{commit}`).trim();
const files = git('ls-tree', '-r', '--name-only', commit, 'requirements/stories').split('\n');

const entries = files.flatMap(file => {
  const match = STORY_FILE.exec(file);
  if (!match) return [];
  const fm = parseFrontmatter(git('show', `${commit}:${file}`));
  // 同目录下的证据、附录等配套文档没有 frontmatter id，不是故事
  if (!fm?.id) return [];
  if (fm.id !== match[1] || !fm.title) throw new Error(`${file}: frontmatter 的 id 与文件名不符或缺少 title`);
  return [{ id: fm.id, title: fm.title, path: file, url: `https://github.com/aiao-io/rxdb/blob/${commit}/${file}` }];
});
entries.sort((a, b) => Number(a.id.slice(3)) - Number(b.id.slice(3)));

await writeFile(PLATFORM_INDEX, `${JSON.stringify(entries, null, 2)}\n`);
process.stdout.write(`✅ ${entries.length} 条平台故事 → ${path.relative(process.cwd(), PLATFORM_INDEX)}\n`);
