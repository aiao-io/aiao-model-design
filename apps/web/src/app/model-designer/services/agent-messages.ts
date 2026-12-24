import { hasModelOps, type ModelOp } from '@aiao-model-design/model-ops';
import type { ChatStatus, UIMessage } from 'ai';
import type {
  ChatActivity,
  ChatEntityRef,
  ChatMessageBlock,
  ChatMessageItem,
  ChatQuestion,
  ChatToolCard
} from '../components/ai/ai-chat.types';

/** 提问工具名，与智能体注册表一致。 */
export const ASK_USER_TOOL = 'ask_user';

/** 用户不选选项、直接输入回答时回填的选项 ID；`ask_user` 的输出 schema 接受任意字符串。 */
export const CUSTOM_ANSWER_ID = 'custom';

type Part = UIMessage['parts'][number];

interface ToolPart {
  type: string;
  toolCallId: string;
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
}

function isToolPart(part: Part): part is ToolPart & Part {
  return part.type.startsWith('tool-');
}

function toolParts(message: UIMessage): ToolPart[] {
  return message.parts.filter(isToolPart);
}

function toolName(part: ToolPart): string {
  return part.type.slice('tool-'.length);
}

function isTextPart(part: Part): part is Extract<Part, { type: 'text' }> {
  return part.type === 'text';
}

function isReasoningPart(part: Part): part is Extract<Part, { type: 'reasoning' }> {
  return part.type === 'reasoning';
}

/** 没有字的正文或思考片段：空白片段，或者刚开始流式输出、还没收到字的片段。 */
function isBlank(part: Part): boolean {
  return (isTextPart(part) || isReasoningPart(part)) && !part.text.trim();
}

function outputText(output: unknown): string {
  if (typeof output !== 'object' || output === null) return '';
  const value = output as { ok?: unknown; summary?: unknown; errors?: unknown };
  if (value.ok === true && typeof value.summary === 'string') return value.summary;
  return Array.isArray(value.errors) ? value.errors.join('\n') : '';
}

function toolCard(part: ToolPart, failure?: string): ChatToolCard {
  const base = { id: part.toolCallId, name: toolName(part) };
  if (failure !== undefined) return { ...base, state: 'not-written', summary: failure };
  if (part.state === 'output-error') return { ...base, state: 'failed', summary: part.errorText ?? '' };
  if (part.state !== 'output-available') return { ...base, state: 'running', summary: '' };
  const ok = (part.output as { ok?: unknown } | undefined)?.ok === true;
  return { ...base, state: ok ? 'done' : 'failed', summary: outputText(part.output) };
}

function question(part: ToolPart): ChatQuestion | undefined {
  const input = part.input as Partial<Pick<ChatQuestion, 'question' | 'options'>> | undefined;
  if (!input?.question || !Array.isArray(input.options)) return undefined;
  const answer = part.state === 'output-available' ? (part.output as { label?: string } | undefined)?.label : undefined;
  return { toolCallId: part.toolCallId, question: input.question, options: input.options, answer };
}

/**
 * 把一条助手消息的片段按顺序收成块：相邻正文合成一段，相邻思考合成一段，相邻的工具调用合成一组。
 *
 * 思考夹在两次工具调用之间时，工具调用分成前后两组，块的顺序与实际发生的顺序一致。
 */
function blocksOf(message: UIMessage, isStreaming: boolean, failures: ReadonlyMap<string, string>): ChatMessageBlock[] {
  const blocks: ChatMessageBlock[] = [];
  for (const part of message.parts) {
    const last = blocks.at(-1);
    if (isBlank(part)) continue;
    if (isTextPart(part)) {
      if (last?.kind === 'text') last.text = `${last.text}\n\n${part.text}`;
      else blocks.push({ kind: 'text', id: `${message.id}-${blocks.length}`, text: part.text });
    } else if (isReasoningPart(part)) {
      const streaming = isStreaming && part.state === 'streaming';
      if (last?.kind === 'reasoning') {
        last.text = `${last.text}\n\n${part.text}`;
        last.streaming = streaming;
      } else blocks.push({ kind: 'reasoning', id: `${message.id}-${blocks.length}`, text: part.text, streaming });
    } else if (isToolPart(part) && toolName(part) === ASK_USER_TOOL) {
      const asked = question(part);
      if (asked) blocks.push({ kind: 'question', id: part.toolCallId, question: asked });
    } else if (isToolPart(part)) {
      const card = toolCard(part, failures.get(part.toolCallId));
      if (last?.kind === 'tools') last.tools.push(card);
      else blocks.push({ kind: 'tools', id: part.toolCallId, tools: [card] });
    }
  }
  return blocks;
}

/** 流式消息此刻在做什么：看最后一个有内容的片段；正文或思考正在输出时，内容块本身就是进度。 */
function activityOf(message: UIMessage): ChatActivity | undefined {
  const last = message.parts.findLast(part => part.type !== 'step-start' && !isBlank(part));
  if (last && (isTextPart(last) || isReasoningPart(last)) && last.state === 'streaming') return undefined;
  if (last && isToolPart(last) && toolName(last) !== ASK_USER_TOOL && toolCard(last).state === 'running') {
    return { kind: 'tool', name: toolName(last) };
  }
  return { kind: 'thinking' };
}

function textOf(message: UIMessage): string {
  return message.parts
    .flatMap(part => (isTextPart(part) ? [part.text] : []))
    .filter(text => text.trim())
    .join('\n\n');
}

/**
 * 用户消息发送时选中的实体，记在消息的 `metadata.selection` 里，随对话记录保存。
 *
 * 只给界面显示和重发用：元数据不会变成提示词，智能体看到的名称取自本轮快照。
 */
export function selectionOf(message: UIMessage): ChatEntityRef[] {
  const { selection } = (message.metadata ?? {}) as { selection?: ChatEntityRef[] };
  return selection ?? [];
}

/** 最近一条用户消息选中的实体的 ID：重试与回答提问都沿用它。 */
export function lastSelectionIds(messages: readonly UIMessage[]): string[] {
  const user = messages.findLast(message => message.role === 'user');
  return user ? selectionOf(user).map(entity => entity.id) : [];
}

function toItem(message: UIMessage, isStreaming: boolean, failures: ReadonlyMap<string, string>): ChatMessageItem {
  const item: ChatMessageItem = {
    id: message.id,
    role: message.role === 'user' ? 'user' : 'assistant',
    content: textOf(message),
    isStreaming
  };
  if (item.role === 'user') {
    const selection = selectionOf(message);
    return selection.length ? { ...item, selection } : item;
  }
  item.blocks = blocksOf(message, isStreaming, failures);
  if (isStreaming) item.activity = activityOf(message);
  return item;
}

/**
 * 把会话的 UI 消息映射为面板的消息项：助手消息按发生顺序分成思考、正文、工具操作组与提问，
 * 正文另合并成一份 Markdown 供复制（不含思考）。
 *
 * 生成中且助手还没开口时，补一条空的流式助手消息作为「思考中」的占位。
 */
export function toChatItems(
  messages: readonly UIMessage[],
  status: ChatStatus,
  failures: ReadonlyMap<string, string> = new Map()
): ChatMessageItem[] {
  const busy = status === 'submitted' || status === 'streaming';
  const visible = messages.filter(message => message.role !== 'system');
  const items = visible.map((message, index) =>
    toItem(message, busy && index === visible.length - 1 && message.role === 'assistant', failures)
  );
  if (busy && items.at(-1)?.role !== 'assistant') {
    items.push({
      id: 'pending-assistant',
      role: 'assistant',
      content: '',
      isStreaming: true,
      blocks: [],
      activity: { kind: 'thinking' }
    });
  }
  return items;
}

/** 最后一条助手消息里还没回答的提问，返回其 `toolCallId`。 */
export function pendingQuestion(messages: readonly UIMessage[]): string | undefined {
  const last = messages.at(-1);
  if (last?.role !== 'assistant') return undefined;
  return toolParts(last).find(part => toolName(part) === ASK_USER_TOOL && part.state === 'input-available')?.toolCallId;
}

function archiveQuestion(part: Part): Part {
  if (!isToolPart(part) || toolName(part) !== ASK_USER_TOOL || part.state !== 'input-available') return part;
  const asked = question(part);
  if (!asked) return { type: 'text', text: '' };
  const options = asked.options.map(({ label, description }) =>
    description ? `- ${label}（${description}）` : `- ${label}`
  );
  return { type: 'text', text: [asked.question, options.join('\n')].filter(Boolean).join('\n\n') };
}

/** 实例会话已更换，历史里的未答提问和选项只展示文字，避免把新消息当成旧工具的回答。 */
export function archiveQuestions(messages: UIMessage[]): UIMessage[] {
  return messages.map(message => ({ ...message, parts: message.parts.map(archiveQuestion) }));
}

/** 一次需要写入 AI 分支的工具输出。 */
export interface PendingToolOutput {
  toolCallId: string;
  ops: ModelOp[];
}

/** 按出现顺序列出带操作、且尚未处理的工具输出。 */
export function unappliedToolOutputs(
  messages: readonly UIMessage[],
  handled: ReadonlySet<string>
): PendingToolOutput[] {
  return messages.flatMap(message =>
    toolParts(message)
      .filter(part => part.state === 'output-available' && !handled.has(part.toolCallId) && hasModelOps(part.output))
      .map(part => ({ toolCallId: part.toolCallId, ops: (part.output as { ops: ModelOp[] }).ops }))
  );
}
