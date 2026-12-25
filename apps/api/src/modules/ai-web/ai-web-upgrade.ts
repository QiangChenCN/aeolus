import * as http from 'http';
import { Duplex } from 'stream';
import { AuthService } from '../auth/auth.service.js';
import { extractToken } from '../../common/token.util.js';
import { AiWebProxyService } from './ai-web-proxy.service.js';

/**
 * WebSocket upgrade 代理：浏览器 /ai-official/api/remote.mux → DSH 127.0.0.1:3080/api/remote.mux。
 *
 * Express 中间件不处理 upgrade，必须挂在 http.Server 的 'upgrade' 事件上。
 * 会话闸门与 HTTP 代理一致（会话 + task:run），Host/Origin 改写为 loopback。
 */
export function handleAiWebUpgrade(
  req: http.IncomingMessage,
  socket: Duplex,
  head: Buffer,
  auth: AuthService,
  proxy: AiWebProxyService,
): boolean {
  const url = req.url || '/';
  if (url !== '/ai-official' && !url.startsWith('/ai-official/')) return false;

  const deny = (status: number, text: string) => {
    socket.write(
      `HTTP/1.1 ${status} ${status === 401 ? 'Unauthorized' : 'Forbidden'}\r\n` +
      'Content-Type: text/plain; charset=utf-8\r\n' +
      `Content-Length: ${Buffer.byteLength(text)}\r\nConnection: close\r\n\r\n${text}`,
    );
    socket.destroy();
  };

  if (!proxy.isReady) {
    deny(503, 'AI WebUI 尚未就绪');
    return true;
  }
  // upgrade 请求没有 express.Request 的 getter，这里用头部手工构造轻量对象给 extractToken。
  const fakeReq = {
    headers: req.headers,
    path: url.split('?')[0],
    query: Object.fromEntries(new URLSearchParams((url.split('?')[1] || ''))),
  } as Parameters<typeof extractToken>[0];
  const session = auth.getSession(extractToken(fakeReq));
  if (!session) { deny(401, '请先登录'); return true; }
  if (!auth.hasPerm(session.role, 'task:run')) { deny(403, '无权访问 AI 助手'); return true; }

  const target = new URL(url, proxy.upstreamUrl);
  let path = target.pathname.replace(/^\/ai-official\/?/, '');
  if (!path.startsWith('/')) path = '/' + path;
  const outPath = path + (target.search || '');

  const headers: http.OutgoingHttpHeaders = { ...req.headers };
  headers.host = `127.0.0.1:${new URL(proxy.upstreamUrl).port}`;
  if (headers.origin) headers.origin = proxy.upstreamUrl;
  // 代理是纯 TCP pipe，不参与 WS 帧的压缩/解压。若把浏览器的 permessage-deflate 与
  // accept-encoding 透传，DSH 回 101 时协商扩展，Chrome 收到压缩帧后解析失败 → 秒断重连。
  // 与 HTTP 代理保持一致：剥离这两个头，让两端走未压缩的裸 WS。
  delete headers['sec-websocket-extensions'];
  delete headers['accept-encoding'];

  const upstream = http.request({
    hostname: '127.0.0.1',
    port: Number(new URL(proxy.upstreamUrl).port),
    method: req.method,
    path: outPath,
    headers,
  });

  // DSH 若拒绝握手（非 101），只监听 upgrade 会让 socket 悬置 → 前端一直“重新连接中”。
  upstream.on('response', (upstreamRes) => {
    if (!socket.destroyed) deny(502, `AI WebUI 拒绝连接（${upstreamRes.statusCode}）`);
  });

  upstream.on('upgrade', (upstreamRes, upstreamSocket, upstreamHead) => {
    const raw =
      `HTTP/1.1 ${upstreamRes.statusCode} ${upstreamRes.statusMessage || ''}\r\n` +
      Object.entries(upstreamRes.headers)
        // Connection/Upgrade 由下面统一写死；若保留上游的 upgrade 会变成
        // `Upgrade: websocket, websocket`（重复头），Chrome 判定协议错误直接断开。
        .filter(([k]) => !['connection', 'upgrade', 'transfer-encoding', 'sec-websocket-extensions'].includes(k.toLowerCase()))
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
        .join('\r\n') +
      '\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n';
    // 头用 UTF-8 写；upstreamHead 是二进制 WS 帧，必须作为 Buffer 原样写出，
    // 否则 toString('binary') 拼进字符串再按 UTF-8 编码会损坏非 ASCII 字节 → 前端帧校验失败反复重连。
    socket.write(raw);
    if (upstreamHead.length) socket.write(upstreamHead);
    if (head.length) upstreamSocket.write(head);
    upstreamSocket.pipe(socket);
    socket.pipe(upstreamSocket);
  });

  upstream.on('error', () => { socket.destroy(); });
  upstream.end();
  return true;
}
