import type { Request } from 'express';
import { requestActor, requestAllowedTeamIds } from '../../common/perm-request.util.js';
import { extractToken } from '../../common/token.util.js';
import { AuthService } from '../auth/auth.service.js';
import { DataPermService } from '../auth/data-perm.service.js';
import type { BiQueryContext } from './query/bi-query.service.js';

/** 从请求构造查询上下文；H1 拆分后由多个 BI 控制器共用，逻辑与原私有方法逐字一致。 */
export function buildBiQueryContext(
  auth: AuthService,
  dataPerm: DataPermService,
  req: Request,
): BiQueryContext {
  const token = extractToken(req);
  const session = auth.getSession(token);
  const user = session ? String(session.user || 'unknown') : 'anonymous';
  const role = session ? String(session.role || '') : '';
  return {
    actor: requestActor(auth, req),
    user,
    role,
    scope: requestAllowedTeamIds(auth, dataPerm, req),
    canSeeSensitive: !!session && auth.hasPerm(role, 'bi:admin'),
    token: token || undefined,
  };
}
