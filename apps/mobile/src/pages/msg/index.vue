<template>
  <view class="m-screen">
    <AuthGate>
    <scroll-view class="m-scroll" scroll-y :scroll-top="scrollTop" @scroll="onScroll">
      <view class="page-head"><h1>消息</h1></view>
      <view v-if="messages.displayItems.length" class="list">
        <view v-for="item in messages.displayItems" :key="item.id" class="row" @click="onOpen(item)">
          <view class="r-ico"><ListIcon :name="item.icon" /></view>
          <view class="r-main">
            <view class="r-title">{{ item.title }}</view>
            <view class="r-sub">{{ item.sub }}</view>
          </view>
          <view v-if="item.unread" class="dot"></view>
        </view>
      </view>
      <view v-else class="empty">暂无消息</view>
    </scroll-view>
    </AuthGate>
    <AppTabBar current="msg" />
    <wd-toast />
  </view>
</template>

<script setup>
import { ref } from 'vue';
import { useToast } from 'wot-design-uni';
import { useTabStateStore } from '../../stores/tab-state.js';
import { useMessagesStore } from '../../stores/messages.js';
import AppTabBar from '../../components/AppTabBar.vue';
import AuthGate from '../../components/AuthGate.vue';
import ListIcon from '../../components/ListIcon.vue';

const tabState = useTabStateStore();
const messages = useMessagesStore();
const scrollTop = ref(tabState.getScroll('msg'));
function onScroll(e) { tabState.setScroll('msg', e.detail.scrollTop); }
const toastApi = useToast();
function toast(msg) { toastApi.show(msg); }
function onOpen(item) {
  messages.markRead(item.id);
  toast(item.title + '（演示）');
}
</script>
