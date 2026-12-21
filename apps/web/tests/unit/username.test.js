import { describe, it, expect } from 'vitest';
import { nameToUsername } from '../../src/utils/username.js';

describe('nameToUsername：中文姓名转用户名', () => {
  it('单姓完整姓名转为无声调拼音', () => {
    expect(nameToUsername('张三')).toBe('zhangsan');
    expect(nameToUsername('司马相如')).toBe('simaxiangru');
  });

  it('复姓逐字准确转换', () => {
    expect(nameToUsername('欧阳娜娜')).toBe('ouyangnana');
    expect(nameToUsername('上官婉儿')).toBe('shangguanwaner');
    expect(nameToUsername('诸葛亮')).toBe('zhugeliang');
    expect(nameToUsername('万俟')).toBe('moqi');
    expect(nameToUsername('尉迟')).toBe('yuchi');
  });

  it('多音字姓氏取姓氏读音而非常用读音', () => {
    expect(nameToUsername('曾国藩')).toBe('zengguofan');
    expect(nameToUsername('查良镛')).toBe('zhaliangyong');
    expect(nameToUsername('解晓东')).toBe('xiexiaodong');
    expect(nameToUsername('单田芳')).toBe('shantianfang');
    expect(nameToUsername('朴树')).toBe('piaoshu');
    expect(nameToUsername('区桃')).toBe('outao');
    expect(nameToUsername('仇英')).toBe('qiuying');
  });

  it('名字中的多音字按上下文消歧', () => {
    expect(nameToUsername('重庆')).toBe('chongqing');
    expect(nameToUsername('银行')).toBe('yinhang');
    expect(nameToUsername('音乐')).toBe('yinyue');
  });

  it('去除首尾及中间空格，过滤标点', () => {
    expect(nameToUsername(' 李 白 ')).toBe('libai');
    expect(nameToUsername('张 三 丰')).toBe('zhangsanfeng');
    expect(nameToUsername('张@三')).toBe('zhangsan');
    expect(nameToUsername('　曾国藩　')).toBe('zengguofan');
  });

  it('结果统一小写，保留英文名/缩写的字母数字', () => {
    expect(nameToUsername('John Smith')).toBe('johnsmith');
    expect(nameToUsername('张San')).toBe('zhangsan');
    expect(nameToUsername('San张')).toBe('sanzhang');
  });

  it('ü 转为 v，保证纯 ASCII 输出', () => {
    expect(nameToUsername('吕布')).toBe('lvbu');
    expect(nameToUsername('女娲')).toBe('nvwa');
    expect(nameToUsername('闾丘')).toBe('lvqiu');
  });

  it('空值安全', () => {
    expect(nameToUsername('')).toBe('');
    expect(nameToUsername('   ')).toBe('');
    expect(nameToUsername(null)).toBe('');
    expect(nameToUsername(undefined)).toBe('');
  });

  it('生成结果始终符合后端用户名命名规范', () => {
    const names = ['张三', ' 曾国藩 ', '欧阳娜娜', '李 白', '吕布', '张@三', 'John Smith'];
    for (const name of names) {
      const username = nameToUsername(name);
      expect(username).toBeTruthy();
      expect(username).toMatch(/^[a-z0-9]+$/);
      expect(username).not.toMatch(/[\s/\\]/);
    }
  });
});
