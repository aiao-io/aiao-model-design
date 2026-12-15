import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { AiReasoningComponent } from '../../../components/ai/ai-reasoning.component';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../../i18n/translations';
import { ZH_TRANSLATIONS } from '../../../i18n/zh';

const THOUGHT = '文章与评论一对多，评论随文章删除。\n标签与文章多对多。';

function render(streaming: boolean, text = THOUGHT) {
  TestBed.configureTestingModule({
    imports: [AiReasoningComponent],
    providers: [{ provide: MODEL_DESIGNER_TRANSLATIONS, useValue: signal(ZH_TRANSLATIONS) }]
  });
  const fixture = TestBed.createComponent(AiReasoningComponent);
  fixture.componentRef.setInput('text', text);
  fixture.componentRef.setInput('streaming', streaming);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const toggle = () => host.querySelector('button') as HTMLButtonElement;
  const content = () => host.querySelector('[data-reasoning-text]') as HTMLElement | null;
  return { fixture, host, toggle, content };
}

describe('AiReasoningComponent', () => {
  it('生成时展开并显示思考中，内容停在底部、按原文显示', () => {
    const { toggle, content } = render(true, '先想清楚 **关系**');
    expect(toggle().textContent).toContain('思考中…');
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(toggle().querySelector('.loading')).not.toBeNull();
    expect(content()?.textContent).toContain('先想清楚 **关系**');
    expect(content()?.querySelector('strong')).toBeNull();
    expect(content()?.classList.contains('flex-col-reverse')).toBe(true);
  });

  it('结束后收起成一行「思考过程」，点开看全文，再点收起', () => {
    const { fixture, toggle, content } = render(false);
    expect(toggle().textContent).toContain('思考过程');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(content()).toBeNull();

    toggle().click();
    fixture.detectChanges();
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(content()?.textContent).toContain('标签与文章多对多。');
    expect(content()?.classList.contains('flex-col-reverse')).toBe(false);

    toggle().click();
    fixture.detectChanges();
    expect(content()).toBeNull();
  });

  it('生成结束时自动收起；用户点过之后按用户的选择', () => {
    const live = render(true);
    live.fixture.componentRef.setInput('streaming', false);
    live.fixture.detectChanges();
    expect(live.content()).toBeNull();
    TestBed.resetTestingModule();

    const kept = render(true);
    kept.toggle().click();
    kept.fixture.detectChanges();
    expect(kept.content()).toBeNull();
    kept.toggle().click();
    kept.fixture.detectChanges();
    kept.fixture.componentRef.setInput('streaming', false);
    kept.fixture.detectChanges();
    expect(kept.content()?.textContent).toContain('评论随文章删除');
  });
});
