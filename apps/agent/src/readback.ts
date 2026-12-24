import { inlineText, outlineModel, selectedEntities } from '@aiao-model-design/model-ops';
import type { ModelMessage } from 'ai';
import type { AgentClientData } from './client-data';

/** 一段逐行列出的内容；没有内容时整段不出现。 */
function listBlock(tag: string, items: readonly string[]): string[] {
  return items.length ? [`<${tag}>\n${items.map(item => `- ${inlineText(item)}`).join('\n')}\n</${tag}>`] : [];
}

/**
 * 本轮的回读块：模型此刻的概要、上一轮之后用户手动做的修改，以及用户发送时选中的实体。
 *
 * 模型里的文字都写成单行数据，不能冒充块的结尾。选中的实体只按 ID 收，名称从本轮快照里取。
 */
export function readbackBlock({ model, edits, selection = [] }: AgentClientData): string {
  const selected = selectedEntities(model, selection).map(entity => entity.name);
  return [
    `<model_state>\n${outlineModel(model)}\n</model_state>`,
    ...listBlock('since_your_last_turn', edits),
    ...listBlock('selected_entities', selected)
  ].join('\n');
}

/**
 * 把回读块插在最后一条用户消息之前。
 *
 * 之前各轮的消息逐字节不变，提示缓存的前缀因此保持有效；插在用户消息之前也不会拆开
 * 助手的工具调用与其结果。
 */
export function injectBeforeLastUser(messages: ModelMessage[], block: string): ModelMessage[] {
  const index = messages.findLastIndex(message => message.role === 'user');
  if (index < 0) return messages;
  return [...messages.slice(0, index), { role: 'user', content: block }, ...messages.slice(index)];
}
