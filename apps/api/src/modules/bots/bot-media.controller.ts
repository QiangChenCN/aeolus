import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { MinioService } from '../media/minio.service.js';

/**
 * 机器人媒体读取路由（对齐 LangBot 的 GET /api/v1/files/image/<key>）。
 *
 * 入站图片/语音/文件落对象存储后，日志与会话监控只保存对象键；
 * 前端按 `<媒体路由>?key=<键>` 取回字节。之所以不直接暴露 MinIO 直链：
 *   1. 直链绕过本项目的域名与鉴权配置，内网部署时前端拿不到图；
 *   2. 平台原始直链带时效，历史日志回看会裂图；
 *   3. 统一走本路由，访问面只有一处，便于审计。
 *
 * 权限用 view（只读）：会话 Cookie 同源自动携带，<img> 标签即可直接取图。
 */
@Controller('api/bot/media')
export class BotMediaController {
  constructor(private readonly minio: MinioService) {}

  /** 取回媒体字节。key 形如 `bot/media/<sha16>.<ext>`。 */
  @RequirePerm('view')
  @Get('image')
  async image(@Query('key') key: string, @Res() res: Response): Promise<void> {
    if (!key) {
      res.status(400).type('text/plain; charset=utf-8').send('缺少 key');
      return;
    }
    let obj: { buffer: Buffer; contentType: string } | null = null;
    try {
      obj = await this.minio.getObject(key);
    } catch {
      obj = null;
    }
    if (!obj || !obj.buffer.length) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', obj.contentType);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(obj.buffer);
  }
}
