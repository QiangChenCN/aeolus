import { buildDeliverBody, resolveRobotCode, type AiCardContext } from './dingtalk-card.service.js';

/**
 * 机器人代码解析优先级（对齐 LangBot 的 `robot_code or client_id`）。
 *
 * 群聊投放大卡片时 `imGroupOpenDeliverModel.robotCode` 必填；「一键创建应用」扫码
 * 拿不到该值（需去钉钉开发者后台 > 应用 > 机器人配置手动复制），所以要能兜底。
 */
describe('resolveRobotCode', () => {
  it('入站消息自带 robotCode 时优先采用', () => {
    expect(resolveRobotCode('rc-from-message', { robot_code: 'rc-from-config' }, 'appkey-1')).toBe('rc-from-message');
  });

  it('入站缺失时用渠道配置的 robot_code', () => {
    expect(resolveRobotCode('', { robot_code: 'rc-from-config' }, 'appkey-1')).toBe('rc-from-config');
    expect(resolveRobotCode(undefined, { robot_code: 'rc-from-config' }, 'appkey-1')).toBe('rc-from-config');
  });

  it('两处都没有时回退用 AppKey', () => {
    expect(resolveRobotCode('', {}, 'appkey-1')).toBe('appkey-1');
    expect(resolveRobotCode('', undefined, 'appkey-1')).toBe('appkey-1');
  });

  it('空白字符串按缺失处理，不会盖住有效值', () => {
    expect(resolveRobotCode('   ', { robot_code: 'rc-from-config' }, 'appkey-1')).toBe('rc-from-config');
    expect(resolveRobotCode('', { robot_code: '   ' }, 'appkey-1')).toBe('appkey-1');
  });

  it('全都拿不到时返回空串（调用方据此降级）', () => {
    expect(resolveRobotCode('', {}, '')).toBe('');
    expect(resolveRobotCode(undefined, undefined, undefined)).toBe('');
  });
});

/**
 * 卡片投放体（场域 ID）。
 *
 * 单聊的场域 ID 必须用 senderStaffId（钉钉回调里的员工 ID）：
 * 官方 dingtalk_stream SDK（card_replier.py:151-154）与上游 LangBot 都是
 * `IM_ROBOT.<sender_staff_id>`。用 senderId（企业内 userId）投放会被拒，
 * 表现为「回复已生成、会话监控里有，用户却什么都没收到」。
 */
describe('buildDeliverBody 卡片投放体', () => {
  const ctx = (over: Partial<AiCardContext> = {}): AiCardContext => ({
    conversationId: 'conv-1',
    conversationType: '1',
    senderId: 'sender-user-id',
    senderStaffId: 'staff-0129.7010',
    senderCorpId: 'corp-1',
    msgId: 'm1',
    robotCode: 'robot-code-1',
    ...over,
  });

  it('单聊用 staff id 拼 IM_ROBOT 场域', () => {
    const body = buildDeliverBody(ctx(), 'ot-1');
    expect(body.openSpaceId).toBe('dtv1.card//IM_ROBOT.staff-0129.7010');
    expect(body.imRobotOpenDeliverModel).toEqual({ spaceType: 'IM_ROBOT' });
    expect(body.outTrackId).toBe('ot-1');
    expect(body.userIdType).toBe(1);
  });

  it('单聊没有 staff id 时回落 sender id（不投到空场域）', () => {
    const body = buildDeliverBody(ctx({ senderStaffId: '' }), 'ot-1');
    expect(body.openSpaceId).toBe('dtv1.card//IM_ROBOT.sender-user-id');
  });

  it('单聊两个标识都为空时抛错，交由调用方降级 webhook', () => {
    expect(() => buildDeliverBody(ctx({ senderStaffId: '', senderId: '' }), 'ot-1')).toThrow(
      /缺少发送者标识/,
    );
  });

  it('群聊用会话 id 拼 IM_GROUP 场域并带 robotCode', () => {
    const body = buildDeliverBody(ctx({ conversationType: '2' }), 'ot-1');
    expect(body.openSpaceId).toBe('dtv1.card//IM_GROUP.conv-1');
    expect(body.imGroupOpenDeliverModel).toEqual({ robotCode: 'robot-code-1' });
    expect(body.imRobotOpenDeliverModel).toBeUndefined();
  });
});
