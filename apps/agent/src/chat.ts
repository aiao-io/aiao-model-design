import { OpenTelemetry } from '@ai-sdk/otel';
import { locals } from '@trigger.dev/sdk';
import { chat } from '@trigger.dev/sdk/ai';
import { registerTelemetry, stepCountIs } from 'ai';
import { agentClientData, requireClientData, type AgentClientData } from './client-data';
import { parseAgentDefinition, pickTools } from './definition';
import source from './model-designer.md';
import { agentModel } from './models';
import { meteredModel, quotaClient } from './quota';
import { injectBeforeLastUser, readbackBlock } from './readback';
import { bindTools, createDraftStore, TOOL_FACTORIES } from './tools';

const definition = parseAgentDefinition(source);

/** 在模块加载时按定义文件挑出工具工厂：清单里有未注册的名称时，部署后启动即失败。 */
const factories = pickTools(TOOL_FACTORIES, definition.tools);

/** 单轮内模型调用的上限，防止工具反复失败时无限循环。 */
const MAX_STEPS = 40;

/** 会话空闲多久后结束本次 run；自建实例没有 checkpoint，空闲的 run 会一直占着 worker。 */
const TURN_TIMEOUT = '15m';

/**
 * 每轮结束后保持热机、等下一条消息的秒数（SDK 默认 30）。过了这段，Trigger.dev Cloud 会把 run 挂起，
 * 下一条消息要先从检查点恢复，线上实测约 10 秒。热机期间按机器计费并占一个并发名额，见 D-13。
 */
const IDLE_TIMEOUT_SECONDS = 300;

/** Worker 建会话时触发的预热 run 等第一条消息的热机秒数；API 不要求登录，不跟着放大到 5 分钟（D-12）。 */
const PRELOAD_IDLE_TIMEOUT_SECONDS = 30;

/**
 * AI SDK 7 的模型调用 span 由 `@ai-sdk/otel` 产生：注册后每一步模型调用都是 run trace 里的一个 span，
 * 带首字时间与 token 数，也会记录提示词与输出。静态导入才会被打进部署包；chat.agent 启动时发现已注册，不会再注册一次。
 */
registerTelemetry(new OpenTelemetry());

/**
 * 记账用的会话 ID。只在开跑时取一次：之后每条消息里的 `chatId` 是浏览器写的，改了它就能换一份额度。
 */
const sessionIdKey = locals.create<string>('model-designer.session-id');

function turnTools(clientData: AgentClientData | undefined) {
  const draft = createDraftStore(requireClientData(clientData).model);
  return bindTools(factories, { draft, newId: () => crypto.randomUUID() });
}

/**
 * 建模智能体：每个会话一个持久的 `chat.agent`。
 *
 * 每轮的草稿以浏览器发来的快照为起点，只活在本轮的工具里；回读块插在最新用户消息之前。
 */
export const modelDesignerAgent = chat.withClientData({ schema: agentClientData }).agent({
  id: definition.name,
  turnTimeout: TURN_TIMEOUT,
  idleTimeoutInSeconds: IDLE_TIMEOUT_SECONDS,
  preloadIdleTimeoutInSeconds: PRELOAD_IDLE_TIMEOUT_SECONDS,
  onBoot: ({ chatId }) => void locals.set(sessionIdKey, chatId),
  tools: ({ clientData }) => turnTools(clientData),
  prepareMessages: ({ messages, clientData, reason }) =>
    reason === 'run' ? injectBeforeLastUser(messages, readbackBlock(requireClientData(clientData))) : messages,
  /** 调用模型的唯一入口，限额在这里执行。例外：会话若能被锁到没有限额的旧版本，就走不到这里，还没核实（D-17）。 */
  run: async ({ messages, tools, signal, streamText }) => {
    const quota = quotaClient(locals.getOrThrow(sessionIdKey), process.env);
    await quota.startTurn();
    return streamText({
      model: meteredModel(agentModel(definition.model), quota),
      system: definition.system,
      messages,
      tools,
      abortSignal: signal,
      stopWhen: stepCountIs(MAX_STEPS)
    });
  }
});
