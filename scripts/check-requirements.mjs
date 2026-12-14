import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkAppRequirements, reportAppRequirements } from './audit/app-requirements.mjs';

/**
 * 产品根目录就是仓库根，应用目录与仓库根是同一个目录。
 * `checkAppRequirements` 的 workspaceRoot 默认按 `apps/<app>/` 往上两层推，这里要显式给出。
 */
const APP = {
  prefix: 'MODEL',
  appRoot: path.resolve(import.meta.dirname, '..'),
  workspaceRoot: path.resolve(import.meta.dirname, '..')
};

/** 只读校验模型设计器的产品需求，平台故事只校验能力引用，不继承其状态。 */
export function checkRequirements(options = {}) {
  return checkAppRequirements({ ...APP, ...options });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await reportAppRequirements({ ...APP, label: 'Model Design' });
