import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkAppRequirements, reportAppRequirements } from './audit/app-requirements.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

/**
 * rxdb 平台故事的镜像索引。平台故事留在 aiao-io/rxdb，`capabilities: [rxdb:US-XXX]` 对照这份索引校验，
 * 生成方式见 requirements/external/README.md。
 */
export const PLATFORM_INDEX = path.join(ROOT, 'requirements/external/rxdb-platform-stories.json');

/** 产品根目录就是仓库根，应用目录与仓库根是同一个目录。 */
const APP = { prefix: 'MODEL', appRoot: ROOT, platformIndex: PLATFORM_INDEX };

/** 只读校验模型设计器的产品需求，平台故事只校验能力引用，不继承其状态。 */
export function checkRequirements(options = {}) {
  return checkAppRequirements({ ...APP, ...options });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await reportAppRequirements({ ...APP, label: 'Model Design' });
