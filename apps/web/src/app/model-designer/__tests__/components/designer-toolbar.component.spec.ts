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

  it.each([
    ['鼠标点击后焦点离开', 1, false],
    ['键盘触发时焦点留在', 0, true]
  ])('%s「+ 实体」按钮，都只新建一次', (_name, detail, focused) => {
    const { fixture, host } = render({});
    document.body.append(host);
    const addEntity = vi.fn();
    fixture.componentInstance.addEntity.subscribe(addEntity);
    const button = [...host.querySelectorAll<HTMLButtonElement>('button.btn-primary')].find(
      item => item.textContent?.trim() === DEFAULT_TRANSLATIONS.toolbar.addEntity
    )!;
    button.focus();
    button.dispatchEvent(new MouseEvent('click', { detail, bubbles: true }));
    expect(addEntity).toHaveBeenCalledTimes(1);
    expect(document.activeElement === button).toBe(focused);
    host.remove();
  });

  it('AI 分支有待合并的修改时 AI 按钮带标记', () => {
    const { aiButton } = render({ aiPending: true });
    const badge = aiButton.querySelector('[data-ai-pending]') as HTMLElement;
    expect(badge).not.toBeNull();
    expect(aiButton.getAttribute('aria-label')).toBe(
      `${DEFAULT_TRANSLATIONS.toolbar.ai} · ${DEFAULT_TRANSLATIONS.toolbar.aiPending}`
    );
  });

  it('桌面工具栏与窄屏菜单各有一个生成代码和生成 SQL 的入口，点哪个发哪个事件', () => {
    const { fixture, host } = render({});
    const generateCode = vi.fn();
    const generateSql = vi.fn();
    fixture.componentInstance.generateCode.subscribe(generateCode);
    fixture.componentInstance.generateSql.subscribe(generateSql);
    const buttons = [...host.querySelectorAll('button')];
    const withLabel = (label: string) => buttons.filter(button => button.textContent?.trim() === label);

    const codeButtons = withLabel(DEFAULT_TRANSLATIONS.toolbar.generate);
    expect(codeButtons).toHaveLength(2);
    codeButtons.forEach(button => button.click());
    expect(generateCode).toHaveBeenCalledTimes(2);
    expect(generateSql).not.toHaveBeenCalled();

    const sqlButtons = withLabel(DEFAULT_TRANSLATIONS.toolbar.generateSql);
    expect(sqlButtons).toHaveLength(2);
    sqlButtons.forEach(button => button.click());
    expect(generateSql).toHaveBeenCalledTimes(2);
  });

  it('should emit generateSql', () => {
    const comp = createComponent();
    const spy = vi.fn();
    comp.generateSql.subscribe(spy);
    comp.generateSql.emit();
    expect(spy).toHaveBeenCalled();
  });
});
