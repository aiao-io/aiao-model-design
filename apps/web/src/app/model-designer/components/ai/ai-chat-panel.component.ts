import { parseLimit, type LimitReason } from '@aiao-model-design/model-ops';
import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild
} from '@angular/core';
import { ArrowLeft, CircleAlert, CircleCheck, History, LucideAngularModule, SquarePen, X } from 'lucide-angular';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../i18n/translations';
import type { AgentNotice, ReviewOutcome } from '../../services/agent-conversation.service';
import type { BranchDiff } from '../../services/ai-branch.service';
import type { AiOperationState } from '../../services/ai-state.types';
import type { ChatAnswer, ChatEntityRef, ChatMessageItem, ChatSendRequest } from './ai-chat.types';
import { AiComposerComponent } from './ai-composer.component';
import { AiEmptyStateComponent } from './ai-empty-state.component';
import { fillTemplate, limitText } from './ai-format';
import { AiMessageListComponent } from './ai-message-list.component';
import { AiReviewBarComponent } from './ai-review-bar.component';
import { AiSessionListComponent, type ChatSessionItem } from './ai-session-list.component';

/** 重试也过不去的超限原因：要换一个新对话。 */
const NEW_CHAT_ONLY: ReadonlySet<LimitReason> = new Set(['session-turns', 'session-tokens', 'unknown-session']);

/** 设计器在 document 上用来操作画布的键（小写的 `event.key`） */
const CANVAS_KEYS: ReadonlySet<string> = new Set([' ', 'delete', 'backspace']);

/**
 * AI 对话面板
 *
 * 只有一层头部（会话名、对话记录、新对话、关闭）。没有活跃会话时就是可输入的新对话，
 * 发送第一条消息时由会话服务建会话；对话记录是面板内的一个视图。输入框上方依次是失败原因、
 * 合并或丢弃的结果，以及 AI 分支的审阅条。画布上选中的实体列在输入框里，随下一条消息发送。
 */
@Component({
  selector: 'lib-ai-chat-panel',
  imports: [
    LucideAngularModule,
    AiComposerComponent,
    AiEmptyStateComponent,
    AiMessageListComponent,
    AiReviewBarComponent,
    AiSessionListComponent
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="bg-base-100 flex min-h-0 flex-1 flex-col">
      <header class="border-base-300 flex h-12 shrink-0 items-center gap-0.5 border-b px-2">
        @if (view() === 'history') {
          <button
            class="btn btn-ghost btn-sm btn-square shrink-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            [attr.aria-label]="t().ai.backToChat"
            [title]="t().ai.backToChat"
            (click)="showChat()"
            type="button"
          >
            <lucide-icon [img]="BackIcon" aria-hidden="true" size="16" />
          </button>
          <h2 class="min-w-0 flex-1 truncate px-1.5 text-sm font-semibold">{{ t().ai.history }}</h2>
        } @else {
          <button
            class="btn btn-ghost btn-sm btn-square shrink-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            [attr.aria-label]="t().ai.history"
            [title]="t().ai.history"
            (click)="view.set('history')"
            type="button"
          >
            <lucide-icon [img]="HistoryIcon" aria-hidden="true" size="16" />
          </button>
          <h2 class="min-w-0 flex-1 truncate px-1.5 text-sm font-semibold" [title]="title()">{{ title() }}</h2>
        }
        <button
          class="btn btn-ghost btn-sm btn-square shrink-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          [attr.aria-label]="t().ai.newChat"
          [title]="t().ai.newChat"
          (click)="onNewChat()"
          type="button"
        >
          <lucide-icon [img]="NewChatIcon" aria-hidden="true" size="16" />
        </button>
        <button
          class="btn btn-ghost btn-sm btn-square shrink-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          [attr.aria-label]="t().ai.closePanel"
          [title]="t().ai.closePanel"
          (click)="closePanel.emit()"
          type="button"
        >
          <lucide-icon [img]="CloseIcon" aria-hidden="true" size="16" />
        </button>
      </header>

      @if (view() === 'history') {
        <lib-ai-session-list
          class="min-h-0 flex-1"
          [activeSessionId]="activeSessionId()"
          [sessions]="sessions()"
          (deleteSession)="deleteSession.emit($event)"
          (newChat)="onNewChat()"
          (selectSession)="onSelectSession($event)"
        />
      } @else {
        @if (messages().length > 0 || isGenerating()) {
          <lib-ai-message-list
            class="min-h-0 flex-1"
            [answerDisabled]="isGenerating()"
            [messages]="messages()"
            (answer)="answerQuestion.emit($event)"
          />
        } @else {
          <lib-ai-empty-state
            class="min-h-0 flex-1"
            [entityCount]="entityCount()"
            [notice]="notice()"
            [noticeDetail]="noticeDetail()"
            [sessions]="sessions()"
            (retry)="refreshAgent.emit()"
            (selectSession)="onSelectSession($event)"
            (selectSuggestion)="onSuggestion($event)"
            (showHistory)="view.set('history')"
          />
        }

        <footer class="flex shrink-0 flex-col gap-2 px-3 pt-1 pb-3">
          @if (notice() === 'read-only') {
            <p class="text-base-content/55 px-1 text-xs" role="status">{{ t().ai.noticeReadOnly }}</p>
          }
          @if (turnFailure(); as failure) {
            <div
              class="border-error/30 bg-error/5 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs"
              role="alert"
            >
              <lucide-icon class="text-error mt-0.5 shrink-0" [img]="AlertIcon" aria-hidden="true" size="14" />
              <span class="min-w-0 flex-1 leading-5 break-words">{{ failure.text }}</span>
              @if (failure.retry && !isGenerating()) {
                <button class="btn btn-outline btn-error btn-xs shrink-0" (click)="retryRequest.emit()" type="button">
                  {{ t().ai.retry }}
                </button>
              }
            </div>
          }
          @if (agentFailure(); as text) {
            <div
              class="border-warning/40 bg-warning/5 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs"
              role="alert"
            >
              <lucide-icon class="text-warning mt-0.5 shrink-0" [img]="AlertIcon" aria-hidden="true" size="14" />
              <span class="min-w-0 flex-1 leading-5 break-words">{{ text }}</span>
            </div>
          }
          @if (outcomeText(); as text) {
            <div class="bg-success/10 flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs" role="status">
              <lucide-icon class="text-success shrink-0" [img]="DoneIcon" aria-hidden="true" size="14" />
              <span class="min-w-0 flex-1">{{ text }}</span>
              <button
                class="btn btn-ghost btn-xs btn-square shrink-0"
                [attr.aria-label]="t().ai.dismiss"
                [title]="t().ai.dismiss"
                (click)="dismissOutcome.emit()"
                type="button"
              >
                <lucide-icon [img]="CloseIcon" aria-hidden="true" size="12" />
              </button>
            </div>
          }
          @if (hasPendingChanges()) {
            <lib-ai-review-bar
              [busy]="isGenerating()"
              [diff]="branchDiff()"
              (discard)="discardChanges.emit()"
              (merge)="confirmMerge.emit()"
            />
          }
          <lib-ai-composer
            [(value)]="draft"
            [aborting]="isAborting()"
            [awaitingAnswer]="awaitingAnswer()"
            [busy]="isGenerating()"
            [disabled]="notice() !== null"
            [entities]="contextEntities()"
            [placeholder]="placeholder()"
            (removeEntity)="onRemoveEntity($event)"
            (send)="onSend($event)"
            (stop)="onAbort()"
          />
        </footer>
      }
    </section>
  `,
  styles: [':host { display: flex; min-height: 0; height: 100%; flex: 1; flex-direction: column; }'],
  host: { '(keydown)': 'onKeydown($event)' }
})
export class AiChatPanelComponent {
  readonly #injector = inject(Injector);
  /** 点了停止、本轮还没结束；本轮一结束或新一轮开始就复位 */
  readonly #aborting = linkedSignal({ source: () => this.operationState() === 'generating', computation: () => false });
  /** 用户从输入框上去掉的实体；在画布上取消选中后就不再记着，重新选中又会带上 */
  readonly #excluded = linkedSignal<readonly ChatEntityRef[], ReadonlySet<string>>({
    source: () => this.selectedEntities(),
    computation: (selected, previous) =>
      new Set(selected.map(entity => entity.id).filter(id => previous?.value.has(id)))
  });
  protected readonly t = inject(MODEL_DESIGNER_TRANSLATIONS);
  protected readonly HistoryIcon = History;
  protected readonly BackIcon = ArrowLeft;
  protected readonly NewChatIcon = SquarePen;
  protected readonly CloseIcon = X;
  protected readonly AlertIcon = CircleAlert;
  protected readonly DoneIcon = CircleCheck;

  protected readonly composer = viewChild(AiComposerComponent);
  protected readonly messageList = viewChild(AiMessageListComponent);

  /** 面板内的视图：对话或对话记录 */
  protected readonly view = signal<'chat' | 'history'>('chat');

  /** 输入框里的草稿；面板常驻，关掉抽屉再打开也还在 */
  protected readonly draft = signal('');

  protected readonly isGenerating = computed(() => this.operationState() === 'generating');

  protected readonly isAborting = computed(() => this.#aborting() && this.isGenerating());

  /** 下一条消息要带的实体；回答提问时沿用原消息的，不另外带 */
  protected readonly contextEntities = computed(() => {
    if (this.notice() !== null || this.awaitingAnswer()) return [];
    const excluded = this.#excluded();
    return this.selectedEntities().filter(entity => !excluded.has(entity.id));
  });

  protected readonly title = computed(
    () => this.sessions().find(session => session.id === this.activeSessionId())?.name ?? this.t().ai.newChat
  );

  protected readonly placeholder = computed(() => {
    const ai = this.t().ai;
    switch (this.notice()) {
      case 'loading':
        return ai.noticeLoading;
      case 'unconfigured':
        return ai.noticeUnconfiguredTitle;
      case 'unavailable':
        return ai.noticeUnavailableTitle;
      case 'read-only':
        return ai.noticeReadOnly;
      default:
        return this.awaitingAnswer() ? ai.answerPlaceholder : ai.inputPlaceholder;
    }
  });

  /** 超限直接说明原因和什么时候能再用；其他失败带上原始错误。 */
  protected readonly turnFailure = computed(() => {
    const error = this.turnError();
    if (!error) return null;
    const ai = this.t().ai;
    const limit = parseLimit(error);
    if (!limit) return { text: `${ai.turnFailed}${error}`, retry: true };
    return { text: limitText(limit, ai), retry: !NEW_CHAT_ONLY.has(limit.reason) };
  });

  protected readonly agentFailure = computed(() => {
    const error = this.agentError();
    if (!error) return null;
    const ai = this.t().ai;
    const limit = parseLimit(error);
    return limit ? limitText(limit, ai) : `${ai.agentError}${error}`;
  });

  protected readonly outcomeText = computed(() => {
    const outcome = this.reviewOutcome();
    if (!outcome) return '';
    const ai = this.t().ai;
    return outcome.kind === 'merged' ? fillTemplate(ai.mergedOutcome, { count: outcome.count }) : ai.discardedOutcome;
  });

  /** 消息列表 */
  readonly messages = input<ChatMessageItem[]>([]);

  /** AI 操作状态 */
  readonly operationState = input<AiOperationState>('idle');

  /** AI 入口不可用的原因；为空时可以发送 */
  readonly notice = input<AgentNotice>(null);

  /** 「服务不可用」时网关给出的具体原因 */
  readonly noticeDetail = input<string | null>(null);

  /** 当前轮在等用户回答提问 */
  readonly awaitingAnswer = input(false);

  /** 上一轮失败的原因（模型或会话流报错），可重试 */
  readonly turnError = input<string | null>(null);

  /** 会话服务自身的操作失败的原因（保存、写入、合并等） */
  readonly agentError = input<string | null>(null);

  /** 会话列表（按最近使用排序） */
  readonly sessions = input<ChatSessionItem[]>([]);

  /** 当前活跃会话 ID；为空时是新对话 */
  readonly activeSessionId = input<string>();

  /** 当前模型的实体数，决定空状态给哪一组建议 */
  readonly entityCount = input(0);

  /** 画布上选中的实体，随下一条消息发送 */
  readonly selectedEntities = input<readonly ChatEntityRef[]>([]);

  /** AI 分支有待合并的修改 */
  readonly hasPendingChanges = input(false);

  /** AI 分支相对 fork 时的变更 */
  readonly branchDiff = input<BranchDiff>({ added: [], modified: [], deleted: [] });

  /** 最近一次合并或丢弃的结果 */
  readonly reviewOutcome = input<ReviewOutcome | null>(null);

  /** 面板当前是否可见；变为可见时聚焦输入框 */
  readonly visible = input(false);

  readonly sendMessage = output<ChatSendRequest>();
  readonly abortGeneration = output<void>();
  readonly retryRequest = output<void>();
  readonly newChat = output<void>();
  readonly selectSession = output<string>();
  /** 请求删除一条对话（由宿主确认） */
  readonly deleteSession = output<string>();
  readonly answerQuestion = output<ChatAnswer>();
  readonly refreshAgent = output<void>();
  readonly confirmMerge = output<void>();
  /** 请求丢弃 AI 的修改（由宿主确认） */
  readonly discardChanges = output<void>();
  readonly dismissOutcome = output<void>();
  readonly closePanel = output<void>();

  constructor() {
    // 面板变为可见、或从对话记录回到对话时聚焦输入框
    afterRenderEffect(() => {
      const composer = this.composer();
      if (this.visible() && composer) untracked(() => composer.focus());
    });
  }

  /**
   * 面板里输入框的撤销、重做（⌘/Ctrl+Z、⌘/Ctrl+Shift+Z、⌘/Ctrl+Y）留给文字编辑：
   * 设计器在 document 上监听这些键做模型撤销，不拦下来就会在打字时撤销模型。
   *
   * 空格、Delete 与 Backspace 整个面板都不外传。焦点在按钮或输入框上时，设计器自己会让开；要靠这里拦的是
   * 滚动区：思考过程、变更清单的内容溢出时，Chrome 让它们能用 Tab 聚焦，设计器会当成焦点在画布上，
   * 按 Delete 弹出删除实体的确认框，按空格切换画布模式。
   */
  protected onKeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    const editing = target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT';
    const key = event.key.toLowerCase();
    if (CANVAS_KEYS.has(key)) event.stopPropagation();
    if (editing && (event.metaKey || event.ctrlKey) && (key === 'z' || key === 'y')) event.stopPropagation();
  }

  protected onSend(text: string): void {
    this.sendMessage.emit({ text, entityIds: this.contextEntities().map(entity => entity.id) });
    this.messageList()?.scrollToBottom();
  }

  /** 只影响要发送的消息，画布上的选中不变 */
  protected onRemoveEntity(id: string): void {
    this.#excluded.update(excluded => new Set([...excluded, id]));
  }

  protected onSuggestion(text: string): void {
    this.composer()?.fill(text);
  }

  protected onAbort(): void {
    this.#aborting.set(true);
    this.abortGeneration.emit();
  }

  protected onSelectSession(id: string): void {
    this.selectSession.emit(id);
    this.view.set('chat');
  }

  protected onNewChat(): void {
    this.newChat.emit();
    this.showChat();
  }

  protected showChat(): void {
    this.view.set('chat');
    afterNextRender(() => this.composer()?.focus(), { injector: this.#injector });
  }
}
