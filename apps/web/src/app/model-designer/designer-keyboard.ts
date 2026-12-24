import type { InteractionMode, ViewMode } from './interfaces/designer.interface';

/** 判断事件目标是否为编辑状态的输入元素 */
function isEditing(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/** 按钮、链接、标签页、菜单项等可操作的元素：原生标签，以及自绘部件的 ARIA 角色 */
const OPERABLE = [
  'button',
  'a[href]',
  'summary',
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
  ].map(role => `[role="${role}"]`)
].join(',');

/**
 * 按键是否归焦点所在的元素自己处理：输入框要用空格和退格编辑，按钮要用空格触发。
 *
 * 画布不会取得焦点，点画布后焦点在 `body` 上，所以不影响画布快捷键。
 */
function belongsToTarget(e: KeyboardEvent): boolean {
  return isEditing(e) || (e.target instanceof Element && e.target.matches(OPERABLE));
}

/**
 * 鼠标点击后让焦点离开按钮，接下来的按键归画布；键盘触发的点击（`detail` 为 0）保留焦点。
 *
 * 用在点完紧接着要按画布快捷键的按钮上：点「框选模式」或新建实体后按住空格平移，点导航里的实体后按 Delete 删除。
 * 新建按钮若留着焦点，空格会再建一个实体。
 */
export function releasePointerFocus(event: MouseEvent): void {
  if (event.detail > 0) (event.currentTarget as HTMLElement).blur();
}

/** 键盘事件处理上下文 */
export interface KeyboardContext {
  interactionMode: () => InteractionMode;
  setInteractionMode: (mode: InteractionMode) => void;
  viewMode: () => ViewMode;
  undoCount: () => number;
  redoCount: () => number;
  selectedEntityIds: () => ReadonlySet<string>;
  onUndo: () => void;
  onRedo: () => void;
  onEntitiesDeleted: (ids: string[]) => void;
  /** ⌘/Ctrl+J：开关 AI 面板 */
  onToggleAi: () => void;
}

/** Space 键临时模式切换状态 */
export interface SpaceHoldState {
  isSpacePressed: boolean;
  tempModeBeforeSpace?: InteractionMode;
}

/** 处理 keydown 事件：Space 临时模式切换、Undo/Redo、Delete；焦点在可操作的元素上时不处理 Space 与 Delete */
export function handleKeydown(e: KeyboardEvent, ctx: KeyboardContext, state: SpaceHoldState): void {
  if (e.code === 'Space' && !state.isSpacePressed && !belongsToTarget(e)) {
    state.isSpacePressed = true;
    state.tempModeBeforeSpace = ctx.interactionMode();
    if (state.tempModeBeforeSpace === 'select') {
      e.preventDefault();
      ctx.setInteractionMode('move');
    }
    return;
  }

  const meta = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();

  // 在输入框里也生效：⌘/Ctrl+J 不是任何文本编辑快捷键
  if (meta && !e.shiftKey && key === 'j') {
    e.preventDefault();
    ctx.onToggleAi();
    return;
  }

  if (meta && !e.shiftKey && key === 'z') {
    e.preventDefault();
    if (ctx.undoCount() > 0) ctx.onUndo();
    return;
  }

  if ((meta && e.shiftKey && key === 'z') || (meta && key === 'y')) {
    e.preventDefault();
    if (ctx.redoCount() > 0) ctx.onRedo();
    return;
  }

  // Delete/Backspace：仅在画布模式下删除实体，表格模式下由表格内部处理
  if ((e.key === 'Delete' || e.key === 'Backspace') && !belongsToTarget(e) && ctx.viewMode() === 'canvas') {
    const ids = [...ctx.selectedEntityIds()];
    if (ids.length > 0) {
      e.preventDefault();
      ctx.onEntitiesDeleted(ids);
    }
  }
}

/** 处理 keyup 事件：释放 Space 恢复原模式 */
export function handleKeyup(e: KeyboardEvent, ctx: KeyboardContext, state: SpaceHoldState): void {
  if (e.code === 'Space' && state.isSpacePressed) {
    state.isSpacePressed = false;
    if (state.tempModeBeforeSpace === 'select') {
      e.preventDefault();
      ctx.setInteractionMode('select');
    }
    state.tempModeBeforeSpace = undefined;
  }
}
