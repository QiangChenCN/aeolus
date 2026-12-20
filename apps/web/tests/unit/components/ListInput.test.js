import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import ListInput from '../../../src/features/bot-console/ListInput.vue';

/**
 * 列表输入（对齐 LangBot PolicySettings 里的 ListInput）。
 *
 * 形态：已添加的条目是标签（可点 × 删除），下面一个输入框——
 * 回车或失焦时提交草稿，重复条目忽略，逗号分隔的草稿拆成多条。
 */
describe('ListInput 列表输入', () => {
  it('回车把草稿提交进列表', async () => {
    const w = mount(ListInput, { props: { modelValue: [] } });
    const input = w.find('.el-input__inner');
    await input.setValue('ai');
    await input.trigger('keydown.enter');

    expect(w.emitted('update:modelValue').at(-1)[0]).toEqual(['ai']);
  });

  it('失焦也提交草稿', async () => {
    const w = mount(ListInput, { props: { modelValue: [] } });
    const input = w.find('.el-input__inner');
    await input.setValue('前缀');
    await input.trigger('blur');

    expect(w.emitted('update:modelValue').at(-1)[0]).toEqual(['前缀']);
  });

  it('草稿里的逗号拆成多条，重复项忽略', async () => {
    const w = mount(ListInput, { props: { modelValue: ['a'] } });
    const input = w.find('.el-input__inner');
    await input.setValue('a, b，c');
    await input.trigger('keydown.enter');

    expect(w.emitted('update:modelValue').at(-1)[0]).toEqual(['a', 'b', 'c']);
  });

  it('空草稿不触发更新', async () => {
    const w = mount(ListInput, { props: { modelValue: [] } });
    await w.find('.el-input__inner').setValue('   ');
    await w.find('.el-input__inner').trigger('keydown.enter');

    expect(w.emitted('update:modelValue')).toBeFalsy();
  });

  it('已添加的条目渲染成标签，点关闭删除该条', async () => {
    const w = mount(ListInput, { props: { modelValue: ['a', 'b'] } });
    const tags = w.findAll('.el-tag');
    expect(tags.map((t) => t.text())).toEqual(['a', 'b']);

    await tags[0].find('.el-tag__close').trigger('click');
    expect(w.emitted('update:modelValue').at(-1)[0]).toEqual(['b']);
  });

  it('禁用时既不显示关闭按钮也不提交', async () => {
    const w = mount(ListInput, { props: { modelValue: ['a'], disabled: true } });
    expect(w.find('.el-tag__close').exists()).toBe(false);

    const input = w.find('.el-input__inner');
    await input.setValue('b');
    await input.trigger('keydown.enter');
    expect(w.emitted('update:modelValue')).toBeFalsy();
  });
});
