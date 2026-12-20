<template>
  <div class="bl-mp">
    <!-- 作用域：机器人默认 / 单条路由（对齐 LangBot 的 PolicyScopeSelect） -->
    <div class="bl-mp-scope">
      <span class="bl-mp-scope-label">设置范围</span>
      <el-select
        :model-value="effectiveScope"
        size="small"
        class="bl-mp-scope-select"
        @update:model-value="onScopeChange"
      >
        <el-option label="机器人默认" value="bot" />
        <el-option-group v-if="routes.length" label="路由">
          <el-option v-for="r in routes" :key="r.key" :label="r.label" :value="r.key">
            <span class="bl-mp-opt-label">{{ r.label }}</span>
            <span class="bl-mp-opt-tag">{{ r.custom ? '自定义' : '沿用默认' }}</span>
          </el-option>
        </el-option-group>
      </el-select>
      <template v-if="route">
        <el-radio-group :model-value="routeMode" size="small" @update:model-value="setRouteMode">
          <el-radio-button value="inherit">沿用默认</el-radio-button>
          <el-radio-button value="custom">自定义</el-radio-button>
        </el-radio-group>
        <el-button v-if="routeCustom" size="small" plain @click="promoteToDefault">提升为机器人默认</el-button>
      </template>
    </div>

    <!-- 作用域说明（对齐 LangBot 的 bots.policy.botDefaultHint / neutralDefaultHint / inheritHint） -->
    <p v-if="!route" class="bl-mp-hint">
      机器人默认策略作用于所有收到消息的路由，单条路由可以自定义覆盖。只对收到消息事件生效。
      <template v-if="neutralDefault">当前默认策略不拦截任何消息，也不处理回复。</template>
    </p>
    <p v-else-if="!routeCustom" class="bl-mp-hint">
      此路由沿用机器人默认策略，下方为当前生效的设置。切换为「自定义」后可单独修改。
    </p>

    <section class="bl-mp-group">
      <div class="bl-mp-group-title">谁能触发回复</div>
      <div class="bl-mp-group-hint">决定机器人回复哪些人、哪些消息。</div>

      <div class="bl-mp-rows">

        <div class="bl-mp-row">
          <div class="bl-mp-row-head" @click="toggle('group')">
            <el-icon><ChatDotRound /></el-icon>
            <span class="bl-mp-row-title">群聊回复条件</span>
            <span class="bl-mp-row-sum" :class="{ warn: groupWarn }">{{ groupSummary }}</span>
            <el-icon class="bl-mp-arrow" :class="{ open: opened.group }"><ArrowRight /></el-icon>
          </div>
          <div v-show="opened.group" class="bl-mp-row-body">
            <el-radio-group
              :model-value="group.enabled ? 'some' : 'all'"
              size="small"
              :disabled="!editable"
              @update:model-value="(v) => write('trigger', 'group-respond-rules', { enabled: v === 'some' })"
            >
              <el-radio-button value="all">回复所有群消息</el-radio-button>
              <el-radio-button value="some">满足条件时才回复</el-radio-button>
            </el-radio-group>

            <template v-if="group.enabled">
              <p class="bl-mp-tip">满足下面任一条件就回复；私聊不受影响。</p>
              <div class="bl-mp-field">
                <el-checkbox
                  :model-value="group.at"
                  :disabled="!editable"
                  @update:model-value="(v) => write('trigger', 'group-respond-rules', { at: v })"
                >被 @ 机器人时</el-checkbox>
              </div>
              <div class="bl-mp-field">
                <label class="bl-mp-label">以这些前缀开头时</label>
                <p class="bl-mp-tip">回复时会去掉前缀再交给 AI。</p>
                <ListInput
                  :model-value="group.prefix"
                  :disabled="!editable"
                  placeholder="输入前缀后回车，如 ai"
                  @update:model-value="(v) => write('trigger', 'group-respond-rules', { prefix: v })"
                />
              </div>
              <div class="bl-mp-field">
                <label class="bl-mp-label">匹配这些正则表达式时</label>
                <ListInput
                  :model-value="group.regexp"
                  :disabled="!editable"
                  placeholder="输入正则后回车"
                  @update:model-value="(v) => write('trigger', 'group-respond-rules', { regexp: v })"
                />
              </div>
              <div class="bl-mp-field">
                <div class="bl-mp-label-row">
                  <label class="bl-mp-label">其余消息的随机回复概率</label>
                  <span class="bl-mp-num">{{ randomPct }}%</span>
                </div>
                <el-slider
                  :model-value="randomPct"
                  :min="0"
                  :max="100"
                  :step="5"
                  :disabled="!editable"
                  @update:model-value="(v) => write('trigger', 'group-respond-rules', { random: v / 100 })"
                />
                <p class="bl-mp-tip">以上条件都没满足的群消息，按这个概率随机回复。</p>
              </div>
            </template>
          </div>
        </div>

        <div class="bl-mp-row">
          <div class="bl-mp-row-head" @click="toggle('access')">
            <el-icon><User /></el-icon>
            <span class="bl-mp-row-title">允许谁使用</span>
            <span class="bl-mp-row-sum" :class="{ warn: accessWarn }">{{ accessSummaryText }}</span>
            <el-icon class="bl-mp-arrow" :class="{ open: opened.access }"><ArrowRight /></el-icon>
          </div>
          <div v-show="opened.access" class="bl-mp-row-body">
            <el-radio-group
              :model-value="accessChoice"
              size="small"
              :disabled="!editable"
              @update:model-value="onAccessChoice"
            >
              <el-radio-button value="everyone">所有人</el-radio-button>
              <el-radio-button value="blacklist">屏蔽部分会话</el-radio-button>
              <el-radio-button value="whitelist">只允许部分会话</el-radio-button>
            </el-radio-group>
            <template v-if="accessChoice !== 'everyone'">
              <p class="bl-mp-tip">
                会话格式：私聊 person_QQ号，群聊 group_群号；person_* / group_* 表示所有私聊 / 所有群聊。
              </p>
              <ListInput
                :model-value="activeAccessList"
                :disabled="!editable"
                :placeholder="accessChoice === 'whitelist' ? '输入允许的会话后回车' : '输入要屏蔽的会话后回车'"
                @update:model-value="onAccessList"
              />
              <div class="bl-mp-field">
                <label class="bl-mp-label">备注（可选）</label>
                <p class="bl-mp-tip">按会话逐条备注，方便团队识别是哪个群/客户。</p>
                <div v-for="entry in activeAccessList" :key="entry" class="bl-mp-note-row">
                  <span class="bl-mp-note-entry">{{ entry }}</span>
                  <el-input
                    :model-value="noteOf(entry)"
                    size="small"
                    placeholder="备注"
                    :disabled="!editable"
                    @update:model-value="(v) => onAccessNote(entry, v)"
                  />
                </div>
              </div>
            </template>
          </div>
        </div>

        <div class="bl-mp-row">
          <div class="bl-mp-row-head" @click="toggle('ignore')">
            <el-icon><CircleClose /></el-icon>
            <span class="bl-mp-row-title">忽略的消息</span>
            <span class="bl-mp-row-sum">{{ ignoreSummaryText }}</span>
            <el-icon class="bl-mp-arrow" :class="{ open: opened.ignore }"><ArrowRight /></el-icon>
          </div>
          <div v-show="opened.ignore" class="bl-mp-row-body">
            <p class="bl-mp-tip">命中这些规则的消息直接忽略，私聊和群聊都适用，在群聊回复条件匹配之后生效。</p>
            <div class="bl-mp-field">
              <label class="bl-mp-label">以这些前缀开头时忽略</label>
              <ListInput
                :model-value="ignore.prefix"
                :disabled="!editable"
                placeholder="输入前缀后回车，如 #"
                @update:model-value="(v) => write('trigger', 'ignore-rules', { prefix: v })"
              />
            </div>
            <div class="bl-mp-field">
              <label class="bl-mp-label">匹配这些正则表达式时</label>
              <ListInput
                :model-value="ignore.regexp"
                :disabled="!editable"
                placeholder="输入正则后回车"
                @update:model-value="(v) => write('trigger', 'ignore-rules', { regexp: v })"
              />
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="bl-mp-group">
      <div class="bl-mp-group-title">怎么读取消息</div>

      <div class="bl-mp-rows">

        <div class="bl-mp-row">
          <div class="bl-mp-row-head" @click="toggle('aggregate')">
            <el-icon><Files /></el-icon>
            <span class="bl-mp-row-title">合并连续消息</span>
            <span class="bl-mp-row-sum">{{ aggregationSummaryText }}</span>
            <el-icon class="bl-mp-arrow" :class="{ open: opened.aggregate }"><ArrowRight /></el-icon>
          </div>
          <div v-show="opened.aggregate" class="bl-mp-row-body">
            <div class="bl-mp-switch">
              <div>
                <div class="bl-mp-switch-title">合并同一用户连续发送的消息</div>
                <div class="bl-mp-switch-desc">用户连发多条时，等一会儿再合并成一条处理，避免逐条回复。</div>
              </div>
              <el-switch
                :model-value="aggregation.enabled"
                :disabled="!editable"
                @update:model-value="(v) => write('trigger', 'message-aggregation', { enabled: v })"
              />
            </div>
            <div v-if="aggregation.enabled" class="bl-mp-field">
              <label class="bl-mp-label">等待</label>
              <el-input-number
                :model-value="aggregation.delay"
                :min="1"
                :max="10"
                :step="0.5"
                size="small"
                :disabled="!editable"
                @update:model-value="(v) => write('trigger', 'message-aggregation', { delay: v })"
              />
              <span class="bl-mp-unit">秒</span>
            </div>
          </div>
        </div>

        <div class="bl-mp-row">
          <div class="bl-mp-row-head" @click="toggle('quote')">
            <el-icon><ChatLineSquare /></el-icon>
            <span class="bl-mp-row-title">带上引用内容</span>
            <span class="bl-mp-row-sum">{{ combineQuote ? '开启' : '关闭' }}</span>
            <el-icon class="bl-mp-arrow" :class="{ open: opened.quote }"><ArrowRight /></el-icon>
          </div>
          <div v-show="opened.quote" class="bl-mp-row-body">
            <div class="bl-mp-switch">
              <div>
                <div class="bl-mp-switch-title">把用户引用的消息一起交给 AI</div>
                <div class="bl-mp-switch-desc">用户回复某条消息时，把被引用的内容拼进这条消息。</div>
              </div>
              <el-switch
                :model-value="combineQuote"
                :disabled="!editable"
                @update:model-value="(v) => write('trigger', 'misc', { 'combine-quote-message': v })"
              />
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="bl-mp-group">
      <div class="bl-mp-group-title">安全与限流</div>

      <div class="bl-mp-rows">

        <div class="bl-mp-row">
          <div class="bl-mp-row-head" @click="toggle('filter')">
            <el-icon><WarnTriangleFilled /></el-icon>
            <span class="bl-mp-row-title">敏感词过滤</span>
            <span class="bl-mp-row-sum">{{ contentFilterSummaryText }}</span>
            <el-icon class="bl-mp-arrow" :class="{ open: opened.filter }"><ArrowRight /></el-icon>
          </div>
          <div v-show="opened.filter" class="bl-mp-row-body">
            <div class="bl-mp-switch">
              <div>
                <div class="bl-mp-switch-title">检查敏感词</div>
                <div class="bl-mp-switch-desc">命中词表的词就拦下这条消息或回复。</div>
              </div>
              <el-switch
                :model-value="filter['check-sensitive-words']"
                :disabled="!editable"
                @update:model-value="(v) => write('safety', 'content-filter', { 'check-sensitive-words': v })"
              />
            </div>
            <div v-if="filter['check-sensitive-words']" class="bl-mp-field">
              <label class="bl-mp-label">检查</label>
              <el-select
                :model-value="filter.scope"
                size="small"
                :disabled="!editable"
                @update:model-value="(v) => write('safety', 'content-filter', { scope: v })"
              >
                <el-option v-for="(label, key) in CONTENT_FILTER_SCOPE_LABELS" :key="key" :label="label" :value="key" />
              </el-select>
            </div>
            <div class="bl-mp-field">
              <label class="bl-mp-label">敏感词表</label>
              <p class="bl-mp-tip">
                本项目按机器人内联配置（LangBot 用全局 data/metadata/sensitive-words.json）。留空表示不启用词表。
              </p>
              <p v-if="route" class="bl-mp-tip">敏感词表按机器人配置，路由级不能单独设置。</p>
              <ListInput
                :model-value="sensitiveWords"
                :disabled="!editable || !!route"
                placeholder="输入敏感词后回车，如 违禁词"
                @update:model-value="(v) => emit('update:sensitiveWords', v)"
              />
            </div>
          </div>
        </div>

        <div class="bl-mp-row">
          <div class="bl-mp-row-head" @click="toggle('rate')">
            <el-icon><Odometer /></el-icon>
            <span class="bl-mp-row-title">发送频率限制</span>
            <span class="bl-mp-row-sum">{{ rateLimitSummaryText }}</span>
            <el-icon class="bl-mp-arrow" :class="{ open: opened.rate }"><ArrowRight /></el-icon>
          </div>
          <div v-show="opened.rate" class="bl-mp-row-body">
            <div class="bl-mp-switch">
              <div>
                <div class="bl-mp-switch-title">限制每个会话的消息频率</div>
                <div class="bl-mp-switch-desc">防止刷屏和额度被快速耗尽。</div>
              </div>
              <el-switch
                :model-value="rate.enabled"
                :disabled="!editable"
                @update:model-value="(v) => write('safety', 'rate-limit', { enabled: v })"
              />
            </div>
            <template v-if="rate.enabled">
              <div class="bl-mp-field">
                <label class="bl-mp-label">每</label>
                <el-input-number
                  :model-value="rate['window-length']"
                  :min="1"
                  size="small"
                  :disabled="!editable"
                  @update:model-value="(v) => write('safety', 'rate-limit', { 'window-length': v })"
                />
                <span class="bl-mp-unit">秒最多处理</span>
                <el-input-number
                  :model-value="rate.limitation"
                  :min="0"
                  size="small"
                  :disabled="!editable"
                  @update:model-value="(v) => write('safety', 'rate-limit', { limitation: v })"
                />
                <span class="bl-mp-unit">条消息</span>
              </div>
              <div class="bl-mp-field">
                <label class="bl-mp-label">超出后</label>
                <el-radio-group
                  :model-value="rate.strategy"
                  size="small"
                  :disabled="!editable"
                  @update:model-value="(v) => write('safety', 'rate-limit', { strategy: v })"
                >
                  <el-radio-button value="drop">丢弃</el-radio-button>
                  <el-radio-button value="wait">排队等待</el-radio-button>
                </el-radio-group>
              </div>
            </template>
          </div>
        </div>
      </div>
    </section>

    <section class="bl-mp-group">
      <div class="bl-mp-group-title">怎么回复</div>
      <p class="bl-mp-group-hint">流式回复只应用强制延迟、@发送者和引用原消息，长文本处理不适用。</p>

      <div class="bl-mp-rows">

        <div class="bl-mp-row">
          <div class="bl-mp-row-head" @click="toggle('style')">
            <el-icon><Position /></el-icon>
            <span class="bl-mp-row-title">@ 与引用</span>
            <span class="bl-mp-row-sum">{{ replyStyleSummaryText }}</span>
            <el-icon class="bl-mp-arrow" :class="{ open: opened.style }"><ArrowRight /></el-icon>
          </div>
          <div v-show="opened.style" class="bl-mp-row-body">
            <div class="bl-mp-switch">
              <div>
                <div class="bl-mp-switch-title">群聊回复时 @发送者</div>
              </div>
              <el-switch
                :model-value="outMisc['at-sender']"
                :disabled="!editable"
                @update:model-value="(v) => write('output', 'misc', { 'at-sender': v })"
              />
            </div>
            <div class="bl-mp-switch">
              <div>
                <div class="bl-mp-switch-title">回复时引用原消息</div>
              </div>
              <el-switch
                :model-value="outMisc['quote-origin']"
                :disabled="!editable"
                @update:model-value="(v) => write('output', 'misc', { 'quote-origin': v })"
              />
            </div>
          </div>
        </div>

        <div class="bl-mp-row">
          <div class="bl-mp-row-head" @click="toggle('delay')">
            <el-icon><Clock /></el-icon>
            <span class="bl-mp-row-title">回复延迟</span>
            <span class="bl-mp-row-sum">{{ forceDelaySummaryText }}</span>
            <el-icon class="bl-mp-arrow" :class="{ open: opened.delay }"><ArrowRight /></el-icon>
          </div>
          <div v-show="opened.delay" class="bl-mp-row-body">
            <p class="bl-mp-tip">回复前随机等待一段时间，显得更像真人。</p>
            <div class="bl-mp-field">
              <label class="bl-mp-label">等待</label>
              <el-input-number
                :model-value="delay.min"
                :min="0"
                :max="600"
                size="small"
                :disabled="!editable"
                @update:model-value="(v) => writeDelay(v, delay.max)"
              />
              <span class="bl-mp-dash">–</span>
              <el-input-number
                :model-value="delay.max"
                :min="0"
                :max="600"
                size="small"
                :disabled="!editable"
                @update:model-value="(v) => writeDelay(delay.min, v)"
              />
              <span class="bl-mp-unit">秒</span>
            </div>
          </div>
        </div>

        <div class="bl-mp-row">
          <div class="bl-mp-row-head" @click="toggle('conversion')">
            <el-icon><Document /></el-icon>
            <span class="bl-mp-row-title">消息转换</span>
            <span class="bl-mp-row-sum">{{ longTextSummaryText }}</span>
            <el-icon class="bl-mp-arrow" :class="{ open: opened.conversion }"><ArrowRight /></el-icon>
          </div>
          <div v-show="opened.conversion" class="bl-mp-row-body">
            <el-radio-group
              :model-value="conversion.strategy"
              size="small"
              :disabled="!editable"
              @update:model-value="(v) => write('output', 'message-conversion', { strategy: v })"
            >
              <el-radio-button v-for="(label, key) in CONVERSION_STRATEGY_LABELS" :key="key" :value="key">{{ label }}</el-radio-button>
            </el-radio-group>
            <template v-if="conversion.strategy !== 'none'">
              <p class="bl-mp-tip">{{ conversionHint }}</p>
              <div class="bl-mp-field">
                <label class="bl-mp-label">超过</label>
                <el-input-number
                  :model-value="conversion.threshold"
                  :min="0"
                  size="small"
                  :disabled="!editable"
                  @update:model-value="(v) => write('output', 'message-conversion', { threshold: v })"
                />
                <span class="bl-mp-unit">字时转换</span>
                <span class="bl-mp-tip inline">填 0 表示所有文字回复都转换</span>
              </div>
              <template v-if="conversion.strategy === 'html'">
                <div class="bl-mp-field">
                  <label class="bl-mp-label">HTML 模板</label>
                  <el-input
                    :model-value="conversion.template"
                    type="textarea"
                    :rows="4"
                    :disabled="!editable"
                    placeholder="替换成自己的渲染模板，留空用默认模板"
                    @update:model-value="(v) => write('output', 'message-conversion', { template: v })"
                  />
                </div>
              </template>
              <template v-if="conversion.strategy === 'image' || conversion.strategy === 'html'">
                <div class="bl-mp-field">
                  <label class="bl-mp-label">备用字体路径</label>
                  <el-input
                    :model-value="conversion['font-path']"
                    :disabled="!editable"
                    placeholder="渲染服务不可用时用于内置绘制，留空使用默认字体"
                    @update:model-value="(v) => write('output', 'message-conversion', { 'font-path': v })"
                  />
                </div>
              </template>
            </template>
          </div>
        </div>
      </div>
    </section>

    <section class="bl-mp-group">
      <div class="bl-mp-group-title">出错时</div>

      <div class="bl-mp-rows">

        <div class="bl-mp-row">
          <div class="bl-mp-row-head" @click="toggle('exception')">
            <el-icon><Warning /></el-icon>
            <span class="bl-mp-row-title">出错提示</span>
            <span class="bl-mp-row-sum">{{ exceptionSummaryText }}</span>
            <el-icon class="bl-mp-arrow" :class="{ open: opened.exception }"><ArrowRight /></el-icon>
          </div>
          <div v-show="opened.exception" class="bl-mp-row-body">
            <el-radio-group
              :model-value="outMisc['exception-handling']"
              size="small"
              :disabled="!editable"
              @update:model-value="(v) => write('output', 'misc', { 'exception-handling': v })"
            >
              <el-radio-button value="show-hint">提示用户</el-radio-button>
              <el-radio-button value="show-error">显示错误详情</el-radio-button>
              <el-radio-button value="hide">不回复</el-radio-button>
            </el-radio-group>
            <p class="bl-mp-tip">{{ exceptionModeHint }}</p>
            <div class="bl-mp-field">
              <label class="bl-mp-label">自定义提示文案</label>
              <p class="bl-mp-tip">留空使用默认提示，自定义文本不会自动翻译。</p>
              <div v-for="key in EXCEPTION_HINT_KEYS" :key="key" class="bl-mp-note-row">
                <span class="bl-mp-note-entry">{{ EXCEPTION_HINT_LABELS[key] }}</span>
                <el-input
                  :model-value="outMisc[key] || ''"
                  size="small"
                  :disabled="!editable"
                  placeholder="默认提示"
                  @update:model-value="(v) => write('output', 'misc', { [key]: v })"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import { ElMessage } from 'element-plus';
import {
  ArrowRight, ChatDotRound, ChatLineSquare, CircleClose, Clock, Document, Files, Odometer,
  Position, User, Warning, WarnTriangleFilled,
} from '@element-plus/icons-vue';
import {
  accessChoice as computeAccessChoice, accessSummary, aggregationSummary, CONTENT_FILTER_SCOPE_LABELS,
  CONVERSION_STRATEGY_LABELS, contentFilterSummary, EXCEPTION_HANDLING_LABELS,
  EXCEPTION_HINT_KEYS, EXCEPTION_HINT_LABELS, exceptionSummary, forceDelaySummary,
  groupRulesSummary, hasSectionOverride, ignoreSummary, isMessageRoute, longTextSummary,
  mergePolicy, neutralPolicy, normalizeRouteOverride, policyAdmitsAll, rateLimitSummary,
  replyStyleSummary, resolveRoutePolicy, routeKey, routeLabel, sectionsOf, stableJson,
} from '@shared/utils/message-policy.js';
import ListInput from './ListInput.vue';

/**
 * 消息策略面板（对齐 LangBot 的 BotMessagePolicyPanel + PolicySettings）。
 *
 * 五组结构与 LangBot 一致：谁能触发回复 / 怎么读取消息 / 安全与限流 / 怎么回复 / 出错时。
 * 每行是「标题 + 摘要 + 展开编辑」，摘要文案取自 LangBot 的 bots.policy.settings.*。
 *
 * 作用域有两级（对齐 LangBot 的 PolicyScopeSelect）：
 *  - 机器人默认：策略写在 bot.message_policy 上，所有「收到消息」的路由共用；
 *  - 单条路由：在默认策略之上叠一层该路由自己的覆盖（EventBinding.policy）。
 *    路由可以「沿用默认」（不存覆盖）或「自定义」（存覆盖）。
 *
 * 与 LangBot 的差别有一处（本项目的能力边界）：
 * 敏感词表内联在机器人上（LangBot 用全局词库文件），单独一个输入框，路由级不可改。
 *
 * 判定逻辑全部在后端（bot-policy-runtime.ts），这里只编辑三段结构。
 */

/** 机器人默认这个作用域的标识（对齐 LangBot 的 BOT_SCOPE）。 */
const BOT_SCOPE = 'bot';

const props = defineProps({
  /** 机器人默认策略（v-model）。 */
  modelValue: { type: Object, default: () => ({}) },
  /** 本机器人敏感词表（v-model）；LangBot 用全局词库文件，这里按机器人内联。 */
  sensitiveWords: { type: Array, default: () => [] },
  /** 路由规则（event_bindings），用于列出可单独设置策略的路由。 */
  bindings: { type: Array, default: () => [] },
});
const emit = defineEmits(['update:modelValue', 'update:sensitiveWords', 'update:bindings']);

/** 展开的行（默认收起，与 LangBot 的 SettingRow 一致）。 */
const opened = ref({});

/** 当前编辑的作用域（'bot' 或某条路由的 key）。 */
const scope = ref(BOT_SCOPE);

function toggle(key) {
  opened.value = { ...opened.value, [key]: !opened.value[key] };
}

/* ── 作用域（对齐 LangBot 的 PolicyScopeSelect / BotMessagePolicyPanel） ── */

/** 可单独设置策略的路由：只有「收到消息」的路由才带策略。 */
const routes = computed(() => props.bindings
  .map((binding, index) => ({ binding, index }))
  .filter(({ binding }) => isMessageRoute(binding))
  .map(({ binding, index }) => ({
    key: routeKey(binding, index),
    label: routeLabel(binding, index),
    custom: hasSectionOverride(binding.policy),
    binding,
    index,
  })));

/** 当前选中的路由（不在 routes 里就当作机器人默认）。 */
const route = computed(() => routes.value.find((r) => r.key === scope.value) || null);

const effectiveScope = computed(() => (route.value ? route.value.key : BOT_SCOPE));

/** 该路由是否写了自己的覆盖。 */
const routeCustom = computed(() => !!route.value?.custom);

/** 该路由当前是「沿用默认」还是「自定义」。 */
const routeMode = computed(() => (routeCustom.value ? 'custom' : 'inherit'));

function onScopeChange(value) {
  scope.value = value || BOT_SCOPE;
}

/* ── 各块的当前值（中性策略兜底，保证界面永远有完整结构） ── */

/** 机器人默认策略（中性基线 + 已存策略）。 */
const baseBot = computed(() => mergePolicy(neutralPolicy(), props.modelValue || {}));

/** 当前作用域下生效的策略：默认策略，或默认策略 + 该路由的覆盖。 */
const shown = computed(() => (route.value
  ? resolveRoutePolicy(baseBot.value, route.value.binding.policy)
  : baseBot.value));

/** 沿用默认的路由不可改（要先切到「自定义」）。 */
const editable = computed(() => !route.value || routeCustom.value);

const policy = computed(() => shown.value);
const group = computed(() => policy.value.trigger?.['group-respond-rules'] || {});
const access = computed(() => policy.value.trigger?.['access-control'] || {});
const ignore = computed(() => policy.value.trigger?.['ignore-rules'] || {});
const aggregation = computed(() => policy.value.trigger?.['message-aggregation'] || {});
const combineQuote = computed(() => !!policy.value.trigger?.misc?.['combine-quote-message']);
const filter = computed(() => policy.value.safety?.['content-filter'] || {});
const rate = computed(() => policy.value.safety?.['rate-limit'] || {});
const conversion = computed(() => policy.value.output?.['message-conversion'] || {});
const delay = computed(() => policy.value.output?.['force-delay'] || {});
const outMisc = computed(() => policy.value.output?.misc || {});

const randomPct = computed(() => Math.round((group.value.random || 0) * 100));

/* ── 摘要文案 ── */

const neutralDefault = computed(() => policyAdmitsAll(props.modelValue));
const groupSummary = computed(() => groupRulesSummary(group.value));
const groupWarn = computed(() => !!group.value.enabled && !(
  group.value.at || group.value.prefix?.length || group.value.regexp?.length || group.value.random > 0
));
const accessChoice = computed(() => computeAccessChoice(access.value));
const activeAccessList = computed(() => (
  accessChoice.value === 'whitelist' ? (access.value.whitelist || []) : (access.value.blacklist || [])
));
const accessSummaryText = computed(() => accessSummary(access.value));
const accessWarn = computed(() => accessChoice.value === 'whitelist' && !activeAccessList.value.length);
const ignoreSummaryText = computed(() => ignoreSummary(ignore.value));
const aggregationSummaryText = computed(() => aggregationSummary(aggregation.value));
const contentFilterSummaryText = computed(() => contentFilterSummary(filter.value));
const rateLimitSummaryText = computed(() => rateLimitSummary(rate.value));
const replyStyleSummaryText = computed(() => replyStyleSummary(outMisc.value));
const forceDelaySummaryText = computed(() => forceDelaySummary(delay.value));
const longTextSummaryText = computed(() => longTextSummary(conversion.value));
const exceptionSummaryText = computed(() => exceptionSummary(outMisc.value));

const exceptionModeHint = computed(() => ({
  'show-hint': '回复一句简短的失败提示，不暴露错误细节。',
  'show-error': '把错误信息原样回复给用户，适合调试。',
  hide: '出错时不回复任何内容。',
}[outMisc.value['exception-handling'] || 'show-hint']));

const conversionHint = computed(() => ({
  image: '把回复的 Markdown 渲染成卡片图片，使用工作区设置里的渲染服务。',
  html: '用 HTML 模板把回复渲染成图片，可以替换成自己的模板。',
  forward: '转为合并转发消息，部分平台不支持。',
}[conversion.value.strategy] || ''));

/* ── 写入 ── */

/** 写某个块：只改该块的键，其余块原样保留（对齐 LangBot 的 onWrite）。 */
function write(section, block, values) {
  if (!editable.value) return;
  const merged = { ...(shown.value[section]?.[block] || {}), ...values };
  if (!route.value) {
    // 机器人默认：写回 bot.message_policy。
    emit('update:modelValue', {
      ...(props.modelValue || {}),
      [section]: {
        ...(props.modelValue?.[section] || {}),
        [block]: merged,
      },
    });
    return;
  }
  // 路由级覆盖：在机器人默认策略之上叠一层该路由自己的覆盖。
  const override = route.value.binding.policy || {};
  setRoutePolicy(normalizeRouteOverride({
    ...override,
    [section]: {
      ...(shown.value[section] || {}),
      [block]: merged,
    },
  }));
}

/** 写某条路由的覆盖（整体回写路由表）。 */
function setRoutePolicy(policyOverride) {
  const index = route.value?.index;
  if (index === undefined || index === null) return;
  const next = [...props.bindings];
  next[index] = { ...next[index], policy: policyOverride };
  emit('update:bindings', next);
}

/** 切换路由模式：沿用默认 / 自定义（对齐 LangBot 的 setRouteMode）。 */
function setRouteMode(mode) {
  if (!route.value || !mode) return;
  if (mode === 'custom') {
    // 自定义：把机器人默认策略的三段物化成这条路由自己的覆盖。
    setRoutePolicy(normalizeRouteOverride({
      ...(route.value.binding.policy || {}),
      ...sectionsOf(baseBot.value),
    }));
    return;
  }
  // 沿用默认：清掉三段覆盖，只保留 plugins（没有就整个清空）。
  const rest = {};
  if (route.value.binding.policy?.plugins) rest.plugins = route.value.binding.policy.plugins;
  setRoutePolicy(normalizeRouteOverride(rest));
}

/**
 * 提升为机器人默认（对齐 LangBot 的 promoteToDefault）。
 *
 * 把这条路由当前生效的策略写成机器人默认，并清掉那些「覆盖后效果与新默认
 * 完全一致」的路由上的覆盖——每条路由的实际效果不变。
 */
function promoteToDefault() {
  if (!route.value) return;
  const nextBot = {
    ...(props.modelValue || {}),
    ...sectionsOf(resolveRoutePolicy(baseBot.value, route.value.binding.policy)),
  };
  const resolvedDefault = stableJson(sectionsOf(mergePolicy(baseBot.value, nextBot)));
  let cleared = 0;
  const nextBindings = props.bindings.map((binding) => {
    if (!isMessageRoute(binding) || !hasSectionOverride(binding.policy)) return binding;
    const resolved = sectionsOf(resolveRoutePolicy(mergePolicy(baseBot.value, nextBot), binding.policy));
    if (stableJson(resolved) !== resolvedDefault) return binding;
    cleared += 1;
    return { ...binding, policy: null };
  });
  emit('update:modelValue', nextBot);
  emit('update:bindings', nextBindings);
  ElMessage.success(`已设为机器人默认，${cleared} 条路由改为沿用默认`);
}

/** 切换访问控制模式（对齐 LangBot 的 onValueChange）。 */
function onAccessChoice(choice) {
  if (choice === 'everyone') {
    write('trigger', 'access-control', { mode: 'blacklist', blacklist: [], 'blacklist-notes': [] });
  } else {
    write('trigger', 'access-control', { mode: choice });
  }
}

/** 改名单：保留仍然在名单里的备注。 */
function onAccessList(next) {
  const key = accessChoice.value === 'whitelist' ? 'whitelist' : 'blacklist';
  const noteKey = accessChoice.value === 'whitelist' ? 'whitelist-notes' : 'blacklist-notes';
  const notes = (access.value[noteKey] || []).filter((n) => next.includes(n.entry));
  write('trigger', 'access-control', { [key]: next, [noteKey]: notes });
}

/** 读某条会话的备注。 */
function noteOf(entry) {
  const noteKey = accessChoice.value === 'whitelist' ? 'whitelist-notes' : 'blacklist-notes';
  return (access.value[noteKey] || []).find((n) => n.entry === entry)?.note || '';
}

/** 写某条会话的备注：备注按名单顺序存放，避免打字时顺序乱跳。 */
function onAccessNote(entry, note) {
  const noteKey = accessChoice.value === 'whitelist' ? 'whitelist-notes' : 'blacklist-notes';
  const rest = (access.value[noteKey] || []).filter((n) => n.entry !== entry);
  const next = note ? [...rest, { entry, note }] : rest;
  next.sort((a, b) => activeAccessList.value.indexOf(a.entry) - activeAccessList.value.indexOf(b.entry));
  write('trigger', 'access-control', { [noteKey]: next });
}

/** 强制延迟：min 不得大于 max，max 不得小于 min。 */
function writeDelay(min, max) {
  const lo = Math.max(0, Number(min) || 0);
  const hi = Math.max(lo, Number(max) || 0);
  write('output', 'force-delay', { min: lo, max: hi });
}
</script>

<style scoped>
.bl-mp { display: flex; flex-direction: column; gap: 16px; }
.bl-mp-scope { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.bl-mp-scope-label { font-size: 12px; color: var(--el-text-color-secondary); }
.bl-mp-scope-select { width: 220px; }
.bl-mp-opt-label { margin-right: 8px; }
.bl-mp-opt-tag { font-size: 11px; color: var(--el-text-color-placeholder); }
.bl-mp-hint { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.6; }
.bl-mp-group { display: flex; flex-direction: column; gap: 6px; }
.bl-mp-group-title { font-size: 13px; font-weight: 600; color: var(--el-text-color-primary); }
.bl-mp-group-hint { font-size: 12px; color: var(--el-text-color-secondary); }
.bl-mp-rows { border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md); overflow: hidden; }
.bl-mp-row + .bl-mp-row { border-top: 1px solid var(--el-border-color-lighter); }
.bl-mp-row-head {
  display: flex; align-items: center; gap: 8px; padding: 9px 12px; cursor: pointer;
  background: var(--el-fill-color-blank);
}
.bl-mp-row-head:hover { background: var(--el-fill-color-lighter); }
.bl-mp-row-title { font-size: 13px; font-weight: 500; width: 96px; flex: none; }
.bl-mp-row-sum {
  flex: 1; min-width: 0; font-size: 12px; color: var(--el-text-color-secondary);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.bl-mp-row-sum.warn { color: var(--el-color-warning); }
.bl-mp-arrow { color: var(--el-text-color-placeholder); transition: transform 0.2s; }
.bl-mp-arrow.open { transform: rotate(90deg); }
.bl-mp-row-body {
  display: flex; flex-direction: column; gap: 10px; padding: 12px 12px 14px;
  background: var(--el-fill-color-lighter);
}
.bl-mp-field { display: flex; flex-direction: column; gap: 4px; }
.bl-mp-field.inline { flex-direction: row; align-items: center; }
.bl-mp-label { font-size: 12px; color: var(--el-text-color-regular); }
.bl-mp-label-row { display: flex; align-items: center; justify-content: space-between; }
.bl-mp-num { font-size: 12px; color: var(--el-text-color-regular); font-variant-numeric: tabular-nums; }
.bl-mp-tip { margin: 0; font-size: 11px; color: var(--el-text-color-placeholder); line-height: 1.6; }
.bl-mp-tip.inline { display: inline; }
.bl-mp-unit { font-size: 12px; color: var(--el-text-color-secondary); margin: 0 4px; }
.bl-mp-dash { color: var(--el-text-color-secondary); margin: 0 2px; }
.bl-mp-switch { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.bl-mp-switch-title { font-size: 13px; }
.bl-mp-switch-desc { font-size: 11px; color: var(--el-text-color-placeholder); margin-top: 2px; line-height: 1.5; }
.bl-mp-note-row { display: flex; align-items: center; gap: 8px; }
.bl-mp-note-entry {
  width: 160px; flex: none; font-size: 12px; font-family: var(--el-font-family-monospace, monospace);
  color: var(--el-text-color-regular);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
</style>
