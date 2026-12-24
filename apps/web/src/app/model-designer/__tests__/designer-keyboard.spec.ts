import { describe, expect, it, vi } from 'vitest';
import {
  handleKeydown,
  handleKeyup,
  type KeyboardContext,
  releasePointerFocus,
  type SpaceHoldState
} from '../designer-keyboard';

function createEvent(overrides: Partial<KeyboardEvent> & { key?: string; code?: string }): KeyboardEvent {
  const target = overrides.target ?? document.createElement('div');
  return {
    key: '',
    code: '',
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    preventDefault: vi.fn(),
    target,
    ...overrides
  } as unknown as KeyboardEvent;
}

function createCtx(overrides?: Partial<KeyboardContext>): KeyboardContext {
  return {
    interactionMode: vi.fn(() => 'select' as const),
    setInteractionMode: vi.fn(),
    viewMode: vi.fn(() => 'canvas' as const),
    undoCount: vi.fn(() => 1),
    redoCount: vi.fn(() => 1),
    selectedEntityIds: vi.fn(() => new Set<string>()),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onEntitiesDeleted: vi.fn(),
    onToggleAi: vi.fn(),
    ...overrides
  };
}

function createState(overrides?: Partial<SpaceHoldState>): SpaceHoldState {
  return { isSpacePressed: false, ...overrides };
}

describe('handleKeydown', () => {
  it.each([
    ['⌘J', { metaKey: true }],
    ['Ctrl+J', { ctrlKey: true }]
  ])('%s 开关 AI 面板，在输入框里也生效', (_name, modifiers) => {
    const ctx = createCtx();
    const e = createEvent({ key: 'j', target: document.createElement('textarea'), ...modifiers });

    handleKeydown(e, ctx, createState());

    expect(ctx.onToggleAi).toHaveBeenCalledTimes(1);
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('不带修饰键或带 Shift 的 J 不开关 AI 面板', () => {
    const ctx = createCtx();
    handleKeydown(createEvent({ key: 'j' }), ctx, createState());
    handleKeydown(createEvent({ key: 'J', metaKey: true, shiftKey: true }), ctx, createState());
    expect(ctx.onToggleAi).not.toHaveBeenCalled();
  });

  it('Space 在 select 模式下切换到 move', () => {
    const ctx = createCtx();
    const state = createState();
    const e = createEvent({ code: 'Space' });

    handleKeydown(e, ctx, state);

    expect(state.isSpacePressed).toBe(true);
    expect(state.tempModeBeforeSpace).toBe('select');
    expect(ctx.setInteractionMode).toHaveBeenCalledWith('move');
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('Space 在 move 模式下不切换', () => {
    const ctx = createCtx({ interactionMode: vi.fn(() => 'move' as const) });
    const state = createState();
    const e = createEvent({ code: 'Space' });

    handleKeydown(e, ctx, state);

    expect(state.isSpacePressed).toBe(true);
    expect(state.tempModeBeforeSpace).toBe('move');
    expect(ctx.setInteractionMode).not.toHaveBeenCalled();
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

  it('Space 已按下时不重复触发', () => {
    const ctx = createCtx();
    const state = createState({ isSpacePressed: true, tempModeBeforeSpace: 'select' });
    const e = createEvent({ code: 'Space' });

    handleKeydown(e, ctx, state);

    expect(ctx.setInteractionMode).not.toHaveBeenCalled();
  });

  it('Space 在输入框中不触发', () => {
    const ctx = createCtx();
    const state = createState();
    const input = document.createElement('input');
    const e = createEvent({ code: 'Space', target: input });

    handleKeydown(e, ctx, state);

    expect(state.isSpacePressed).toBe(false);
    expect(ctx.setInteractionMode).not.toHaveBeenCalled();
  });

  it('Cmd+Z 触发 undo', () => {
    const ctx = createCtx();
    const state = createState();
    const e = createEvent({ key: 'z', metaKey: true });

    handleKeydown(e, ctx, state);

    expect(ctx.onUndo).toHaveBeenCalled();
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('Ctrl+Z 触发 undo', () => {
    const ctx = createCtx();
    const state = createState();
    const e = createEvent({ key: 'z', ctrlKey: true });

    handleKeydown(e, ctx, state);

    expect(ctx.onUndo).toHaveBeenCalled();
  });

  it('Cmd+Z undoCount 为 0 时不触发但仍然 preventDefault', () => {
    const ctx = createCtx({ undoCount: vi.fn(() => 0) });
    const state = createState();
    const e = createEvent({ key: 'z', metaKey: true });

    handleKeydown(e, ctx, state);

    expect(ctx.onUndo).not.toHaveBeenCalled();
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('Cmd+Shift+Z 触发 redo', () => {
    const ctx = createCtx();
    const state = createState();
    const e = createEvent({ key: 'z', metaKey: true, shiftKey: true });

    handleKeydown(e, ctx, state);

    expect(ctx.onRedo).toHaveBeenCalled();
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('Cmd+Y 触发 redo', () => {
    const ctx = createCtx();
    const state = createState();
    const e = createEvent({ key: 'y', metaKey: true });

    handleKeydown(e, ctx, state);

    expect(ctx.onRedo).toHaveBeenCalled();
  });

  it('Cmd+Shift+Z redoCount 为 0 时不触发但仍然 preventDefault', () => {
    const ctx = createCtx({ redoCount: vi.fn(() => 0) });
    const state = createState();
    const e = createEvent({ key: 'z', metaKey: true, shiftKey: true });

    handleKeydown(e, ctx, state);

    expect(ctx.onRedo).not.toHaveBeenCalled();
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('Delete 在 canvas 模式下删除选中实体', () => {
    const ctx = createCtx({ selectedEntityIds: vi.fn(() => new Set(['e1', 'e2'])) });
    const state = createState();
    const e = createEvent({ key: 'Delete' });

    handleKeydown(e, ctx, state);

    expect(ctx.onEntitiesDeleted).toHaveBeenCalledWith(['e1', 'e2']);
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('Backspace 在 canvas 模式下删除选中实体', () => {
    const ctx = createCtx({ selectedEntityIds: vi.fn(() => new Set(['e1'])) });
    const state = createState();
    const e = createEvent({ key: 'Backspace' });

    handleKeydown(e, ctx, state);

    expect(ctx.onEntitiesDeleted).toHaveBeenCalledWith(['e1']);
  });

  it('Delete 无选中实体时不触发', () => {
    const ctx = createCtx();
    const state = createState();
    const e = createEvent({ key: 'Delete' });

    handleKeydown(e, ctx, state);

    expect(ctx.onEntitiesDeleted).not.toHaveBeenCalled();
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

  it('Delete 在 table 模式下不触发删除', () => {
    const ctx = createCtx({
      viewMode: vi.fn(() => 'table' as const),
      selectedEntityIds: vi.fn(() => new Set(['e1']))
    });
    const state = createState();
    const e = createEvent({ key: 'Delete' });

    handleKeydown(e, ctx, state);

    expect(ctx.onEntitiesDeleted).not.toHaveBeenCalled();
  });

  it('Delete 在输入框中不触发删除', () => {
    const ctx = createCtx({ selectedEntityIds: vi.fn(() => new Set(['e1'])) });
    const state = createState();
    const textarea = document.createElement('textarea');
    const e = createEvent({ key: 'Delete', target: textarea });

    handleKeydown(e, ctx, state);

    expect(ctx.onEntitiesDeleted).not.toHaveBeenCalled();
  });

  it('Delete 在 contenteditable 元素中不触发删除', () => {
    const ctx = createCtx({ selectedEntityIds: vi.fn(() => new Set(['e1'])) });
    const state = createState();
    const div = document.createElement('div');
    div.contentEditable = 'true';
    const e = createEvent({ key: 'Delete', target: div });

    handleKeydown(e, ctx, state);

    expect(ctx.onEntitiesDeleted).not.toHaveBeenCalled();
  });
});

describe('焦点在可操作的元素上', () => {
  function element(tag: string, attributes: Record<string, string> = {}): HTMLElement {
    const el = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
    return el;
  }

  const CONTROLS: [string, HTMLElement][] = [
    ['按钮', element('button')],
    ['链接', element('a', { href: '#' })],
    ['折叠标题', element('summary')],
    ...[
      'button',
      'link',
      'tab',
      'menuitem',
      'menuitemcheckbox',
      'menuitemradio',
      'option',
      'listbox',
      'combobox',
      'checkbox',
      'radio',
      'switch',
      'slider',
      'treeitem'
    ].map((role): [string, HTMLElement] => [`role=${role}`, element('div', { role, tabindex: '0' })])
  ];

  it.each(CONTROLS)('%s：空格留给元素自己，不切换画布模式', (_name, target) => {
    const ctx = createCtx();
    const state = createState();
    const e = createEvent({ key: ' ', code: 'Space', target });

    handleKeydown(e, ctx, state);

    expect(state.isSpacePressed).toBe(false);
    expect(ctx.setInteractionMode).not.toHaveBeenCalled();
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

  it.each(CONTROLS)('%s：Delete 与 Backspace 不删除画布上选中的实体', (_name, target) => {
    const ctx = createCtx({ selectedEntityIds: vi.fn(() => new Set(['e1'])) });
    for (const key of ['Delete', 'Backspace']) {
      const e = createEvent({ key, target });
      handleKeydown(e, ctx, createState());
      expect(e.preventDefault).not.toHaveBeenCalled();
    }
    expect(ctx.onEntitiesDeleted).not.toHaveBeenCalled();
  });

  it('带修饰键的快捷键照旧', () => {
    const ctx = createCtx();
    const target = element('button');
    handleKeydown(createEvent({ key: 'z', metaKey: true, target }), ctx, createState());
    handleKeydown(createEvent({ key: 'y', ctrlKey: true, target }), ctx, createState());
    handleKeydown(createEvent({ key: 'j', metaKey: true, target }), ctx, createState());
    expect(ctx.onUndo).toHaveBeenCalledTimes(1);
    expect(ctx.onRedo).toHaveBeenCalledTimes(1);
    expect(ctx.onToggleAi).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['页面本身', document.body],
    ['面板容器', element('div', { tabindex: '-1' })],
    ['没有地址的锚点', element('a')]
  ])('%s不算可操作的元素，画布快捷键照旧', (_name, target) => {
    const ctx = createCtx({ selectedEntityIds: vi.fn(() => new Set(['e1'])) });
    handleKeydown(createEvent({ key: ' ', code: 'Space', target }), ctx, createState());
    handleKeydown(createEvent({ key: 'Delete', target }), ctx, createState());
    expect(ctx.setInteractionMode).toHaveBeenCalledWith('move');
    expect(ctx.onEntitiesDeleted).toHaveBeenCalledWith(['e1']);
  });

  it('按住空格时焦点移到按钮上，松开仍恢复原来的模式', () => {
    const ctx = createCtx();
    const state = createState();
    handleKeydown(createEvent({ code: 'Space', target: document.body }), ctx, state);
    handleKeyup(createEvent({ code: 'Space', target: element('button') }), ctx, state);
    expect(ctx.setInteractionMode).toHaveBeenLastCalledWith('select');
    expect(state.isSpacePressed).toBe(false);
  });
});

describe('releasePointerFocus', () => {
  function clickedButton(detail: number): HTMLButtonElement {
    const button = document.createElement('button');
    document.body.append(button);
    button.addEventListener('click', releasePointerFocus);
    button.focus();
    button.dispatchEvent(new MouseEvent('click', { detail, bubbles: true }));
    return button;
  }

  it('鼠标点击后焦点离开按钮，接下来的按键归画布', () => {
    const button = clickedButton(1);
    expect(document.activeElement).toBe(document.body);
    button.remove();
  });

  it('键盘触发的点击保留焦点', () => {
    const button = clickedButton(0);
    expect(document.activeElement).toBe(button);
    button.remove();
  });
});

describe('handleKeyup', () => {
  it('释放 Space 恢复 select 模式', () => {
    const ctx = createCtx();
    const state = createState({ isSpacePressed: true, tempModeBeforeSpace: 'select' });
    const e = createEvent({ code: 'Space' });

    handleKeyup(e, ctx, state);

    expect(state.isSpacePressed).toBe(false);
    expect(state.tempModeBeforeSpace).toBeUndefined();
    expect(ctx.setInteractionMode).toHaveBeenCalledWith('select');
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('释放 Space 从 move 模式不恢复', () => {
    const ctx = createCtx();
    const state = createState({ isSpacePressed: true, tempModeBeforeSpace: 'move' });
    const e = createEvent({ code: 'Space' });

    handleKeyup(e, ctx, state);

    expect(state.isSpacePressed).toBe(false);
    expect(ctx.setInteractionMode).not.toHaveBeenCalled();
  });

  it('Space 未按下时 keyup 不处理', () => {
    const ctx = createCtx();
    const state = createState({ isSpacePressed: false });
    const e = createEvent({ code: 'Space' });

    handleKeyup(e, ctx, state);

    expect(ctx.setInteractionMode).not.toHaveBeenCalled();
  });

  it('非 Space 键的 keyup 不处理', () => {
    const ctx = createCtx();
    const state = createState({ isSpacePressed: true, tempModeBeforeSpace: 'select' });
    const e = createEvent({ code: 'KeyA' });

    handleKeyup(e, ctx, state);

    expect(state.isSpacePressed).toBe(true);
    expect(ctx.setInteractionMode).not.toHaveBeenCalled();
  });
});
