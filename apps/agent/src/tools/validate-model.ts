import { type ModelToolOutput, validateModel } from '@aiao-model-design/model-ops';
import { tool } from 'ai';
import { z } from 'zod';
import { modelText, type ToolDeps } from './support';

/** 整体检查模型。 */
export function validateModelTool({ draft }: ToolDeps) {
  return tool({
    description:
      '检查整个模型，包括用户原有的部分：命名、重名、没有属性的实体、枚举选项、关系是否成对、索引引用。修改类工具已经会报告这次修改带来的新问题，所以只在用户要求检查模型、或需要了解原有问题时调用。',
    inputSchema: z.object({}),
    execute: (): ModelToolOutput => {
      const issues = validateModel(draft.get());
      const summary =
        issues.length ?
          `模型有 ${issues.length} 个问题：\n${issues.map(issue => `- ${issue}`).join('\n')}`
        : '模型校验通过，没有问题';
      return { ok: true, ops: [], summary };
    },
    toModelOutput: ({ output }) => modelText(output)
  });
}
