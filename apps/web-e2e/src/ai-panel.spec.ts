import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * AI 对话面板（MODEL-US-105），思考过程的显示（MODEL-US-106），以及选中的实体随消息发送（MODEL-US-107）。
 *
 * 跑在 `build-agent-fixture` 构建上：网关与会话传输换成了脚本化智能体（`src/e2e-fixture/`），
 * 按消息里的关键词回放预先写好的回复，工具产出照常写进本地 AiaoRx 的 AI 分支。
 */

/** 一轮回复（含多次工具调用）走完所需的等待上限 */
const TURN = { timeout: 20000 };

async function openPanel(page: Page): Promise<Locator> {
  await page.goto('/model-designer/canvas');
  await expect(page.getByRole('button', { name: '+ 实体' }).first()).toBeVisible();
  await page.getByTestId('toolbar-ai').click();
  const panel = page.getByTestId('ai-drawer');
  await expect(panel.getByRole('heading', { name: '新对话' })).toBeVisible();
  return panel;
}

/** 等这一轮结束：输入框右侧的停止按钮换回发送按钮 */
async function turnDone(panel: Locator): Promise<void> {
  await expect(panel.getByRole('button', { name: '发送' })).toBeVisible(TURN);
}

async function send(panel: Locator, text: string): Promise<void> {
  const input = panel.locator('textarea');
  await input.fill(text);
  await input.press('Enter');
}

/** 助手消息里各块的类型，按页面上的顺序 */
function blockKinds(message: Locator): Promise<string[]> {
  return message
    .locator('[data-block]')
    .evaluateAll(blocks => blocks.map(block => block.getAttribute('data-block') ?? ''));
}

test.describe('AI 对话面板', () => {
  // 脚本化智能体的片段间隔缩到五分之一，一轮几百毫秒走完
  test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('md-agent-fixture-speed', '0.2')));

  test('打开就是可输入的新对话，发送后按发生顺序显示回复与操作，修改进入审阅', async ({ page }) => {
    const panel = await openPanel(page);
    const input = panel.locator('textarea');
    await expect(input).toBeFocused();
    await expect(panel.getByRole('button', { name: '新对话' })).toBeVisible();

    await panel.getByRole('button', { name: '设计一个博客系统：文章、评论和标签' }).click();
    await expect(input).toHaveValue('设计一个博客系统：文章、评论和标签');
    await input.press('Enter');

    const reply = panel.locator('[data-role="assistant"]').last();
    await expect(reply.getByText('博客模型建好了')).toBeVisible(TURN);
    await expect(input).toBeFocused();
    await expect(panel.getByRole('heading', { name: '设计一个博客系统：文章、评论和标签' })).toBeVisible();
    expect(await blockKinds(reply)).toEqual(['reasoning', 'text', 'tools', 'text']);
    await expect(reply.getByRole('button', { name: /已完成 4 项操作 · 1 项未通过校验/ })).toBeVisible();
    await expect(reply.locator('li', { hasText: 'Post' }).first()).toBeVisible();
    await expect(reply.getByRole('button', { name: '复制' })).toBeVisible();

    // 思考过程在本轮结束后收起成一行，点开能看到全文
    const thought = reply.getByRole('button', { name: '思考过程' });
    await expect(thought).toHaveAttribute('aria-expanded', 'false');
    await thought.click();
    await expect(reply.locator('[data-block="reasoning"]')).toContainText('文章与评论一对多，评论随文章删除');

    await reply.getByRole('button', { name: /已完成 4 项操作/ }).click();
    await expect(reply.locator('[data-state="failed"]')).toContainText('字段 Post.title 已存在');

    await expect(page.getByRole('button', { name: 'Post', exact: true })).toBeVisible();
    const review = panel.getByRole('region', { name: 'AI 修改待合并' });
    await expect(review).toContainText('画布上是 AI 的修改，合并后写入模型');
    await expect(review.locator('[data-count="added"]')).toHaveText('+3');
    await review.getByRole('button', { name: '查看变更' }).click();
    await expect(review.locator('[data-entity="Post"]')).toContainText('新增');

    await expect(page.getByTestId('toolbar-ai').locator('[data-ai-pending]')).toBeVisible();
    await panel.getByRole('button', { name: '关闭 AI 面板' }).click();
    await expect(panel).toBeHidden();
    await page.keyboard.press('ControlOrMeta+j');
    await expect(panel).toBeVisible();
    await expect(input).toBeFocused();
    await expect(reply.getByText('博客模型建好了')).toBeVisible();
  });

  test('AI 修改待处理时拦截切换与新建模型，处理后允许切换', async ({ page }) => {
    const panel = await openPanel(page);
    const close = panel.getByRole('button', { name: '关闭 AI 面板' });
    const toggle = page.getByTestId('model-switcher-toggle');
    const current = page.getByTestId('model-switcher-name');
    const menu = page.getByTestId('model-switcher-menu');
    const original = await current.innerText();
    const create = async (name: string) => {
      await toggle.click();
      await menu.getByTestId('model-switcher-new-input').fill(name);
      await menu.getByTestId('model-switcher-create').click();
    };
    const switchBack = async () => {
      await toggle.click();
      await menu.getByRole('button', { name: original, exact: true }).click();
    };
    await close.click();
    await create('第二个模型');
    await expect(current).toHaveText('第二个模型');
    await page.getByTestId('toolbar-ai').click();
    await send(panel, '设计一个博客');
    const review = panel.getByRole('region', { name: 'AI 修改待合并' });
    await expect(review.getByRole('button', { name: '合并' })).toBeEnabled(TURN);

    for (const attempt of [switchBack, () => create('不能创建')]) {
      await close.click();
      await attempt();
      await expect(page.getByTestId('designer-error')).toContainText('请先在 AI 面板里合并或丢弃');
      await expect(current).toHaveText('第二个模型');
      await expect(review).toBeVisible();
      await page.getByTestId('designer-error-dismiss').click();
    }

    await review.getByRole('button', { name: '合并' }).click();
    await expect(review).toBeHidden();
    await close.click();
    await switchBack();
    await expect(current).toHaveText(original);
    await expect(page.getByText('无实体，点击右上角添加')).toBeVisible();
    await toggle.click();
    await expect(menu.getByText('不能创建')).toHaveCount(0);
  });

  test('选中的实体随消息发给智能体：可以用键盘去掉，改名后发新名称，对话记录里看得到', async ({ page }) => {
    const panel = await openPanel(page);
    const input = panel.locator('textarea');
    const context = panel.getByRole('list', { name: '随消息发送的实体' }).and(page.getByTestId('ai-context'));
    const entity = (name: string) => page.getByRole('button', { name, exact: true });
    await send(panel, '设计一个博客');
    await expect(panel.getByText('博客模型建好了')).toBeVisible(TURN);
    await turnDone(panel);
    await expect(context).toHaveCount(0);

    // 去掉按钮能用键盘操作，这些键不会作用到画布上：实体还在，也还选中着
    await entity('Comment').click();
    await expect(context.getByRole('listitem')).toHaveText(['Comment']);
    await input.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(panel.getByRole('button', { name: '不带 Comment' })).toBeFocused();
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Space');
    await expect(context).toHaveCount(0);
    await expect(input).toBeFocused();
    await expect(entity('Comment')).toHaveClass(/menu-active/);
    await send(panel, '说明一下');
    await expect(panel.locator('[data-role="assistant"]').last()).toContainText('当前模型有 3 个实体', TURN);
    await turnDone(panel);

    // 换选另一个实体再改名：标签跟着变，智能体收到的是它，名称是新的
    await entity('Post').click();
    await expect(context.getByRole('listitem')).toHaveText(['Post']);
    const row = page.getByTestId('navigator-entity-row').filter({ hasText: 'Post' });
    await row.hover();
    await row.getByTestId('navigator-entity-rename').click();
    await page.getByTestId('navigator-entity-rename-input').fill('Article');
    await page.getByTestId('navigator-entity-rename-input').press('Enter');
    await expect(context.getByRole('listitem')).toHaveText(['Article']);
    await send(panel, '说明一下这个实体');
    const reply = panel.locator('[data-role="assistant"]').last();
    await expect(reply).toContainText('选中了 1 个实体', TURN);
    await expect(reply.locator('strong')).toHaveText(['Article']);
    await turnDone(panel);

    // 刷新后从对话记录打开：只有带了实体的那条消息标出它
    await page.reload();
    await page.getByTestId('toolbar-ai').click();
    await panel
      .getByRole('region', { name: '最近对话' })
      .getByRole('button', { name: /设计一个博客/ })
      .click();
    await expect(panel.locator('[data-role="user"]')).toHaveCount(3);
    await expect(panel.locator('[data-role="user-selection"]')).toHaveCount(1);
    await expect(panel.locator('[data-role="user-selection"]').getByRole('listitem')).toHaveText(['Article']);
  });

  test('焦点在面板的滚动区里时，Delete 不会要求删除画布上选中的实体，空格用来滚动', async ({ page }) => {
    const panel = await openPanel(page);
    await send(panel, '设计一个博客');
    await expect(panel.getByText('博客模型建好了')).toBeVisible(TURN);
    await turnDone(panel);
    await page.getByRole('button', { name: 'Post', exact: true }).click();
    const thought = panel.getByRole('button', { name: '思考过程' });
    await thought.click();

    // 内容溢出、里面又没有按钮的滚动区，Chrome 才让它能用 Tab 聚焦；脚本里的思考过程不长，压矮到溢出
    await page.addStyleTag({ content: '[data-reasoning-text] { max-height: 24px !important; }' });
    const text = panel.locator('[data-reasoning-text]');
    await thought.focus();
    await page.keyboard.press('Tab');
    await expect(text).toBeFocused();

    await page.keyboard.press('Space');
    await expect.poll(() => text.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press('Delete');
    await page.keyboard.press('Backspace');
    // 删除确认是同步打开的；再等一次渲染，免得在它出现之前就通过
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(page.getByRole('dialog', { name: '删除实体' })).toHaveCount(0);
    await expect(text).toBeFocused();
  });

  test('提问待回答时直接输入回答，卡片标出答案，续轮内容排在卡片之后', async ({ page }) => {
    const panel = await openPanel(page);
    await send(panel, '设计订单');
    await expect(panel.getByRole('group', { name: '订单与商品怎么关联？' })).toBeVisible(TURN);
    const input = panel.locator('textarea');
    await expect(input).toHaveAttribute('placeholder', '输入你的回答…');
    await turnDone(panel);

    await send(panel, '经明细，明细上还要记录折扣');

    const reply = panel.locator('[data-role="assistant"]').last();
    await expect(reply.getByText('明细随订单删除')).toBeVisible(TURN);
    const card = reply.getByRole('group', { name: '订单与商品怎么关联？' });
    await expect(card).toContainText('已回答');
    await expect(card).toContainText('经明细，明细上还要记录折扣');
    await expect(card.getByRole('button')).toHaveCount(0);
    expect(await blockKinds(reply)).toEqual(['text', 'question', 'text', 'tools', 'text']);
    await expect(panel.locator('[data-role="user"]')).toHaveCount(1);
  });

  test('一轮失败时显示原因，AI 分支存在时也能重试', async ({ page }) => {
    const panel = await openPanel(page);
    await send(panel, '设计一个博客');
    await expect(panel.getByText('博客模型建好了')).toBeVisible(TURN);
    await turnDone(panel);

    await send(panel, '这次会失败');
    const alert = panel.getByRole('alert');
    await expect(alert).toContainText('这一轮没有完成：模型服务超时，请重试', TURN);
    await expect(panel.getByRole('region', { name: 'AI 修改待合并' })).toBeVisible();

    await alert.getByRole('button', { name: '重试' }).click();
    await expect(alert).toBeHidden();
    await expect(panel.getByText('当前模型有 3 个实体')).toBeVisible(TURN);
  });

  test('额度用完时用中文说明原因和恢复时间，模型与对话记录都还在，刷新后也在', async ({ page }) => {
    const panel = await openPanel(page);
    await send(panel, '设计一个博客');
    await expect(panel.getByText('博客模型建好了')).toBeVisible(TURN);
    await turnDone(panel);
    await panel.getByRole('button', { name: '合并' }).click();
    // 等合并写完再往下走，否则刷新时看到的可能是合并之前的模型
    await expect(panel.getByRole('status').filter({ hasText: '已把 3 项修改合并进模型' })).toBeVisible();

    await send(panel, '额度');
    const alert = panel.getByRole('alert');
    await expect(alert).toContainText(/全站今天的 AI 用量额度已经用完，\d+月\d+日.*恢复/, TURN);
    await expect(alert).not.toContainText('limit:');
    await expect(panel.getByText('AI 服务暂不可用')).toHaveCount(0);
    await expect(panel.locator('textarea')).toBeEnabled();

    await page.reload();
    await expect(page.getByRole('button', { name: 'Post', exact: true })).toBeVisible();
    await page.getByTestId('toolbar-ai').click();
    await panel.getByRole('button', { name: '对话记录' }).click();
    await panel
      .getByRole('button', { name: /设计一个博客/ })
      .first()
      .click();
    await expect(panel.getByText('博客模型建好了')).toBeVisible();
    await expect(panel.locator('[data-role="user"]').last()).toContainText('额度');
  });

  test('丢弃先确认，合并后提示结果', async ({ page }) => {
    const panel = await openPanel(page);
    await send(panel, '设计一个博客');
    const review = panel.getByRole('region', { name: 'AI 修改待合并' });
    await expect(review.getByRole('button', { name: '合并' })).toBeEnabled(TURN);

    await review.getByRole('button', { name: '丢弃' }).click();
    const dialog = page.getByRole('dialog', { name: '丢弃 AI 的修改' });
    await expect(dialog).toContainText('模型会回到 AI 修改之前的样子');
    await dialog.getByRole('button', { name: '取消' }).click();
    await expect(review).toBeVisible();

    await review.getByRole('button', { name: '合并' }).click();
    await expect(panel.getByRole('status').filter({ hasText: '已把 3 项修改合并进模型' })).toBeVisible();
    await expect(review).toBeHidden();
    await expect(page.getByTestId('toolbar-ai').locator('[data-ai-pending]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Post', exact: true })).toBeVisible();
  });

  test('新对话不建空记录；对话记录可切换，删除先确认', async ({ page }) => {
    const panel = await openPanel(page);
    await send(panel, '解释一下当前模型');
    await expect(panel.getByText('当前模型还是空的')).toBeVisible(TURN);

    await panel.getByRole('button', { name: '新对话' }).click();
    await expect(panel.getByRole('heading', { name: '新对话' })).toBeVisible();
    const recent = panel.getByRole('region', { name: '最近对话' });
    await expect(recent.locator('[data-recent-session]')).toHaveCount(1);
    await recent.getByRole('button', { name: /解释一下当前模型/ }).click();
    await expect(panel.getByText('当前模型还是空的')).toBeVisible();

    await panel.getByRole('button', { name: '对话记录' }).click();
    await expect(panel.locator('[data-session]')).toHaveCount(1);
    const remove = panel.getByRole('button', { name: '删除对话 解释一下当前模型' });
    const dialog = page.getByRole('dialog', { name: '删除对话' });
    await remove.click();
    await expect(dialog).toContainText('确定删除「解释一下当前模型」吗？');
    await dialog.getByRole('button', { name: '取消' }).click();
    await expect(panel.locator('[data-session]')).toHaveCount(1);

    await remove.click();
    await dialog.getByRole('button', { name: '删除对话' }).click();
    await expect(panel.getByText('还没有对话')).toBeVisible();
  });

  test('不需要登录：打开面板就能输入，界面上没有账号或登录入口', async ({ page }) => {
    const panel = await openPanel(page);
    await expect(panel.locator('textarea')).toBeEnabled();
    await expect(panel.getByRole('link')).toHaveCount(0);
  });

  test('AI 服务未配置时说明原因，输入框禁用，也不引导去登录', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('md-agent-fixture', 'unconfigured'));
    const panel = await openPanel(page);
    await expect(panel.getByRole('heading', { name: 'AI 建模尚未配置' })).toBeVisible();
    await expect(panel.getByRole('link')).toHaveCount(0);
    await expect(panel.locator('textarea')).toBeDisabled();
  });
});
