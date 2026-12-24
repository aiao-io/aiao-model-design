import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * 画布快捷键与按钮的分工：焦点在按钮上时，空格、Delete、Backspace 归按钮；焦点在画布上时照旧。
 *
 * 跑在正式构建上。快捷键挂在 document 上，单元用例看不出浏览器会不会真的触发按钮、点击后焦点在哪里。
 */

const node = (page: Page): Locator => page.locator('lib-canvas-view .x6-node[data-shape="er-entity"]').first();
const deleteDialog = (page: Page): Locator => page.getByRole('dialog', { name: '删除实体' });
const boxSelect = (page: Page): Locator => page.getByRole('button', { name: '框选模式' });

async function openWithEntity(page: Page): Promise<void> {
  await page.goto('/model-designer/canvas');
  await page.getByRole('button', { name: '+ 实体' }).click();
  await expect(node(page)).toBeVisible();
}

/** 点画布上实体的标题栏 */
async function clickNode(page: Page): Promise<void> {
  await node(page).click({ position: { x: 60, y: 20 } });
  await expect(page.locator('lib-entity-panel')).toBeVisible();
}

/** 框选模式下按住空格临时切到移动模式，松开后切回来 */
async function expectSpacePans(page: Page): Promise<void> {
  await expect(boxSelect(page)).toHaveClass(/btn-primary/);
  await page.keyboard.down('Space');
  await expect(boxSelect(page)).not.toHaveClass(/btn-primary/);
  await page.keyboard.up('Space');
  await expect(boxSelect(page)).toHaveClass(/btn-primary/);
}

async function expectDeleteDialog(page: Page): Promise<void> {
  await expect(deleteDialog(page)).toBeVisible();
  await deleteDialog(page).getByRole('button', { name: '取消' }).click();
  await expect(deleteDialog(page)).toBeHidden();
}

test.describe('设计器键盘操作', () => {
  test('只用键盘按工具栏按钮：空格触发按钮，Backspace 不会要求删除实体', async ({ page }) => {
    await openWithEntity(page);
    await boxSelect(page).click();
    await clickNode(page);

    const generateSql = page.getByRole('button', { name: '生成 SQL' });
    await generateSql.focus();
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Delete');
    await expect(deleteDialog(page)).toBeHidden();

    await page.getByRole('button', { name: '画布', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: '表格', exact: true })).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page).toHaveURL(/\/model-designer\/table\/[^/]+\/properties$/);
  });

  test('画布快捷键照旧：点画布、点导航里的实体后都能删除，点框选模式后按住空格平移', async ({ page }) => {
    await openWithEntity(page);
    // 按钮上的焦点会被画布的点击带走
    await page.getByRole('button', { name: '生成 SQL' }).focus();
    await clickNode(page);
    await page.keyboard.press('Delete');
    await expectDeleteDialog(page);

    await page.getByRole('button', { name: 'NewEntity', exact: true }).click();
    await page.keyboard.press('Backspace');
    await expectDeleteDialog(page);

    await boxSelect(page).click();
    await expectSpacePans(page);
  });

  test('鼠标点「+ 实体」后按空格是平移，不会再建一个', async ({ page }) => {
    const add = page.getByRole('button', { name: '+ 实体' });
    const rows = page.getByTestId('navigator-entity-row');
    await page.goto('/model-designer/canvas');
    await boxSelect(page).click();
    await add.click();
    await expect(rows).toHaveCount(1);
    await expectSpacePans(page);

    // 默认的移动模式下空格没有画布动作，也不能触发按钮；再用键盘新建一个，总数正好是 3
    await page.getByRole('button', { name: '单选模式' }).click();
    await add.click();
    await expect(rows).toHaveCount(2);
    await expect(add).not.toBeFocused();
    await page.keyboard.press('Space');
    await add.focus();
    await page.keyboard.press('Space');
    await expect(add).toBeFocused();
    await expect(rows).toHaveCount(3);
  });

  test('鼠标点命名空间旁的新建按钮后按空格是平移，不会再建一个', async ({ page }) => {
    const add = page.getByTestId('navigator-ns-add');
    const rows = page.getByTestId('navigator-entity-row');
    await openWithEntity(page);
    await boxSelect(page).click();
    await add.click();
    await expect(rows).toHaveCount(2);
    await expectSpacePans(page);

    await add.focus();
    await page.keyboard.press('Space');
    await expect(add).toBeFocused();
    await expect(rows).toHaveCount(3);
  });
});
