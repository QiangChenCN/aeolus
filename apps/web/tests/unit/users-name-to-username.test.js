import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { nextTick } from 'vue';

const mocks = vi.hoisted(() => ({
  createUser: vi.fn(),
  updateUser: vi.fn(),
}));

vi.mock('@shared/api/dashboards.js', () => ({
  fetchUsers: vi.fn().mockResolvedValue({ ok: true, users: [] }),
  fetchRoles: vi.fn().mockResolvedValue({ ok: true, roles: [{ name: 'viewer' }] }),
  fetchPolicy: vi.fn().mockResolvedValue({ ok: true, policy: {} }),
  createUser: mocks.createUser,
  updateUser: mocks.updateUser,
  resetUserPw: vi.fn(),
  deleteUser: vi.fn(),
}));

vi.mock('@shared/api/auth.js', () => ({
  dingtalkUnbind: vi.fn(),
}));

import UsersView from '../../src/features/users/UsersView.vue';

describe('新增用户：姓名自动生成用户名', () => {
  beforeEach(() => {
    mocks.createUser.mockReset().mockResolvedValue({ ok: true });
    mocks.updateUser.mockReset().mockResolvedValue({ ok: true });
    vi.stubGlobal('ElMessage', { error: vi.fn(), success: vi.fn() });
  });

  async function mountView() {
    const wrapper = mount(UsersView, { global: { directives: { perm: {} } } });
    await flushPromises();
    return wrapper;
  }

  it('输入中文姓名实时生成拼音用户名（含复姓与多音字姓氏）', async () => {
    const wrapper = await mountView();
    wrapper.vm.openUser();
    await nextTick();

    wrapper.vm.userForm.name = '曾国藩';
    await nextTick();
    expect(wrapper.vm.userForm.username).toBe('zengguofan');

    wrapper.vm.userForm.name = '欧阳娜娜';
    await nextTick();
    expect(wrapper.vm.userForm.username).toBe('ouyangnana');
  });

  it('自动生成用户名后弹窗标题仍为「新增用户」', async () => {
    const wrapper = await mountView();
    wrapper.vm.openUser();
    await nextTick();

    wrapper.vm.userForm.name = '张三';
    await nextTick();

    expect(wrapper.vm.userForm.username).toBe('zhangsan');
    expect(wrapper.find('.el-dialog__title').text()).toBe('新增用户');
  });

  it('手动修改用户名后，继续编辑姓名不再覆盖', async () => {
    const wrapper = await mountView();
    wrapper.vm.openUser();
    await nextTick();

    wrapper.vm.userForm.name = '张三';
    await nextTick();
    expect(wrapper.vm.userForm.username).toBe('zhangsan');

    wrapper.vm.onUsernameInput();
    wrapper.vm.userForm.username = 'custom_name';
    wrapper.vm.userForm.name = '李四';
    await nextTick();
    expect(wrapper.vm.userForm.username).toBe('custom_name');
  });

  it('编辑用户时不根据姓名改写用户名', async () => {
    const wrapper = await mountView();
    wrapper.vm.openUser({ username: 'olduser', role: 'viewer', name: '王五', phone: '', email: '', disabled: false });
    await nextTick();

    wrapper.vm.userForm.name = '赵六';
    await nextTick();
    expect(wrapper.vm.userForm.username).toBe('olduser');
  });

  it('再次打开新增弹窗时恢复自动生成', async () => {
    const wrapper = await mountView();
    wrapper.vm.openUser();
    await nextTick();
    wrapper.vm.onUsernameInput();
    wrapper.vm.userForm.username = 'manual';

    wrapper.vm.openUser();
    await nextTick();
    wrapper.vm.userForm.name = '张三';
    await nextTick();
    expect(wrapper.vm.userForm.username).toBe('zhangsan');
  });

  it('提交行为不变：按当前用户名创建用户', async () => {
    const wrapper = await mountView();
    wrapper.vm.openUser();
    await nextTick();
    wrapper.vm.userForm.name = '张三';
    wrapper.vm.userForm.password = 'Str0ng!Pass';
    await nextTick();

    await wrapper.vm.saveUser();

    expect(mocks.createUser).toHaveBeenCalledTimes(1);
    expect(mocks.createUser.mock.calls[0][0].username).toBe('zhangsan');
  });
});
