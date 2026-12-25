import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'crypto';
import { ALL_PERMS } from './permissions.js';
import { ALL_MENU_KEYS, MENU_LEAVES } from './menu-catalog.js';
import { AuthStoreService } from './auth-store.service.js';
import type { DingtalkNonceRec } from './auth-store.service.js';
import { CaptchaService } from './captcha.service.js';
import {
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  matchRecoveryCode,
  otpauthUri,
  verifyTotp,
} from './totp.js';

/**
 * RBAC 核心服务（端口自 core/auth.py，纯标准库实现，零第三方依赖）；
 * 原 Python 实现已删除，本服务是唯一入口。
 * 职责：用户库 / 会话（内存表 + 持久化，滑动 TTL）/ 角色（扁平权限集合）/
 * 密码策略（NIST 800-63B）/ 路由→权限 / 审计。
 *
 * 持久层：账号、角色、密码策略、会话、审计五份状态已迁到 PostgreSQL（见 AuthStoreService，
 * 表 rbac_users / rbac_roles / rbac_policy / rbac_sessions / rbac_audit）。此前它们落在
 * apps/api/runtime/ 的隐藏文件里（.users.json 等），gitignore 且无法随库备份。
 * DATABASE_URL 未配置时 AuthStoreService 会自动回落到文件，行为与迁移前一致。
 *
 * 为什么对外仍保持同步 API：getSession / hasPerm / effectivePerms 是每请求热路径，被
 * 全局 AccessGuard 同步调用，改成异步会波及所有守卫与控制器。因此这里沿用「内存态 +
 * 异步落盘」：启动时全量载入内存，写操作先改内存再异步落盘，读操作纯内存——语义与迁移前
 * 的「内存 + 文件快照」完全等价，只是把快照介质换成了 PG。
 *
 * 关键兼容：口令哈希沿用 Python scrypt(n=16384,r=8,p=1,dklen=64) 同一套参数，
 * 存储格式 `saltHex$keyHex`，迁移时整条记录原样搬进 PG，登录校验逻辑无需改动。
 */

export interface UserRecord {
  username: string;
  pw_hash: string;
  role: string;
  disabled?: boolean;
  created_at?: string;
  failed_attempts?: number;
  locked_until?: number;
  pw_history?: string[];
  must_change?: boolean;
  /** 最近一次设置密码的时间（nowStr 格式）；用于 max_age_days 密码过期判定。 */
  pw_changed_at?: string;
  /** 钉钉 unionid：绑定后可用于钉钉免登 / OAuth2 自动登录。 */
  dingtalk_unionid?: string;
  /** 头像地址（URL 或 data URI）；为空时前端回退到首字母占位头像。 */
  avatar?: string;
  /** 姓名（真实姓名 / 昵称），选填，用于个人资料展示。 */
  name?: string;
  /** 手机号，选填；前端展示与校验，后端仅做格式校验与存储。 */
  phone?: string;
  /** 邮箱，选填；用于通知与找回，后端仅做格式校验与存储。 */
  email?: string;
  /** TOTP 密钥（base32）：绑定双因子后，账密登录需再校验动态口令。 */
  mfa_secret?: string;
  /** 是否已启用双因子认证。 */
  mfa_enabled?: boolean;
  /** 一次性恢复码的哈希列表（明文只在生成时返回一次）。 */
  mfa_recovery_codes?: string[];
  /** 管理员强制要求启用双因子：未绑定时登录会被拦下并引导去绑定。 */
  mfa_required?: boolean;
}

export interface RoleRecord {
  perms: string[];
  builtin?: boolean;
  locked?: boolean;
  all?: boolean;
  /**
   * 菜单级可见性：授权的最小粒度是叶子菜单 key。
   * undefined = 旧角色/内置角色未配置菜单，沿用「全部菜单 + 权限码交集」的既有行为；
   * [] = 显式不显示任何菜单（与 undefined 语义不同，不可混用）。
   */
  menus?: string[];
}

/** 仅用于启动时迁移旧数据：parents 不再参与运行期模型。 */
type LegacyRoleRecord = RoleRecord & { parents?: string[] };

export interface Session {
  user: string;
  role: string;
  ip: string;
  /** 滑动过期时刻：每次成功校验都会向后刷新，但不越过 max_exp。 */
  exp: number;
  /** 绝对上限：自登录时刻起不可逾越，避免「持续活跃 = 永不过期」。 */
  max_exp: number;
  /** 本次会话的滑动窗口长度（秒），由登录时是否勾选「记住我」决定。 */
  ttl: number;
  fp: string;
  /** 签发时刻（epoch 秒）：在线会话列表展示登录时间用。 */
  issued_at?: number;
  /**
   * 会话种类：默认 'user'（账号登录会话）；'apikey' 为 BI 开放平台 API Key 注册的受限会话。
   * apikey 会话只能用于 /api/v1/bi/** 开放接口，AccessGuard 在其它路径一律拒绝——
   * 否则 admin scope 的 API Key 会退化成全站管理员令牌（越权）。
   */
  kind?: 'user' | 'apikey';
}

/** 凭据校验的内部结果。 */
export type VerifyOutcome =
  | { status: 'ok'; token: string; role: string; expiresIn: number; mustChange: boolean }
  | { status: 'mfa_required'; mfaToken: string }
  | { status: 'mfa_setup_required' }
  | { status: 'captcha_required' }
  | { status: 'failed'; reason: string };

/** 登录页交互流程的结果（后端 → 前端）。 */
export type LoginOutcome =
  | { status: 'ok'; token: string; role: string; expiresIn: number; mustChange: boolean; user?: string }
  | { status: 'mfa_required'; mfaToken: string }
  | { status: 'mfa_setup_required' }
  | { status: 'captcha_required' }
  | { status: 'failed'; reason: string };

export interface Policy {
  min_length: number;
  max_length: number;
  require_upper: boolean;
  require_lower: boolean;
  require_digit: boolean;
  require_symbol: boolean;
  max_age_days: number;
  prevent_reuse: number;
  breach_check: boolean;
  lockout_attempts: number;
  lockout_minutes: number;
  allow_paste: boolean;
  /**
   * 登录失败多少次后要求输入图形验证码（0 = 不启用）。
   * 验证码拦在账号锁定之前：脚本反复试错不会把账号锁死（DoS），真人也不必每次登录都输码。
   */
  captcha_after_failures: number;
}

// 会话时长：区分「记住我」与否。
//  - ttl（滑动空闲窗口）：该时长内无任何访问即失效；每次访问都会刷新。
//  - cap（绝对上限）：自登录时刻起的最长寿命，滑动续期不得越过它。
//    双重限制的目的是：用户持续使用时不会被中途踢下线，同时会话不会因一直活跃而永不终结。
const SESSION_TTL = 12 * 3600; // 未勾选「记住我」：空闲 12h
const SESSION_CAP_DEFAULT = 24 * 3600; // 未勾选「记住我」：最长 24h（可用 SESSION_CAP_SECONDS 覆盖）
const SESSION_TTL_REMEMBER = 7 * 24 * 3600; // 记住我：空闲 7d（仅影响同一浏览器会话内的空闲窗口）
const SESSION_CAP_REMEMBER_DEFAULT = 30 * 24 * 3600; // 记住我：最长 30d（可用 SESSION_CAP_REMEMBER_SECONDS 覆盖）
const SESSION_SWEEP_INTERVAL_MS = 10 * 60 * 1000; // 过期会话定期清理周期

/**
 * 绝对上限（秒）：环境变量覆盖，单位秒，非法值回落默认值。
 * Cookie 统一为浏览器会话 Cookie 后，这是「浏览器一直开着也不会永久在线」的安全兜底。
 */
function absoluteCap(config: ConfigService, remember: boolean): number {
  const key = remember ? 'SESSION_CAP_REMEMBER_SECONDS' : 'SESSION_CAP_SECONDS';
  const raw = config.get<string | number>(key);
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return Math.floor(n);
  return remember ? SESSION_CAP_REMEMBER_DEFAULT : SESSION_CAP_DEFAULT;
}
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_DKLEN = 64;

// 用户名不存在时也执行一次同参数 scrypt，抹平「存在/不存在」的响应耗时差，避免时序枚举。
const DUMMY_SALT = Buffer.alloc(16, 7);
const DUMMY_KEY = scryptSync('not-a-real-password', DUMMY_SALT, SCRYPT_DKLEN, {
  N: SCRYPT_N,
  r: SCRYPT_R,
  p: SCRYPT_P,
});
const DUMMY_HASH = DUMMY_SALT.toString('hex') + '$' + DUMMY_KEY.toString('hex');

/** 初始化种子：仅 admin 是内置角色；operator/viewer 是可编辑、可删除的普通角色，权限均显式写全。 */
const ROLES_SEED: Record<string, RoleRecord> = {
  admin: { perms: [], builtin: true, locked: true, all: true },
  operator: {
    perms: ['view', 'file:read', 'task:run', 'data:refresh', 'data:auto-refresh', 'feedback:write', 'cron:write', 'groups:write', 'config:write'],
    builtin: false,
    locked: false,
    all: false,
  },
  viewer: { perms: ['view'], builtin: false, locked: false, all: false },
};

const PW_POLICY_DEFAULT: Policy = {
  min_length: 8,
  max_length: 64,
  require_upper: false,
  require_lower: false,
  // 数字/符号/常见密码/历史复用都有实际校验逻辑，默认开启；
  // 只作用于「设置新密码」，不会强制存量用户改密。
  require_digit: true,
  require_symbol: true,
  max_age_days: 0,
  prevent_reuse: 5,
  breach_check: true,
  lockout_attempts: 5,
  lockout_minutes: 15,
  allow_paste: true,
  // 同一 IP+账号连续失败 3 次后要求图形验证码（先于账号锁定触发）。
  captcha_after_failures: 3,
};

const COMMON_PASSWORDS = new Set(
  `
  password 123456 12345678 123456789 12345 1234567 qwerty abc123
  password1 111111 123123 admin 1234567890 letmein welcome monkey
  dragon sunshine princess football baseball master jordan harley
  ranger iamgod trustno1 shadow superman batman 654321 pokemon
  iloveyou 1234 aaaaaa passw0rd qwerty123 1q2w3e4r azerty
  admin123 root 123qwe qwertyuiop 666666 888888 000000 photoshop
  starwars whatever hello facebook sunshine 1qaz2wsx 1q2w3e
  changeme password123 abcd1234 a123456 123abc q1w2e3r4t5
  `.split(/\s+/),
);

function nowStr(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

@Injectable()
export class AuthService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuthService.name);
  private readonly sessions = new Map<string, Session>();
  /** 钉钉未绑定身份的短期凭证：只有经钉钉接口验证过的 unionid 才能进入此表。 */
  private readonly pendingBinds = new Map<string, { unionid: string; name: string; exp: number }>();
  /** 登录失败计数：key = `${ip}|${username}`，达到阈值后要求图形验证码。 */
  private readonly loginFailures = new Map<string, { count: number; lastAt: number }>();
  /** MFA 第二阶段票据：密码已校验通过，等待动态口令/恢复码。 */
  private readonly mfaTickets = new Map<string, { username: string; exp: number; attempts: number }>();
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  /** 内存态：启动时全量载入，读写都走这里（同步 API 需要），写操作再异步落盘。 */
  private users: UserRecord[] = [];
  private roles: Record<string, RoleRecord> | null = null;
  private policy: Policy | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly store: AuthStoreService,
    private readonly captcha: CaptchaService,
  ) {}

  async onModuleInit(): Promise<void> {
    // 建表必须先于任何读写（AuthStoreService.onModuleInit 也会调，这里再兜一次底，
    // 保证本服务读到数据时 rbac_* 表一定存在）。
    await this.store.ensureSchema();
    await this.ensureBootstrap();
    // 恢复上次运行遗留的会话：否则每次发版重启都会让所有已登录用户（含「记住我」）重新登录
    await this.loadSessions();
    // 恢复未消费的钉钉一次性绑定凭证：重启后用户已完成的钉钉授权不应作废
    await this.loadDingtalkNonces();

    // 过期会话定期清理：会话只在被访问时惰性删除（getSession），长期不再访问的会话
    // 会永久滞留在 Map 里。「记住我」把生命周期拉长到 7~30 天后，这个累积更明显。
    this.sweepTimer = setInterval(() => this.sweepSessions(), SESSION_SWEEP_INTERVAL_MS);
    // 不阻止进程退出（Nest 关闭时不因该定时器挂住）
    (this.sweepTimer as { unref?: () => void }).unref?.();
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    // 优雅停机落盘：让会话跨重启存活（systemd stop/restart 会走到这里）
    void this.persistSessions();
  }

  private sweepSessions(): void {
    const now = Date.now() / 1000;
    let removed = 0;
    for (const [token, s] of this.sessions) {
      if (s.exp < now || s.max_exp <= now) {
        this.sessions.delete(token);
        removed++;
      }
    }
    if (removed > 0) {
      this.logger.debug(`清理过期会话 ${removed} 个，剩余 ${this.sessions.size} 个`);
    }
    let nonceRemoved = 0;
    for (const [nonce, b] of this.pendingBinds) {
      if (b.exp <= now) { this.pendingBinds.delete(nonce); nonceRemoved++; }
    }
    if (nonceRemoved > 0) this.persistDingtalkNonces();
    // 周期性快照：滑动续期只改内存里的 exp，靠这里把最新值写回持久层。
    // 不做每次请求都写 —— 那样 QPS 一高就是持续 IO。
    void this.persistSessions();
    // 顺带清掉持久层里已失效的行（内存删了但库里还在的那些）
    void this.store.purgeExpiredSessions(now);
  }

  // ---------------- 会话持久化 ----------------
  /**
   * 会话是「活跃凭证」，持久化让后端重启不清空登录态。取舍说明：
   *  - PG 模式落 rbac_sessions（随库备份），未配置 DATABASE_URL 时回落到隐藏文件；
   *  - 滑动续期只更新内存 exp，由 sweep 周期写回，最差丢失一个周期的续期时长；
   *  - 停机期间已超时的会话在加载时直接丢弃，不会「复活」。
   */
  private async loadSessions(): Promise<void> {
    const raw = await this.store.loadSessions();
    const now = Date.now() / 1000;
    let loaded = 0;
    let backfilled = 0;
    for (const [token, val] of Object.entries(raw || {})) {
      const rec = val as Partial<Session>;
      // 缺关键字段的记录不认（旧结构 / 半坏数据），避免加载出不可用的会话
      if (!rec || typeof rec.exp !== 'number' || typeof rec.max_exp !== 'number') continue;
      if (rec.exp < now || rec.max_exp <= now) continue; // 停机期间已过期
      if (this.backfillIssuedAt(rec as Session)) backfilled++;
      this.sessions.set(token, rec as Session);
      loaded++;
    }
    if (loaded > 0) this.logger.log(`已恢复 ${loaded} 个会话（避免重启后全员重新登录）`);
    if (backfilled > 0) this.logger.log(`已回填 ${backfilled} 个历史会话的登录时间`);
  }

  /**
   * 回填历史会话的签发时刻。
   *
   * issued_at 是在线会话列表「登录时间」的来源，只有升级后的会话才带；
   * 升级前持久化下来的会话没有该字段，列表里会显示成空（看起来像「没登录过」）。
   * 这里用「绝对上限」反推签发时刻：max_exp = issued_at + cap，cap 由 ttl 决定
   * （记住我 = remember 上限，否则普通上限）。反推值必须落在合理区间才采信。
   */
  private backfillIssuedAt(rec: Session): boolean {
    if (typeof rec.issued_at === 'number' && rec.issued_at > 0) return false;
    const cap = absoluteCap(this.config, rec.ttl === SESSION_TTL_REMEMBER);
    const issued = rec.max_exp - cap;
    const now = Date.now() / 1000;
    if (!Number.isFinite(issued) || issued <= 0 || issued > now + 60) return false;
    rec.issued_at = Math.floor(issued);
    return true;
  }

  private async persistSessions(): Promise<void> {
    const obj: Record<string, Session> = {};
    for (const [token, s] of this.sessions) obj[token] = s;
    await this.store.saveSessions(obj);
  }

  // ---------------- 钉钉绑定凭证持久化 ----------------
  /** 启动时把未消费、未过期的凭证还原到内存 Map（同步读热路径不变）。 */
  private async loadDingtalkNonces(): Promise<void> {
    let recs: DingtalkNonceRec[] = [];
    try {
      recs = await this.store.loadDingtalkNonces();
    } catch (e) {
      this.logger.error('加载钉钉绑定凭证失败：' + (e as Error).message);
      return;
    }
    const now = Date.now() / 1000;
    let loaded = 0;
    for (const r of recs) {
      if (r.exp <= now || r.kind !== 'pending') continue;
      const p = r.payload as { unionid?: string; name?: string };
      if (p?.unionid) {
        this.pendingBinds.set(r.nonce, {
          unionid: p.unionid, name: p.name || '', exp: r.exp,
        });
        loaded++;
      }
    }
    if (loaded) this.logger.log(`已恢复 ${loaded} 个钉钉绑定凭证（重启后仍可完成绑定）`);
  }

  /** 内存 Map 变更后异步全量落盘；失败只告警，不影响本次绑定。 */
  private persistDingtalkNonces(): void {
    const recs: DingtalkNonceRec[] = [];
    for (const [nonce, b] of this.pendingBinds) {
      recs.push({ nonce, kind: 'pending', payload: { unionid: b.unionid, name: b.name }, exp: b.exp });
    }
    void this.store.saveDingtalkNonces(recs).catch((e) => {
      this.logger.error('钉钉绑定凭证持久化失败：' + (e as Error).message);
    });
  }

  // ---------------- 口令哈希（scrypt，与 Python 互通） ----------------
  private hashPw(pw: string, salt?: Buffer): string {
    const s = salt || randomBytes(16);
    const key = scryptSync(pw, s, SCRYPT_DKLEN, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    });
    return s.toString('hex') + '$' + key.toString('hex');
  }

  private verifyPw(pw: string, stored: string): boolean {
    const [saltHex, keyHex] = stored.split('$');
    if (!saltHex || !keyHex) return false;
    const salt = Buffer.from(saltHex, 'hex');
    const key = Buffer.from(keyHex, 'hex');
    const cand = scryptSync(pw, salt, SCRYPT_DKLEN, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    });
    return cand.length === key.length && timingSafeEqual(cand, key);
  }

  // ---------------- 用户库 ----------------
  /**
   * 返回内存态账号数组（浅拷贝数组，元素仍是同一对象引用）。
   * 约定与迁移前一致：调用方「取数组 → 改 → saveUsers(数组)」，只有 save 才会落持久层。
   */
  private loadUsers(): UserRecord[] {
    return [...this.users];
  }
  /** 按用户名取单条用户记录（查不到返回 null）。 */
  getUser(username: string): UserRecord | null {
    const u = this.users.find((x) => x.username === username);
    return u || null;
  }
  private saveUsers(users: UserRecord[]): void {
    this.users = users;
    // 异步落盘：账号写入不在登录校验的关键路径上（内存已更新，读到的永远是最新值）
    void this.store.saveUsers(users).catch((e) => {
      this.logger.error('账号持久化失败：' + (e as Error).message);
    });
  }

  /**
   * 一次性迁移：把旧角色 parents 的权限并回自身，然后丢弃 parents。
   * 先按旧模型给所有角色拍快照，避免边删边算导致后面的角色少继承一层。
   * 幂等：没有 parents 时只负责清掉残留字段。
   */
  private flattenLegacyInheritance(roles: Record<string, RoleRecord>): boolean {
    const legacy = roles as Record<string, LegacyRoleRecord>;
    const names = Object.keys(legacy);
    const perms = new Map(names.map((n) => [n, this.legacyEffectivePerms(n, legacy)]));
    const menus = new Map(
      names
        .filter((n) => legacy[n].menus !== undefined)
        .map((n) => [n, this.legacyEffectiveMenuKeys(n, legacy)]),
    );

    let changed = false;
    for (const name of names) {
      const r = legacy[name];
      if (!r.all) {
        const flat = perms.get(name)!;
        if (JSON.stringify([...(r.perms || [])].sort()) !== JSON.stringify(flat)) {
          r.perms = flat;
          changed = true;
        }
      }
      if (r.menus !== undefined) {
        const flat = menus.get(name)!;
        if (JSON.stringify([...r.menus].sort()) !== JSON.stringify(flat)) {
          r.menus = flat;
          changed = true;
        }
      }
      if ('parents' in r) {
        delete r.parents;
        changed = true;
      }
    }
    return changed;
  }

  /** 迁移专用：按旧的父角色链计算权限，运行期 effectivePerms 不再遍历继承。 */
  private legacyEffectivePerms(role: string, roles: Record<string, LegacyRoleRecord>): string[] {
    const r = roles[role];
    if (!r) return [];
    if (r.all) return [...ALL_PERMS].sort();
    const out = new Set<string>();
    const expanded = new Set<string>();
    const stack = [role];
    while (stack.length) {
      const nm = stack.pop() as string;
      if (expanded.has(nm)) continue;
      expanded.add(nm);
      const rr = roles[nm];
      if (!rr) continue;
      for (const p of rr.perms || []) out.add(p);
      for (const par of rr.parents || []) if (!expanded.has(par)) stack.push(par);
    }
    return [...out].sort();
  }

  /** 迁移专用：按旧的父角色链计算菜单绑定；undefined 仍保留“跟随权限点”语义。 */
  private legacyEffectiveMenuKeys(role: string, roles: Record<string, LegacyRoleRecord>): string[] {
    const r = roles[role];
    if (!r) return [];
    if (role === 'admin' || r.all || r.menus === undefined) return [...ALL_MENU_KEYS].sort();
    const out = new Set<string>();
    const expanded = new Set<string>();
    const stack = [role];
    while (stack.length) {
      const nm = stack.pop() as string;
      if (expanded.has(nm)) continue;
      expanded.add(nm);
      const rr = roles[nm];
      if (!rr) continue;
      for (const k of rr.menus || []) if (ALL_MENU_KEYS.has(k)) out.add(k);
      for (const par of rr.parents || []) if (!expanded.has(par)) stack.push(par);
    }
    return [...out].sort();
  }

  /** 启动时把账号/角色/策略全量载入内存；空库时按种子数据初始化。 */
  private async ensureBootstrap(): Promise<void> {
    this.users = await this.store.loadUsers();
    this.roles = await this.store.loadRoles();
    this.policy = (await this.store.loadPolicy()) as Policy | null;

    if (this.users.length === 0) {
      const pw = this.config.get<string>('WB_ADMIN_PASSWORD') || 'admin123';
      this.users = [
        {
          username: 'admin',
          pw_hash: this.hashPw(pw),
          role: 'admin',
          disabled: false,
          created_at: nowStr(),
          failed_attempts: 0,
          locked_until: 0,
          pw_history: [],
          must_change: !this.config.get<string>('WB_ADMIN_PASSWORD'),
        },
      ];
      await this.store.saveUsers(this.users);
      if (!this.config.get<string>('WB_ADMIN_PASSWORD')) {
        this.logger.warn('默认管理员 admin/admin123 已创建，请尽快改密（切勿公网暴露默认口令）');
      }
    }
    if (!this.roles) {
      this.roles = {};
      for (const [name, seed] of Object.entries(ROLES_SEED)) {
        this.roles[name] = {
          ...seed,
          perms: [...seed.perms],
          ...(seed.menus === undefined ? {} : { menus: [...seed.menus] }),
        };
      }
      await this.store.saveRoles(this.roles);
    } else {
      // 先展开旧继承，再清标记：只保留 admin 为内置角色。
      let rolesChanged = this.flattenLegacyInheritance(this.roles);
      if (!this.roles.admin) {
        this.roles.admin = { ...ROLES_SEED.admin, perms: [...ROLES_SEED.admin.perms] };
        rolesChanged = true;
      }
      for (const [name, r] of Object.entries(this.roles)) {
        if (name !== 'admin' && r.builtin) {
          r.builtin = false;
          rolesChanged = true;
        }
      }
      if (rolesChanged) await this.store.saveRoles(this.roles);
    }
    if (!this.policy) {
      this.policy = { ...PW_POLICY_DEFAULT };
      await this.store.savePolicy(this.policy);
    }
  }

  // ---------------- 角色（扁平权限集合） ----------------
  private saveRoles(roles: Record<string, RoleRecord>): void {
    const out: Record<string, RoleRecord> = {};
    for (const [name, r] of Object.entries(roles)) {
      out[name] = {
        perms: [...(r.perms || [])].sort(),
        builtin: !!r.builtin,
        locked: !!r.locked,
        all: !!r.all,
        // 未配置的角色不写该字段，保持「旧角色不收敛菜单」的兼容语义
        ...(r.menus === undefined ? {} : { menus: [...r.menus].sort() }),
      };
    }
    this.roles = out;
    void this.store.saveRoles(out).catch((e) => {
      this.logger.error('角色持久化失败：' + (e as Error).message);
    });
  }

  loadRoles(): Record<string, RoleRecord> {
    const data: Record<string, RoleRecord> = this.roles ? { ...this.roles } : { ...ROLES_SEED };
    // 只补齐唯一内置角色 admin；operator/viewer 是可删的普通种子角色，删掉后不应复活。
    if (!data.admin) data.admin = { ...ROLES_SEED.admin, perms: [...ROLES_SEED.admin.perms] };
    return data;
  }

  /** 角色权限就是自身勾选的权限集合；all 角色直通全权限。 */
  effectivePerms(role: string): Set<string> {
    const r = this.loadRoles()[role];
    if (!r) return new Set();
    if (r.all) return new Set(ALL_PERMS);
    return new Set(r.perms || []);
  }

  hasPerm(role: string, perm: string): boolean {
    if (perm === 'self') return true;
    if (role === 'admin') return true;
    const r = this.loadRoles()[role];
    if (r && r.all) return true;
    return this.effectivePerms(role).has(perm);
  }

  /** 菜单节点的权限要求是否满足（与 router meta.perm / meta.perms 同口径）。 */
  private menuNodePermOk(role: string, node: { perm?: string; perms?: string[] }): boolean {
    if (node.perm && !this.hasPerm(role, node.perm)) return false;
    if (node.perms && node.perms.length && !node.perms.some((p) => this.hasPerm(role, p))) return false;
    return true;
  }

  /**
   * 角色绑定的菜单 key，只取自身配置。
   * 未配置 menus 时返回全集 —— 保持旧角色“跟随权限点”的语义，只靠权限码收敛菜单。
   */
  effectiveMenuKeys(role: string): string[] {
    const r = this.loadRoles()[role];
    if (!r) return [];
    if (role === 'admin' || r.all || r.menus === undefined) return [...ALL_MENU_KEYS];
    // Bot 管理三个旧菜单键（assembly/credentials/instances）已合并为 bot:manage，
    // 历史角色若显式绑定过旧键，映射到新键，避免升级后 Bot 菜单莫名消失。
    const LEGACY_BOT_MENUS = new Set(['bot:assembly', 'bot:credentials', 'bot:instances']);
    const keys = (r.menus || []).map((k) => (LEGACY_BOT_MENUS.has(k) ? 'bot:manage' : k));
    return [...new Set(keys.filter((k) => ALL_MENU_KEYS.has(k)))].sort();
  }

  /**
   * 最终可见菜单 = 角色菜单绑定 ∩ 权限码交集。
   * 前端只消费这个结果：给角色勾了菜单却没给对应 API 权限时，菜单自动隐藏，
   * 不会出现「点进去全是 403」。前端收敛同样只是体验层，安全边界仍是 AccessGuard。
   */
  visibleMenuKeys(role: string): string[] {
    const allowed = new Set(this.effectiveMenuKeys(role));
    return MENU_LEAVES
      .filter((n) => allowed.has(n.key) && this.menuNodePermOk(role, n))
      .map((n) => n.key)
      .sort();
  }

  /**
   * 权限快照签名：前端据此判断角色权限是否被管理员改动。
   * 后端 hasPerm 每次读内存角色表，改完即时生效；但前端 perms/menus 是登录时缓存的，
   * 没有签名就会在权限被收紧后继续显示旧菜单/按钮（点了才 403）。
   */
  permsSignature(role: string): string {
    const raw = `${role}|${[...this.effectivePerms(role)].sort().join(',')}|${this.visibleMenuKeys(role).join(',')}`;
    return createHash('sha1').update(raw).digest('hex').slice(0, 16);
  }

  listRoles(): Array<Record<string, unknown>> {
    const roles = this.loadRoles();
    return Object.entries(roles).map(([name, r]) => ({
      name,
      // perms 继续下发“生效权限”：admin/all 角色虽然显式 perms 为空，实际拥有全部权限码。
      perms: [...this.effectivePerms(name)].sort(),
      explicit_perms: [...(r.perms || [])].sort(),
      builtin: !!r.builtin,
      locked: !!r.locked,
      all: !!r.all,
      // explicit_menus = 角色自身绑定的 key（null 表示旧角色未配置，编辑时不冒充「一个都没勾」）
      explicit_menus: r.menus === undefined ? null : [...r.menus].sort(),
      effective_menus: this.visibleMenuKeys(name),
    }));
  }

  createRole(name: string, perms: string[], menus?: string[] | null): void {
    name = (name || '').trim();
    if (!name) throw new Error('角色名不能为空');
    if (/[\s/\\]/.test(name)) throw new Error('角色名不能含空格或 / \\');
    const roles = this.loadRoles();
    if (roles[name]) throw new Error('角色已存在：' + name);
    const cleanPerms = (perms || []).filter((p) => ALL_PERMS.has(p));
    roles[name] = {
      perms: cleanPerms,
      builtin: false,
      locked: false,
      all: false,
      // null/undefined = 跟随权限点（不写 menus 字段）；数组 = 显式绑定（[] 表示全隐藏）
      ...(menus == null ? {} : { menus: menus.filter((k) => ALL_MENU_KEYS.has(k)) }),
    };
    this.saveRoles(roles);
  }

  updateRole(name: string, perms?: string[], menus?: string[] | null): void {
    const roles = this.loadRoles();
    const r = roles[name];
    if (!r) throw new Error('角色不存在：' + name);
    if (r.locked) throw new Error('内置角色「' + name + '」已锁定，不可修改');
    if (perms !== undefined) {
      const clean = perms.filter((p) => ALL_PERMS.has(p));
      if (r.all && clean.length) throw new Error('全权限角色不可缩减权限点');
      r.perms = clean;
    }
    // 只传菜单时 perms 为 undefined，保持原值不变（见上方 !== undefined 判断）
    if (menus !== undefined) {
      if (menus === null) delete r.menus; // 回到「跟随权限点」，与显式 []（全隐藏）严格区分
      else r.menus = menus.filter((k) => ALL_MENU_KEYS.has(k));
    }
    roles[name] = r;
    this.saveRoles(roles);
  }

  deleteRole(name: string): void {
    const roles = this.loadRoles();
    const r = roles[name];
    if (!r) throw new Error('角色不存在：' + name);
    if (r.builtin || r.locked) throw new Error('内置/锁定角色「' + name + '」不可删除');
    const users = this.loadUsers();
    if (users.some((u) => u.role === name)) {
      throw new Error('仍有账号使用角色「' + name + '」，请先迁移这些账号');
    }
    delete roles[name];
    this.saveRoles(roles);
  }

  // ---------------- 密码策略 ----------------
  private savePolicy(pol: Policy): void {
    this.policy = pol;
    void this.store.savePolicy(pol).catch((e) => {
      this.logger.error('密码策略持久化失败：' + (e as Error).message);
    });
  }
  getPolicy(): Policy {
    const pol = this.policy || { ...PW_POLICY_DEFAULT };
    return { ...PW_POLICY_DEFAULT, ...pol };
  }
  setPolicy(patch: Partial<Policy>): Policy {
    const pol = this.getPolicy();
    const allowed = new Set(Object.keys(PW_POLICY_DEFAULT));
    for (const [k, v] of Object.entries(patch || {})) {
      if (!allowed.has(k)) throw new Error('未知策略字段：' + k);
      (pol as unknown as Record<string, unknown>)[k] = v;
    }
    for (const k of ['min_length', 'max_length', 'lockout_attempts', 'lockout_minutes', 'prevent_reuse', 'captcha_after_failures']) {
      if (k in (patch as object)) pol[k as keyof Policy] = Math.max(0, Number(patch[k as keyof Policy])) as never;
    }
    if (pol.min_length > pol.max_length) throw new Error('最小长度不能大于最大长度');
    this.savePolicy(pol);
    return pol;
  }
  validatePassword(pw: string, policy = this.getPolicy()): [boolean, string] {
    pw = pw || '';
    const n = pw.length;
    if (n < policy.min_length) return [false, `密码长度至少 ${policy.min_length} 位`];
    if (n > policy.max_length) return [false, `密码长度不能超过 ${policy.max_length} 位`];
    if (policy.require_upper && !/[A-Z]/.test(pw)) return [false, '需包含大写字母'];
    if (policy.require_lower && !/[a-z]/.test(pw)) return [false, '需包含小写字母'];
    if (policy.require_digit && !/\d/.test(pw)) return [false, '需包含数字'];
    if (policy.require_symbol && !/[^A-Za-z0-9]/.test(pw)) return [false, '需包含符号（非字母数字）'];
    if (policy.breach_check && COMMON_PASSWORDS.has(pw.toLowerCase())) {
      return [false, '该密码过于常见，已被泄露库收录，请更换'];
    }
    return [true, ''];
  }

  // ---------------- 会话 ----------------
  /**
   * 账密登录（兼容入口）：成功返回会话信息，失败返回 null。
   * 需要二次因子的账号在这里一律视为失败 —— 交互式登录请走 loginWithFactors。
   */
  login(
    username: string,
    password: string,
    ip: string,
    remember = false,
  ): { token: string; role: string; expiresIn: number; mustChange: boolean } | null {
    const r = this.verifyCredentials(username, password, ip, remember);
    if (!r || r.status !== 'ok') return null;
    return {
      token: r.token,
      role: r.role,
      expiresIn: r.expiresIn,
      mustChange: !!r.mustChange,
    };
  }

  /**
   * 账密登录的完整交互流程（登录页用）：图形验证码 + 双因子两阶段。
   *
   * 返回 status 供前端决定下一步：
   *  - ok：已签发会话；
   *  - captcha_required：需要（或需要重填）图形验证码；
   *  - mfa_required：密码已通过，等待动态口令 / 恢复码；
   *  - mfa_setup_required：管理员强制 MFA 但账号还没绑定；
   *  - failed：凭据错误（含锁定 / 禁用）。
   */
  loginWithFactors(
    username: string,
    password: string,
    ip: string,
    remember = false,
    opts: { captchaId?: string; captchaCode?: string } = {},
  ): LoginOutcome {
    const r = this.verifyCredentials(username, password, ip, remember, opts);
    if (!r) return { status: 'failed', reason: 'no such user' };
    switch (r.status) {
      case 'ok':
        return {
          status: 'ok',
          token: r.token,
          role: r.role,
          expiresIn: r.expiresIn,
          mustChange: !!r.mustChange,
          user: username,
        };
      case 'captcha_required':
        return { status: 'captcha_required' };
      case 'mfa_required':
        return { status: 'mfa_required', mfaToken: r.mfaToken };
      case 'mfa_setup_required':
        return { status: 'mfa_setup_required' };
      default:
        return { status: 'failed', reason: r.reason };
    }
  }

  /**
   * 凭据校验主体：锁定 / 禁用 / 验证码 / 密码 / 密码有效期 / 双因子判定。
   * 成功路径统一在这里签发会话，保证 login 与 loginWithFactors 行为一致。
   */
  private verifyCredentials(
    username: string,
    password: string,
    ip: string,
    remember: boolean,
    opts: { captchaId?: string; captchaCode?: string } = {},
  ): VerifyOutcome {
    const users = this.loadUsers();
    const u = users.find((x) => x.username === username);
    if (!u) {
      // 与真实用户走同样的 scrypt 耗时，避免通过响应时间枚举用户名
      this.verifyPw(password, DUMMY_HASH);
      this.audit('login', false, username, ip, '-', 'POST', '/api/auth/signin', 'no such user');
      return { status: 'failed', reason: 'no such user' };
    }
    const now = Date.now() / 1000;
    if ((u.locked_until || 0) > now) {
      this.audit('login', false, username, ip, u.role || '-', 'POST', '/api/auth/signin', 'locked');
      return { status: 'failed', reason: 'locked' };
    }
    if (u.disabled) {
      this.audit('login', false, username, ip, u.role || '-', 'POST', '/api/auth/signin', 'disabled');
      return { status: 'failed', reason: 'disabled' };
    }
    // 验证码闸门：失败次数达阈值后，必须带上正确验证码（一次性、2 分钟内有效）。
    const failKey = `${ip}|${username}`;
    const threshold = Math.max(0, Number(this.getPolicy().captcha_after_failures) || 0);
    if (threshold > 0 && (this.loginFailures.get(failKey)?.count || 0) >= threshold) {
      if (!this.captcha.verify(opts.captchaId || '', opts.captchaCode || '', ip)) {
        this.audit('login', false, username, ip, u.role || '-', 'POST', '/api/auth/signin', 'captcha required');
        return { status: 'captcha_required' };
      }
    }
    if (!this.verifyPw(password, u.pw_hash)) {
      u.failed_attempts = (u.failed_attempts || 0) + 1;
      const pol = this.getPolicy();
      if (pol.lockout_attempts > 0 && u.failed_attempts >= pol.lockout_attempts) {
        u.locked_until = now + pol.lockout_minutes * 60;
        this.audit('login', false, username, ip, u.role || '-', 'POST', '/api/auth/signin', `locked after ${u.failed_attempts} attempts`);
      }
      this.saveUsers(users);
      this.noteLoginFailure(failKey);
      this.audit('login', false, username, ip, u.role || '-', 'POST', '/api/auth/signin', 'bad password');
      return { status: 'failed', reason: 'bad password' };
    }
    u.failed_attempts = 0;
    u.locked_until = 0;
    // 密码有效期：max_age_days > 0 时按上次改密时间判定过期，复用 must_change 强制改密链路。
    // 老用户无 pw_changed_at 时回退 created_at；政策从关闭改为开启后，老密码也会被判定过期。
    const pol = this.getPolicy();
    if (pol.max_age_days > 0) {
      const changedAt = u.pw_changed_at || u.created_at;
      if (changedAt && Number.isFinite(Date.parse(changedAt))) {
        const ageDays = (now * 1000 - Date.parse(changedAt)) / 86400000;
        if (ageDays >= pol.max_age_days) u.must_change = true;
      }
    }
    // 双因子：密码已通过，但账号启用了 MFA —— 不签会话，改签一张短期票据。
    if (u.mfa_enabled && u.mfa_secret) {
      this.saveUsers(users);
      const mfaToken = this.issueMfaTicket(username);
      this.audit('login', false, username, ip, u.role, 'POST', '/api/auth/signin', 'mfa required');
      return { status: 'mfa_required', mfaToken };
    }
    // 管理员强制 MFA 但账号还没绑定：拦下并引导去绑定页。
    if (u.mfa_required && !u.mfa_enabled) {
      this.saveUsers(users);
      this.audit('login', false, username, ip, u.role, 'POST', '/api/auth/signin', 'mfa setup required');
      return { status: 'mfa_setup_required' };
    }
    this.saveUsers(users);
    const r = this.issueSession(username, u.role, ip, remember);
    this.clearLoginFailures(failKey);
    this.audit('login', true, username, ip, u.role, 'POST', '/api/auth/signin');
    return { status: 'ok', ...r, mustChange: !!u.must_change };
  }

  // ---------------- 登录失败计数（图形验证码闸门） ----------------
  /** 记一次失败：同 IP+账号连续失败达阈值后，后续登录必须带验证码。 */
  private noteLoginFailure(key: string): void {
    const prev = this.loginFailures.get(key);
    const now = Date.now();
    // 窗口 10 分钟：久未失败则重新计数，避免隔天的一次误记触发验证码。
    const count = prev && now - prev.lastAt < 10 * 60_000 ? prev.count + 1 : 1;
    this.loginFailures.set(key, { count, lastAt: now });
    if (this.loginFailures.size > 1000) {
      const oldest = [...this.loginFailures.entries()].sort((a, b) => a[1].lastAt - b[1].lastAt)[0];
      if (oldest) this.loginFailures.delete(oldest[0]);
    }
  }

  /** 登录成功后清零失败计数。 */
  private clearLoginFailures(key: string): void {
    this.loginFailures.delete(key);
  }

  // ---------------- 双因子认证（TOTP） ----------------
  /** 签发 MFA 第二阶段票据：密码已通过，等待动态口令。 */
  private issueMfaTicket(username: string): string {
    const token = randomBytes(24).toString('hex');
    this.mfaTickets.set(token, { username, exp: Date.now() + 5 * 60_000, attempts: 0 });
    return token;
  }

  /** 待绑定的密钥暂存（用户扫完码、输入验证码确认前不落库）。 */
  private readonly pendingMfaSecrets = new Map<string, { secret: string; exp: number }>();

  /** MFA 状态（本人可见）：是否已启用、是否被管理员强制、还剩多少恢复码。 */
  mfaStatus(username: string): { enabled: boolean; required: boolean; recoveryLeft: number } {
    const u = this.loadUsers().find((x) => x.username === username);
    if (!u) return { enabled: false, required: false, recoveryLeft: 0 };
    return {
      enabled: !!u.mfa_enabled && !!u.mfa_secret,
      required: !!u.mfa_required,
      recoveryLeft: (u.mfa_recovery_codes || []).length,
    };
  }

  /**
   * 第一步：生成绑定用的密钥与 otpauth URI（前端渲染二维码）。
   * 密钥只在服务端暂存 10 分钟，用户确认后才写入账号。
   */
  mfaSetup(username: string): { secret: string; uri: string; issuer: string } {
    const secret = generateTotpSecret();
    this.pendingMfaSecrets.set(username, { secret, exp: Date.now() + 10 * 60_000 });
    const issuer = 'Aeolus';
    return { secret, uri: otpauthUri(secret, username, issuer), issuer };
  }

  /**
   * 第二步：校验动态口令并启用 MFA，同时生成一次性恢复码（明文仅此一次返回）。
   */
  mfaEnable(username: string, code: string): { recoveryCodes: string[] } {
    const pending = this.pendingMfaSecrets.get(username);
    if (!pending || pending.exp < Date.now()) {
      throw new Error('绑定已过期，请重新生成密钥');
    }
    if (!verifyTotp(pending.secret, code)) {
      throw new Error('验证码不正确');
    }
    const users = this.loadUsers();
    const u = users.find((x) => x.username === username);
    if (!u) throw new Error('账号不存在');
    const recoveryCodes = generateRecoveryCodes(8);
    u.mfa_secret = pending.secret;
    u.mfa_enabled = true;
    u.mfa_recovery_codes = recoveryCodes.map(hashRecoveryCode);
    this.saveUsers(users);
    this.pendingMfaSecrets.delete(username);
    this.audit('mfa.enable', true, username, '-', u.role || '-', 'POST', '/api/auth/mfa/enable');
    return { recoveryCodes };
  }

  /**
   * 关闭 MFA：需提供当前动态口令（或恢复码）确认本人操作。
   * 关闭后密钥与恢复码一并清除。
   */
  mfaDisable(username: string, code: string): void {
    const users = this.loadUsers();
    const u = users.find((x) => x.username === username);
    if (!u) throw new Error('账号不存在');
    if (!u.mfa_enabled || !u.mfa_secret) throw new Error('尚未启用双因子认证');
    const ok = verifyTotp(u.mfa_secret, code) || matchRecoveryCode(code, u.mfa_recovery_codes || []) >= 0;
    if (!ok) throw new Error('验证码不正确');
    u.mfa_enabled = false;
    u.mfa_secret = undefined;
    u.mfa_recovery_codes = [];
    this.saveUsers(users);
    this.audit('mfa.disable', true, username, '-', u.role || '-', 'POST', '/api/auth/mfa/disable');
  }

  /**
   * 重新生成恢复码（旧的作废）：同样需要动态口令确认。
   */
  mfaRegenerateRecoveryCodes(username: string, code: string): { recoveryCodes: string[] } {
    const users = this.loadUsers();
    const u = users.find((x) => x.username === username);
    if (!u || !u.mfa_enabled || !u.mfa_secret) throw new Error('尚未启用双因子认证');
    if (!verifyTotp(u.mfa_secret, code)) throw new Error('验证码不正确');
    const recoveryCodes = generateRecoveryCodes(8);
    u.mfa_recovery_codes = recoveryCodes.map(hashRecoveryCode);
    this.saveUsers(users);
    this.audit('mfa.recovery.regenerate', true, username, '-', u.role || '-', 'POST', '/api/auth/mfa/recovery-codes');
    return { recoveryCodes };
  }

  /**
   * 第二阶段：用动态口令（或一次性恢复码）把 MFA 票据换成真正的会话。
   * 票据 5 分钟有效、最多试 5 次：口令被暴力试也没用。
   */
  completeMfaLogin(
    mfaToken: string,
    code: string,
    ip: string,
    remember = false,
  ): LoginOutcome {
    const ticket = this.mfaTickets.get(String(mfaToken || ''));
    if (!ticket || ticket.exp < Date.now()) {
      this.mfaTickets.delete(String(mfaToken || ''));
      return { status: 'failed', reason: 'mfa ticket expired' };
    }
    ticket.attempts += 1;
    if (ticket.attempts > 5) {
      this.mfaTickets.delete(String(mfaToken || ''));
      this.audit('login', false, ticket.username, ip, '-', 'POST', '/api/auth/signin/mfa', 'too many attempts');
      return { status: 'failed', reason: 'too many attempts' };
    }
    const users = this.loadUsers();
    const u = users.find((x) => x.username === ticket.username);
    if (!u || !u.mfa_enabled || !u.mfa_secret) {
      this.mfaTickets.delete(String(mfaToken || ''));
      return { status: 'failed', reason: 'mfa not enabled' };
    }
    const given = String(code || '').trim();
    const recoveryIdx = matchRecoveryCode(given, u.mfa_recovery_codes || []);
    const ok = verifyTotp(u.mfa_secret, given) || recoveryIdx >= 0;
    if (!ok) {
      this.audit('login', false, u.username, ip, u.role, 'POST', '/api/auth/signin/mfa', 'bad mfa code');
      return { status: 'failed', reason: 'bad mfa code' };
    }
    // 恢复码一次性：用过即作废
    if (recoveryIdx >= 0) {
      u.mfa_recovery_codes = (u.mfa_recovery_codes || []).filter((_, i) => i !== recoveryIdx);
      this.saveUsers(users);
    }
    this.mfaTickets.delete(String(mfaToken || ''));
    const r = this.issueSession(u.username, u.role, ip, remember);
    this.clearLoginFailures(`${ip}|${u.username}`);
    this.audit('login', true, u.username, ip, u.role, 'POST', '/api/auth/signin/mfa');
    return { status: 'ok', ...r, mustChange: !!u.must_change, user: u.username };
  }

  /** 签发会话（账密登录与钉钉登录共用）。 */
  private issueSession(
    username: string,
    role: string,
    ip: string,
    remember: boolean,
  ): { token: string; role: string; expiresIn: number } {
    const token = randomBytes(24).toString('hex');
    const fp = createHash('sha256').update(token).digest('hex').slice(0, 12);
    const ttl = remember ? SESSION_TTL_REMEMBER : SESSION_TTL;
    const cap = absoluteCap(this.config, remember);
    const nowSec = Date.now() / 1000;
    this.sessions.set(token, {
      user: username,
      role,
      ip,
      exp: nowSec + ttl,
      max_exp: nowSec + cap,
      ttl,
      fp,
      issued_at: nowSec,
    });
    void this.persistSessions(); // 登录立即落盘：立刻重启也要还活着
    return { token, role, expiresIn: ttl };
  }

  /**
   * 在线会话列表（不含令牌明文）：供管理员在「安全设置 → 在线会话」查看。
   * 只暴露指纹（fp）作为吊销凭据——令牌本身不下发，避免列表接口成为令牌泄露面。
   */
  listSessions(): Array<Record<string, unknown>> {
    const now = Date.now() / 1000;
    return [...this.sessions.entries()]
      .filter(([, s]) => s.exp > now && s.max_exp > now)
      .map(([token, s]) => ({
        fp: s.fp,
        user: s.user,
        role: s.role,
        ip: s.ip,
        kind: s.kind || 'user',
        issued_at: s.issued_at ? new Date(s.issued_at * 1000).toISOString() : '',
        idle_expires_at: new Date(s.exp * 1000).toISOString(),
        absolute_expires_at: new Date(s.max_exp * 1000).toISOString(),
        ttl: s.ttl,
        token_tail: token.slice(-6),
      }))
      .sort((a, b) => String(b.issued_at).localeCompare(String(a.issued_at)));
  }

  /** 强制下线：按会话指纹吊销单个会话（管理员在「在线会话」页使用）。 */
  revokeSessionByFp(fp: string): boolean {
    const key = String(fp || '').slice(0, 12);
    if (!key) return false;
    let removed = false;
    for (const [token, session] of this.sessions) {
      if (session.fp !== key) continue;
      this.sessions.delete(token);
      void this.store.deleteSession(token);
      removed = true;
    }
    if (removed) void this.persistSessions();
    return removed;
  }

  /**
   * 为 BI 开放平台 API Key 注册一个受限会话：复用现有 RBAC 鉴权链路，
   * 不另造一套 token 解析；role 决定该 key 的能力边界（viewer/editor/admin）。
   *
   * 关键：会话标记 kind='apikey'，AccessGuard 只允许它访问 /api/v1/bi/** 开放接口。
   * 否则 admin scope 的 API Key 会凭 role='admin' 变成全站管理员令牌（越权）。
   */
  issueApiKeySession(token: string, username: string, role: string, ttlSec: number): void {
    const fp = createHash('sha256').update(token).digest('hex').slice(0, 12);
    const nowSec = Math.floor(Date.now() / 1000);
    const ttl = Math.min(Math.max(Math.floor(ttlSec) || 30 * 86400, 60), 90 * 86400);
    this.sessions.set(token, {
      user: username, role, ip: 'bi-api-key', kind: 'apikey',
      exp: nowSec + ttl, max_exp: nowSec + ttl, ttl, fp, issued_at: nowSec,
    });
    void this.persistSessions();
  }

  revokeTokenSession(token: string): void {
    if (!this.sessions.delete(token)) return;
    void this.persistSessions();
    void this.store.deleteSession(token);
  }

  /**
   * API Key 仅存哈希，按会话指纹撤销对应 key 的会话，避免保存明文。
   * 传入的是 key 的完整 sha256 十六进制串，会话里存的是其前 12 位，故按前缀比对。
   */
  revokeSessionByFingerprint(fingerprint: string): void {
    const fp = String(fingerprint || '').slice(0, 12);
    if (!fp) return;
    let removed = false;
    for (const [token, session] of this.sessions) {
      if (session.fp !== fp) continue;
      this.sessions.delete(token);
      void this.store.deleteSession(token);
      removed = true;
    }
    if (removed) void this.persistSessions();
  }

  logout(token?: string): void {
    const s = token ? this.sessions.get(token) : null;
    if (s) {
      this.sessions.delete(token as string);
      void this.persistSessions(); // 登出立即落盘：否则重启后会话会「复活」
      void this.store.deleteSession(token as string);
      this.audit('logout', true, s.user, s.ip, s.role, 'POST', '/api/auth/logout');
    }
  }

  /**
   * 钉钉身份 → 本地账号 → 会话。两种结果：
   *   - { token, role, expiresIn, user }  已绑定且启用 → 直接签发会话（免登成功）
   *   - { needBind:true, unionid, name }  未绑定 → 交由前端引导「先登录再绑定」
   *
   * 已移除「未绑定自动开户」：它会凭空造出 dt_<unionid> 这类无法记忆、无法管理的账号。
   * 现在账号一律由管理员预先创建，用户首次在钉钉内用工号登录时自动完成绑定。
   */
  resolveDingtalkUser(
    unionid: string,
    name: string,
    ip: string,
    remember = false,
  ):
    | { token: string; role: string; expiresIn: number; user: string }
    | { needBind: true; unionid: string; name: string } {
    const users = this.loadUsers();
    const u = users.find((x) => x.dingtalk_unionid && x.dingtalk_unionid === unionid);
    if (u && !u.disabled) {
      const r = this.issueSession(u.username, u.role, ip, remember);
      this.audit('login-dingtalk', true, u.username, ip, u.role, 'POST', '/api/auth/dingtalk/jsapi');
      return { ...r, user: u.username };
    }
    if (u && u.disabled) this.audit('login-dingtalk', false, u.username, ip, u.role || '-', 'POST', '/api/auth/dingtalk/jsapi', 'disabled');
    return { needBind: true, unionid, name };
  }

  /**
   * 为「钉钉已认证但未绑定」的身份签发一次性绑定凭证。unionid 只能由 exchangeJsapiCode /
   * exchangeOauthCode 验证后传入，前端拿到的只是这个 nonce —— 绑定接口不信任客户端自报的
   * unionid，避免任意登录用户把他人 unionid 绑到自己账号（或阻止受害者绑定）。
   */
  createDingtalkBind(unionid: string, name: string): string {
    const nonce = randomBytes(24).toString('hex');
    this.pendingBinds.set(nonce, {
      unionid,
      name: name || '',
      exp: Date.now() / 1000 + 10 * 60,
    });
    this.persistDingtalkNonces();
    return nonce;
  }

  /** 一次性消费绑定凭证：过期或重复使用均失效。 */
  consumeDingtalkBind(nonce?: string): { unionid: string; name: string } | null {
    if (!nonce) return null;
    const b = this.pendingBinds.get(nonce);
    if (!b) return null;
    this.pendingBinds.delete(nonce);
    if (b.exp <= Date.now() / 1000) {
      this.persistDingtalkNonces();
      return null;
    }
    this.persistDingtalkNonces();
    return { unionid: b.unionid, name: b.name };
  }

  /** 将钉钉 unionid 绑定到指定本地账号（防重复绑定）。unionid 为空表示解绑。 */
  bindDingtalk(username: string, unionid: string): void {
    const users = this.loadUsers();
    const u = users.find((x) => x.username === username);
    if (!u) throw new Error('用户不存在：' + username);
    if (unionid) {
      const clash = users.find(
        (x) => x.dingtalk_unionid && x.dingtalk_unionid === unionid && x.username !== username,
      );
      if (clash) throw new Error('该钉钉账号已绑定到另一个用户：' + clash.username);
      u.dingtalk_unionid = unionid;
    } else {
      delete u.dingtalk_unionid;
    }
    this.saveUsers(users);
    this.audit('user:bind-dingtalk', true, username, '-', u.role || '-', 'POST', '/api/auth/dingtalk/bind', unionid || 'unbind');
  }

  /** 使指定用户的会话立即失效（禁用账号 / 改角色 / 重置密码时调用）。可保留当前会话。 */
  invalidateUserSessions(username: string, exceptToken?: string): void {
    let removed = 0;
    for (const [token, s] of this.sessions) {
      if (s.user === username && token !== exceptToken) {
        this.sessions.delete(token);
        void this.store.deleteSession(token);
        removed++;
      }
    }
    if (removed > 0) void this.persistSessions();
  }

  getSession(token?: string): Session | null {
    if (!token) return null;
    const s = this.sessions.get(token);
    if (!s) return null;
    // 兜底：账号被删/禁用时即使管理路径漏调 invalidateUserSessions，旧会话也立即失效
    const owner = this.getUser(s.user);
    if (!owner || owner.disabled) {
      this.sessions.delete(token);
      void this.store.deleteSession(token);
      return null;
    }
    const now = Date.now() / 1000;
    // 1) 越过绝对上限：不可续期，直接失效
    if (s.max_exp <= now) {
      this.sessions.delete(token);
      void this.store.deleteSession(token);
      return null;
    }
    // 2) 空闲超过滑动窗口：失效
    if (s.exp < now) {
      this.sessions.delete(token);
      void this.store.deleteSession(token);
      return null;
    }
    // 3) 滑动续期：每次访问刷新空闲窗口，但不得越过绝对上限
    const next = Math.min(now + s.ttl, s.max_exp);
    if (next > s.exp) s.exp = next;
    return s;
  }

  // ---------------- 账号管理 ----------------
  addUser(username: string, password: string, role: string, name?: string, phone?: string, email?: string): void {
    username = (username || '').trim();
    if (!username) throw new Error('用户名不能为空');
    if (/[\s/\\]/.test(username)) throw new Error('用户名不能含空格或 / \\');
    const roles = this.loadRoles();
    if (!roles[role]) throw new Error('无效角色：' + role);
    const [ok, reason] = this.validatePassword(password);
    if (!ok) throw new Error(reason);
    if (phone) this.assertPhone(phone);
    if (email) this.assertEmail(email);
    const users = this.loadUsers();
    if (users.some((u) => u.username === username)) throw new Error('用户已存在：' + username);
    users.push({
      username,
      pw_hash: this.hashPw(password),
      role,
      disabled: false,
      created_at: nowStr(),
      failed_attempts: 0,
      locked_until: 0,
      pw_history: [],
      must_change: false,
      pw_changed_at: nowStr(),
      name: name ? name.trim() : undefined,
      phone: phone ? phone.trim() : undefined,
      email: email ? email.trim() : undefined,
    });
    this.saveUsers(users);
    this.audit('user:add', true, username, '-', role);
  }

  updateUser(
    username: string,
    role?: string,
    disabled?: boolean,
    name?: string,
    phone?: string,
    email?: string,
    exceptToken?: string,
    mfaRequired?: boolean,
  ): void {
    const users = this.loadUsers();
    const u = users.find((x) => x.username === username);
    if (!u) throw new Error('用户不存在：' + username);
    let credentialChanged = false;
    if (role !== undefined) {
      if (!this.loadRoles()[role]) throw new Error('无效角色：' + role);
      if (u.role !== role) credentialChanged = true;
      u.role = role;
    }
    if (disabled !== undefined) {
      if (!!u.disabled !== !!disabled) credentialChanged = true;
      u.disabled = !!disabled;
    }
    if (name !== undefined) u.name = name.trim() || undefined;
    if (phone !== undefined) {
      const p = phone.trim();
      if (p) this.assertPhone(p);
      u.phone = p || undefined;
    }
    if (email !== undefined) {
      const e = email.trim();
      if (e) this.assertEmail(e);
      u.email = e || undefined;
    }
    // 管理员要求双因子：账号未绑定时，下一次登录会被拦下并引导去绑定。
    if (mfaRequired !== undefined) u.mfa_required = !!mfaRequired;
    this.saveUsers(users);
    // 角色/禁用状态变更后旧会话仍带旧 role，必须立即吊销（保留操作者自己的会话）
    if (credentialChanged) this.invalidateUserSessions(username, exceptToken);
    this.audit('user:update', true, username, '-', u.role);
  }

  /** 个人中心更新自己的姓名 / 手机号 / 邮箱（不含角色、禁用等管理字段）。 */
  updateProfile(username: string, name?: string, phone?: string, email?: string): void {
    const users = this.loadUsers();
    const u = users.find((x) => x.username === username);
    if (!u) throw new Error('用户不存在：' + username);
    if (name !== undefined) u.name = name.trim() || undefined;
    if (phone !== undefined) {
      const p = phone.trim();
      if (p) this.assertPhone(p);
      u.phone = p || undefined;
    }
    if (email !== undefined) {
      const e = email.trim();
      if (e) this.assertEmail(e);
      u.email = e || undefined;
    }
    this.saveUsers(users);
    this.audit('user:update-profile', true, username, '-', u.role);
  }

  /** 中国大陆手机号校验（11 位，1 开头第二位 3-9）。 */
  private assertPhone(phone: string): void {
    if (!/^1[3-9]\d{9}$/.test(phone)) throw new Error('手机号格式不正确');
  }

  /** 邮箱格式校验（宽松：local@domain.tld）。 */
  private assertEmail(email: string): void {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('邮箱格式不正确');
  }

  deleteUser(username: string, currentUser?: string): void {
    const users = this.loadUsers();
    if (!users.some((u) => u.username === username)) throw new Error('用户不存在：' + username);
    if (currentUser && username === currentUser) throw new Error('不能删除当前登录的账号');
    const admins = users.filter((u) => u.role === 'admin' && !u.disabled);
    if (admins.some((a) => a.username === username) && admins.length <= 1) {
      throw new Error('至少需保留一个启用的管理员账号');
    }
    this.saveUsers(users.filter((u) => u.username !== username));
    this.invalidateUserSessions(username);
    this.audit('user:delete', true, username, '-', '-');
  }

  resetPassword(username: string, password: string): void {
    const users = this.loadUsers();
    const u = users.find((x) => x.username === username);
    if (!u) throw new Error('用户不存在：' + username);
    const [ok, reason] = this.validatePassword(password);
    if (!ok) throw new Error(reason);
    const pol = this.getPolicy();
    const newHash = this.hashPw(password);
    if (this.reuseBlocked(u, password, pol)) {
      throw new Error(`新密码不能与最近 ${pol.prevent_reuse} 次使用过的密码相同`);
    }
    u.pw_hash = newHash;
    this.recordPw(u, newHash, pol);
    this.saveUsers(users);
    this.invalidateUserSessions(username);
    this.audit('user:reset-pw', true, username, '-', u.role);
  }

  changePassword(username: string, oldPassword: string, newPassword: string, exceptToken?: string): void {
    const users = this.loadUsers();
    const u = users.find((x) => x.username === username);
    if (!u) throw new Error('用户不存在：' + username);
    if (!this.verifyPw(oldPassword, u.pw_hash)) {
      u.failed_attempts = (u.failed_attempts || 0) + 1;
      this.saveUsers(users);
      throw new Error('原密码错误');
    }
    const [ok, reason] = this.validatePassword(newPassword);
    if (!ok) throw new Error(reason);
    const newHash = this.hashPw(newPassword);
    if (this.verifyPw(newPassword, u.pw_hash)) throw new Error('新密码不能与原密码相同');
    const pol = this.getPolicy();
    if (this.reuseBlocked(u, newPassword, pol)) {
      throw new Error(`新密码不能与最近 ${pol.prevent_reuse} 次使用过的密码相同`);
    }
    u.pw_hash = newHash;
    this.recordPw(u, newHash, pol);
    this.saveUsers(users);
    // 改密后其它设备上的旧会话必须失效，当前会话保留（用户无需重新登录）
    this.invalidateUserSessions(username, exceptToken);
    this.audit('user:change-pw', true, username, '-', u.role);
  }

  /**
   * 更新个人头像：以 data URI（base64）形式存入用户记录，避免引入文件存储基础设施。
   * 仅接受图片 data URI，并限制体积，防止 .users.json 被撑爆或为任意外链留口子。
   * 调用方（控制器）负责「只能改自己」的权限约束。
   */
  updateAvatar(username: string, avatar: string): string {
    if (!avatar) throw new Error('头像数据为空');
    const m = /^data:image\/(png|jpe?g|gif|webp);base64,/i.exec(avatar);
    if (!m) throw new Error('头像格式不支持，仅支持 PNG/JPG/WEBP/GIF');
    // base64 体积约为原图 1.33 倍，限制 data URI 长度 ≈ 1.5MB 原图上限
    if (avatar.length > 2_500_000) throw new Error('头像文件过大（请压缩后重试）');
    const users = this.loadUsers();
    const u = users.find((x) => x.username === username);
    if (!u) throw new Error('用户不存在：' + username);
    u.avatar = avatar;
    this.saveUsers(users);
    this.audit('user:update-avatar', true, username, '-', u.role);
    return avatar;
  }

  listUsersSafe(): Array<Record<string, unknown>> {
    const users = this.loadUsers();
    const now = Date.now() / 1000;
    return users.map((u) => ({
      username: u.username,
      role: u.role,
      disabled: !!u.disabled,
      locked: (u.locked_until || 0) > now,
      created_at: u.created_at,
      must_change: !!u.must_change,
      dingtalk_unionid: u.dingtalk_unionid || '',
      avatar: u.avatar || '',
      name: u.name || '',
      phone: u.phone || '',
      email: u.email || '',
      mfa_enabled: !!u.mfa_enabled,
      mfa_required: !!u.mfa_required,
    }));
  }

  private reuseBlocked(u: UserRecord, plainPassword: string, pol: Policy): boolean {
    const k = pol.prevent_reuse;
    if (!k) return false;
    // 哈希带随机盐，不能用字符串相等比较；用新密码明文按每条历史哈希的盐重算并恒定时间比对。
    return (u.pw_history || []).slice(-k).some((h) => this.verifyPw(plainPassword, h));
  }
  private recordPw(u: UserRecord, newHash: string, pol: Policy): void {
    const k = pol.prevent_reuse;
    const hist = [...(u.pw_history || []), newHash];
    u.pw_history = k ? hist.slice(-(k + 1)) : hist.slice(-1);
    u.failed_attempts = 0;
    u.locked_until = 0;
    u.must_change = false;
    u.pw_changed_at = nowStr();
  }

  // ---------------- 审计 ----------------
  audit(
    action: string,
    ok: boolean,
    user: string,
    ip: string,
    roleOrNote: string,
    method = '',
    pth = '',
    reason = '',
  ): void {
    // 审计走 AuthStoreService：PG 模式缓冲批量插入 rbac_audit，未配置时回落文件 append。
    // 写失败只告警，绝不因审计不可用而影响登录。
    // role 存角色、reason 存原因/说明，两者分开后「登录审计」页才能分别成列；
    // 历史调用仍可只传 roleOrNote（此时它按 role 落库）。
    this.store.appendAudit({
      ts: nowStr(),
      action,
      ok: !!ok,
      user: user || '-',
      ip: ip || '-',
      role: roleOrNote || '-',
      method,
      path: pth,
      reason: reason || '',
    });
  }

  /**
   * 权限决策日志：记录「谁 / 以什么角色 / 对哪个端点 / 要求什么权限 / 命中哪条规则 / 结果」。
   * 与普通审计共用 rbac_audit 表与缓冲写入，但 action 统一为 authz:*，便于单独检索；
   * 只记录拒绝与敏感权限放行（view/self 的放行不记），避免高频 GET 把审计表撑爆。
   */
  auditDecision(
    perm: string,
    ok: boolean,
    reason: string,
    user: string,
    ip: string,
    role: string,
    method: string,
    pth: string,
  ): void {
    this.store.appendAudit({
      ts: nowStr(),
      action: `authz:${perm}:${ok ? 'allow' : 'deny'}`,
      ok,
      user: user || '-',
      ip: ip || '-',
      role: role || '-',
      method,
      path: pth,
      perm,
      decision: ok ? 'allow' : 'deny',
      reason,
    });
  }
}
