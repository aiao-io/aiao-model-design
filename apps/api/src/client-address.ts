import { isLoopback } from './http';

/** IPv6 用户通常分到整个 /64，按前缀计才挡得住换地址。带点号的映射地址原样使用。 */
function network(address: string): string {
  if (!address.includes(':') || address.includes('.')) return address;
  const [head, tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  return `${groups
    .slice(0, 4)
    .map(group => Number.parseInt(group, 16).toString(16))
    .join(':')}::/64`;
}

/**
 * 限频用的来源标识。
 *
 * 只认 `CF-Connecting-IP`：经 Cloudflare 进来的请求由边缘节点写这个头，客户端自带的值会被覆盖；
 * `X-Forwarded-For` 之类是客户端能写的，不读。公网请求没有它说明不在 Cloudflare 后面，返回 `null`。
 */
export function clientAddress(request: Request): string | null {
  const address = request.headers.get('cf-connecting-ip');
  if (address) return network(address);
  return isLoopback(new URL(request.url)) ? 'loopback' : null;
}
