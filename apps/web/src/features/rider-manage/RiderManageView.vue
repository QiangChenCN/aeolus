<template>
  <el-config-provider size="small">
  <div class="rm">
    <div class="rm-bar">
      <h1 class="v-title">骑手管理</h1>
      <div class="rm-actions">
        <el-tooltip v-if="canWrite" content="按骑手ID匹配，仅更新已有骑手，不会新增" placement="bottom">
          <el-button
            :loading="importing"
            type="default" size="small" @click="openImport"
          >
            <el-icon><EditPen /></el-icon> 批量更新
          </el-button>
        </el-tooltip>
        <el-button
          v-if="canWrite" class="rm-add"
          type="primary" size="small" @click="openCreate"
        >
          <el-icon><Plus /></el-icon> 新增骑手
        </el-button>
        <input ref="importInput" type="file" accept=".csv,text/csv" hidden @change="onImportFile" />
      </div>
    </div>

    <section class="rm-list">
      <div class="rm-filter-row">
        <div class="rm-filter-left">
          <el-input
            v-model="keyword" class="rm-search" size="small" placeholder="搜索姓名 / 骑手ID / 手机号" clearable
            :prefix-icon="Search" @input="onKeywordInput" @clear="reload"
          />
          <el-select v-model="teamSel" class="rm-sel" size="small" placeholder="站点" clearable filterable @change="reload">
            <el-option label="全部站点" value="" />
            <el-option v-for="t in teamOptions" :key="t.id" :label="t.name" :value="String(t.id)" />
          </el-select>
        </div>
        <el-segmented v-model="workStatus" @change="reload" :options="[
          { label: '全部', value: '' },
          { label: '在职', value: '1' },
          { label: '申请离职', value: 'applied' },
          { label: '离职', value: '2' },
        ]" />
      </div>


        <el-alert v-if="error" type="error" :closable="false" show-icon class="rm-hint">{{ error }}</el-alert>

        <div class="rm-table-card">
          <el-table
            v-loading="loading" :data="rows" size="small" class="rm-table" height="100%"
            :empty-text="emptyText" :row-class-name="rowClass"
          >
            <el-table-column
              v-for="c in columns" :key="c.key" :prop="c.key" :label="c.label"
              :min-width="colWidth(c.key)" align="center" show-overflow-tooltip
            >
              <template #default="{ row }">
                <template v-if="c.key === 'workStatus'">
                  <span class="rm-state" :class="'rm-state--' + riderState(row)">
                    <i class="rm-state-dot" />{{ stateLabel(riderState(row)) }}
                  </span>
                </template>
                <template v-else-if="c.key === 'settlementPrice'">
                  <span>{{ priceCell(row) }}</span>
                  <el-button
                    v-if="priceMasked(row)" link type="primary" size="small"
                    :loading="priceLoading[row.knightId]" @click.stop="revealPrice(row)"
                  >查看</el-button>
                </template>
                <template v-else>{{ displayCell(row, c.key) }}</template>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="140" fixed="right" align="center">
              <template #default="{ row }">
                <div class="rm-row-ops">
                  <el-button
                    v-if="canWrite && riderState(row) !== 'leave'"
                    link type="primary" size="small" @click.stop="openEdit(row)"
                  >编辑</el-button>
                  <el-button
                    v-else-if="riderState(row) === 'leave'"
                    link type="primary" size="small" @click.stop="openDetail(row)"
                  >查看</el-button>
                  <el-button class="rm-more-btn" link type="primary" size="small" @click.stop="openDetail(row)">更多</el-button>
                </div>
              </template>
            </el-table-column>
          </el-table>
          <div class="rm-pager">
            <el-pagination
              v-model:current-page="page"
              v-model:page-size="pageSize"
              :page-sizes="[50, 100, 200, 500]"
              :total="total"
              size="small"
              layout="total, sizes, prev, pager, next, jumper"
              background
              @current-change="load"
              @size-change="() => { page = 1; load(); }"
            />
          </div>
        </div>
    </section>

    <el-dialog
      v-model="formVisible" class="rm-form-dialog"
      :title="isRehire ? '复职登记' : '新增骑手'"
      top="5vh" destroy-on-close :close-on-click-modal="false"
      :close-on-press-escape="!saving" :show-close="!saving" :before-close="onFormBeforeClose"
    >
      <div class="rm-form-intro">
        <div class="rm-form-intro-title">{{ formIntro.title }}</div>
        <div class="rm-form-intro-desc">{{ formIntro.desc }}</div>
      </div>
      <el-alert
        v-if="submitError" class="rm-form-alert" type="error" :closable="false" show-icon
        :title="submitError"
      />
      <el-form
        ref="formRef" :model="form" :rules="formRules"
        label-width="96px" class="rm-form-grouped rm-form-responsive"
        @submit.prevent="submitForm"
      >
        <el-divider content-position="left" class="rm-group-title">基本信息</el-divider>
        <div class="rm-form-grid">
          <el-form-item label="骑手ID" prop="knightId">
            <el-input v-model="form.knightId" placeholder="风神 knightId" :readonly="isRehire" />
          </el-form-item>
          <el-form-item label="骑手姓名" prop="staffName">
            <el-input v-model="form.staffName" placeholder="骑手姓名" maxlength="30" />
          </el-form-item>
          <el-form-item label="手机号">
            <el-input v-model="form.mobile" placeholder="选填，手机号" maxlength="20" />
          </el-form-item>
          <el-form-item label="骑手属性">
            <el-select v-model="form.riderAttribute" placeholder="请选择" clearable style="width: 100%" @change="onRiderAttributeChange">
              <el-option v-for="v in RIDER_ATTRIBUTES" :key="v" :label="v" :value="v" />
            </el-select>
          </el-form-item>
          <el-form-item label="入职来源">
            <el-select v-model="form.entrySource" placeholder="请选择" clearable style="width: 100%">
              <el-option v-for="v in ENTRY_SOURCES" :key="v" :label="v" :value="v" />
            </el-select>
          </el-form-item>
          <el-form-item label="来源详情">
            <el-input v-model="form.sourceDetail" placeholder="选填" />
          </el-form-item>
        </div>

        <el-divider content-position="left" class="rm-group-title">站点</el-divider>
        <div class="rm-form-grid">
          <el-form-item label="站点" class="rm-span-2">
            <el-select v-model="form.departmentId" placeholder="选择站点" clearable filterable style="width: 100%" @change="onDepartmentChange">
              <el-option v-for="t in teamOptions" :key="t.id" :label="t.name" :value="String(t.id)" />
            </el-select>
            <div v-if="teamSel" class="form-tip">已按当前筛选站点预填，可修改</div>
          </el-form-item>
        </div>

        <el-divider content-position="left" class="rm-group-title">结算</el-divider>
        <div v-if="form.riderAttribute !== '兼职'" class="form-tip rm-group-empty">选择「兼职」后可填写结算信息，其它属性无需填写。</div>
        <div v-else class="rm-form-grid">
          <el-form-item label="结算方式">
            <el-select v-model="form.settlementMethod" placeholder="请选择" clearable style="width: 100%" @change="onSettlementMethodChange">
              <el-option v-for="v in SETTLEMENT_METHODS" :key="v" :label="v" :value="v" />
            </el-select>
            <el-input
              v-if="form.settlementMethod === '其他'" v-model="form.settlementOther"
              class="form-gap" placeholder="请输入结算方式"
            />
          </el-form-item>
          <el-form-item v-if="form.settlementMethod" label="结算单价">
            <el-input v-model="form.settlementPrice" placeholder="选填" />
          </el-form-item>
        </div>

        <el-divider content-position="left" class="rm-group-title">证件与日期</el-divider>
        <div class="rm-form-grid">
          <el-form-item label="证件类型">
            <el-select v-model="form.idType" placeholder="请选择" style="width: 100%">
              <el-option v-for="v in ID_TYPES" :key="v" :label="v" :value="v" />
            </el-select>
          </el-form-item>
          <el-form-item label="证件号">
            <el-input v-model="form.idNumber" placeholder="选填" />
          </el-form-item>
          <el-form-item label="入职日期">
            <el-date-picker v-model="form.entryDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
            <div v-if="isRehire" class="form-tip">复职按该日期生成事件，原离职记录保留</div>
          </el-form-item>
          <el-form-item label="备注" class="rm-span-2">
            <el-input v-model="form.remark" type="textarea" :rows="2" placeholder="选填" />
          </el-form-item>
        </div>
      </el-form>
      <template #footer>
        <div class="rm-form-footer">
          <div class="rm-form-status" :class="{ 'is-error': !!submitError, 'is-success': !!submitSuccess }">
            <template v-if="saving"><el-icon class="is-loading"><Loading /></el-icon> 正在提交…</template>
            <template v-else-if="submitError"><el-icon><WarningFilled /></el-icon> 提交失败，请修改后重试</template>
            <template v-else-if="submitSuccess"><el-icon><CircleCheck /></el-icon> {{ submitSuccess }}</template>
            <template v-else>保存后自动刷新骑手列表</template>
          </div>
          <div class="rm-form-actions">
            <el-button :disabled="saving || !!submitSuccess" @click="requestCloseForm">取消</el-button>
            <el-button type="primary" :loading="saving" :disabled="saving || !!submitSuccess" @click="submitForm">
              {{ isRehire ? '确认复职' : '新增' }}
            </el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <el-dialog v-model="leaveVisible" title="办理离职" width="560px" top="5vh" destroy-on-close :close-on-click-modal="false">
      <el-form :model="leaveForm" label-width="110px">
        <el-form-item label="骑手姓名">
          <el-input v-model="leaveForm.staffName" disabled />
        </el-form-item>
        <el-form-item label="骑手ID">
          <el-input v-model="leaveForm.knightId" disabled />
        </el-form-item>
        <el-form-item label="站点名称">
          <el-input v-model="leaveForm.departmentName" disabled />
        </el-form-item>
        <el-form-item label="手机号">
          <el-input v-model="leaveForm.mobile" disabled />
        </el-form-item>
        <el-form-item label="离职申请日期">
          <el-date-picker v-model="leaveForm.applyDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
        </el-form-item>
        <el-form-item label="预离职日期">
          <el-date-picker v-model="leaveForm.preLeaveDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
        </el-form-item>
        <el-form-item label="实际离职日期">
          <el-date-picker v-model="leaveForm.leaveDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
          <div class="form-tip">不填实际离职日期时骑手仍保留在在职列表，离职申请日期/预离职日期照常记录</div>
        </el-form-item>
        <el-form-item label="离职原因">
          <el-input v-model="leaveForm.dimissionMessage" type="textarea" :rows="2" placeholder="可选" />
        </el-form-item>
        <el-form-item label="删号日期">
          <el-date-picker v-model="leaveForm.deleteAccountDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
        </el-form-item>
        <el-form-item label="删号操作人" required>
          <el-input v-model="leaveForm.deleteOperator" placeholder="请输入删号操作人" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="leaveVisible = false">取消</el-button>
        <el-button type="danger" :loading="leaving" @click="onLeaveSave">确认离职</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="transferVisible" title="调整站点" width="560px" top="5vh" destroy-on-close :close-on-click-modal="false">
      <el-form :model="transferForm" label-width="110px">
        <el-form-item label="骑手姓名">
          <el-input v-model="transferForm.staffName" disabled />
        </el-form-item>
        <el-form-item label="骑手ID">
          <el-input v-model="transferForm.knightId" disabled />
        </el-form-item>
        <el-form-item label="原站点">
          <el-input v-model="transferForm.fromDepartmentName" disabled />
        </el-form-item>
        <el-form-item label="调入站点" required>
          <el-select v-model="transferForm.toDepartmentId" placeholder="选择调入站点" clearable filterable style="width: 100%">
            <el-option v-for="t in teamOptions" :key="t.id" :label="t.name" :value="String(t.id)" />
          </el-select>
        </el-form-item>
        <el-form-item label="调站日期">
          <el-date-picker v-model="transferForm.transferDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
        </el-form-item>
        <el-form-item label="调站操作人">
          <el-input v-model="transferForm.transferOperator" placeholder="可选" />
        </el-form-item>
        <el-form-item label="调站备注">
          <el-input v-model="transferForm.transferNote" type="textarea" :rows="2" placeholder="可选" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="transferVisible = false">取消</el-button>
        <el-button type="primary" :loading="transferring" @click="onTransferSave">确认调站</el-button>
      </template>
    </el-dialog>

    <el-drawer
      v-model="detailVisible" class="rm-profile-drawer" size="min(640px, 100vw)"
      :title="profileEditMode ? '骑手档案 · 编辑' : '骑手档案'"
      :modal="false" modal-penetrable :close-on-click-modal="false" :lock-scroll="false"
      :close-on-press-escape="!saving" :before-close="onDrawerBeforeClose" @close="onDrawerClosed"
    >
      <div v-if="selected" class="rp-shell">
        <!-- 固定身份区：姓名/状态/ID 为最高视觉优先级，滚动时始终可见 -->
        <div class="rp-hero">
          <div class="rp-avatar">{{ (selected.staffName || '骑').charAt(0) }}</div>
          <div class="rp-hero-main">
            <div class="rp-hero-title">
              <span class="rp-hero-name">{{ selected.staffName || '—' }}</span>
              <el-tag :type="stateTagType(selected)" effect="light" size="small">
                {{ stateLabel(riderState(selected)) }}
              </el-tag>
            </div>
            <div class="rp-hero-meta">
              <span>骑手ID {{ selected.knightId || '—' }}</span>
            </div>
          </div>
          <el-segmented
            :model-value="profileEditMode ? 'edit' : 'view'"
            size="small"
            :options="[{ label: '查看', value: 'view' }, { label: '编辑', value: 'edit' }]"
            :disabled="saving || !canWrite || riderState(selected) === 'leave'"
            @change="onProfileModeChange"
          />
        </div>

        <!-- 错误/编辑提示固定在滚动区外，避免被底部操作栏或折叠内容遮挡 -->
        <div v-if="submitError || profileEditMode" class="rp-banner">
          <el-alert
            v-if="submitError" class="rp-error" type="error" :closable="false" show-icon
            :title="submitError"
          />
          <div v-else-if="profileEditMode" class="rp-edit-tip">
            <el-icon><EditPen /></el-icon>
            <span>编辑模式 · 点击底部「保存」后生效，未保存修改不会写入档案</span>
          </div>
        </div>

        <!-- 唯一滚动容器：分组内容与长历史记录都在此区域内滚动 -->
        <div ref="profileScrollRef" class="rp-scroll">
          <el-form
            v-if="profileEditMode" ref="drawerFormRef" :model="form" :rules="formRules"
            label-position="top" class="rp-form" @submit.prevent="submitDrawerForm"
          >
            <el-collapse v-model="profileOpenGroups" class="rp-collapse">
              <el-collapse-item name="basic">
                <template #title>
                  <span class="rp-group-label"><el-icon><User /></el-icon>基本信息<i>身份与归属</i></span>
                </template>
                <div class="rp-form-grid">
                  <el-form-item label="骑手姓名" prop="staffName">
                    <el-input v-model="form.staffName" placeholder="骑手姓名" maxlength="30" />
                  </el-form-item>
                  <el-form-item label="骑手ID" prop="knightId">
                    <el-input v-model="form.knightId" readonly placeholder="风神 knightId" />
                  </el-form-item>
                  <el-form-item label="站点">
                    <el-select v-model="form.departmentId" placeholder="选择站点" clearable filterable style="width: 100%" @change="onDepartmentChange">
                      <el-option v-for="t in teamOptions" :key="t.id" :label="t.name" :value="String(t.id)" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="手机号">
                    <el-input v-model="form.mobile" placeholder="选填，手机号" maxlength="20" />
                  </el-form-item>
                  <el-form-item label="骑手属性" class="rp-form-full">
                    <el-select v-model="form.riderAttribute" placeholder="请选择" clearable style="width: 100%" @change="onRiderAttributeChange">
                      <el-option v-for="v in RIDER_ATTRIBUTES" :key="v" :label="v" :value="v" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="入职来源">
                    <el-select v-model="form.entrySource" placeholder="请选择" clearable style="width: 100%">
                      <el-option v-for="v in ENTRY_SOURCES" :key="v" :label="v" :value="v" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="来源详情">
                    <el-input v-model="form.sourceDetail" placeholder="选填" />
                  </el-form-item>
                  <el-form-item label="备注" class="rp-form-full">
                    <el-input v-model="form.remark" type="textarea" :rows="2" placeholder="选填" />
                  </el-form-item>
                </div>
              </el-collapse-item>

              <el-collapse-item name="cert">
                <template #title>
                  <span class="rp-group-label"><el-icon><Postcard /></el-icon>证件资料<i>实名信息</i></span>
                </template>
                <div class="rp-form-grid">
                  <el-form-item label="证件类型">
                    <el-select v-model="form.idType" placeholder="请选择" style="width: 100%">
                      <el-option v-for="v in ID_TYPES" :key="v" :label="v" :value="v" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="证件号">
                    <el-input v-model="form.idNumber" placeholder="选填" />
                  </el-form-item>
                </div>
              </el-collapse-item>

              <el-collapse-item name="work">
                <template #title>
                  <span class="rp-group-label"><el-icon><Briefcase /></el-icon>工作状态<i>入职 · 结算 · 异动</i></span>
                </template>
                <div class="rp-form-grid">
                  <div class="rp-form-note rp-form-full">
                    当前状态：<span class="rm-state" :class="'rm-state--' + riderState(selected)">
                      <i class="rm-state-dot" />{{ stateLabel(riderState(selected)) }}
                    </span>
                    <span>（状态变更请通过底部「调站 / 办理离职 / 复职登记」操作）</span>
                  </div>
                  <el-form-item label="入职日期">
                    <el-date-picker v-model="form.entryDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
                  </el-form-item>
                  <el-form-item v-if="form.preLeaveDate" label="预离职日期" class="rp-form-full">
                    <el-date-picker v-model="form.preLeaveDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
                  </el-form-item>
                  <template v-if="form.riderAttribute === '兼职'">
                    <el-form-item label="结算方式">
                      <el-select v-model="form.settlementMethod" placeholder="请选择" clearable style="width: 100%" @change="onSettlementMethodChange">
                        <el-option v-for="v in SETTLEMENT_METHODS" :key="v" :label="v" :value="v" />
                      </el-select>
                      <el-input
                        v-if="form.settlementMethod === '其他'" v-model="form.settlementOther"
                        class="form-gap" placeholder="请输入结算方式"
                      />
                    </el-form-item>
                    <el-form-item label="结算单价">
                      <el-input
                        v-if="!priceMasked(selected)" v-model="form.settlementPrice" placeholder="选填"
                      />
                      <div v-else class="rp-price-unlock">
                        <el-button
                          link type="primary" size="small" :loading="priceLoading[selected.knightId]"
                          @click="revealProfilePrice"
                        >查看真实单价</el-button>
                        <span class="form-tip">未查看前留空不会覆盖原单价</span>
                      </div>
                    </el-form-item>
                  </template>
                  <div v-else class="rp-form-note rp-form-full">仅「兼职」属性可填写结算方式与结算单价。</div>
                </div>
              </el-collapse-item>

              <el-collapse-item name="history">
                <template #title>
                  <span class="rp-group-label"><el-icon><Clock /></el-icon>历史记录<i>{{ historyRows.length }} 条事件</i></span>
                </template>
                <div class="rp-history-head">
                  <span>入离职 / 调站 / 补正事件</span>
                  <el-segmented v-model="historyFilter" size="small" :options="[
                    { label: '全部', value: 'all' },
                    { label: '入离职', value: 'life' },
                    { label: '调站', value: 'transfer' },
                    { label: '补正', value: 'correction' },
                  ]" />
                </div>
                <div v-loading="historyLoading" class="rm-timeline">
                  <el-timeline v-if="filteredHistory.length">
                    <el-timeline-item
                      v-for="e in filteredHistory" :key="e.id"
                      :timestamp="e.effectiveFrom || e.recordedAt" placement="top"
                      :type="eventDot(e.eventType)"
                    >
                      <div class="rm-event-title">
                        {{ eventLabel(e.eventType) }}
                        <span class="rm-event-source">{{ sourceLabel(e.source) }}</span>
                      </div>
                      <div v-for="item in eventItems(e)" :key="item.label" class="rm-event-line">
                        <span>{{ item.label }}</span><b>{{ item.value }}</b>
                      </div>
                      <div class="rm-event-meta">{{ e.recordedAt }} · {{ e.actor || '—' }}</div>
                    </el-timeline-item>
                  </el-timeline>
                  <el-empty v-else description="暂无生命周期记录" :image-size="60" />
                </div>
              </el-collapse-item>
            </el-collapse>
          </el-form>

          <el-collapse v-else v-model="profileOpenGroups" class="rp-collapse">
            <el-collapse-item name="basic">
              <template #title>
                <span class="rp-group-label"><el-icon><User /></el-icon>基本信息<i>身份与归属</i></span>
              </template>
              <div class="rp-kv-grid">
                <div class="rp-kv"><span class="rp-kv-k">站点</span><span class="rp-kv-v">{{ displayCell(selected, 'departmentName') }}</span></div>
                <div class="rp-kv"><span class="rp-kv-k">手机号</span><span class="rp-kv-v">{{ displayCell(selected, 'mobile') }}</span></div>
                <div class="rp-kv rp-kv--full"><span class="rp-kv-k">骑手属性</span><span class="rp-kv-v">{{ displayCell(selected, 'riderAttribute') }}</span></div>
                <div class="rp-kv"><span class="rp-kv-k">入职来源</span><span class="rp-kv-v">{{ displayCell(selected, 'entrySource') }}</span></div>
                <div class="rp-kv"><span class="rp-kv-k">来源详情</span><span class="rp-kv-v">{{ displayCell(selected, 'sourceDetail') }}</span></div>
                <div class="rp-kv rp-kv--full"><span class="rp-kv-k">备注</span><span class="rp-kv-v">{{ displayCell(selected, 'remark') }}</span></div>
              </div>
            </el-collapse-item>

            <el-collapse-item name="cert">
              <template #title>
                <span class="rp-group-label"><el-icon><Postcard /></el-icon>证件资料<i>实名信息</i></span>
              </template>
              <div class="rp-kv-grid">
                <div class="rp-kv"><span class="rp-kv-k">证件类型</span><span class="rp-kv-v">{{ displayCell(selected, 'idType') }}</span></div>
                <div class="rp-kv">
                  <span class="rp-kv-k">证件号</span>
                  <span class="rp-kv-v rp-kv-v--inline">
                    <span>{{ idNumberCell(selected) }}</span>
                    <el-tooltip
                      v-if="selected && selected.idNumber"
                      :content="idNumberRevealed(selected) ? '隐藏完整证件号' : '查看完整证件号'"
                      placement="top"
                    >
                      <el-button
                        class="rp-id-eye" link type="primary" size="small"
                        :loading="idNumberLoading[selected.knightId]"
                        @click.stop="toggleIdNumber(selected)"
                      >
                        <el-icon v-if="idNumberRevealed(selected)"><Hide /></el-icon>
                        <el-icon v-else><View /></el-icon>
                      </el-button>
                    </el-tooltip>
                  </span>
                </div>
              </div>
            </el-collapse-item>

            <el-collapse-item name="work">
              <template #title>
                <span class="rp-group-label"><el-icon><Briefcase /></el-icon>工作状态<i>入职 · 结算 · 异动</i></span>
              </template>
              <div class="rp-kv-grid">
                <div class="rp-kv">
                  <span class="rp-kv-k">当前状态</span>
                  <span class="rp-kv-v">
                    <span class="rm-state" :class="'rm-state--' + riderState(selected)">
                      <i class="rm-state-dot" />{{ stateLabel(riderState(selected)) }}
                    </span>
                  </span>
                </div>
                <div class="rp-kv"><span class="rp-kv-k">入职日期</span><span class="rp-kv-v">{{ displayCell(selected, 'entryDate') }}</span></div>
                <div class="rp-kv"><span class="rp-kv-k">离职申请日期</span><span class="rp-kv-v">{{ displayCell(selected, 'applyDate') }}</span></div>
                <div v-if="riderState(selected) === 'leave'" class="rp-kv"><span class="rp-kv-k">离职日期</span><span class="rp-kv-v">{{ displayCell(selected, 'leaveDate') }}</span></div>
                <div v-else class="rp-kv"><span class="rp-kv-k">预离职日期</span><span class="rp-kv-v">{{ displayCell(selected, 'preLeaveDate') }}</span></div>
                <div v-if="riderState(selected) === 'leave'" class="rp-kv rp-kv--full"><span class="rp-kv-k">离职原因</span><span class="rp-kv-v">{{ displayCell(selected, 'dimissionMessage') }}</span></div>
                <div class="rp-kv"><span class="rp-kv-k">结算方式</span><span class="rp-kv-v">{{ displayCell(selected, 'settlementMethod') }}</span></div>
                <div class="rp-kv">
                  <span class="rp-kv-k">结算单价</span>
                  <span class="rp-kv-v">
                    <el-button
                      v-if="priceMasked(selected)" link type="primary" size="small"
                      :loading="priceLoading[selected.knightId]" @click="revealPrice(selected)"
                    >点击查看</el-button>
                    <template v-else>{{ priceCell(selected) || '—' }}</template>
                  </span>
                </div>
              </div>
            </el-collapse-item>

            <el-collapse-item name="history">
              <template #title>
                <span class="rp-group-label"><el-icon><Clock /></el-icon>历史记录<i>{{ historyRows.length }} 条事件</i></span>
              </template>
              <div class="rp-history-head">
                <span>入离职 / 调站 / 补正事件</span>
                <el-segmented v-model="historyFilter" size="small" :options="[
                  { label: '全部', value: 'all' },
                  { label: '入离职', value: 'life' },
                  { label: '调站', value: 'transfer' },
                  { label: '补正', value: 'correction' },
                ]" />
              </div>
              <div v-loading="historyLoading" class="rm-timeline">
                <el-timeline v-if="filteredHistory.length">
                  <el-timeline-item
                    v-for="e in filteredHistory" :key="e.id"
                    :timestamp="e.effectiveFrom || e.recordedAt" placement="top"
                    :type="eventDot(e.eventType)"
                  >
                    <div class="rm-event-title">
                      {{ eventLabel(e.eventType) }}
                      <span class="rm-event-source">{{ sourceLabel(e.source) }}</span>
                    </div>
                    <div v-for="item in eventItems(e)" :key="item.label" class="rm-event-line">
                      <span>{{ item.label }}</span><b>{{ item.value }}</b>
                    </div>
                    <div class="rm-event-meta">{{ e.recordedAt }} · {{ e.actor || '—' }}</div>
                  </el-timeline-item>
                </el-timeline>
                <el-empty v-else description="暂无生命周期记录" :image-size="60" />
              </div>
            </el-collapse-item>
          </el-collapse>
        </div>
      </div>

      <!-- 固定底部操作栏：查看/编辑两态各自聚合主操作 -->
      <template #footer>
        <div v-if="selected" class="rp-footer">
          <div class="rp-footer-status" :class="{ 'is-error': !!submitError, 'is-success': !!submitSuccess }">
            <template v-if="saving"><el-icon class="is-loading"><Loading /></el-icon> 正在保存…</template>
            <template v-else-if="submitError"><el-icon><WarningFilled /></el-icon> 保存失败，请修改后重试</template>
            <template v-else-if="submitSuccess"><el-icon><CircleCheck /></el-icon> {{ submitSuccess }}</template>
            <template v-else-if="profileEditMode">{{ isFormDirty() ? '有未保存的修改' : '编辑资料 · 保存后立即生效' }}</template>
            <template v-else>更新于 {{ displayCell(selected, 'refreshedAt') }}</template>
          </div>
          <div class="rp-footer-actions">
            <template v-if="profileEditMode">
              <el-button :disabled="saving || !!submitSuccess" @click="cancelProfileEdit">取消</el-button>
              <el-button type="primary" :loading="saving" :disabled="saving || !!submitSuccess" @click="submitDrawerForm">保存</el-button>
            </template>
            <template v-else-if="canWrite && riderState(selected) !== 'leave'">
              <el-button size="small" @click="openTransfer(selected)">调站</el-button>
              <el-button size="small" type="danger" plain @click="openLeave(selected)">办理离职</el-button>
            </template>
            <el-button v-else-if="canWrite" size="small" type="success" plain @click="openRehire(selected)">复职登记</el-button>
          </div>
        </div>
      </template>
    </el-drawer>

    <el-dialog
      v-model="resultVisible" class="rider-import-result" title="批量更新结果"
      width="860px" top="5vh" destroy-on-close :close-on-click-modal="false"
    >
      <template v-if="importResult">
        <div class="imp-stats">
          <div class="imp-stat"><span>总行数</span><b>{{ importResult.total }}</b></div>
          <div class="imp-stat imp-ok"><span>成功</span><b>{{ importResult.successCount }}</b></div>
          <div class="imp-stat imp-fail"><span>失败</span><b>{{ importResult.failureCount }}</b></div>
        </div>
        <div class="imp-note">{{ importResult.note }}</div>
        <el-alert
          v-if="importResult.ignoredColumns && importResult.ignoredColumns.length"
          :title="`列「${importResult.ignoredColumns.join('、')}」由系统生成，已忽略`" type="info" :closable="false" show-icon
        />
        <el-alert v-if="skippedHint" :title="skippedHint" type="warning" :closable="false" show-icon />
        <el-tabs v-model="resultTab" class="imp-tabs">
          <el-tab-pane :label="`失败明细（${importResult.failureCount}）`" name="failures">
            <el-table :data="importResult.failures" height="340" stripe size="small" empty-text="没有失败记录">
              <el-table-column prop="line" label="行号" width="80" align="center" />
              <el-table-column prop="knightId" label="骑手ID" width="160" show-overflow-tooltip />
              <el-table-column prop="field" label="字段" width="120" show-overflow-tooltip />
              <el-table-column prop="reason" label="失败原因" min-width="300" show-overflow-tooltip />
            </el-table>
          </el-tab-pane>
          <el-tab-pane :label="`成功明细（${importResult.successCount}）`" name="successes">
            <el-table :data="importResult.successes" height="340" stripe size="small" empty-text="没有成功记录">
              <el-table-column prop="line" label="行号" width="80" align="center" />
              <el-table-column prop="knightId" label="骑手ID" width="160" show-overflow-tooltip />
              <el-table-column label="已更新字段" min-width="300" show-overflow-tooltip>
                <template #default="{ row }">{{ (row.fields || []).join('、') }}</template>
              </el-table-column>
            </el-table>
          </el-tab-pane>
        </el-tabs>
        <div class="imp-hint">
          只能识别以下列名，其余列自动跳过：{{ importColumns.join('、') }}（第一列必须为「骑手ID」）。
        </div>
      </template>
      <template #footer>
        <el-button @click="downloadTemplate">下载示例 CSV</el-button>
        <el-button type="primary" @click="resultVisible = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
  </el-config-provider>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Search, Plus, EditPen, Loading, CircleCheck, WarningFilled, User, Postcard, Briefcase, Clock, View, Hide } from '@element-plus/icons-vue';
import {
  KNIGHT_VISIBLE_COLUMNS,
  KNIGHT_RIDER_ATTRIBUTES,
  KNIGHT_ENTRY_SOURCES,
  KNIGHT_SETTLEMENT_METHODS,
  KNIGHT_ID_TYPES,
} from '@aeolus/shared';
import {
  fetchRiderDetails, createRider, updateRider, fetchRiderSettlement, fetchRiderIdNumber, fetchRiderEmploymentHistory,
  importRidersCsv,
} from '@shared/api/riders.js';
import { fetchTeams } from '@shared/api/dashboards.js';
import { useAuthStore } from '@shared/stores/auth.js';

const auth = useAuthStore();
const canWrite = computed(() => auth.hasPerm('config:write'));

const importInput = ref(null);
const importing = ref(false);
const resultVisible = ref(false);
const resultTab = ref('failures');
const importResult = ref(null);
const importColumns = computed(() => [
  '骑手ID',
  ...KNIGHT_VISIBLE_COLUMNS.filter((c) => c.key !== 'knightId' && c.key !== 'refreshedAt').map((c) => c.label),
]);
const skippedHint = computed(() => {
  const cols = importResult.value?.skippedColumns || [];
  if (!cols.length) return '';
  const shown = cols.slice(0, 5).join('、');
  return `已跳过 ${cols.length} 个无法匹配的列：${shown}${cols.length > 5 ? ' 等' : ''}（仅更新能识别的列）`;
});

/** 表格固定展示列（顺序即 UI 顺序）；其余长尾字段在骑手档案中查看。 */
const VISIBLE_KEYS = ['knightId', 'staffName', 'riderAttribute', 'workStatus', 'departmentName', 'entryDate', 'preLeaveDate'];
const COLUMN_LABEL_OVERRIDES = { workStatus: '状态' };
const RIDER_ATTRIBUTES = KNIGHT_RIDER_ATTRIBUTES;
const ENTRY_SOURCES = KNIGHT_ENTRY_SOURCES;
const SETTLEMENT_METHODS = KNIGHT_SETTLEMENT_METHODS;
const ID_TYPES = KNIGHT_ID_TYPES;

const loading = ref(false);
const error = ref('');
const rows = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(50);

const workStatus = ref('');
const teamSel = ref('');
const keyword = ref('');
/** 结算单价真实值缓存：knightId -> 真实值；未命中则显示后端打码占位。 */
const revealedPrices = reactive({});
const priceLoading = reactive({});
/** 证件号完整值缓存：knightId -> 单独请求返回的号码；未命中则显示脱敏值。 */
const revealedIdNumbers = reactive({});
const idNumberLoading = reactive({});

const formVisible = ref(false);
const isEdit = ref(false);
const isRehire = ref(false);
const saving = ref(false);
const formRef = ref(null);
const drawerFormRef = ref(null);
const submitError = ref('');
const submitSuccess = ref('');
/** 打开弹窗时的表单快照，用于判断是否有未保存改动。 */
const formSnapshot = ref('');
const form = reactive({
  knightId: '', staffName: '', mobile: '', departmentId: '', departmentName: '',
  riderAttribute: '', entrySource: '', sourceDetail: '',
  settlementMethod: '', settlementOther: '', settlementPrice: '', remark: '',
  idType: '身份证', idNumber: '', entryDate: todayStr(), preLeaveDate: '',
});
/** 只校验原本就标记为必填的两项，避免改变未标必填字段的业务语义。 */
const formRules = {
  knightId: [{ required: true, whitespace: true, message: '请输入骑手ID', trigger: ['blur', 'change'] }],
  staffName: [
    { required: true, whitespace: true, message: '请输入骑手姓名', trigger: ['blur', 'change'] },
    { max: 30, message: '骑手姓名不超过 30 个字符', trigger: ['blur', 'change'] },
  ],
};
const formIntro = computed(() => ({
  title: isRehire.value ? '确认复职信息后提交，原离职记录会保留' : '填写骑手档案，带 * 为必填项',
  desc: isRehire.value ? '复职日期默认今天，可修改；提交后将生成复职事件' : '其它信息可在骑手档案中随时补充',
}));

const leaveVisible = ref(false);
const leaving = ref(false);
const leaveForm = reactive({
  knightId: '', staffName: '', departmentName: '', mobile: '',
  applyDate: todayStr(), preLeaveDate: '', leaveDate: '', dimissionMessage: '',
  deleteAccountDate: '', deleteOperator: '',
});

const transferVisible = ref(false);
const transferring = ref(false);
const transferForm = reactive({
  knightId: '', staffName: '', fromDepartmentName: '',
  toDepartmentId: '', transferDate: todayStr(), transferOperator: '', transferNote: '',
});

const detailVisible = ref(false);
const profileEditMode = ref(false);
const profileScrollRef = ref(null);
const PROFILE_GROUPS = ['basic', 'cert', 'work', 'history'];
const PROFILE_EDIT_GROUPS = ['basic', 'cert', 'work'];
const profileOpenGroups = ref([...PROFILE_GROUPS]);

/** 右侧档案面板：选中骑手 + 该骑手的生命周期事件。 */
const selected = ref(null);
const historyRows = ref([]);
const historyLoading = ref(false);
const historyFilter = ref('all');
const EVENT_LABELS = {
  entry: '入职', leave_apply: '申请离职', leave: '离职',
  rehire: '复职', transfer: '调站', correction: '补正',
};
const SOURCE_LABELS = { manual: '人工办理', upstream: '风神同步', backfill: '历史回填' };
const LIFE_EVENTS = ['entry', 'leave_apply', 'leave', 'rehire'];
const filteredHistory = computed(() => {
  if (historyFilter.value === 'all') return historyRows.value;
  if (historyFilter.value === 'life') return historyRows.value.filter((e) => LIFE_EVENTS.includes(e.eventType));
  return historyRows.value.filter((e) => e.eventType === historyFilter.value);
});

const teamsAll = ref([]);
const teamOptions = computed(() => teamsAll.value);

/** 站点名称只认「风神站点目录」取数基座下发的 options，不拿 ID 兜底。 */
function teamNameById(id) {
  if (!id) return '';
  return teamOptions.value.find((t) => String(t.id) === String(id))?.name || '';
}

function onDepartmentChange(id) {
  form.departmentName = teamNameById(id);
}

const columns = computed(() => VISIBLE_KEYS
  .map((key) => {
    const col = KNIGHT_VISIBLE_COLUMNS.find((c) => c.key === key);
    return col ? { key, label: COLUMN_LABEL_OVERRIDES[key] || col.label } : null;
  })
  .filter(Boolean));

/** 状态文案唯一事实源：筛选 tab、表格状态列、空态提示共用，消除三处口径漂移。 */
const STATUS_LABELS = { active: '在职', applied: '申请离职', leave: '离职' };
const STATUS_TAB_LABELS = { '1': STATUS_LABELS.active, applied: STATUS_LABELS.applied, '2': STATUS_LABELS.leave };
const emptyText = computed(() => {
  const label = STATUS_TAB_LABELS[workStatus.value];
  return label ? `暂无${label}骑手` : '暂无骑手';
});

function colWidth(key) {
  return ['departmentName', 'idNumber', 'refreshedAt', 'sourceDetail', 'remark', 'dimissionMessage'].includes(key) ? 180 : 120;
}

function cellText(v) {
  return v === undefined || v === null || v === '' ? '—' : String(v);
}

function riderState(row) {
  if (!row) return 'active';
  if (String(row.workStatus) === '2' && row.leaveDate) return 'leave';
  if (String(row.workStatus) !== '2' && !row.leaveDate && (row.applyDate || row.preLeaveDate)) return 'applied';
  return 'active';
}

function stateLabel(state) { return STATUS_LABELS[state] || STATUS_LABELS.active; }
function stateTagType(row) {
  return { active: 'success', applied: 'warning', leave: 'info' }[riderState(row)] || 'info';
}

const SETTLEMENT_KEYS = ['settlementMethod', 'settlementPrice'];
function displayCell(row, key) {
  const v = row[key];
  if (key === 'workStatus') return stateLabel(riderState(row));
  if (['entryDate', 'applyDate', 'leaveDate', 'preLeaveDate'].includes(key) && v instanceof Date && !Number.isNaN(v.getTime())) {
    const p = (n) => String(n).padStart(2, '0');
    return `${v.getUTCFullYear()}-${p(v.getUTCMonth() + 1)}-${p(v.getUTCDate())}`;
  }
  if (['updatedAt', 'refreshedAt'].includes(key) && typeof v === 'number') {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) {
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    }
  }
  // 结算字段仅对兼职有意义：全职留空属于「不适用」，其余空值才是「无数据（—）」。
  if ((v === undefined || v === null || v === '') && SETTLEMENT_KEYS.includes(key) && row.riderAttribute !== '兼职') return '不适用';
  return cellText(v);
}

function priceMasked(row) {
  return !!row.hasSettlementPrice && revealedPrices[row.knightId] === undefined;
}

function priceCell(row) {
  if (revealedPrices[row.knightId] !== undefined) {
    return revealedPrices[row.knightId] || '—';
  }
  return '';
}

async function revealPrice(row) {
  const kid = row.knightId;
  if (!kid || priceLoading[kid]) return;
  priceLoading[kid] = true;
  try {
    const res = await fetchRiderSettlement(kid);
    if (res && res.ok === false) {
      ElMessage.error(res.error || '查看结算单价失败');
      return;
    }
    revealedPrices[kid] = res?.settlementPrice || '';
  } catch (e) {
    ElMessage.error(e.message || '查看结算单价失败');
  } finally {
    delete priceLoading[kid];
  }
}

function idNumberRevealed(row) {
  return !!row && revealedIdNumbers[row.knightId] !== undefined;
}

function idNumberCell(row) {
  if (idNumberRevealed(row)) return revealedIdNumbers[row.knightId] || '—';
  return displayCell(row, 'idNumber');
}

async function revealIdNumber(row) {
  const kid = row?.knightId;
  if (!kid || idNumberLoading[kid]) return;
  idNumberLoading[kid] = true;
  try {
    const res = await fetchRiderIdNumber(kid);
    if (res && res.ok === false) {
      ElMessage.error(res.error || '查看证件号失败');
      return;
    }
    const value = res?.idNumber || '';
    if (!value) {
      ElMessage.warning('该骑手暂无证件号');
      return;
    }
    revealedIdNumbers[kid] = value;
    if (value.includes('*')) ElMessage.warning('上游仅提供脱敏证件号，暂无未脱敏号码');
  } catch (e) {
    ElMessage.error(e.message || '查看证件号失败');
  } finally {
    delete idNumberLoading[kid];
  }
}

function toggleIdNumber(row) {
  if (!row?.knightId) return;
  if (idNumberRevealed(row)) delete revealedIdNumbers[row.knightId];
  else revealIdNumber(row);
}

async function loadTeams() {
  try {
    const t = await fetchTeams();
    teamsAll.value = (t && t.teams) || [];
  } catch { /* 站点目录失败不阻塞明细展示 */ }
}

/** 页面只读 rider_roster：筛选、分页、权限过滤都在后端 SQL 层完成。 */
let loadSeq = 0;
async function load() {
  const seq = ++loadSeq;
  loading.value = true;
  error.value = '';
  for (const k of Object.keys(revealedPrices)) delete revealedPrices[k];
  for (const k of Object.keys(revealedIdNumbers)) delete revealedIdNumbers[k];
  // 搜索防抖、切筛选、保存后 reload 可能并发；只让最后一次请求刷结果/报错，
  // 避免旧请求的失败覆盖新一次成功加载、误弹出 error 告警。
  const applyFailure = (msg) => {
    if (seq !== loadSeq) return;
    error.value = msg || '加载失败';
    rows.value = [];
    total.value = 0;
    selected.value = null;
    historyRows.value = [];
    detailVisible.value = false;
  };
  try {
    const res = await fetchRiderDetails({
      keyword: keyword.value.trim(),
      team: teamSel.value,
      workStatus: workStatus.value,
      page: page.value,
      pageSize: pageSize.value,
    });
    if (seq !== loadSeq) return;
    if (res && res.ok === false) {
      applyFailure(res.error);
      return;
    }
    rows.value = (res && res.rows) || [];
    total.value = (res && res.total) || 0;
    syncSelection();
  } catch (e) {
    applyFailure(e.message);
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
}

function rowClass({ row }) {
  return selected.value && selected.value.knightId === row.knightId ? 'rm-row-active' : '';
}

function syncSelection() {
  const kid = selected.value?.knightId;
  if (!kid) return;
  const found = rows.value.find((r) => r.knightId === kid);
  selected.value = found || null;
  if (found) loadHistory(found.knightId);
  else {
    historyRows.value = [];
    detailVisible.value = false;
  }
}

function openDetail(row) {
  clearRevealTimer();
  selected.value = row;
  detailVisible.value = true;
  profileEditMode.value = false;
  profileOpenGroups.value = [...PROFILE_GROUPS];
  clearFormFeedback();
  historyFilter.value = 'all';
  loadHistory(row.knightId);
}

function onDocumentClick(event) {
  if (!detailVisible.value) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  // 弹窗/确认框/下拉浮层/表格行内的点击都不应关闭抽屉；编辑中有未保存改动时也不让点外部绕过确认。
  if (target.closest('.rm-profile-drawer, .el-dialog, .el-overlay, .el-popper, .el-table__row')) return;
  if (profileEditMode.value && isFormDirty()) return;
  detailVisible.value = false;
}

function onDrawerBeforeClose(done) {
  if (saving.value) { ElMessage.warning('正在保存，请稍候'); return; }
  if (profileEditMode.value && isFormDirty()) {
    ElMessageBox.confirm('填写内容尚未保存，确定放弃本次编辑吗？', '放弃编辑', {
      type: 'warning', confirmButtonText: '放弃', cancelButtonText: '继续填写',
    }).then(() => {
      clearFormFeedback();
      profileEditMode.value = false;
      done();
    }).catch(() => {});
    return;
  }
  clearFormFeedback();
  profileEditMode.value = false;
  done();
}

function onDrawerClosed() {
  clearRevealTimer();
  profileEditMode.value = false;
  clearFormFeedback();
}

function onProfileModeChange(mode) {
  if (mode === 'edit') openProfileEdit();
  else cancelProfileEdit();
}

/** 抽屉内联编辑：复用弹窗的 form / 校验规则 / 保存接口，保持业务口径一致。 */
function openProfileEdit() {
  if (!selected.value || !canWrite.value || riderState(selected.value) === 'leave') return;
  isEdit.value = true;
  isRehire.value = false;
  fillFormFromRow(selected.value);
  if (revealedPrices[selected.value.knightId] !== undefined) {
    form.settlementPrice = revealedPrices[selected.value.knightId] || '';
  }
  prepareFormDialog();
  profileOpenGroups.value = [...PROFILE_EDIT_GROUPS];
  profileEditMode.value = true;
  if (profileScrollRef.value) profileScrollRef.value.scrollTop = 0;
}

function cancelProfileEdit() {
  if (saving.value) return;
  if (submitSuccess.value || !isFormDirty()) {
    profileEditMode.value = false;
    clearFormFeedback();
    return;
  }
  ElMessageBox.confirm('填写内容尚未保存，确定放弃本次编辑吗？', '放弃编辑', {
    type: 'warning', confirmButtonText: '放弃', cancelButtonText: '继续填写',
  }).then(() => {
    profileEditMode.value = false;
    clearFormFeedback();
  }).catch(() => {});
}

async function submitDrawerForm() {
  if (saving.value || submitSuccess.value) return;
  submitError.value = '';
  if (drawerFormRef.value) {
    const valid = await new Promise((resolve) => drawerFormRef.value.validate((ok) => resolve(!!ok)));
    if (!valid) {
      submitError.value = '请先修正标红的必填项';
      ElMessage.warning(submitError.value);
      await revealProfileErrors();
      return;
    }
  }
  await onSave();
}

/** 校验失败时展开所有分组并滚到首个错误字段，避免折叠区把错误提示藏起来。 */
let revealTimer = null;
async function revealProfileErrors() {
  profileOpenGroups.value = [...PROFILE_GROUPS];
  await nextTick();
  const scrollToFirstError = () => {
    const box = profileScrollRef.value;
    if (!box || !box.isConnected) return;
    const firstError = box.querySelector('.el-form-item.is-error');
    if (!firstError) return;
    box.scrollTop = Math.max(0, firstError.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 24);
  };
  scrollToFirstError();
  // 折叠组展开有过渡动画，且错误文案延迟 ~100ms 出现，动画结束后再定位一次。
  clearTimeout(revealTimer);
  revealTimer = window.setTimeout(scrollToFirstError, 320);
}

function clearRevealTimer() {
  clearTimeout(revealTimer);
  revealTimer = null;
}

async function revealProfilePrice() {
  if (!selected.value) return;
  await revealPrice(selected.value);
  if (revealedPrices[selected.value.knightId] !== undefined) {
    form.settlementPrice = revealedPrices[selected.value.knightId] || '';
  }
}

async function loadHistory(knightId) {
  if (!knightId) { historyRows.value = []; return; }
  historyLoading.value = true;
  try {
    const res = await fetchRiderEmploymentHistory(knightId, 1, 100);
    historyRows.value = res && res.ok ? (res.rows || []) : [];
  } catch {
    historyRows.value = [];
  } finally {
    historyLoading.value = false;
  }
}

function eventLabel(t) { return EVENT_LABELS[t] || t || '—'; }
function sourceLabel(s) { return SOURCE_LABELS[s] || s || '—'; }
function eventDot(t) {
  return { entry: 'success', rehire: 'success', leave_apply: 'warning', leave: 'danger', transfer: 'warning', correction: 'info' }[t] || 'info';
}

function eventItems(e) {
  const p = e.payload || {};
  const items = [];
  if (p.toDepartmentName || p.departmentName) items.push({ label: '站点', value: p.toDepartmentName || p.departmentName });
  if (p.applyDate) items.push({ label: '离职申请日期', value: p.applyDate });
  if (p.preLeaveDate) items.push({ label: '预离职日期', value: p.preLeaveDate });
  if (e.eventType === 'leave' && p.dimissionMessage) items.push({ label: '离职原因', value: p.dimissionMessage });
  if (p.field) items.push({ label: '补正', value: `${p.oldValue || '—'} → ${p.newValue || '—'}` });
  if (!items.length) items.push({ label: '日期', value: e.effectiveFrom || '—' });
  return items;
}

function openRehire(row) {
  if (!row) return;
  profileEditMode.value = false;
  isEdit.value = false;
  isRehire.value = true;
  fillFormFromRow(row);
  form.entryDate = todayStr();
  form.preLeaveDate = '';
  prepareFormDialog();
  formVisible.value = true;
}

function reload() {
  page.value = 1;
  load();
}

let searchTimer = null;
function onKeywordInput() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => reload(), 300);
}
onUnmounted(() => {
  clearTimeout(searchTimer);
  clearRevealTimer();
  document.removeEventListener('click', onDocumentClick);
});

function onRiderAttributeChange() {
  if (form.riderAttribute !== '兼职') {
    form.settlementMethod = '';
    form.settlementOther = '';
    form.settlementPrice = '';
  }
}

function onSettlementMethodChange() {
  if (form.settlementMethod !== '其他') form.settlementOther = '';
  if (!form.settlementMethod) form.settlementPrice = '';
}

const EDIT_FIELDS = [
  'knightId', 'staffName', 'mobile', 'departmentId', 'departmentName',
  'riderAttribute', 'entrySource', 'sourceDetail', 'settlementMethod',
  'settlementPrice', 'remark', 'idType', 'idNumber', 'entryDate', 'preLeaveDate',
];

function emptyForm() {
  Object.assign(form, {
    knightId: '', staffName: '', mobile: '', departmentId: '', departmentName: '',
    riderAttribute: '', entrySource: '', sourceDetail: '',
    settlementMethod: '', settlementOther: '', settlementPrice: '', remark: '',
    idType: '身份证', idNumber: '', entryDate: todayStr(), preLeaveDate: '',
  });
}

/** 从骑手行填充表单：弹窗编辑、复职登记、抽屉内联编辑共用同一套字段归一化口径。 */
function fillFormFromRow(row) {
  emptyForm();
  for (const key of EDIT_FIELDS) form[key] = row[key] ?? '';
  if (!form.idType) form.idType = '身份证';
  if (!form.departmentName || form.departmentName === form.departmentId) {
    form.departmentName = teamNameById(form.departmentId);
  }
  form.settlementPrice = row.settlementPrice ?? '';
  if (form.settlementMethod && !SETTLEMENT_METHODS.includes(form.settlementMethod)) {
    form.settlementOther = form.settlementMethod;
    form.settlementMethod = '其他';
  } else {
    form.settlementOther = '';
  }
}

function openImport() {
  importInput.value?.click();
}

async function onImportFile(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  if (!/\.csv$/i.test(file.name)) { ElMessage.error('仅支持 CSV 文件（.csv）'); return; }
  if (file.size > 8 * 1024 * 1024) { ElMessage.error('CSV 文件不能超过 8 MB'); return; }
  importing.value = true;
  try {
    const res = await importRidersCsv(file);
    if (res && res.ok === false) { ElMessage.error(res.error || '更新失败'); return; }
    importResult.value = res;
    resultTab.value = 'failures';
    resultVisible.value = true;
    if (res?.successCount) reload();
  } catch (e) {
    ElMessage.error(e.message || '更新失败');
  } finally {
    importing.value = false;
  }
}

function downloadTemplate() {
  const lines = [importColumns.value, importColumns.value.map((h, i) => (i === 0 ? '示例骑手ID' : ''))];
  const csv = '\uFEFF' + lines
    .map((cells) => cells.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
    .join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = '骑手批量更新示例.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** 每次打开弹窗重置反馈态并留存快照，供取消/关闭时判断是否需要二次确认。 */
function prepareFormDialog() {
  submitError.value = '';
  submitSuccess.value = '';
  saving.value = false;
  formSnapshot.value = JSON.stringify(form);
}
function clearFormFeedback() { submitError.value = ''; submitSuccess.value = ''; }
function isFormDirty() { return JSON.stringify(form) !== formSnapshot.value; }

function requestCloseForm() {
  if (saving.value || submitSuccess.value) return;
  if (!isFormDirty()) { formVisible.value = false; clearFormFeedback(); return; }
  ElMessageBox.confirm('填写内容尚未保存，确定放弃本次编辑吗？', '放弃编辑', {
    type: 'warning', confirmButtonText: '放弃', cancelButtonText: '继续填写',
  }).then(() => {
    formVisible.value = false;
    clearFormFeedback();
  }).catch(() => {});
}

function onFormBeforeClose(done) {
  if (saving.value || submitSuccess.value) { ElMessage.warning('正在提交，请稍候'); return; }
  if (!isFormDirty()) { clearFormFeedback(); done(); return; }
  ElMessageBox.confirm('填写内容尚未保存，确定放弃本次编辑吗？', '放弃编辑', {
    type: 'warning', confirmButtonText: '放弃', cancelButtonText: '继续填写',
  }).then(() => { clearFormFeedback(); done(); }).catch(() => {});
}

/** 先走 Element Plus 行内校验（定位首个错误字段），再执行原有保存流程。 */
async function submitForm() {
  if (saving.value || submitSuccess.value) return;
  submitError.value = '';
  if (!formRef.value) { await onSave(); return; }
  const valid = await new Promise((resolve) => formRef.value.validate((ok) => resolve(!!ok)));
  if (!valid) { ElMessage.warning('请先修正标红的必填项'); return; }
  await onSave();
}

function openCreate() {
  profileEditMode.value = false;
  isEdit.value = false;
  isRehire.value = false;
  emptyForm();
  if (teamSel.value) {
    form.departmentId = teamSel.value;
    form.departmentName = teamNameById(teamSel.value);
  }
  prepareFormDialog();
  formVisible.value = true;
}

/** 列表「编辑」直达档案抽屉编辑态，与抽屉顶部切换共用同一套表单与保存逻辑。 */
function openEdit(row) {
  openDetail(row);
  openProfileEdit();
}

function todayStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function onSave() {
  if (saving.value || submitSuccess.value) return;
  if (!form.knightId.trim()) { submitError.value = '请输入骑手ID'; ElMessage.warning('请输入骑手ID'); return; }
  if (!form.staffName.trim()) { submitError.value = '请输入骑手姓名'; ElMessage.warning('请输入骑手姓名'); return; }
  submitError.value = '';
  saving.value = true;
  try {
    const payload = { ...form };
    if (payload.riderAttribute !== '兼职') {
      payload.settlementMethod = '';
      payload.settlementPrice = '';
    } else if (payload.settlementMethod === '其他') {
      payload.settlementMethod = payload.settlementOther || '';
    }
    // 抽屉内联编辑时，未查看真实单价就留空不代表要清空原单价。
    if (profileEditMode.value && selected.value && priceMasked(selected.value) && !payload.settlementPrice) {
      delete payload.settlementPrice;
    }
    delete payload.settlementOther;
    let res;
    if (isRehire.value) {
      res = await updateRider({
        ...payload,
        workStatus: '1',
        entryDate: payload.entryDate || todayStr(),
        applyDate: '',
        preLeaveDate: '',
        leaveDate: '',
        dimissionMessage: '',
        deleteAccountDate: '',
        deleteOperator: '',
      });
    } else {
      res = isEdit.value ? await updateRider(payload) : await createRider(payload);
    }
    if (res && res.ok === false) {
      submitError.value = res.error || '保存失败';
      ElMessage.error(submitError.value);
      return;
    }
    const successText = isRehire.value || res?.mode === 'rehire' ? '已复职' : (isEdit.value ? '已保存骑手' : '已新增骑手');
    submitSuccess.value = successText;
    formSnapshot.value = JSON.stringify(form);
    ElMessage.success(successText);
    if (isRehire.value || !isEdit.value) workStatus.value = '';
    reload();
    // 成功态停留片刻再退出编辑/关闭弹窗，避免用户感觉不到反馈；期间按钮保持锁定防重复提交。
    window.setTimeout(() => {
      if (profileEditMode.value) profileEditMode.value = false;
      else formVisible.value = false;
      clearFormFeedback();
    }, 800);
  } catch (e) {
    submitError.value = e.message || '保存失败';
    ElMessage.error(submitError.value);
  } finally {
    saving.value = false;
  }
}

function openLeave(row) {
  Object.assign(leaveForm, {
    knightId: row.knightId || '',
    staffName: row.staffName || '',
    departmentName: row.departmentName || '',
    mobile: row.mobile || '',
    applyDate: row.applyDate || todayStr(),
    preLeaveDate: row.preLeaveDate || '',
    leaveDate: '',
    dimissionMessage: row.dimissionMessage || '',
    deleteAccountDate: row.deleteAccountDate || '',
    deleteOperator: '',
  });
  leaveVisible.value = true;
}

async function onLeaveSave() {
  if (!leaveForm.mobile) { ElMessage.warning('手机号不能为空，无法执行删号操作'); return; }
  if (!/^1[3-9]\d{9}$/.test(leaveForm.mobile)) { ElMessage.warning('手机号格式不正确，无法执行删号操作'); return; }
  if (!leaveForm.deleteOperator) { ElMessage.warning('请输入删号操作人'); return; }
  // 没填实际离职日期只记录离职申请，骑手仍属于在职。
  const hasLeaveDate = !!leaveForm.leaveDate;
  const confirmText = hasLeaveDate
    ? `确认办理离职？「${leaveForm.staffName || ''}」(ID ${leaveForm.knightId || ''}) 将标记为离职。`
    : `确认记录离职申请？「${leaveForm.staffName || ''}」仍保持在职，仅登记申请与预离职日期。`;
  try {
    await ElMessageBox.confirm(confirmText, hasLeaveDate ? '离职二次确认' : '离职申请二次确认', {
      type: 'warning', confirmButtonText: '确认提交', cancelButtonText: '返回修改',
    });
  } catch { return; }

  leaving.value = true;
  try {
    const res = await updateRider({
      knightId: leaveForm.knightId,
      workStatus: hasLeaveDate ? '2' : '1',
      applyDate: leaveForm.applyDate,
      preLeaveDate: leaveForm.preLeaveDate,
      leaveDate: leaveForm.leaveDate,
      dimissionMessage: leaveForm.dimissionMessage,
      deleteAccountDate: leaveForm.deleteAccountDate,
      deleteOperator: leaveForm.deleteOperator,
    });
    if (res && res.ok === false) {
      ElMessage.error(res.error || '离职操作失败');
      return;
    }
    ElMessage.success(hasLeaveDate ? '已办理离职' : '已记录离职申请，骑手仍在职');
    leaveVisible.value = false;
    reload();
  } catch (e) {
    ElMessage.error(e.message || '离职操作失败');
  } finally {
    leaving.value = false;
  }
}

function openTransfer(row) {
  Object.assign(transferForm, {
    knightId: row.knightId || '',
    staffName: row.staffName || '',
    fromDepartmentName: row.departmentName || '',
    toDepartmentId: '',
    transferDate: todayStr(),
    transferOperator: auth.name || auth.user || '',
    transferNote: '',
  });
  transferVisible.value = true;
}

async function onTransferSave() {
  if (!transferForm.toDepartmentId) { ElMessage.warning('请选择调入站点'); return; }
  const target = teamOptions.value.find((t) => String(t.id) === transferForm.toDepartmentId);
  if (!target) { ElMessage.warning('调入站点无效，请重新选择'); return; }
  transferring.value = true;
  try {
    const res = await updateRider({
      knightId: transferForm.knightId,
      departmentId: transferForm.toDepartmentId,
      departmentName: target.name,
      transferDate: transferForm.transferDate,
      transferOperator: transferForm.transferOperator,
      transferNote: transferForm.transferNote,
    });
    if (res && res.ok === false) {
      ElMessage.error(res.error || '调站操作失败');
      return;
    }
    ElMessage.success('已调站');
    transferVisible.value = false;
    reload();
  } catch (e) {
    ElMessage.error(e.message || '调站操作失败');
  } finally {
    transferring.value = false;
  }
}

onMounted(() => {
  loadTeams();
  load();
  document.addEventListener('click', onDocumentClick);
});
</script>

<style scoped>
.rm { padding: var(--sp-20); height: 100%; display: flex; flex-direction: column; gap: var(--sp-12); }
.rm-bar { display: flex; align-items: center; gap: var(--sp-12); flex-wrap: wrap; }
.v-title { margin: 0; font-size: var(--el-font-size-extra-large); }
.rm-sel { width: 150px; }
.rm-search { width: 230px; }
.rm-actions { margin-left: auto; display: flex; align-items: center; gap: var(--sp-12); }
.rm-add { margin-left: 0; }

.rm-list { display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; }
.rm-filter-row { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); padding-bottom: var(--sp-8); }
.rm-filter-left { display: flex; align-items: center; gap: var(--sp-12); flex-wrap: wrap; }
.rm-hint { margin-bottom: var(--sp-12); }
.rm-table-card { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.rm-table {
  --el-table-header-bg-color: var(--el-fill-color-lighter);
  --el-table-header-text-color: var(--el-text-color-regular);
  border-radius: var(--el-border-radius-base);
}
.rm-table :deep(.rm-row-active) { --el-table-tr-bg-color: var(--el-color-primary-light-9); }
.rm-state { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.rm-state-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
.rm-state--active { color: var(--el-text-color-regular); }
.rm-state--active .rm-state-dot { background: var(--el-color-success); }
.rm-state--applied { color: var(--el-color-warning); }
.rm-state--applied .rm-state-dot { background: var(--el-color-warning); }
.rm-state--leave { color: var(--el-text-color-placeholder); }
.rm-state--leave .rm-state-dot { background: var(--el-text-color-placeholder); }
.rm-pager { display: flex; justify-content: flex-end; padding-top: var(--sp-12); }

.form-tip { color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); line-height: 1.4; padding-top: var(--sp-4); }
.form-gap { margin-top: var(--sp-8); }
.rm-form-grouped :deep(.rm-group-title) { margin: 4px 0 12px; }
.rm-form-grouped :deep(.rm-group-title .el-divider__text) { color: var(--el-text-color-primary); font-weight: 600; }
.rm-group-empty { padding: 0 0 12px; }
.rm-form-intro { margin-bottom: var(--sp-12); }
.rm-form-intro-title { font-size: 13px; font-weight: 600; color: var(--el-text-color-primary); }
.rm-form-intro-desc { margin-top: 2px; font-size: var(--el-font-size-small); color: var(--el-text-color-secondary); }
.rm-form-alert { margin-bottom: var(--sp-12); }
.rm-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--sp-16); }
.rm-form-grid .rm-span-2 { grid-column: 1 / -1; }
</style>

<!-- 抽屉内容默认 teleport 到 body，scoped 样式无法命中，这里用全局样式。 -->
<style>
/* 弹窗/抽屉内容默认 teleport 到 body，容器级样式走全局作用域。 */
.rm-form-dialog {
  width: min(720px, calc(100vw - 32px)) !important;
  position: absolute !important;
  left: calc((100vw - min(720px, 100vw - 32px)) / 2) !important;
  top: 5vh !important; margin: 0 !important; transform: none !important;
}
.rm-form-dialog .el-dialog__header { padding: var(--sp-16) var(--sp-20) var(--sp-12); border-bottom: 1px solid var(--el-border-color-lighter); }
.rm-form-dialog .el-dialog__title { font-weight: 700; }
.rm-form-dialog .el-dialog__body { padding: var(--sp-16) var(--sp-20); max-height: min(66vh, 620px); overflow-y: auto; }
.rm-form-dialog .el-dialog__footer { padding: var(--sp-12) var(--sp-20); border-top: 1px solid var(--el-border-color-lighter); }
.rm-form-dialog .rm-form-footer { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); flex-wrap: wrap; }
.rm-form-dialog .rm-form-status { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--el-text-color-secondary); }
.rm-form-dialog .rm-form-status.is-error { color: var(--el-color-danger); }
.rm-form-dialog .rm-form-status.is-success { color: var(--el-color-success); }
.rm-form-dialog .rm-form-actions { display: flex; gap: var(--sp-8); margin-left: auto; }
@media (max-width: 640px) {
  .rm-form-dialog { width: calc(100vw - 24px) !important; left: 12px !important; }
  .rm-form-dialog .el-dialog__header { padding: 14px 14px 10px; }
  .rm-form-dialog .el-dialog__body { padding: 14px; max-height: 68vh; }
  .rm-form-dialog .el-dialog__footer { padding: 12px 14px; }
  .rm-form-dialog .el-form-item { display: block; }
  .rm-form-dialog .el-form-item__label { display: block; float: none; width: auto !important; text-align: left; padding: 0 0 4px; line-height: 1.4; }
  .rm-form-dialog .el-form-item__content { margin-left: 0 !important; }
  .rm-form-dialog .rm-form-grid { grid-template-columns: 1fr; }
  .rm-form-dialog .rm-span-2 { grid-column: auto; }
  .rm-form-dialog .rm-form-footer { flex-direction: column; align-items: stretch; }
  .rm-form-dialog .rm-form-actions { margin-left: 0; justify-content: flex-end; }
}

/* 骑手档案抽屉：固定身份区 + 固定错误/编辑提示 + 单一滚动区 + 固定底部操作栏 */
.rm-profile-drawer .el-drawer__header { margin-bottom: 0; padding: var(--sp-16) var(--sp-20); border-bottom: 1px solid var(--el-border-color-lighter); }
.rm-profile-drawer .el-drawer__title { font-weight: 700; }
.rm-profile-drawer .el-drawer__body { display: flex; flex: 1; min-height: 0; padding: 0; overflow: hidden; }
.rm-profile-drawer .el-drawer__footer { padding: var(--sp-12) var(--sp-20); border-top: 1px solid var(--el-border-color-lighter); }
.rp-shell { display: flex; flex-direction: column; flex: 1; width: 100%; min-width: 0; min-height: 0; }

.rp-hero {
  flex: none; display: flex; align-items: center; gap: var(--sp-12);
  padding: var(--sp-16) var(--sp-20);
  background: var(--el-fill-color-lighter);
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.rp-avatar {
  width: 44px; height: 44px; flex: none; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: var(--el-color-primary-light-8); color: var(--el-color-primary);
  font-size: 18px; font-weight: 600;
}
.rp-hero-main { flex: 1; min-width: 0; }
.rp-hero-title { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; }
.rp-hero-name { font-size: 17px; font-weight: 700; color: var(--el-text-color-primary); }
.rp-hero-meta { display: flex; align-items: center; gap: var(--sp-6); margin-top: var(--sp-4); font-size: 12px; color: var(--el-text-color-secondary); min-width: 0; }
.rp-hero-meta span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.rp-banner { flex: none; padding: 0 var(--sp-20); }
.rp-error { margin-top: var(--sp-12); }
.rp-edit-tip {
  display: flex; align-items: center; gap: var(--sp-6);
  margin-top: var(--sp-12); padding: var(--sp-8) var(--sp-12);
  border-radius: var(--el-border-radius-base);
  background: var(--el-color-primary-light-9); color: var(--el-color-primary);
  font-size: 12px; line-height: 1.5;
}
.rp-scroll { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: var(--sp-12) var(--sp-20) var(--sp-20); }

.rp-collapse .el-collapse-item {
  margin-bottom: var(--sp-12);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-base);
  overflow: hidden;
}
.rp-collapse .el-collapse-item:last-child { margin-bottom: 0; }
.rp-collapse .el-collapse-item__header {
  height: 42px; line-height: 42px; padding: 0 var(--sp-12) 0 var(--sp-16);
  background: var(--el-fill-color-lighter); border-bottom: none;
}
.rp-collapse .el-collapse-item__wrap { border-bottom: none; }
.rp-collapse .el-collapse-item__content { padding: 0; }
.rp-group-label { flex: 1; min-width: 0; display: flex; align-items: center; gap: var(--sp-8); font-size: 13px; font-weight: 600; color: var(--el-text-color-primary); }
.rp-group-label .el-icon { color: var(--el-color-primary); font-size: 15px; }
.rp-group-label i { margin-left: auto; padding-right: var(--sp-8); font-style: normal; font-size: 11px; font-weight: 400; color: var(--el-text-color-secondary); }

.rp-kv-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.rp-kv {
  display: flex; align-items: flex-start; gap: var(--sp-8); min-width: 0;
  padding: var(--sp-10) var(--sp-12);
  border-bottom: 1px solid var(--el-border-color-lighter);
  border-right: 1px solid var(--el-border-color-lighter);
  font-size: 13px; line-height: 1.6;
}
.rp-kv:nth-child(2n), .rp-kv--full { border-right: none; }
.rp-kv--full { grid-column: 1 / -1; }
.rp-kv-k { flex: none; width: 96px; color: var(--el-text-color-secondary); }
.rp-kv-v { flex: 1; min-width: 0; color: var(--el-text-color-primary); word-break: break-word; white-space: pre-wrap; }
.rp-kv-v--inline { display: inline-flex; align-items: center; gap: var(--sp-4); flex-wrap: wrap; }
.rp-id-eye { padding: 0 2px; height: auto; }

.rp-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--sp-16); padding: var(--sp-16) var(--sp-16) var(--sp-4); }
.rp-form-grid .rp-form-full { grid-column: 1 / -1; }
.rp-form-grid .el-form-item { margin-bottom: var(--sp-14); }
.rp-form-grid .el-form-item__label { padding-bottom: var(--sp-4); font-size: 12px; color: var(--el-text-color-secondary); }
.rp-form-note {
  display: flex; align-items: center; gap: var(--sp-6); flex-wrap: wrap;
  margin-bottom: var(--sp-14); padding: var(--sp-8) var(--sp-12);
  border-radius: var(--el-border-radius-base);
  background: var(--el-fill-color-light);
  font-size: 12px; color: var(--el-text-color-secondary);
}
.rp-price-unlock { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; }
.rp-price-unlock .form-tip { padding-top: 0; }

.rp-history-head {
  display: flex; align-items: center; justify-content: space-between; gap: var(--sp-8);
  flex-wrap: wrap; padding: var(--sp-12) var(--sp-16) 0;
  font-size: 12px; font-weight: 600; color: var(--el-text-color-regular);
}
.rp-collapse .rm-timeline { padding: var(--sp-12) var(--sp-16) 0; }
.rm-event-title { font-size: 13px; font-weight: 600; }
.rm-event-source { margin-left: 6px; font-size: 11px; font-weight: 400; color: var(--el-text-color-secondary); }
.rm-event-line { display: flex; gap: 8px; font-size: 12px; line-height: 1.8; color: var(--el-text-color-secondary); }
.rm-event-line b { color: var(--el-text-color-primary); font-weight: 500; }
.rm-event-meta { margin-top: 2px; font-size: 11px; color: var(--el-text-color-placeholder); }

.rp-footer { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); flex-wrap: wrap; }
.rp-footer-status { display: inline-flex; align-items: center; gap: var(--sp-6); font-size: 12px; color: var(--el-text-color-secondary); min-width: 0; }
.rp-footer-status.is-error { color: var(--el-color-danger); }
.rp-footer-status.is-success { color: var(--el-color-success); }
.rp-footer-actions { display: flex; align-items: center; gap: var(--sp-8); margin-left: auto; flex-wrap: wrap; }
.rm-row-ops { display: flex; align-items: center; gap: var(--sp-8); width: 100%; }
.rm-more-btn { margin-left: auto; }

@media (max-width: 640px) {
  .rm-profile-drawer .el-drawer__header,
  .rm-profile-drawer .el-drawer__footer,
  .rp-hero, .rp-banner, .rp-scroll { padding-left: 14px; padding-right: 14px; }
  .rp-hero { flex-wrap: wrap; }
  .rp-hero-main { min-width: 160px; }
  .rp-kv-grid, .rp-form-grid { grid-template-columns: 1fr; }
  .rp-kv:nth-child(2n) { border-right: none; }
  .rp-kv--full, .rp-form-grid .rp-form-full { grid-column: auto; }
  .rp-history-head { flex-direction: column; align-items: flex-start; }
  .rp-footer { flex-direction: column; align-items: stretch; }
  .rp-footer-actions { margin-left: 0; justify-content: flex-end; }
}

/* 批量更新结果弹窗 teleport 到 body，样式走全局作用域 */
.rider-import-result .imp-stats { display: flex; gap: var(--sp-12); margin-bottom: var(--sp-12); }
.rider-import-result .imp-stat {
  flex: 1; padding: var(--sp-12); border-radius: var(--el-border-radius-base);
  background: var(--el-fill-color-light); text-align: center;
}
.rider-import-result .imp-stat span { display: block; font-size: 12px; color: var(--el-text-color-secondary); }
.rider-import-result .imp-stat b { display: block; margin-top: 4px; font-size: 22px; }
.rider-import-result .imp-ok b { color: var(--el-color-success); }
.rider-import-result .imp-fail b { color: var(--el-color-danger); }
.rider-import-result .imp-note { font-size: 12px; color: var(--el-text-color-secondary); margin-bottom: var(--sp-12); }
.rider-import-result .imp-tabs { margin-top: var(--sp-8); }
.rider-import-result .imp-hint {
  margin-top: var(--sp-12); font-size: 12px; line-height: 1.6;
  color: var(--el-text-color-secondary); word-break: break-all;
}
</style>
