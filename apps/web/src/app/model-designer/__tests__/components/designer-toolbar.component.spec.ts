import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import { DesignerToolbarComponent } from '../../components/toolbar/designer-toolbar.component';
import { DEFAULT_TRANSLATIONS, MODEL_DESIGNER_TRANSLATIONS } from '../../i18n/translations';

function createComponent() {
  TestBed.configureTestingModule({
    providers: [{ provide: MODEL_DESIGNER_TRANSLATIONS, useValue: signal(DEFAULT_TRANSLATIONS) }]
  });
  return TestBed.runInInjectionContext(() => new DesignerToolbarComponent());
}

describe('DesignerToolbarComponent', () => {
  function render(inputs: { aiOpen?: boolean; aiPending?: boolean }) {
    TestBed.configureTestingModule({
      imports: [DesignerToolbarComponent],
      providers: [{ provide: MODEL_DESIGNER_TRANSLATIONS, useValue: signal(DEFAULT_TRANSLATIONS) }]
    });
    const fixture = TestBed.createComponent(DesignerToolbarComponent);
    fixture.componentRef.setInput('aiOpen', inputs.aiOpen ?? false);
    fixture.componentRef.setInput('aiPending', inputs.aiPending ?? false);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const aiButton = host.querySelector('[data-testid="toolbar-ai"]') as HTMLButtonElement;
    return { fixture, host, aiButton };
  }

  it('AI 按钮标出面板是否打开，提示里写着快捷键，点击开关面板', () => {
    const { fixture, aiButton } = render({ aiOpen: true });
    const toggle = vi.fn();
    fixture.componentInstance.toggleAi.subscribe(toggle);
    expect(aiButton.getAttribute('aria-pressed')).toBe('true');
    expect(aiButton.title).toBe(DEFAULT_TRANSLATIONS.toolbar.aiTitle);
    expect(aiButton.querySelector('[data-ai-pending]')).toBeNull();
    aiButton.click();
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it('AI 分支有待合并的修改时 AI 按钮带标记', () => {
    const { aiButton } = render({ aiPending: true });
    const badge = aiButton.querySelector('[data-ai-pending]') as HTMLElement;
    expect(badge).not.toBeNull();
    expect(aiButton.getAttribute('aria-label')).toBe(
      `${DEFAULT_TRANSLATIONS.toolbar.ai} · ${DEFAULT_TRANSLATIONS.toolbar.aiPending}`
    );
  });

  it('生成代码暂时不可用：桌面工具栏与窄屏菜单都没有它的入口，生成 SQL 照常保留', () => {
    const { host } = render({});
    const labels = [...host.querySelectorAll('button')].map(button => button.textContent?.trim());
    expect(labels).not.toContain(DEFAULT_TRANSLATIONS.toolbar.generate);
    expect(labels.filter(label => label === DEFAULT_TRANSLATIONS.toolbar.generateSql)).toHaveLength(2);
  });

  it('should emit generateSql', () => {
    const comp = createComponent();
    const spy = vi.fn();
    comp.generateSql.subscribe(spy);
    comp.generateSql.emit();
    expect(spy).toHaveBeenCalled();
  });
});
