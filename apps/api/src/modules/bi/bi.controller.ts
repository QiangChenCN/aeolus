import { Controller, Get } from '@nestjs/common';
import { RequirePerm } from '../../common/decorators/require-perm.decorator';

/** Phase 0 空壳：只证明 /api/bi 前缀、AccessGuard 与 bi:view 权限链路已打通。 */
@Controller('api/bi')
export class BiController {
  @RequirePerm('bi:view')
  @Get()
  status(): { ok: boolean; phase: number; service: string } {
    return { ok: true, phase: 0, service: 'bi' };
  }
}
