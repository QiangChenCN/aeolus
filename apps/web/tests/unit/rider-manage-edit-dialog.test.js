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

  it('编辑脱敏证件号时未解锁不回写，解锁后展示完整号码再提交', async () => {
    const maskedRider = { ...rider, idNumber: '110101********1234' };
    const wrapper = await mountView();
    wrapper.vm.openEdit(maskedRider);
    await flushPromises();

    expect(wrapper.vm.idNumberMaskedForEdit).toBe(true);
    expect(wrapper.text()).toContain('查看真实证件号');
    await wrapper.vm.onSave();
    expect(api.updateRider.mock.calls[0][0].idNumber).toBeUndefined();

    api.fetchRiderIdNumber.mockResolvedValue({ ok: true, idNumber: '110101199001011234' });
    await wrapper.vm.revealEditIdNumber();
    await flushPromises();
    expect(wrapper.vm.form.idNumber).toBe('110101199001011234');
    expect(wrapper.vm.idNumberMaskedForEdit).toBe(false);

    api.updateRider.mockClear();
    wrapper.vm.prepareFormDialog();
    await wrapper.vm.onSave();
    expect(api.updateRider.mock.calls[0][0].idNumber).toBe('110101199001011234');
  });

  it('上游只提供脱敏证件号时不缓存为已解锁', async () => {
    const maskedRider = { ...rider, idNumber: '110101********1234' };
    const wrapper = await mountView();
    wrapper.vm.openEdit(maskedRider);
    api.fetchRiderIdNumber.mockResolvedValue({ ok: true, idNumber: '1101****1234' });

    await wrapper.vm.revealEditIdNumber();
    await flushPromises();

    expect(wrapper.vm.idNumberMaskedForEdit).toBe(true);
    await wrapper.vm.onSave();
    expect(api.updateRider.mock.calls[0][0].idNumber).toBeUndefined();
  });
});
