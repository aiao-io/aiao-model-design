import type { UIMessage } from 'ai';
import { describe, expect, it } from 'vitest';
import { CUSTOM_ANSWER_ID, pendingQuestion, toChatItems, unappliedToolOutputs } from './agent-messages';

const ops = [{ op: 'removeEntity', entityId: 'e-1' }];

const conversation: UIMessage[] = [
  { id: 'u1', role: 'user', parts: [{ type: 'text', text: '建订单模型' }] },
  {
    id: 'a1',
    role: 'assistant',
    parts: [
      { type: 'step-start' },
      { type: 'text', text: '好的，先建订单。' },
      {
        type: 'tool-add_entities',
        toolCallId: 'c1',
        state: 'output-available',
        input: {},
        output: { ok: true, ops, summary: '已新增 1 个实体：Order（2 个属性）' }
      },
      { type: 'step-start' },
      {
        type: 'tool-link_entities',
        toolCallId: 'c2',
        state: 'output-available',
        input: {},
        output: { ok: false, errors: ['实体 Item 不存在'] }
      },
      { type: 'tool-validate_model', toolCallId: 'c3', state: 'input-available', input: {} },
      { type: 'tool-remove_entities', toolCallId: 'c4', state: 'output-error', input: {}, errorText: 'boom' },
      { type: 'text', text: '已建好。' },
      { type: 'text', text: ' ' },
      { type: 'text', text: '请审阅。' }
    ]
  }
];

const options = [
  { id: 'a', label: '直接' },
  { id: 'b', label: '经明细' }
];

function asking(state: string, output?: unknown): UIMessage {
  return {
    id: 'a2',
    role: 'assistant',
    parts: [
      { type: 'text', text: '先确认一下。' },
      { type: 'tool-ask_user', toolCallId: 'q1', state, input: { question: '怎么关联？', options }, output } as never
    ]
  };
}

describe('toChatItems', () => {
  it('按发生顺序把正文与连续的工具调用写成块，正文另合并一份供复制', () => {
    expect(toChatItems(conversation, 'ready')).toEqual([
      { id: 'u1', role: 'user', content: '建订单模型', isStreaming: false },
      {
        id: 'a1',
        role: 'assistant',
        content: '好的，先建订单。\n\n已建好。\n\n请审阅。',
        isStreaming: false,
        blocks: [
          { kind: 'text', id: 'a1-0', text: '好的，先建订单。' },
          {
            kind: 'tools',
            id: 'c1',
            tools: [
              { id: 'c1', name: 'add_entities', state: 'done', summary: '已新增 1 个实体：Order（2 个属性）' },
              { id: 'c2', name: 'link_entities', state: 'failed', summary: '实体 Item 不存在' },
              { id: 'c3', name: 'validate_model', state: 'running', summary: '' },
              { id: 'c4', name: 'remove_entities', state: 'failed', summary: 'boom' }
            ]
          },
          { kind: 'text', id: 'a1-2', text: '已建好。\n\n请审阅。' }
        ]
      }
    ]);
  });

  it('提问按出现的位置写成问题块，回答后带上所选项，续轮内容排在问题之后', () => {
    expect(toChatItems([asking('input-available')], 'ready')[0].blocks).toEqual([
      { kind: 'text', id: 'a2-0', text: '先确认一下。' },
      { kind: 'question', id: 'q1', question: { toolCallId: 'q1', question: '怎么关联？', options, answer: undefined } }
    ]);
    expect(pendingQuestion([asking('input-available')])).toBe('q1');

    const answered = asking('output-available', { optionId: 'b', label: '经明细' });
    answered.parts.push(
      { type: 'step-start' },
      { type: 'text', text: '按明细建模。' },
      {
        type: 'tool-add_entities',
        toolCallId: 'c9',
        state: 'output-available',
        input: {},
        output: { ok: true, ops, summary: '已新增' }
      }
    );
    expect(toChatItems([answered], 'ready')[0].blocks?.map(block => block.kind)).toEqual([
      'text',
      'question',
      'text',
      'tools'
    ]);
    expect(toChatItems([answered], 'ready')[0].blocks?.[1]).toMatchObject({ question: { answer: '经明细' } });
    expect(pendingQuestion([answered])).toBeUndefined();
  });

  it('只有最后一条助手消息在生成中时标为流式；还没开口时补一条思考中的占位', () => {
    expect(toChatItems(conversation, 'streaming').map(item => item.isStreaming)).toEqual([false, true]);
    const waiting = toChatItems([conversation[0]], 'submitted');
    expect(waiting.at(-1)).toEqual({
      id: 'pending-assistant',
      role: 'assistant',
      content: '',
      isStreaming: true,
      blocks: [],
      activity: { kind: 'thinking' }
    });
  });

  it('思考按发生顺序写成块：相邻的合成一段，夹在工具调用之间时把操作分成前后两组；复制的正文不含思考', () => {
    const done = (toolCallId: string, name: string) =>
      ({
        type: `tool-${name}`,
        toolCallId,
        state: 'output-available',
        input: {},
        output: { ok: true, ops: [], summary: '好了' }
      }) as never;
    const card = (id: string, name: string) => ({ id, name, state: 'done', summary: '好了' });
    const reply: UIMessage = {
      id: 'a4',
      role: 'assistant',
      parts: [
        { type: 'step-start' },
        { type: 'reasoning', text: '用户要博客。', state: 'done' },
        { type: 'reasoning', text: ' ', state: 'done' },
        { type: 'reasoning', text: '先建文章。', state: 'done' },
        { type: 'text', text: '好的。' },
        done('c1', 'add_entities'),
        { type: 'step-start' },
        done('c2', 'link_entities'),
        { type: 'step-start' },
        { type: 'reasoning', text: '再加索引。', state: 'streaming' }
      ]
    };

    const live = toChatItems([conversation[0], reply], 'streaming')[1];
    expect(live.content).toBe('好的。');
    expect(live.activity).toBeUndefined();
    expect(live.blocks).toEqual([
      { kind: 'reasoning', id: 'a4-0', text: '用户要博客。\n\n先建文章。', streaming: false },
      { kind: 'text', id: 'a4-1', text: '好的。' },
      { kind: 'tools', id: 'c1', tools: [card('c1', 'add_entities'), card('c2', 'link_entities')] },
      { kind: 'reasoning', id: 'a4-3', text: '再加索引。', streaming: true }
    ]);

    reply.parts.push(done('c3', 'add_index'));
    const ended = toChatItems([conversation[0], reply], 'ready')[1];
    expect(ended.blocks?.map(block => block.kind)).toEqual(['reasoning', 'text', 'tools', 'reasoning', 'tools']);
    expect(ended.blocks?.[3]).toMatchObject({ kind: 'reasoning', streaming: false });
  });

  it('流式消息写明此刻在做什么：工具进行中时是该工具，正文或思考正在输出时为空，其余为思考中', () => {
    const turn = (...parts: UIMessage['parts']): UIMessage[] => [
      conversation[0],
      { id: 'a3', role: 'assistant', parts }
    ];
    const activity = (messages: UIMessage[]) => toChatItems(messages, 'streaming').at(-1)?.activity;

    expect(activity(turn({ type: 'step-start' }))).toEqual({ kind: 'thinking' });
    expect(activity(turn({ type: 'reasoning', text: '想一想', state: 'streaming' }))).toBeUndefined();
    expect(activity(turn({ type: 'reasoning', text: '', state: 'streaming' }))).toEqual({ kind: 'thinking' });
    expect(activity(turn({ type: 'reasoning', text: '想好了', state: 'done' }))).toEqual({ kind: 'thinking' });
    expect(activity(turn({ type: 'text', text: '好的', state: 'streaming' }))).toBeUndefined();
    expect(activity(turn({ type: 'text', text: '好的', state: 'done' }))).toEqual({ kind: 'thinking' });
    expect(
      activity(turn({ type: 'tool-link_entities', toolCallId: 't1', state: 'input-streaming', input: {} } as never))
    ).toEqual({ kind: 'tool', name: 'link_entities' });
    expect(
      activity(
        turn({
          type: 'tool-link_entities',
          toolCallId: 't1',
          state: 'output-available',
          input: {},
          output: { ok: true, ops: [], summary: '' }
        })
      )
    ).toEqual({ kind: 'thinking' });
    expect(toChatItems(conversation, 'ready').at(-1)?.activity).toBeUndefined();
  });
});

describe('pendingQuestion', () => {
  it('自由文本回答用固定的选项 ID', () => {
    expect(CUSTOM_ANSWER_ID).toBe('custom');
  });
});

describe('unappliedToolOutputs', () => {
  it('按顺序返回带操作且尚未写入的工具输出', () => {
    expect(unappliedToolOutputs(conversation, new Set())).toEqual([{ toolCallId: 'c1', ops }]);
    expect(unappliedToolOutputs(conversation, new Set(['c1']))).toEqual([]);
  });
});
