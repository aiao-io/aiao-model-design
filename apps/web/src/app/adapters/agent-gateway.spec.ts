import { describe, expect, it, vi } from 'vitest';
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

  it('配置接口失败时抛出网关错误', async () => {
    const { target } = gateway(() => new Response('down', { status: 502 }));
    await expect(target.config()).rejects.toMatchObject({ status: 502 });
  });

  it('签发响应没有令牌时视为失败', async () => {
    const { target } = gateway(() => Response.json({}));
    await expect(target.session('md-s1')).rejects.toMatchObject({ status: 502 });
  });
});
