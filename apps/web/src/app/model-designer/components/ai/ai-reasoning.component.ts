import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Brain, ChevronDown, LucideAngularModule } from 'lucide-angular';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../i18n/translations';

/**
 * 一段模型的思考过程
 *
 * 生成时展开并实时更新，内容超出高度时停在最新的一行；这段思考结束后收起成一行，点开可看全文。
 * 用户点过之后按用户的选择展开或收起。思考按原文显示，不渲染 Markdown。
 */
@Component({
  selector: 'lib-ai-reasoning',
  imports: [LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      class="text-base-content/55 hover:text-base-content flex max-w-full items-center gap-1.5 rounded-md py-0.5 text-xs transition-colors"
      [attr.aria-expanded]="open()"
      (click)="toggle()"
      type="button"
    >
      <lucide-icon class="shrink-0" [img]="BrainIcon" aria-hidden="true" size="13" />
      <span>{{ streaming() ? t().ai.thinking : t().ai.reasoning }}</span>
      @if (streaming()) {
        <span class="loading loading-dots loading-xs" aria-hidden="true"></span>
      }
      <lucide-icon
        class="shrink-0 transition-transform"
        [class.rotate-180]="open()"
        [img]="ChevronIcon"
        aria-hidden="true"
        size="13"
      />
    </button>
    @if (open()) {
      <!-- 生成时用 column-reverse 让滚动停在底部：新内容到达时始终看到最新的一行 -->
      <div
        class="border-base-300 text-base-content/60 mt-1 max-h-48 overflow-y-auto border-l-2 pl-3 text-xs leading-5"
        [class.flex-col-reverse]="streaming()"
        [class.flex]="streaming()"
        data-reasoning-text
      >
        <p class="break-words whitespace-pre-wrap">{{ text() }}</p>
      </div>
    }
  `,
  styles: [':host { display: block; }']
})
export class AiReasoningComponent {
  readonly #toggled = signal<boolean | null>(null);
  protected readonly t = inject(MODEL_DESIGNER_TRANSLATIONS);
  protected readonly BrainIcon = Brain;
  protected readonly ChevronIcon = ChevronDown;

  /** 用户没点过时跟着生成状态走：生成时展开，结束后收起 */
  protected readonly open = computed(() => this.#toggled() ?? this.streaming());

  /** 思考内容 */
  readonly text = input.required<string>();

  /** 这段思考还在生成 */
  readonly streaming = input(false);

  protected toggle(): void {
    this.#toggled.set(!this.open());
  }
}
