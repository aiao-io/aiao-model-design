import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkAppRequirements, reportAppRequirements } from './audit/app-requirements.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

/**
 * 平台故事的镜像索引。平台故事在 aiao-io/aiao 的根 `requirements/`，`capabilities: [rx:US-XXX]` 对照这份索引校验，
 * 生成方式见 requirements/external/README.md。
 */
export const PLATFORM_INDEX = path.join(ROOT, 'requirements/external/rx-platform-stories.json');

/**
 * 需求文档里指向平台仓库文件的引用只能钉这些固定提交，按仓库登记（新增登记前先确认该提交在对应仓库上存在）：
 * - `aiao`：aiao-io/aiao 的 0.0.31 发布提交（tag v0.0.31），平台故事镜像索引取自它。
 * - `rxdb`：拆仓来源 aiao-io/rxdb 的历史引用——拆仓时的 0.0.29 发布提交，以及对齐需求模板时的 rxdb main。
 */
export const PLATFORM_COMMITS = {
  aiao: ['595bb8c7383fca991c764b31726fa9299261c511'],
  rxdb: ['3e75ddd35af44a056dc4794555642fde17c15e35', 'bc30421ef23bed54ea596377141a8b91e7f42eb6']
};

/** 产品根目录就是仓库根，应用目录与仓库根是同一个目录。 */
const APP = { prefix: 'MODEL', appRoot: ROOT, platformIndex: PLATFORM_INDEX, platformCommits: PLATFORM_COMMITS };

/** 只读校验模型设计器的产品需求，平台故事只校验能力引用，不继承其状态。 */
export function checkRequirements(options = {}) {
  return checkAppRequirements({ ...APP, ...options });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await reportAppRequirements({ ...APP, label: 'Model Design' });
