import { encodeLimit } from '@aiao-model-design/model-ops';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { AGENT_TRANSPORT_FACTORY } from '../model-designer/services/agent-transport';
import { AgentGatewayError, HttpAgentGateway } from './agent-gateway';

function gateway(reply: (url: string, init?: RequestInit) => Response) {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => reply(url, init));
  return { fetcher, target: new HttpAgentGateway(fetcher as unknown as typeof fetch) };
}

describe('HttpAgentGateway', () => {
  it('读取 Worker 的智能体配置，请求不带凭据', async () => {
    const { fetcher, target } = gateway(() =>
      Response.json({ enabled: true, apiUrl: 'https://trigger.example.com', task: 'model-designer' })
    );
    expect(await target.config()).toEqual({
      enabled: true,
      apiUrl: 'https://trigger.example.com',
      task: 'model-designer'
    });
    expect(fetcher).toHaveBeenCalledWith('/api/agent/config');
  });

  it('为会话签发令牌，不需要登录', async () => {
    const { fetcher, target } = gateway(() => Response.json({ publicAccessToken: 'pat' }));
    expect(await target.session('md-s1')).toEqual({ publicAccessToken: 'pat' });
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('/api/agent/session');
    expect(init).toEqual({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chatId: 'md-s1' })
    });
  });

  it('签发失败时带上状态码与 Worker 的说明', async () => {
    const { target } = gateway(() => Response.json({ message: 'Invalid chat id' }, { status: 400 }));
    const error = await target.session('md-x-s1').catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(AgentGatewayError);
    expect(error).toMatchObject({ status: 400, message: 'Invalid chat id' });
  });

  it('超限时错误文本带上原因与恢复时间，面板据此说明', async () => {
    const notice = { reason: 'new-sessions', resetAt: '2026-12-27T13:00:00.000Z' } as const;
    const { target } = gateway(() => Response.json({ type: 'limit', ...notice, message: 'x' }, { status: 429 }));
    await expect(target.session('md-s1')).rejects.toMatchObject({ status: 429, message: encodeLimit(notice) });
  });

  it('说不清原因的 429 按普通失败处理', async () => {
    const { target } = gateway(() => Response.json({ message: 'slow down' }, { status: 429 }));
    await expect(target.session('md-s1')).rejects.toMatchObject({ status: 429, message: 'slow down' });
  });

  it('超限原因原样穿过 Trigger.dev 的浏览器传输，不被改写成别的错误', async () => {
    const notice = { reason: 'daily-sessions', resetAt: '2026-12-28T00:00:00.000Z' } as const;
    const { target } = gateway(() => Response.json({ type: 'limit', ...notice }, { status: 429 }));
    const factory = TestBed.inject(AGENT_TRANSPORT_FACTORY);
    const transport = factory({
      apiUrl: 'https://trigger.invalid',
      task: 'model-designer',
      chatId: 'md-s1',
      cursor: null,
      token: async id => (await target.session(id)).publicAccessToken,
      onSession: () => undefined
    });
    const sending = transport.sendMessages({
      trigger: 'submit-message',
      chatId: 'md-s1',
      messageId: undefined,
      messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: '你好' }] }],
      abortSignal: undefined
    });
    await expect(sending).rejects.toThrow(encodeLimit(notice));
  });

  it('配置接口失败时抛出网关错误', async () => {
    const { target } = gateway(() => new Response('down', { status: 502 }));
    await expect(target.config()).rejects.toMatchObject({ status: 502 });
  });

  it('签发响应没有令牌时视为失败', async () => {
    const { target } = gateway(() => Response.json({}));
    await expect(target.session('md-s1')).rejects.toMatchObject({ status: 502 });
  });
});
