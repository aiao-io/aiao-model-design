import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { parseFrontmatter } from '../audit/requirements-consistency.mjs';
import { PLATFORM_INDEX } from '../check-requirements.mjs';

/**
 * 从 aiao-io/aiao 的固定提交生成平台故事镜像索引（requirements/external/rx-platform-stories.json）。
 *
 * 用法：node scripts/requirements/sync-rx-platform-stories.mjs --aiao <aiao-io/aiao 本地检出> [--commit <sha>]
 * 默认提交是 aiao-io/aiao 的 0.0.31 发布提交（tag v0.0.31）；换提交时把它登记进 check-requirements.mjs 的
 * `PLATFORM_COMMITS.aiao`，并同步更新需求文档里指向平台故事的固定提交链接。
 */
const DEFAULT_COMMIT = '595bb8c7383fca991c764b31726fa9299261c511';
const STORY_FILE = /^requirements\/stories\/(?:[\w-]+\/)*(US-\d+)-[^/]+\.md$/;

const { values } = parseArgs({
  options: { aiao: { type: 'string' }, commit: { type: 'string', default: DEFAULT_COMMIT } }
});
if (!values.aiao) throw new Error('缺少 --aiao <aiao-io/aiao 本地检出路径>');

const git = (...args) => execFileSync('git', ['-C', path.resolve(values.aiao), ...args], { encoding: 'utf8' });
const commit = git('rev-parse', '--verify', `${values.commit}^{commit}`).trim();
const files = git('ls-tree', '-r', '--name-only', commit, 'requirements/stories').split('\n');

const entries = files.flatMap(file => {
  const match = STORY_FILE.exec(file);
  if (!match) return [];
  const fm = parseFrontmatter(git('show', `${commit}:${file}`));
  // 同目录下的证据、附录等配套文档没有 frontmatter id，不是故事
  if (!fm?.id) return [];
  if (fm.id !== match[1] || !fm.title) throw new Error(`${file}: frontmatter 的 id 与文件名不符或缺少 title`);
  return [{ id: fm.id, title: fm.title, path: file, url: `https://github.com/aiao-io/aiao/blob/${commit}/${file}` }];
});
entries.sort((a, b) => Number(a.id.slice(3)) - Number(b.id.slice(3)));

await writeFile(PLATFORM_INDEX, `${JSON.stringify(entries, null, 2)}\n`);
process.stdout.write(`✅ ${entries.length} 条平台故事 → ${path.relative(process.cwd(), PLATFORM_INDEX)}\n`);
