<template>
  <view v-if="row" class="att-sheet-mask" @click="$emit('close')">
    <view class="att-sheet" @click.stop>
      <view class="att-sheet-head"><text>{{ row.hasFeedback ? '编辑未达标原因' : '填写未达标原因' }}</text><text class="att-sheet-done" @click="$emit('close')">关闭</text></view>
      <view class="att-sheet-body">
        <view class="att-sheet-meta">
          {{ row.team_name }} / {{ row.rider_name }}（{{ row.rider_id }}）<br />
          {{ row.time_name }} · {{ row.achievedText }}<br />
          完成单 {{ row.orders }}/{{ row.orderTarget }} · 有效在线 {{ row.onlineDur }}/{{ row.onlineTarget }}
        </view>
        <view class="att-sheet-label">反馈内容</view>
        <textarea class="att-textarea" v-model="remark" maxlength="500" placeholder="请填写未达标原因及处理说明" />
      </view>
      <view class="att-sheet-actions">
        <view class="att-inline-btn ghost" @click="$emit('close')">取消</view>
        <view v-if="auth.hasPerm('feedback:write')" class="att-inline-btn" @click="save">保存</view>
      </view>
    </view>
  </view>
</template>

<script setup>
import { ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useAuthStore } from '@shared/stores/auth.js';
import { useAttendanceStore } from '../../stores/attendance.js';

const props = defineProps({ row: { type: Object, default: null } });
const emit = defineEmits(['close']);
const auth = useAuthStore();
const store = useAttendanceStore();
const { date } = storeToRefs(store);
const remark = ref('');
watch(() => props.row, (r) => { remark.value = String(r?.feedback || ''); }, { immediate: true });

async function save() {
  if (!auth.hasPerm('feedback:write')) return;
  const text = String(remark.value || '').trim();
  if (!text) { uni.showToast({ title: '请填写反馈内容', icon: 'none' }); return; }
  const r = props.row;
  const orderShort = r.orderOk === false;
  const onlineShort = r.onlineOk === false;
  const failType = orderShort && onlineShort ? 'BOTH_SHORT' : orderShort ? 'ORDER_SHORT' : 'ONLINE_SHORT';
  try {
    await store.saveFeedback({
      date: date.value,
      teamId: r.team_id,
      teamName: r.team_name,
      riderId: r.rider_id,
      riderName: r.rider_name,
      timeCode: r.time_code,
      timeName: r.time_name,
      startTime: r.start_time,
      endTime: r.end_time,
      failType,
      remark: text,
    });
    uni.showToast({ title: '反馈已保存', icon: 'success' });
    emit('close');
  } catch (e) {
    uni.showToast({ title: e.message || '保存失败', icon: 'none' });
  }
}
</script>
