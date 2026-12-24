/** 一次工具调用 */
export interface ChatToolCard {
  id: string;
  /** 工具名，界面按翻译表显示 */
  name: string;
  state: 'running' | 'done' | 'failed' | 'not-written';
  /** 成功时的摘要或失败原因 */
  summary: string;
}

/** 智能体向用户提出的问题 */
export interface ChatQuestion {
  toolCallId: string;
  question: string;
  options: { id: string; label: string; description?: string }[];
  /** 已选择的选项文字或自由输入的回答；未回答时为空 */
  answer?: string;
}

/** 随消息发送的一个实体；名称只用来显示，发送时认 ID */
export interface ChatEntityRef {
  id: string;
  name: string;
}

/** 用户发出的一条消息 */
export interface ChatSendRequest {
  text: string;
  /** 随消息发送的实体的 ID；没有选中或都去掉时为空 */
  entityIds: string[];
}

/** 用户对提问的回答 */
export interface ChatAnswer {
  toolCallId: string;
  optionId: string;
  label: string;
}

/** 助手消息里按发生顺序排列的一块内容：一段思考、一段正文、一组连续的工具调用或一个提问 */
export type ChatMessageBlock =
  /** `streaming`：这段思考正在生成（所在的一轮也还在进行） */
  | { kind: 'reasoning'; id: string; text: string; streaming: boolean }
  | { kind: 'text'; id: string; text: string }
  | { kind: 'tools'; id: string; tools: ChatToolCard[] }
  | { kind: 'question'; id: string; question: ChatQuestion };

/** 进行中的这一轮此刻在做什么 */
export type ChatActivity = { kind: 'thinking' } | { kind: 'tool'; name: string };

/** 消息数据结构 */
export interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  /** 全部正文合并成的 Markdown：复制、用户消息与迁移前的旧会话按它显示 */
  content: string;
  createdAt?: string;
  isStreaming?: boolean;
  /** 用户消息发送时选中的实体，名称是当时的名称；没有选中时不带 */
  selection?: ChatEntityRef[];
  /** 助手消息按发生顺序的内容块；旧会话没有，按 `content` 显示 */
  blocks?: ChatMessageBlock[];
  /** 流式消息此刻在做什么；正文或思考正在输出时为空（内容块本身就在更新） */
  activity?: ChatActivity;
}
