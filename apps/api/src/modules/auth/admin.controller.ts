import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service.js';
import { AuthStoreService } from './auth-store.service.js';
import { DataPermService, DEFAULT_SCOPE } from './data-perm.service.js';
import { PERM_CATALOG, ALL_PERMS } from './permissions.js';
import { MENU_CATALOG, ALL_MENU_KEYS } from './menu-catalog.js';
import { TeamsFetchService } from '../../infra/fetch/sources/teams-fetch.service.js';
import { extractToken } from '../../common/token.util.js';

/**
 * 账号 / 角色 / 密码策略 / 数据权限 管理端点（端口自 core/auth.py 与 core/dataperm.py，
 * 原 Python 实现已删除 —— 这里是唯一入口）。
 * 每个端点的权限由方法上的 @RequirePerm 声明，AccessGuard 直接读该元数据裁决。
 */
@Controller('api')
export class AdminController {
  constructor(
    private readonly auth: AuthService,
    private readonly dataPerm: DataPermService,
    private readonly teams: TeamsFetchService,
    private readonly store: AuthStoreService,
  ) {}

  private currentUser(req: Request): { user: string; role: string } | null {
    const t = extractToken(req);
    const s = this.auth.getSession(t);
    return s ? { user: s.user, role: s.role } : null;
  }

  /** 角色/权限变更写入 rbac_audit：回答"谁把角色改成了什么"。 */
  private logRoleChange(req: Request, action: string, note: string, ok = true): void {
    const cur = this.currentUser(req);
    const ip = String(req.headers['x-forwarded-for'] || req.ip || '-').split(',')[0].trim();
    // 角色进 role 列、变更内容进 reason 列，「登录审计」页两列各自成立。
    this.auth.audit(action, ok, cur?.user || 'machine', ip, cur?.role || '-', req.method || 'POST', req.originalUrl || req.url || '', note);
  }

  // ---------------- 账号 ----------------
  @RequirePerm('admin:users')
  @Get('admin/users')
  users() {
    return { ok: true, users: this.auth.listUsersSafe() };
  }
  @RequirePerm('admin:users')
  @Post('admin/user')
  addUser(@Body() b: Record<string, any>) {
    try {
      this.auth.addUser(b.username, b.password, b.role, b.name, b.phone, b.email);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
  @RequirePerm('admin:users')
  @Post('admin/user/update')
  updateUser(@Body() b: Record<string, any>, @Req() req: Request) {
    try {
      this.auth.updateUser(
        b.username, b.role, b.disabled, b.name, b.phone, b.email,
        extractToken(req), // 保留操作者自己的会话，防止管理员把自己禁用后当场掉线导致无法回滚
        b.mfa_required === undefined ? undefined : !!b.mfa_required,
      );
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
  @RequirePerm('admin:users')
  @Post('admin/user/reset-pw')
  resetPw(@Body() b: Record<string, any>) {
    try {
      this.auth.resetPassword(b.username, b.password);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
  @RequirePerm('admin:users')
  @Post('admin/user/delete')
  deleteUser(@Req() req: Request, @Body() b: Record<string, any>) {
    const cur = this.currentUser(req);
    try {
      this.auth.deleteUser(b.username, cur?.user);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /** 管理员解除账号的钉钉绑定（无需用户在场授权）。绑定由用户在个人中心自助完成。 */
  @RequirePerm('admin:users')
  @Post('admin/user/dingtalk-unbind')
  dingtalkUnbind(@Body() b: Record<string, any>) {
    try {
      this.auth.bindDingtalk(String(b.username || ''), '');
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  // ---------------- 角色 ----------------
  @RequirePerm('admin:roles')
  @Get('admin/roles')
  roles() {
    // all_perms：兼容字段，/auth/me 下发权限码仍来自同一份 ALL_PERMS。
    return {
      ok: true,
      roles: this.auth.listRoles(),
      catalog: PERM_CATALOG,
      all_perms: [...ALL_PERMS].sort(),
      menu_catalog: MENU_CATALOG,
      all_menu_keys: [...ALL_MENU_KEYS].sort(),
    };
  }
  /** 菜单目录单独暴露，供角色管理弹窗的「菜单可见性」页签拉取；与 /admin/roles 的 menu_catalog 同源。 */
  @RequirePerm('admin:roles')
  @Get('admin/menus')
  menus() {
    return { ok: true, catalog: MENU_CATALOG, all_menu_keys: [...ALL_MENU_KEYS].sort() };
  }
  @RequirePerm('admin:roles')
  @Post('admin/role')
  createRole(@Body() b: Record<string, any>, @Req() req: Request) {
    // parents 是旧字段：角色继承已移除，这里刻意忽略，兼容旧脚本继续传值。
    const note = `role=${b.name}; perms=${(b.perms || []).join(',')}; menus=${(b.menus || []).join(',')}`;
    try {
      this.auth.createRole(b.name, b.perms || [], b.menus);
      this.logRoleChange(req, 'role.create', note);
      return { ok: true };
    } catch (e) {
      this.logRoleChange(req, 'role.create', `${note}; error=${(e as Error).message}`, false);
      return { ok: false, error: (e as Error).message };
    }
  }
  @RequirePerm('admin:roles')
  @Post('admin/role/update')
  updateRole(@Body() b: Record<string, any>, @Req() req: Request) {
    const menusNote = b.menus === undefined ? '(unchanged)' : b.menus === null ? '(follow perms)' : b.menus.join(',');
    const note = `role=${b.name}; perms=${b.perms === undefined ? '(unchanged)' : b.perms.join(',')}; menus=${menusNote}`;
    try {
      // parents 旧字段同样忽略，旧脚本无需立即改造。
      this.auth.updateRole(b.name, b.perms, b.menus);
      this.logRoleChange(req, 'role.update', note);
      return { ok: true };
    } catch (e) {
      this.logRoleChange(req, 'role.update', `${note}; error=${(e as Error).message}`, false);
      return { ok: false, error: (e as Error).message };
    }
  }
  @RequirePerm('admin:roles')
  @Post('admin/role/delete')
  deleteRole(@Body() b: Record<string, any>, @Req() req: Request) {
    try {
      this.auth.deleteRole(b.name);
      this.logRoleChange(req, 'role.delete', `role=${b.name}`);
      return { ok: true };
    } catch (e) {
      this.logRoleChange(req, 'role.delete', `role=${b.name}; error=${(e as Error).message}`, false);
      return { ok: false, error: (e as Error).message };
    }
  }

  // ---------------- 密码策略 ----------------
  @RequirePerm('admin:policy')
  @Get('policy')
  policy() {
    return { ok: true, policy: this.auth.getPolicy() };
  }
  @RequirePerm('admin:policy')
  @Post('policy')
  setPolicy(@Body() b: Record<string, any>) {
    try {
      return { ok: true, policy: this.auth.setPolicy(b) };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  // ---------------- 在线会话 / 登录审计 ----------------
  /** 在线会话列表：只返回指纹与元信息，不下发令牌。 */
  @RequirePerm('admin:policy')
  @Get('admin/sessions')
  sessions() {
    return { ok: true, sessions: this.auth.listSessions() };
  }
  /** 强制下线：按会话指纹吊销单个会话。 */
  @RequirePerm('admin:policy')
  @Post('admin/session/revoke')
  revokeSession(@Body() b: Record<string, any>, @Req() req: Request) {
    try {
      const revoked = this.auth.revokeSessionByFp(String(b.fp || ''));
      this.logRoleChange(req, 'session.revoke', `fp=${b.fp} revoked=${revoked}`);
      return { ok: true, revoked };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
  /** 登录 / 账号安全审计（与权限决策日志互斥）。 */
  @RequirePerm('admin:policy')
  @Get('admin/login-audit')
  async loginAudit(@Query() q: Record<string, any>) {
    try {
      const rows = await this.store.queryLoginAudit({
        limit: Number(q.limit) || 100,
        username: q.username ? String(q.username) : undefined,
        action: q.action ? String(q.action) : undefined,
        ok: q.ok === undefined ? undefined : q.ok === 'true' || q.ok === true,
      });
      return { ok: true, rows };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  // ---------------- 数据权限 ----------------
  /** 站点全集（含名称）+ 取数来源。
   *  直接复用 Nest 的 TeamsFetchService（全量、不做数据权限过滤），因为数据权限管理页
   *  必须能看到并配置所有站点；这也与前端 /api/teams 共用同一份 5 分钟缓存。
   *  取数失败时 fetchAll 会回落到 apps/api/runtime/teams.json；再失败才降级 none，
   *  绝不让管理页因为拿不到站点名就整个打不开。 */
  private async fetchTeams(): Promise<{ list: { id: string; name: string }[]; source: string }> {
    try {
      const payload = await this.teams.fetchAll();
      const list = (payload.teams || [])
        .map((t) => ({ id: String(t?.id ?? ''), name: String(t?.name ?? t?.id ?? '') }))
        .filter((t) => t.id);
      return { list, source: list.length ? String(payload.source || 'xtop') : 'none' };
    } catch {
      return { list: [], source: 'none' };
    }
  }

  /**
   * 字段形状必须对齐前端 admin.js —— 它按单体的**扁平**结构读：
   * users / all_teams / business_lines / cities / ungrouped / bl_of_city /
   * default_new_site / teams_source / default_scope。
   *
   * 此前这里返回的是嵌套的 org:{cities,business_lines,default_new_site}：
   * 两侧各自都对、拼起来是坏的，数据权限页因此拿不到用户列表和站点选择器。
   * （这类「契约对不上」只有跨实现比对才能发现，单侧测试与路由扫描都测不出来。）
   */
  @RequirePerm('admin:data-perm')
  @Get('data-perms')
  async dataPerms() {
    const orgIds = this.dataPerm.orgCities();
    const teams = await this.fetchTeams();
    const nameOf = new Map(teams.list.map((t) => [t.id, t.name]));
    // org 的值是「站点对象」而不是裸 id：前端 openOrgEditor 按 {city:[{id,name}]} 读
    // （admin.js 注释即如此），单体的形状也一样。
    const org: Record<string, { id: string; name: string }[]> = {};
    const inOrg = new Set<string>();
    for (const [c, ts] of Object.entries(orgIds)) {
      org[c] = ts.map((id) => ({ id: String(id), name: nameOf.get(String(id)) || String(id) }));
      for (const id of ts) inOrg.add(String(id));
    }
    return {
      ok: true,
      rules: this.dataPerm.listRules(),
      org,
      users: this.auth.listUsersSafe(),
      all_teams: teams.list,
      ungrouped: teams.list.filter((t) => !inOrg.has(t.id)),
      business_lines: this.dataPerm.businessLines(),
      cities: this.dataPerm.cities(),
      bl_of_city: this.dataPerm.blOfCity(),
      teams_source: teams.source,
      default_scope: DEFAULT_SCOPE,
      default_new_site: this.dataPerm.getDefaultNewSite(),
    };
  }
  @RequirePerm('admin:data-perm')
  @Get('data-perms/org')
  org() {
    return {
      ok: true,
      cities: this.dataPerm.cities(),
      business_lines: this.dataPerm.businessLines(),
      default_new_site: this.dataPerm.getDefaultNewSite(),
    };
  }
  @RequirePerm('admin:data-perm')
  @Post('data-perms')
  setDataPerm(@Body() b: Record<string, any>) {
    try {
      this.dataPerm.setRule(b.username, b.scope, {
        teams: b.teams,
        cities: b.cities,
        business_lines: b.business_lines,
        inherit_new: b.inherit_new,
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
  @RequirePerm('admin:data-perm')
  @Post('data-perms/delete')
  deleteDataPerm(@Body() b: Record<string, any>) {
    try {
      this.dataPerm.deleteRule(b.username);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  // ---------------- 权限决策日志（可解释性） ----------------
  /** 查询 AccessGuard 的裁决记录：谁/什么角色/访问什么端点/要求什么权限/命中哪条规则/结果。
   *  admin:roles 权限（与角色管理同级），供「操作日志 → 权限决策」排障。 */
  @RequirePerm('admin:roles')
  @Get('admin/authz-decisions')
  async authzDecisions(@Query() q: Record<string, unknown>) {
    const items = await this.store.queryDecisions({
      limit: q.limit === undefined ? undefined : Number(q.limit),
      username: typeof q.username === 'string' ? q.username : undefined,
      path: typeof q.path === 'string' ? q.path : undefined,
      decision: typeof q.decision === 'string' ? q.decision : undefined,
    });
    return { ok: true, items };
  }

}
