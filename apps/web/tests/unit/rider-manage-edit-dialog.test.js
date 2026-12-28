import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useAuthStore } from '@shared/stores/auth.js';

const api = vi.hoisted(() => ({
  fetchRiderDetails: vi.fn(),
  createRider: vi.fn(),
  updateRider: vi.fn(),
  fetchRiderSettlement: vi.fn(),
  fetchRiderIdNumber: vi.fn(),
  fetchRiderEmploymentHistory: vi.fn(),
  importRidersCsv: vi.fn(),
  fetchTeams: vi.fn(),
}));

vi.mock('@shared/api/riders.js', () => ({
  fetchRiderDetails: api.fetchRiderDetails,
  createRider: api.createRider,
  updateRider: api.updateRider,
  fetchRiderSettlement: api.fetchRiderSettlement,
  fetchRiderIdNumber: api.fetchRiderIdNumber,
  fetchRiderEmploymentHistory: api.fetchRiderEmploymentHistory,
  importRidersCsv: api.importRidersCsv,
}));
vi.mock('@shared/api/dashboards.js', () => ({
  fetchTeams: api.fetchTeams,
}));

import RiderManageView from '../../src/features/rider-manage/RiderManageView.vue';

// 挂载完整 Element Plus 视图在并发负载下可能超过默认 5s。
vi.setConfig({ testTimeout: 15000 });

const rider = {
  knightId: 'K100', staffName: '张三', mobile: '13800138000', departmentId: '1',
  departmentName: '站点A', riderAttribute: '兼职', settlementMethod: '计件',
  settlementPrice: '', hasSettlementPrice: true, workStatus: '1', entryDate: '2026-01-01',
};

describe('骑手管理：编辑走表单弹窗', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore().perms = ['config:write'];
    api.fetchRiderDetails.mockResolvedValue({ ok: true, rows: [rider], total: 1 });
    api.fetchTeams.mockResolvedValue({ ok: true, teams: [{ id: '1', name: '站点A' }] });
    api.fetchRiderEmploymentHistory.mockResolvedValue({ ok: true, rows: [] });
    api.updateRider.mockResolvedValue({ ok: true });
    vi.spyOn(ElMessage, 'warning').mockImplementation(() => {});
    vi.spyOn(ElMessage, 'success').mockImplementation(() => {});
    vi.spyOn(ElMessage, 'error').mockImplementation(() => {});
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm');
  });

  async function mountView() {
    const wrapper = mount(RiderManageView);
    await flushPromises();
    return wrapper;
  }

  it('点击编辑关闭档案抽屉并打开「编辑骑手」弹窗，复用新增表单', async () => {
    const wrapper = await mountView();
    wrapper.vm.openDetail(rider);
    await flushPromises();
    expect(wrapper.vm.detailVisible).toBe(true);

    wrapper.vm.openEdit(rider);
    await flushPromises();

    expect(wrapper.vm.detailVisible).toBe(false);
    expect(wrapper.vm.formVisible).toBe(true);
    expect(wrapper.vm.isEdit).toBe(true);
    expect(wrapper.vm.editRow).toEqual(rider);
    expect(wrapper.vm.form.knightId).toBe('K100');
    expect(wrapper.vm.form.staffName).toBe('张三');
    expect(wrapper.find('.rm-form-dialog .el-dialog__title').text()).toBe('编辑骑手');
    expect(wrapper.find('.rm-form-dialog .el-form-item input').attributes('readonly')).toBeDefined();
  });

  it('编辑时单价脱敏未解锁，保存不携带空的 settlementPrice 以免覆盖原单价', async () => {
    const wrapper = await mountView();
    wrapper.vm.openEdit(rider);
    await flushPromises();

    expect(wrapper.vm.priceMaskedForEdit).toBe(true);
    expect(wrapper.text()).toContain('点击查看');
    expect(wrapper.text()).not.toContain('未查看前留空不会覆盖原单价');
    wrapper.vm.form.remark = '改备注';
    await wrapper.vm.onSave();

    expect(api.updateRider).toHaveBeenCalledTimes(1);
    const payload = api.updateRider.mock.calls[0][0];
    expect(payload.settlementPrice).toBeUndefined();
  });

  it('新增/复职会清除编辑行，避免误触发编辑态的脱敏保护', async () => {
    const wrapper = await mountView();
    wrapper.vm.openEdit(rider);
    wrapper.vm.openCreate();
    expect(wrapper.vm.editRow).toBeNull();
    expect(wrapper.vm.isEdit).toBe(false);

    wrapper.vm.openEdit(rider);
    wrapper.vm.openRehire(rider);
    expect(wrapper.vm.editRow).toBeNull();
    expect(wrapper.vm.isRehire).toBe(true);
  });

  it('预离职场景删号日期为空时，删号操作人可不填并正常提交', async () => {
    const wrapper = await mountView();
    wrapper.vm.openLeave(rider);
    wrapper.vm.leaveForm.deleteAccountDate = '';
    wrapper.vm.leaveForm.deleteOperator = '';

    await wrapper.vm.onLeaveSave();

    expect(ElMessage.warning).not.toHaveBeenCalled();
    expect(api.updateRider).toHaveBeenCalledWith(expect.objectContaining({
      knightId: 'K100', deleteAccountDate: '', deleteOperator: '',
    }));
  });

  it('填写删号日期后删号操作人必填', async () => {
    const wrapper = await mountView();
    wrapper.vm.openLeave(rider);
    wrapper.vm.leaveForm.deleteAccountDate = '2026-12-28';
    wrapper.vm.leaveForm.deleteOperator = '  ';

    await wrapper.vm.onLeaveSave();

    expect(ElMessage.warning).toHaveBeenCalledWith('请输入删号操作人');
    expect(api.updateRider).not.toHaveBeenCalled();
  });

  it('补正事件逐项展示字段变更明细，敏感字段标注脱敏', async () => {
    const wrapper = await mountView();
    const items = wrapper.vm.eventItems({
      eventType: 'correction',
      effectiveFrom: '2026-12-28',
      payload: {
        changes: [
          { field: 'delete_operator', label: '删号操作人', oldValue: '', newValue: '李四' },
          { field: 'id_number', label: '证件号', oldValue: '***', newValue: '***', sensitive: true },
        ],
      },
    });
    expect(items).toEqual([
      { label: '删号操作人', value: '— → 李四' },
      { label: '证件号（脱敏）', value: '*** → ***' },
    ]);
  });

  it('编辑脱敏证件号时未解锁不回写，解锁后修改再提交', async () => {
    const maskedRider = { ...rider, idNumber: '110101********1234' };
    const wrapper = await mountView();
    wrapper.vm.openEdit(maskedRider);
    await flushPromises();

    expect(wrapper.vm.idNumberMaskedForEdit).toBe(true);
    expect(wrapper.text()).toContain('查看真实证件号');
    wrapper.vm.form.remark = '改备注';
    await wrapper.vm.onSave();
    expect(api.updateRider.mock.calls[0][0].idNumber).toBeUndefined();

    api.updateRider.mockClear();
    wrapper.vm.clearFormFeedback();
    api.fetchRiderIdNumber.mockResolvedValue({ ok: true, idNumber: '110101199001011234' });
    await wrapper.vm.revealEditIdNumber();
    await flushPromises();
    expect(wrapper.vm.form.idNumber).toBe('110101199001011234');
    expect(wrapper.vm.idNumberMaskedForEdit).toBe(false);

    wrapper.vm.form.idNumber = '110101199001019999';
    await wrapper.vm.onSave();
    expect(api.updateRider.mock.calls[0][0].idNumber).toBe('110101199001019999');
  });

  it('编辑只提交实际变化的字段，未改动时不调用更新接口', async () => {
    const wrapper = await mountView();
    wrapper.vm.openEdit(rider);
    await flushPromises();
    await wrapper.vm.onSave();
    expect(api.updateRider).not.toHaveBeenCalled();
    expect(wrapper.vm.submitSuccess).toBe('没有需要保存的变更');

    wrapper.vm.clearFormFeedback();
    wrapper.vm.form.remark = '新备注';
    await wrapper.vm.onSave();
    expect(api.updateRider).toHaveBeenCalledTimes(1);
    expect(api.updateRider.mock.calls[0][0]).toEqual({ knightId: 'K100', remark: '新备注' });
  });

  it('仅解锁查看真实单价与证件号不算字段变更', async () => {
    const maskedRider = { ...rider, idNumber: '110101********1234' };
    api.fetchRiderSettlement.mockResolvedValue({ ok: true, settlementPrice: '99.5' });
    api.fetchRiderIdNumber.mockResolvedValue({ ok: true, idNumber: '110101199001011234' });
    const wrapper = await mountView();
    wrapper.vm.openEdit(maskedRider);
    await flushPromises();

    await wrapper.vm.revealEditPrice();
    await wrapper.vm.revealEditIdNumber();
    await flushPromises();
    await wrapper.vm.onSave();
    expect(api.updateRider).not.toHaveBeenCalled();

    wrapper.vm.clearFormFeedback();
    wrapper.vm.form.remark = '仅改备注';
    await wrapper.vm.onSave();
    expect(api.updateRider.mock.calls[0][0]).toEqual({ knightId: 'K100', remark: '仅改备注' });
  });

  it('上游只提供脱敏证件号时不缓存为已解锁', async () => {
    const maskedRider = { ...rider, idNumber: '110101********1234' };
    const wrapper = await mountView();
    wrapper.vm.openEdit(maskedRider);
    api.fetchRiderIdNumber.mockResolvedValue({ ok: true, idNumber: '1101****1234' });

    await wrapper.vm.revealEditIdNumber();
    await flushPromises();

    expect(wrapper.vm.idNumberMaskedForEdit).toBe(true);
    wrapper.vm.form.remark = '改备注';
    await wrapper.vm.onSave();
    expect(api.updateRider.mock.calls[0][0].idNumber).toBeUndefined();
  });

  it('弹窗头部随模式切换，结算分区仅兼职显示', async () => {
    const wrapper = await mountView();
    wrapper.vm.openCreate();
    await flushPromises();
    expect(wrapper.find('.rm-form-dialog .el-dialog__title').text()).toBe('新增骑手');
    expect(wrapper.find('.rmf-head-icon').classes()).toContain('is-create');
    expect(wrapper.findAll('.rmf-section')).toHaveLength(3);

    wrapper.vm.form.riderAttribute = '兼职';
    await flushPromises();
    expect(wrapper.findAll('.rmf-section')).toHaveLength(4);
    expect(wrapper.find('.rmf-section-tag').text()).toBe('仅兼职');

    wrapper.vm.openEdit(rider);
    await flushPromises();
    expect(wrapper.find('.rm-form-dialog .el-dialog__title').text()).toBe('编辑骑手');
    expect(wrapper.find('.rmf-head-icon').classes()).toContain('is-edit');

    wrapper.vm.openRehire(rider);
    await flushPromises();
    expect(wrapper.find('.rm-form-dialog .el-dialog__title').text()).toBe('复职登记');
    expect(wrapper.find('.rmf-head-desc').text()).toContain('复职日期默认今天');
  });

  it('提交失败时展示错误提示且弹窗不关闭，修正后可重试', async () => {
    const wrapper = await mountView();
    wrapper.vm.openEdit(rider);
    await flushPromises();
    api.updateRider.mockRejectedValueOnce(new Error('网络连接失败'));
    wrapper.vm.form.remark = '改备注';
    await wrapper.vm.onSave();

    expect(wrapper.vm.formVisible).toBe(true);
    expect(wrapper.vm.submitError).toBe('网络连接失败');
    expect(wrapper.find('.rmf-alert').exists()).toBe(true);
    expect(wrapper.find('.rm-form-status.is-error').exists()).toBe(true);

    await wrapper.vm.onSave();
    expect(api.updateRider).toHaveBeenCalledTimes(2);
    expect(wrapper.vm.submitSuccess).toBe('已保存骑手');
  });
});
