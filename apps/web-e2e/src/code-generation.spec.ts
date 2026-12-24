import { expect, test, type Locator, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { readFile } from 'node:fs/promises';

/**
 * 生成代码：预览与下载 ZIP（D-14）。
 *
 * 跑在正式构建上，模型全部经界面搭建，走真实的 `@aiao/rx-client-generator`：
 * 单元测试把生成器换成了桩，桩接受任何元数据，看不出设计数据与生成器约定不一致。
 */

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const preview = (page: Page): Locator => page.locator('lib-code-preview');
const panel = (page: Page): Locator => page.locator('lib-entity-panel');

/** 关系条目里某个字段的下拉框：字段名是紧挨在它前面的一段文字 */
const relationField = (item: Locator, label: string): Locator =>
  item.getByText(label, { exact: true }).locator('xpath=following-sibling::select');

async function openDesigner(page: Page): Promise<void> {
  await page.goto('/model-designer/canvas');
  await expect(page.getByRole('button', { name: '+ 实体' })).toBeVisible();
}

async function selectEntity(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name, exact: true }).click();
  await expect(panel(page).getByText(name, { exact: true }).first()).toBeVisible();
}

/** 建一个带单个字符串属性的实体；校验要求每个实体至少有一个属性 */
async function addEntity(
  page: Page,
  name: string,
  options: { extendsBase?: string; namespace?: string } = {}
): Promise<void> {
  await page.getByRole('button', { name: '+ 实体' }).click();
  await selectEntity(page, 'NewEntity');

  const meta = panel(page).getByRole('button', { name: '实体详情' });
  if ((await meta.getAttribute('aria-expanded')) === 'false') await meta.click();
  await panel(page).getByRole('textbox', { name: '名称', exact: true }).fill(name);
  await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  if (options.namespace) {
    await panel(page).getByRole('textbox', { name: '命名空间' }).fill(options.namespace);
    await expect(page.getByTestId('navigator-ns-summary').filter({ hasText: options.namespace })).toBeVisible();
  }
  if (options.extendsBase) await panel(page).getByLabel('继承').selectOption(options.extendsBase);

  await panel(page).getByRole('tab', { name: '属性' }).click();
  await panel(page).getByRole('button', { name: '+ 添加属性' }).click();
  await expect(panel(page).getByTestId('property-name-input')).toHaveValue('newProperty');
}

/** 给实体加一条关系并展开它的详情 */
async function addRelation(page: Page, owner: string, name: string, kind: string, target: string): Promise<Locator> {
  await selectEntity(page, owner);
  await panel(page).getByRole('tab', { name: '关系' }).click();
  await panel(page).getByRole('button', { name: '+ 添加关系' }).click();
  const item = panel(page).locator('lib-relation-item');
  const input = item.getByTestId('relation-name-input');
  await expect(input).toHaveValue(/^newRelation/);
  await input.fill(name);
  await input.press('Enter');
  const details = item.getByRole('button', { name: '展开详情' });
  if (await details.isVisible()) await details.click();
  await relationField(item, '类型').selectOption(kind);
  await relationField(item, '目标实体').selectOption({ label: target });
  return item;
}

/** 建 Post.comments（一对多）与 Comment.post（多对一），两端互相指定映射属性 */
async function linkPostAndComment(page: Page): Promise<void> {
  await addRelation(page, 'Post', 'comments', 'ONE_TO_MANY', 'Comment');
  const post = await addRelation(page, 'Comment', 'post', 'MANY_TO_ONE', 'Post');
  await relationField(post, '映射属性').selectOption({ label: 'comments' });

  await selectEntity(page, 'Post');
  await panel(page).getByRole('tab', { name: '关系' }).click();
  const comments = panel(page).locator('lib-relation-item');
  const details = comments.getByRole('button', { name: '展开详情' });
  if (await details.isVisible()) await details.click();
  await relationField(comments, '映射属性').selectOption({ label: 'post' });
  // 校验通过后条目下的错误提示消失，说明两端都已写入
  await expect(comments.locator('div.text-error')).toHaveCount(0);
}

/** 点「生成代码」，等预览列出两个文件且没有错误 */
async function generate(page: Page): Promise<void> {
  await page.getByRole('button', { name: '生成代码', exact: true }).click();
  await expect(preview(page).getByText('代码预览')).toBeVisible();
  await expect(preview(page).getByRole('alert')).toHaveCount(0);
  await expect(preview(page).getByRole('tab')).toHaveText(['index.d.ts', 'index.js']);
}

/** 点「下载 ZIP」，解包后按文件名返回内容 */
async function downloadZip(page: Page): Promise<{ filename: string; files: Record<string, string> }> {
  const downloading = page.waitForEvent('download');
  await preview(page).getByRole('button', { name: '下载 ZIP' }).click();
  const download = await downloading;
  const entries = unzipSync(await readFile(await download.path()));
  const files = Object.fromEntries(Object.entries(entries).map(([path, bytes]) => [path, strFromU8(bytes)]));
  return { filename: download.suggestedFilename(), files };
}

test.describe('生成代码', () => {
  test('双向关系按对端关系名生成，预览两个文件，ZIP 解包后内容一致', async ({ page }) => {
    await openDesigner(page);
    await addEntity(page, 'Post');
    await addEntity(page, 'Comment');
    await linkPostAndComment(page);
    await generate(page);

    const editor = preview(page).locator('.cm-content');
    await expect(editor).toContainText('Post');
    await preview(page).getByRole('tab', { name: 'index.js' }).click();
    await expect(editor).toContainText("from '@aiao/rx'");

    const { filename, files } = await downloadZip(page);
    expect(filename).toMatch(/\.zip$/);
    expect(Object.keys(files).sort()).toEqual(['index.d.ts', 'index.js']);
    expect(files['index.js']).toContain('export { ENTITIES, Comment, Post };');
    expect(files['index.js']).toContain('kind: RelationKind.ONE_TO_MANY');
    expect(files['index.js']).toContain('kind: RelationKind.MANY_TO_ONE');
    expect(files['index.js']).toContain('mappedProperty: "post"');
    expect(files['index.js']).toContain('mappedProperty: "comments"');
    expect(files['index.js']).not.toMatch(UUID);
    expect(files['index.d.ts']).toContain('export declare class Post');
    expect(files['index.d.ts']).toContain('export declare class Comment');
  });

  test('关系指向另一个命名空间的实体', async ({ page }) => {
    await openDesigner(page);
    await addEntity(page, 'Post');
    await addEntity(page, 'Comment', { namespace: 'blog' });
    await linkPostAndComment(page);
    await generate(page);

    const { files } = await downloadZip(page);
    expect(files['index.js']).toContain('mappedNamespace: "blog"');
    expect(files['index.js']).toContain('mappedNamespace: "public"');
  });

  test('树实体', async ({ page }) => {
    await openDesigner(page);
    await addEntity(page, 'Menu', { extendsBase: 'TreeEntityBase' });
    await generate(page);

    const { files } = await downloadZip(page);
    expect(files['index.js']).toContain("import { TreeAdjacencyListEntityBase } from '@aiao/rx-plugin-tree';");
    expect(files['index.js']).toContain('repository: "TreeRepository"');
  });

  test('窄屏从「更多操作」进入', async ({ page }) => {
    await openDesigner(page);
    await addEntity(page, 'Post');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('summary[aria-label="更多操作"]').click();
    await generate(page);

    const { files } = await downloadZip(page);
    expect(files['index.js']).toContain('export { ENTITIES, Post };');
  });
});
