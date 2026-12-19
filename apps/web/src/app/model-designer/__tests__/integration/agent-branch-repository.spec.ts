import { sampleShop } from '@aiao-model-design/model-ops/testing';
import { AiaoRx } from '@aiao/rx';
import '@angular/compiler';
import { Injector } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentBranch, AgentConversation } from '../../models/index.js';
import { AgentConversationRepository } from '../../services/agent-conversation-repository';
import { createTestDatabase } from './sqlite-database';

describe('AI 分支的 fork 记录（真实 AiaoRx）', () => {
  let repository: AgentConversationRepository;
  let dispose: () => Promise<void>;

  beforeEach(async () => {
    const testDatabase = await createTestDatabase([AgentConversation, AgentBranch]);
    dispose = testDatabase.dispose;
    repository = Injector.create({
      providers: [{ provide: AiaoRx, useValue: testDatabase.database }, AgentConversationRepository]
    }).get(AgentConversationRepository);
  });

  afterEach(async () => {
    await dispose();
  });

  it('按分支 ID 保存、读回与删除，fork 前的快照原样保留', async () => {
    const record = { branchId: 'ai-abc', parentBranchId: 'main', modelDesignId: 'design-1', forkBase: sampleShop() };
    await repository.saveBranch(record);
    expect(await repository.findBranch('ai-abc')).toEqual(record);
    expect(await repository.findBranch('ai-other')).toBeNull();
    await repository.removeBranch('ai-abc');
    expect(await repository.findBranch('ai-abc')).toBeNull();
  });

  it('本地写入失败与已应用 ID 分开保存，旧会话默认没有失败记录', async () => {
    const designId = '00000000-0000-4000-8000-000000000005';
    const record = await repository.create(designId, '测试');
    expect(record.failedWrites).toEqual([]);
    record.failedWrites = [{ toolCallId: 'c1', reason: '本地写入失败' }];
    record.appliedToolCallIds = ['c2'];
    await repository.save(record);
    expect(await repository.list(designId)).toMatchObject([
      { failedWrites: record.failedWrites, appliedToolCallIds: ['c2'] }
    ]);
  });

  it('删除不存在的记录时什么也不做', async () => {
    await expect(repository.removeBranch('ai-missing')).resolves.toBeUndefined();
  });
});
