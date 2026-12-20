<template>
  <div class="bs">
    <div class="bs-head">
      <h1 class="v-title">{{ meta.title }}</h1>
    </div>

    <!-- 定时任务：原版对应「扩展 → 日程提醒」，此处展示工作台现有调度 -->
    <template v-if="section === 'schedules'">
      <el-card shadow="never">
        <div class="bs-h">
          <h3>定时任务（工作台调度）</h3>
          <el-button size="small" :loading="loading" @click="loadSection">刷新</el-button>
        </div>
        <el-table :data="cronItems" stripe border size="small" empty-text="暂无定时任务">
          <el-table-column prop="name" label="名称" min-width="180" />
          <el-table-column prop="cron" label="Cron" min-width="140" />
          <el-table-column label="状态" width="100">
            <template #default="{ row }"><el-tag size="small" :type="row.paused ? 'info' : 'success'">{{ row.paused ? '已暂停' : '启用' }}</el-tag></template>
          </el-table-column>
          <el-table-column prop="pipeline" label="流水线" min-width="160" />
        </el-table>
      </el-card>
    </template>

    <!-- 机器人：左侧机器人列表（对齐 LangBot 侧栏实体列表），右侧为该 bot 的配置详情 -->
    <template v-else-if="section === 'accounts'">
      <div class="bot-layout">
        <aside class="bot-list">
          <div class="bot-list-head">
            <span>机器人</span>
            <span class="bot-count">{{ botList.length }}</span>
            <el-button size="small" text :loading="botsLoading" @click="loadBots" title="刷新列表">
              <el-icon><Refresh /></el-icon>
            </el-button>
            <el-button size="small" type="primary" plain @click="openCreate" title="新建机器人">
              <el-icon><Plus /></el-icon>
            </el-button>
          </div>
          <div v-if="!botsLoading && !botList.length" class="bot-list-empty">暂无机器人</div>
          <button
            v-for="b in botList" :key="b.id" type="button"
            class="bot-item" :class="{ active: b.id === selectedBotId }"
            @click="selectBot(b.id)"
          >
            <span class="bot-item-top">
              <span class="bot-item-name">{{ b.name || b.id }}</span>
              <i class="bot-item-dot" :class="{ on: b.connected }" :title="b.connected ? '已连接' : '未连接'" />
            </span>
            <span class="bot-item-meta">{{ adapterLabel(b.adapter) }} · {{ b.enable ? '已启用' : '已停用' }}</span>
          </button>
        </aside>
        <div class="bot-detail">
          <section v-if="createMode" class="bs-create-panel">
            <header class="bs-create-header">创建机器人</header>
            <aside class="bs-create-side">
              <h3>基础信息</h3>
              <p class="muted">设置机器人名称和描述</p>
              <el-form label-position="top" size="small">
                <el-form-item label="机器人名称 *">
                  <el-input v-model="createForm.name" maxlength="128" placeholder="请输入" />
                  <div v-if="createErrors.name" class="bs-create-error">{{ createErrors.name }}</div>
                </el-form-item>
                <el-form-item label="机器人描述">
                  <el-input v-model="createForm.description" type="textarea" :rows="3" maxlength="500" placeholder="请输入" />
                </el-form-item>
              </el-form>

              <!-- 平台凭据：按渠道清单的动态表单渲染（对齐 LangBot 建机器人即填凭据） -->
              <template v-if="createManifest">
                <h3>平台凭据</h3>
                <p class="muted">{{ createManifest.description || '填写该平台的身份凭据' }}</p>

                <div v-if="createLoginInfo" class="bs-create-qr">
                  <el-button size="small" type="primary" @click="createQrSupported ? (qrOpen = true) : openCreateDoc()">
                    {{ createQrSupported ? '开始扫码' : '查看创建文档' }}
                  </el-button>
                  <span class="muted">{{ createLoginInfo.label }}</span>
                </div>
                <div v-if="createLoginInfo && createLoginInfo.description" class="bs-create-qr-note">
                  {{ createLoginInfo.description }}
                </div>

                <el-form label-position="top" size="small">
                  <el-form-item v-if="createClientIdField" :label="createClientIdField.label + (createClientIdField.required ? ' *' : '')">
                    <el-input v-model="createForm.clientId" :placeholder="createClientIdField.placeholder || createClientIdField.label" />
                  </el-form-item>
                  <el-form-item v-if="createSecretField" :label="createSecretField.label + (createSecretField.required ? ' *' : '')">
                    <el-input
                      v-model="createForm.secret" type="password" show-password
                      :placeholder="createSecretField.placeholder || createSecretField.label" />
                  </el-form-item>
                </el-form>

                <DynamicCredentialField
                  v-for="f in createVisibleFields"
                  :key="f.key"
                  :field="f"
                  :model-value="createForm.extra[f.key]"
                  @update:model-value="createForm.extra[f.key] = $event"
                />
              </template>
            </aside>
            <section class="bs-create-main">
              <div class="bs-create-main-head">
                <div>
                  <h3>选择平台适配器</h3>
                  <p class="muted">选择机器人使用的平台适配器，接入方式和平台参数将在创建后配置。</p>
                </div>
                <el-input v-model="adapterSearch" clearable placeholder="搜索适配器" class="bs-create-search">
                  <template #prefix><el-icon><Search /></el-icon></template>
                </el-input>
              </div>
              <div v-if="createErrors.adapter" class="bs-create-error bs-create-error-adapter">{{ createErrors.adapter }}</div>
              <div class="bs-create-groups">
                <div v-for="g in adapterGroups" :key="g.label" class="bs-adapter-group">
                  <div class="bs-adapter-group-head">
                    <h4>{{ g.label }}</h4><span>{{ g.items.length }}</span>
                  </div>
                  <div class="bs-adapter-grid">
                    <button
                      v-for="c in g.items" :key="c.type" type="button"
                      class="bs-adapter-card" :class="{ active: createForm.adapter === c.type }"
                      :aria-pressed="createForm.adapter === c.type"
                      @click="selectAdapter(c.type)"
                    >
                      <img :src="adapterIcon(c)" :alt="c.label" class="bs-adapter-icon" />
                      <span class="bs-adapter-text">
                        <span class="bs-adapter-name">{{ c.label }}</span>
                        <span v-if="c.legacy" class="bs-adapter-badge is-legacy">过时</span>
                        <span v-if="c.communityMaintained" class="bs-adapter-badge">社区维护</span>
                        <span v-if="!c.supported" class="bs-adapter-badge is-unsupported">未实现</span>
                        <span class="bs-adapter-desc">{{ c.description }}</span>
                      </span>
                      <el-icon class="bs-adapter-arrow"><Check v-if="createForm.adapter === c.type" /><ArrowRight v-else /></el-icon>
                    </button>
                  </div>
                </div>
                <el-empty v-if="!adapterGroups.length" description="未找到匹配的适配器" :image-size="60" />
              </div>
            </section>
            <footer class="bs-create-footer">
              <el-button @click="cancelCreate">取消</el-button>
              <el-button type="primary" :loading="creatingBot" @click="submitCreate">提交</el-button>
            </footer>

            <!-- 新建面板的扫码登录（对齐 LangBot：建机器人时即可扫码授权） -->
            <QrCodeLoginDialog
              v-model:open="qrOpen"
              :platform="createLoginInfo?.loginPlatform || 'weixin'"
              @success="onCreateQrSuccess"
            />
          </section>
          <BotDetailView
            v-else-if="selectedBot"
            :bot="selectedBot"
            :commands="botCommands"
            :channels="botChannels"
            @changed="loadBots"
            @deleted="onBotDeleted"
          />
          <el-empty v-else description="请选择一个机器人" :image-size="80" />
        </div>
      </div>
    </template>

    <!-- 处理器 = 业务 Runner（规则处理器 / 模型回落），对齐原版处理器菜单 -->
    <template v-else-if="section === 'runners'">
      <el-card shadow="never">
        <div class="bs-h"><h3>已注册处理器</h3><el-button size="small" :loading="loading" @click="loadSection">刷新</el-button></div>
        <el-table :data="runners" stripe border size="small">
          <el-table-column prop="displayName" label="名称" min-width="180" />
          <el-table-column prop="botId" label="标识" min-width="180" />
          <el-table-column label="类型" width="160">
            <template #default="{ row }"><el-tag size="small" :type="row.runnerType === 'llm' ? 'primary' : 'success'" effect="plain">{{ row.runnerType === 'llm' ? '模型回落' : '内置规则' }}</el-tag></template>
          </el-table-column>
          <el-table-column label="状态" width="100">
            <template #default="{ row }"><el-tag size="small" :type="row.enabled ? 'success' : 'info'">{{ row.enabled ? '启用' : '停用' }}</el-tag></template>
          </el-table-column>
          <el-table-column prop="note" label="说明" min-width="240" />
        </el-table>
        <p class="muted bs-tip">规则处理器处理骑手运力查询；模型回落承接规则未命中的消息。Runner 编排（运营日报/客服问答等）需要跨进程插件运行时，属后续批次。</p>
      </el-card>
      <!-- 独立流水线（对齐 LangBot LegacyPipeline：列表 / 多实体 / 详情编辑；机器人通过事件路由绑定） -->
      <el-card shadow="never">
        <div class="bs-h">
          <h3>流水线</h3>
          <div class="bs-pipeline-actions">
            <el-button size="small" type="primary" :loading="pipelineLoading" @click="createPipelineEntry">新建流水线</el-button>
            <el-button size="small" :loading="pipelineLoading" @click="loadPipelines">刷新</el-button>
          </div>
        </div>
        <div class="bs-pipeline-body">
          <div class="bs-pipeline-list">
            <div v-for="p in pipelines" :key="p.id" class="bs-pipeline-item"
              :class="{ active: selectedPipelineId === p.id }" @click="selectPipeline(p.id)">
              <span class="bs-pipeline-emoji">{{ p.emoji }}</span>
              <span class="bs-pipeline-name">{{ p.name }}</span>
              <el-tag v-if="p.is_default" size="small" effect="plain">默认</el-tag>
            </div>
            <el-empty v-if="!pipelines.length" description="暂无流水线" :image-size="60" />
          </div>
          <div class="bs-pipeline-detail">
            <template v-if="selectedPipeline">
              <div class="bs-h">
                <div class="bs-pipeline-title">
                  <el-input v-model="pipelineDraft.name" size="small" placeholder="流水线名称" style="width: 220px" />
                  <el-input v-model="pipelineDraft.emoji" size="small" style="width: 64px" />
                </div>
                <div class="bs-pipeline-actions">
                  <el-button size="small" type="primary" :loading="pipelineSaving" @click="savePipelineEntry">保存</el-button>
                  <el-button size="small" :loading="pipelineSaving" @click="copyPipelineEntry">复制</el-button>
                  <el-button size="small" type="danger" plain :loading="pipelineSaving" @click="deletePipelineEntry">删除</el-button>
                </div>
              </div>
              <el-tabs v-model="pipelineRunTab" @tab-change="onPipelineTabChange">
                <el-tab-pane label="配置" name="config">
                  <el-input v-model="pipelineDraft.description" size="small" placeholder="描述" style="margin-bottom: 10px" />
                  <BotPipelineConfigPanel v-model="pipelineDraft.config" :bot-id="selectedPipeline.id" />
                </el-tab-pane>
                <el-tab-pane label="运行日志" name="runs">
                  <div class="bs-pipeline-runs" v-loading="pipelineRunsLoading">
                    <div class="bs-h" style="margin-bottom: 8px">
                      <span class="muted">按消息聚合：命中 / 投递 / 失败与耗时（对齐 LangBot 流水线监控）。</span>
                      <el-button size="small" :loading="pipelineRunsLoading" @click="loadPipelineRuns">刷新</el-button>
                    </div>
                    <div v-if="pipelineRuns?.overview" class="bs-run-overview">
                      <span>消息 <b>{{ pipelineRuns.overview.total }}</b></span>
                      <span>成功率 <b>{{ pipelineRuns.overview.successRate }}%</b></span>
                      <span>失败 <b>{{ pipelineRuns.overview.failed }}</b></span>
                      <span>平均耗时 <b>{{ pipelineRuns.overview.avgDurationMs }}ms</b></span>
                    </div>
                    <el-table :data="pipelineRuns?.runs || []" stripe border size="small" empty-text="暂无运行日志">
                      <el-table-column label="时间" width="150">
                        <template #default="{ row }">{{ fmtRunTime(row.timestamp) }}</template>
                      </el-table-column>
                      <el-table-column prop="text" label="消息" min-width="120" show-overflow-tooltip />
                      <el-table-column prop="hit" label="命中" width="64" />
                      <el-table-column prop="delivered" label="投递" width="64" />
                      <el-table-column prop="failure" label="失败" width="64" />
                      <el-table-column prop="durationMs" label="耗时(ms)" width="90" />
                      <el-table-column label="状态" width="80">
                        <template #default="{ row }">
                          <el-tag :type="row.status === 'failed' ? 'danger' : 'success'" size="small">
                            {{ row.status === 'failed' ? '失败' : '成功' }}
                          </el-tag>
                        </template>
                      </el-table-column>
                      <el-table-column prop="reason" label="原因" min-width="140" show-overflow-tooltip />
                    </el-table>
                    <p class="muted bs-tip">
                      命中/投递/失败来自路由记录，耗时来自处理器调用；未绑定该流水线的消息不会计入。
                    </p>
                  </div>
                </el-tab-pane>
              </el-tabs>
            </template>
            <el-empty v-else description="从左侧选择一条流水线" :image-size="60" />
          </div>
        </div>
      </el-card>
      <el-card shadow="never">
        <h3>处理器自检</h3>
        <el-table :data="diagnostics.checks" stripe border size="small" empty-text="暂无自检数据">
          <el-table-column prop="displayName" label="名称" min-width="180" />
          <el-table-column label="结果" width="100">
            <template #default="{ row }"><el-tag size="small" :type="row.ok ? 'success' : 'danger'">{{ row.ok ? '正常' : '异常' }}</el-tag></template>
          </el-table-column>
          <el-table-column prop="detail" label="说明" min-width="320" />
        </el-table>
      </el-card>
    </template>

    <!-- 知识库：原版独立一级菜单 -->
    <template v-else-if="section === 'knowledge'">
      <el-card shadow="never">
        <div class="bs-h">
          <h3>知识库</h3>
          <el-button size="small" type="primary" @click="addItem('knowledge')">新增知识库</el-button>
        </div>
        <el-table :data="catalog.knowledge" stripe border size="small" empty-text="暂无知识库">
          <el-table-column prop="name" label="名称" min-width="180" />
          <el-table-column prop="engine" label="引擎" width="140" />
          <el-table-column :formatter="docCount" label="文档数" width="100" />
          <el-table-column label="操作" width="90">
            <template #default="{ row }"><el-button link type="danger" size="small" @click="removeItem('knowledge', row)">删除</el-button></template>
          </el-table-column>
        </el-table>
      </el-card>
      <el-card shadow="never">
        <h3>文档登记</h3>
        <div class="bs-doc">
          <el-select v-model="docForm.base" placeholder="选择知识库" style="width: 180px">
            <el-option v-for="k in catalog.knowledge" :key="k.name" :label="k.name" :value="k.name" />
          </el-select>
          <el-input v-model="docForm.title" placeholder="文档标题" style="width: 220px" />
          <el-input v-model="docForm.content" placeholder="文档正文（纯文本，本地全文检索）" />
          <el-button type="primary" :loading="savingDoc" @click="addDocument">添加文档</el-button>
        </div>
        <el-table :data="documents" stripe border size="small" empty-text="暂无文档">
          <el-table-column prop="base" label="知识库" width="160" />
          <el-table-column prop="title" label="文档" min-width="180" />
          <el-table-column label="操作" width="90">
            <template #default="{ row }"><el-button link type="danger" size="small" @click="removeDocument(row)">删除</el-button></template>
          </el-table-column>
        </el-table>
      </el-card>
      <el-card shadow="never">
        <h3>检索测试</h3>
        <div class="bs-search">
          <el-input v-model="query" placeholder="输入关键词检索已登记文档" @keyup.enter="doSearch" />
          <el-button type="primary" :loading="searching" @click="doSearch">检索</el-button>
        </div>
        <el-table :data="hits" stripe border size="small" empty-text="无命中（可先在上方登记文档）">
          <el-table-column prop="base" label="知识库" width="160" />
          <el-table-column prop="title" label="文档" min-width="180" />
          <el-table-column prop="snippet" label="命中片段" min-width="300" />
        </el-table>
        <p class="muted bs-tip">当前为配置层 + 本地全文检索；向量库与重排序属后续批次。</p>
      </el-card>
    </template>

    <!-- 扩展 = 插件/能力 + 模型配置（原版把模型配置放在这里） -->
    <template v-else>
      <el-card shadow="never">
        <h3>已安装能力</h3>
        <el-table :data="builtins" stripe border size="small">
          <el-table-column prop="name" label="名称" min-width="180" />
          <el-table-column prop="kind" label="类型" width="140" />
          <el-table-column prop="note" label="说明" min-width="300" />
          <el-table-column label="状态" width="100">
            <template #default="{ row }"><el-tag size="small" :type="row.ready ? 'success' : 'info'">{{ row.ready ? '已启用' : '待接入' }}</el-tag></template>
          </el-table-column>
        </el-table>
      </el-card>

      <el-card shadow="never">
        <div class="bs-h">
          <h3>扩展注册（插件 / MCP / Skill）</h3>
          <el-button size="small" type="primary" @click="addItem('extensions')">登记扩展</el-button>
        </div>
        <el-table :data="catalog.extensions" stripe border size="small" empty-text="暂无登记扩展">
          <el-table-column prop="name" label="名称" min-width="160" />
          <el-table-column prop="kind" label="类型" width="130" />
          <el-table-column prop="endpoint" label="端点 / 标识" min-width="220" />
          <el-table-column label="操作" width="90">
            <template #default="{ row }"><el-button link type="danger" size="small" @click="removeItem('extensions', row)">删除</el-button></template>
          </el-table-column>
        </el-table>
        <p class="muted bs-tip">登记只做清单管理，不加载外部代码；独立插件进程与 Box 沙箱不在本批次。</p>
      </el-card>

      <el-card shadow="never">
        <div class="bs-h">
          <h3>模型配置 · 供应商（Provider）</h3>
          <el-button size="small" type="primary" @click="openProvider()">新增供应商</el-button>
        </div>
        <el-table :data="catalog.providers" stripe border size="small" empty-text="暂无供应商配置">
          <el-table-column prop="name" label="名称" min-width="140" />
          <el-table-column prop="baseUrl" label="Base URL" min-width="220" />
          <el-table-column prop="requester" label="协议" width="200" />
          <el-table-column label="API Key" width="100">
            <template #default="{ row }"><el-tag size="small" :type="row.hasApiKey ? 'success' : 'info'">{{ row.hasApiKey ? '已配置' : '未配置' }}</el-tag></template>
          </el-table-column>
          <el-table-column label="操作" width="130">
            <template #default="{ row }">
              <el-button link type="primary" size="small" @click="openProvider(row)">编辑</el-button>
              <el-button link type="danger" size="small" @click="removeItem('providers', row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <p class="muted bs-tip">密钥只落在 bot_config.json，接口仅回 ****** 占位；支持 OpenAI 兼容、Anthropic、Gemini。</p>
      </el-card>

      <el-card shadow="never">
        <div class="bs-h">
          <h3>模型配置 · 模型（Model）</h3>
          <el-button size="small" type="primary" @click="openModel()">新增模型</el-button>
        </div>
        <el-table :data="catalog.models" stripe border size="small" empty-text="暂无模型配置">
          <el-table-column prop="name" label="配置名" min-width="140" />
          <el-table-column prop="modelId" label="模型标识" min-width="180" />
          <el-table-column prop="provider" label="供应商" min-width="140" />
          <el-table-column label="可调用" width="100">
            <template #default="{ row }"><el-tag size="small" :type="row.ready ? 'success' : 'warning'">{{ row.ready ? '是' : '否' }}</el-tag></template>
          </el-table-column>
          <el-table-column label="操作" width="130">
            <template #default="{ row }">
              <el-button link type="primary" size="small" @click="openModel(row)">编辑</el-button>
              <el-button link type="danger" size="small" @click="removeItem('models', row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-card>

      <el-card shadow="never">
        <div class="bs-h">
          <h3>模型回落与会话上下文</h3>
          <el-button size="small" type="primary" :loading="savingLlm" @click="saveLlm">保存设置</el-button>
        </div>
        <el-form label-width="160px" class="bs-form">
          <el-form-item label="启用模型回落">
            <el-switch v-model="llm.enabled" />
            <span class="muted bs-inline">规则处理器无回复时携带上下文调用模型</span>
          </el-form-item>
          <el-form-item label="默认模型">
            <el-select v-model="llm.defaultModel" clearable placeholder="选择模型" style="width: 260px">
              <el-option v-for="mo in catalog.models" :key="mo.name" :label="mo.name" :value="mo.name" />
            </el-select>
          </el-form-item>
          <el-form-item label="上下文轮数"><el-input-number v-model="llm.maxHistory" :min="0" :max="20" /></el-form-item>
          <el-form-item label="上下文有效期(分)"><el-input-number v-model="llm.historyTtlMin" :min="1" :max="1440" /></el-form-item>
          <el-form-item label="超时(ms)"><el-input-number v-model="llm.timeoutMs" :min="1000" :max="60000" :step="1000" /></el-form-item>
          <el-form-item label="系统提示词"><el-input v-model="llm.systemPrompt" type="textarea" :rows="2" /></el-form-item>
          <el-form-item label="回落条件">
            <el-checkbox v-model="llm.fallbackOnHint">用法提示</el-checkbox>
            <el-checkbox v-model="llm.fallbackOnError">错误态回复</el-checkbox>
          </el-form-item>
          <el-form-item label="知识库增强">
            <el-switch v-model="llm.ragEnabled" />
            <span class="muted bs-inline">回落前检索知识库并注入上下文</span>
          </el-form-item>
          <el-form-item label="最多注入条数"><el-input-number v-model="llm.ragTopK" :min="0" :max="10" /></el-form-item>
        </el-form>
      </el-card>

      <el-card shadow="never">
        <h3>连通性测试（真实调用）</h3>
        <div class="bs-doc">
          <el-select v-model="testModelName" placeholder="选择模型" style="width: 200px">
            <el-option v-for="mo in catalog.models" :key="mo.name" :label="mo.name" :value="mo.name" />
          </el-select>
          <el-input v-model="testPrompt" placeholder="测试提示词" />
          <el-button type="primary" :loading="testing" @click="doTest">发起调用</el-button>
        </div>
        <el-alert v-if="testResult" :type="testResult.ok ? 'success' : 'error'" :closable="false" show-icon>
          <template #title>{{ testResult.ok ? `成功 · ${testResult.model} · ${testResult.ms}ms` : `失败 · ${testResult.error}` }}</template>
          <div v-if="testResult.ok" class="bs-result">{{ testResult.content }}</div>
        </el-alert>
      </el-card>

      <el-card shadow="never">
        <h3>系统命令</h3>
        <div class="bs-cmds"><el-tag v-for="c in catalog.commands" :key="c" size="small" effect="plain">/{{ c }}</el-tag></div>
      </el-card>

      <el-dialog v-model="providerDialog" :title="providerEditing ? '编辑供应商' : '新增供应商'" width="600px">
        <el-form label-width="120px">
          <el-form-item label="名称"><el-input v-model="providerForm.name" :disabled="providerEditing" /></el-form-item>
          <el-form-item label="Base URL"><el-input v-model="providerForm.baseUrl" placeholder="如 https://api.deepseek.com/v1" /></el-form-item>
          <el-form-item label="请求协议">
            <el-select v-model="providerForm.requester" style="width: 100%">
              <el-option v-for="r in requesters" :key="r.value" :label="r.label" :value="r.value" />
            </el-select>
          </el-form-item>
          <el-form-item label="API Key"><el-input v-model="providerForm.apiKey" type="password" show-password :placeholder="providerEditing ? '留空或 ****** 表示保留原密钥' : '本地模型可留空'" /></el-form-item>
          <el-form-item label="超时(ms)"><el-input-number v-model="providerForm.timeoutMs" :min="1000" :max="120000" :step="1000" /></el-form-item>
        </el-form>
        <template #footer>
          <el-button @click="providerDialog = false">取消</el-button>
          <el-button type="primary" :loading="savingItem" @click="saveProvider">保存</el-button>
        </template>
      </el-dialog>
      <el-dialog v-model="modelDialog" :title="modelEditing ? '编辑模型' : '新增模型'" width="600px">
        <el-form label-width="120px">
          <el-form-item label="配置名"><el-input v-model="modelForm.name" :disabled="modelEditing" /></el-form-item>
          <el-form-item label="供应商">
            <el-select v-model="modelForm.provider" style="width: 100%">
              <el-option v-for="p in catalog.providers" :key="p.name" :label="p.name" :value="p.name" />
            </el-select>
          </el-form-item>
          <el-form-item label="模型标识"><el-input v-model="modelForm.modelId" /></el-form-item>
          <el-form-item label="Temperature"><el-input-number v-model="modelForm.temperature" :min="0" :max="2" :step="0.1" :precision="1" /></el-form-item>
          <el-form-item label="Max Tokens"><el-input-number v-model="modelForm.maxTokens" :min="1" :max="32768" :step="256" /></el-form-item>
          <el-form-item label="提示词"><el-input v-model="modelForm.systemPrompt" type="textarea" :rows="3" /></el-form-item>
        </el-form>
        <template #footer>
          <el-button @click="modelDialog = false">取消</el-button>
          <el-button type="primary" :loading="savingItem" @click="saveModel">保存</el-button>
        </template>
      </el-dialog>
    </template>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Refresh, Plus, Search, ArrowRight, Check } from '@element-plus/icons-vue';
import {
  fetchCron, fetchBots, createBotDefinition, fetchBotConsole, saveBotConsole, searchBotConsole,
  saveBotLlmSettings, testBotModel, fetchBotChannels,
} from '@shared/api/dashboards.js';
import {
  fetchPipelines, fetchPipelineRuns, createPipeline, updatePipeline, copyPipeline, deletePipeline,
} from './bot-api.js';
import { useBotConfig } from '@shared/composables/useBotConfig.js';
import { defaultFieldValue, fieldVisible, isDisplayField, serializeFieldValue } from '@shared/utils/dynamic-form.js';
import BotDetailView from './BotDetailView.vue';
import DynamicCredentialField from '../../components/DynamicCredentialField.vue';
import QrCodeLoginDialog from './QrCodeLoginDialog.vue';
import BotPipelineConfigPanel from './BotPipelineConfigPanel.vue';
import { normalizePipelineConfig } from './bot-pipeline-config.js';
import { applyQrCredentialsFlat } from './qr-credentials.js';
import { adapterIconUrl } from './adapter-icon.js';

const route = useRoute();
const router = useRouter();
const section = computed(() => String(route.meta.section || 'extensions'));
const META = {
  schedules: { title: '定时任务' },
  accounts: { title: '机器人' },
  runners: { title: '处理器' },
  knowledge: { title: '知识库' },
  extensions: { title: '扩展' },
};
const meta = computed(() => META[section.value] || META.extensions);

const { status, channels, diagnostics, loadAll, activate, deactivate } = useBotConfig();
const loading = ref(false);
const botsLoading = ref(false);
const botList = ref([]);
const botCommands = ref([]);
const selectedBotId = ref('');
const selectedBot = computed(() => botList.value.find((b) => b.id === selectedBotId.value) || null);
function adapterLabel(a) {
  const m = botChannels.value.find((c) => c.type === a || c.aliases?.includes(a));
  return m?.label || a || '未知适配器';
}

function syncQuery(id) {
  if (String(route.query.id || '') === id) return;
  router.replace({ query: { ...route.query, id } });
}

async function loadBots() {
  botsLoading.value = true;
  try {
    const [r, chans] = await Promise.all([fetchBots(), fetchBotChannels()]);
    botList.value = Array.isArray(r?.bots) ? r.bots : [];
    botCommands.value = Array.isArray(r?.commands) ? r.commands : [];
    botChannels.value = Array.isArray(chans?.channels) ? chans.channels : [];
    const wanted = String(route.query.id || '') || selectedBotId.value;
    // ?id=new（对齐 LangBot）：打开新建弹窗，不把 query 改写成第一个 bot。
    if (wanted === 'new') {
      if (!createMode.value) openCreate();
      else if (!createManifest.value) onAdapterChange();
      return;
    }
    const picked = botList.value.find((b) => b.id === wanted) || botList.value[0];
    selectedBotId.value = picked?.id || '';
    if (picked) syncQuery(picked.id);
  } catch (e) {
    ElMessage.error(e.message || '加载机器人列表失败');
  } finally {
    botsLoading.value = false;
  }
}

/**
 * 独立流水线（对齐 LangBot LegacyPipeline 列表 + 详情编辑）。
 * 机器人通过事件路由的 target_type='pipeline' + target_uuid 绑定，绑定在机器人配置页完成。
 */
const pipelines = ref([]);
const selectedPipelineId = ref('');
const pipelineDraft = reactive({ name: '', description: '', emoji: '⚙️', config: normalizePipelineConfig({}) });
const pipelineLoading = ref(false);
const pipelineSaving = ref(false);
const selectedPipeline = computed(() => pipelines.value.find((p) => p.id === selectedPipelineId.value) || null);

function fillPipelineDraft(p) {
  pipelineDraft.name = p?.name || '';
  pipelineDraft.description = p?.description || '';
  pipelineDraft.emoji = p?.emoji || '⚙️';
  pipelineDraft.config = normalizePipelineConfig(p?.config);
}
function selectPipeline(id) {
  selectedPipelineId.value = id;
  fillPipelineDraft(pipelines.value.find((p) => p.id === id));
  pipelineRunTab.value = 'config';
  pipelineRuns.value = null;
}

/** 流水线运行日志（对齐 LangBot PipelineMonitoringTab：命中/投递/失败与耗时）。 */
const pipelineRunTab = ref('config');
const pipelineRuns = ref(null);
const pipelineRunsLoading = ref(false);

function fmtRunTime(ts) {
  if (!ts) return '-';
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? '-' : d.toLocaleString('zh-CN', { hour12: false });
}

async function loadPipelineRuns() {
  if (!selectedPipelineId.value) { pipelineRuns.value = null; return; }
  pipelineRunsLoading.value = true;
  try {
    const r = await fetchPipelineRuns(selectedPipelineId.value);
    if (r?.ok === false) throw new Error(r.error || '加载失败');
    pipelineRuns.value = r;
  } catch (e) {
    ElMessage.error(e.message || '加载流水线运行日志失败');
    pipelineRuns.value = null;
  } finally {
    pipelineRunsLoading.value = false;
  }
}

function onPipelineTabChange(name) {
  if (name === 'runs') void loadPipelineRuns();
}
async function loadPipelines() {
  pipelineLoading.value = true;
  try {
    const r = await fetchPipelines();
    if (r?.ok === false) throw new Error(r.error || '加载失败');
    pipelines.value = Array.isArray(r?.pipelines) ? r.pipelines : [];
    const keep = pipelines.value.find((p) => p.id === selectedPipelineId.value) || pipelines.value[0];
    selectedPipelineId.value = keep?.id || '';
    fillPipelineDraft(keep);
  } catch (e) {
    ElMessage.error(e.message || '加载流水线失败');
  } finally {
    pipelineLoading.value = false;
  }
}
async function createPipelineEntry() {
  pipelineSaving.value = true;
  try {
    const r = await createPipeline({ name: '新流水线', description: '', emoji: '⚙️' });
    if (r?.ok === false) throw new Error(r.error || '创建失败');
    await loadPipelines();
    selectPipeline(r.pipeline?.id);
    ElMessage.success('已创建流水线');
  } catch (e) {
    ElMessage.error(e.message || '创建失败');
  } finally {
    pipelineSaving.value = false;
  }
}
async function savePipelineEntry() {
  if (!selectedPipelineId.value) return;
  if (!String(pipelineDraft.name || '').trim()) { ElMessage.warning('请填写流水线名称'); return; }
  pipelineSaving.value = true;
  try {
    const r = await updatePipeline(selectedPipelineId.value, {
      name: pipelineDraft.name,
      description: pipelineDraft.description,
      emoji: pipelineDraft.emoji,
      config: JSON.parse(JSON.stringify(pipelineDraft.config || {})),
    });
    if (r?.ok === false) throw new Error(r.error || '保存失败');
    await loadPipelines();
    ElMessage.success('流水线已保存');
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    pipelineSaving.value = false;
  }
}
async function copyPipelineEntry() {
  if (!selectedPipelineId.value) return;
  pipelineSaving.value = true;
  try {
    const r = await copyPipeline(selectedPipelineId.value);
    if (r?.ok === false) throw new Error(r.error || '复制失败');
    await loadPipelines();
    selectPipeline(r.pipeline?.id);
    ElMessage.success('已复制流水线');
  } catch (e) {
    ElMessage.error(e.message || '复制失败');
  } finally {
    pipelineSaving.value = false;
  }
}
async function deletePipelineEntry() {
  if (!selectedPipelineId.value) return;
  try {
    await ElMessageBox.confirm('确认删除这条流水线？', '删除流水线', { type: 'warning' });
  } catch { return; }
  pipelineSaving.value = true;
  try {
    const r = await deletePipeline(selectedPipelineId.value);
    if (r?.ok === false) throw new Error(r.error || '删除失败');
    selectedPipelineId.value = '';
    await loadPipelines();
    ElMessage.success('流水线已删除');
  } catch (e) {
    ElMessage.error(e.message || '删除失败');
  } finally {
    pipelineSaving.value = false;
  }
}

function selectBot(id) {
  createMode.value = false;
  selectedBotId.value = id;
  syncQuery(id);
}

const createMode = ref(false);
const creatingBot = ref(false);
const botChannels = ref([]);
const adapterSearch = ref('');
const createForm = reactive({
  name: '', description: '', adapter: '', enable: true,
  clientId: '', secret: '', aiCardTyping: true,
  extra: {}, targetUuid: 'std-achievement',
});
/** 必填校验的行内错误（对齐 LangBot 的 botNameRequired / adapterRequired）。 */
const createErrors = reactive({ name: '', adapter: '' });
const CATEGORY_ORDER = ['popular', 'china', 'global', 'protocol'];
const CATEGORY_LABELS = { popular: '热门', china: '中国', global: '全球', protocol: '协议', other: '其他' };
/** 旧版适配器分组名（逐字对齐 LangBot zh-Hans.ts 的 bots.legacyAdapters）。 */
const LEGACY_GROUP_LABEL = '旧版适配器';
const selectableChannels = computed(() => botChannels.value.filter((c) => c.selectable !== false));
const createManifest = computed(() => selectableChannels.value.find(
  (c) => c.type === createForm.adapter || c.aliases?.includes(createForm.adapter),
) || null);
/** 创建面板的动态凭据字段：内置槽位与扫码入口各自独占渲染。 */
const createFields = computed(() => (createManifest.value?.credentialFields || [])
  .filter((f) => !['clientId', 'secret', 'aiCardTyping'].includes(f.key))
  .filter((f) => !f.loginPlatform));
/** 条件求值用的值集合：动态字段值 + clientId 槽位。 */
const createConditionValues = computed(() => ({
  ...(createForm.extra || {}),
  clientId: createForm.clientId,
}));
/** 按 show_if 过滤后的字段：LangBot 的字段显隐语义。 */
const createVisibleFields = computed(() => createFields.value
  .filter((f) => fieldVisible(f, createConditionValues.value)));
const createClientIdField = computed(() => (createManifest.value?.credentialFields || [])
  .find((f) => f.key === 'clientId') || null);
const createSecretField = computed(() => (createManifest.value?.credentialFields || [])
  .find((f) => f.key === 'secret') || null);
/** 扫码登录入口（LangBot 的 qr-code-login 字段）。 */
const createLoginInfo = computed(() => (createManifest.value?.credentialFields || [])
  .find((f) => f.loginPlatform) || null);
const createQrSupported = computed(() => !!createManifest.value?.qrLoginSupported);
/** 新建面板的扫码弹窗开关。 */
const qrOpen = ref(false);
const adapterGroups = computed(() => {
  const q = adapterSearch.value.trim().toLowerCase();
  const items = selectableChannels.value.filter((c) => !q
    || c.type === createForm.adapter
    || `${c.label} ${c.type} ${c.langbotName || ''} ${c.description || ''}`.toLowerCase().includes(q));
  const buckets = new Map([...CATEGORY_ORDER, 'other'].map((id) => [id, []]));
  // 旧版适配器单列一组（对齐 LangBot 画廊底部的旧版分组）：
  // 旧版与新版显示名完全相同（都是「Discord」），混在分类里就是两条一模一样的卡片。
  const legacy = [];
  for (const c of items) {
    if (c.legacy) {
      legacy.push(c);
      continue;
    }
    const cat = CATEGORY_ORDER.find((id) => c.categories?.includes(id)) || 'other';
    buckets.get(cat).push(c);
  }
  const groups = Array.from(buckets, ([id, list]) => ({ label: CATEGORY_LABELS[id], items: list }))
    .filter((g) => g.items.length);
  if (legacy.length) groups.push({ label: LEGACY_GROUP_LABEL, items: legacy });
  return groups;
});
const availableProcessors = computed(() => (status.bots || []).map((b) => ({
  botId: b.botId, displayName: b.displayName || b.botId,
})));

/** 图标解析与详情页共用一份映射（adapter-icon.js）。 */
const adapterIcon = adapterIconUrl;
function onAdapterChange() {
  Object.assign(createForm, { clientId: '', secret: '', aiCardTyping: true, extra: {} });
  // 换平台 = 换凭据：清空旧值，并按清单填好各字段默认值
  for (const f of createFields.value) {
    if (isDisplayField(f)) continue;
    createForm.extra[f.key] = defaultFieldValue(f);
  }
}
/** 画廊点击即选中；切平台会清空凭据并按新平台清单重填默认值。 */
function selectAdapter(type) {
  // LangBot selectAdapter：名称为空时自动填入适配器 label。
  if (!String(createForm.name || '').trim()) {
    const label = selectableChannels.value.find(
      (c) => c.type === type || c.aliases?.includes(type),
    )?.label;
    if (label) createForm.name = label;
  }
  createForm.adapter = type;
  createErrors.adapter = '';
  onAdapterChange();
}

/** 未接入扫码的平台：按平台文档自行创建应用。 */
function openCreateDoc() {
  const url = createManifest.value?.helpLinks?.zh
    || 'https://langbot.app/docs/zh/usage/platforms/readme';
  window.open(url, '_blank');
}

/** 扫码授权成功：把凭据回填到创建面板（内置槽位 + 动态字段）。 */function onCreateQrSuccess(credentials) {
  const fields = createManifest.value?.credentialFields || [];
  const { filled, skipped } = applyQrCredentialsFlat(createForm, credentials, fields);
  if (filled.length) ElMessage.success('扫码登录成功，凭据已回填');
  if (skipped.length) {
    ElMessage.warning(`上游返回了 ${skipped.length} 个当前渠道未声明的字段（${skipped.join('、')}），已忽略`);
  }
}

/** 动态字段值 → 提交格式（后端统一存字符串；字符串数组按逗号拼接）。 */
function serializeCreateValue(key, value) {
  const f = createFields.value.find((x) => x.key === key);
  return f ? serializeFieldValue(f, value) : String(value ?? '');
}

function openCreate() {
  Object.assign(createForm, {
    name: '', description: '', adapter: '', enable: true,
    clientId: '', secret: '', aiCardTyping: true,
    extra: {}, targetUuid: availableProcessors.value[0]?.botId || 'std-achievement',
  });
  createErrors.name = '';
  createErrors.adapter = '';
  adapterSearch.value = '';
  onAdapterChange();
  syncQuery('new');
  createMode.value = true;
}

async function submitCreate() {
  createErrors.name = String(createForm.name || '').trim() ? '' : '机器人名称不能为空';
  createErrors.adapter = createForm.adapter ? '' : '适配器不能为空';
  if (createErrors.name || createErrors.adapter) return;
  creatingBot.value = true;
  try {
    const payload = {
      ...createForm,
      name: createForm.name.trim(),
      extra: Object.fromEntries(Object.entries(createForm.extra || {})
        .map(([k, v]) => [k, serializeCreateValue(k, v)])),
    };
    const r = await createBotDefinition(payload);
    if (r?.ok === false) throw new Error(r.error || '创建失败');
    const id = r?.bot?.id;
    createMode.value = false;
    ElMessage.success(createManifest.value.supported
      ? '已创建，默认停用；请在右侧配置凭据后启用'
      : '已创建配置定义；当前适配器无网关，不会建连');
    await loadBots();
    if (id) {
      selectedBotId.value = id;
      syncQuery(id);
    }
  } catch (e) {
    ElMessage.error(e.message || '创建失败');
  } finally {
    creatingBot.value = false;
  }
}

function cancelCreate() {
  adapterSearch.value = '';
  createMode.value = false;
  if (String(route.query.id || '') === 'new') {
    router.replace({ query: { ...route.query, id: selectedBotId.value || undefined } });
  }
}

function onBotDeleted(id) {
  if (selectedBotId.value === id) selectedBotId.value = '';
  void loadBots();
}

// 外部导航改了 ?id=（前进/后退、直接粘链接）时同步选中态。
watch(() => route.query.id, (v) => {
  const id = String(v || '');
  if (id === 'new') {
    if (!createMode.value) openCreate();
    else if (!createManifest.value) onAdapterChange();
    return;
  }
  createMode.value = false;
  if (id && id !== selectedBotId.value && botList.value.some((b) => b.id === id)) {
    selectedBotId.value = id;
  }
});

/**
 * 渠道清单是异步到达的：晚到时给还没填过的字段补默认值。
 * 只补 undefined 的键，绝不覆盖用户已填的内容。
 */
watch(createFields, (fields) => {
  for (const f of fields) {
    if (isDisplayField(f)) continue;
    if (createForm.extra[f.key] === undefined) createForm.extra[f.key] = defaultFieldValue(f);
  }
}, { immediate: true });

const searching = ref(false);
const cronItems = ref([]);
const catalog = ref({ providers: [], models: [], knowledge: [], extensions: [], commands: [] });
const query = ref('');
const hits = ref([]);
const docForm = reactive({ base: '', title: '', content: '' });
const savingDoc = ref(false);
const documents = computed(() => (catalog.value.knowledge || [])
  .flatMap((k) => (k.documents || []).map((d) => ({ base: k.name, title: d.title }))));

const builtins = computed(() => [
  { name: '已安装', kind: '插件', note: '已登记的扩展清单', ready: (catalog.value.extensions || []).length > 0 },
  { name: '内置 Agent', kind: '能力', note: '规则处理器 + 模型回落', ready: true },
  { name: '日程提醒', kind: '能力', note: '原版定时任务，当前由工作台 cron 承载', ready: cronItems.value.length > 0 },
  { name: '长期记忆', kind: '能力', note: '会话上下文（进程内，重启清空）', ready: !!(catalog.value.llm?.maxHistory) },
  { name: 'Essentials', kind: '能力', note: '系统命令 /help /status /new', ready: true },
]);
const runners = computed(() => [
  ...(status.bots || []).map((b) => ({ ...b, runnerType: 'rule', note: '骑手有效运力查询（规则口径）' })),
  ...(catalog.value.llm?.enabled ? [{
    botId: 'llm-fallback', displayName: '模型回落', type: 'multi',
    enabled: true, runnerType: 'llm',
    note: `默认模型 ${catalog.value.llm.defaultModel || '未选择'} · 知识库增强 ${catalog.value.llm.ragEnabled ? '开' : '关'}`,
  }] : []),
]);

const requesters = [
  { value: 'openai-chat-completions', label: 'OpenAI 兼容 /chat/completions' },
  { value: 'anthropic-messages', label: 'Anthropic /v1/messages' },
  { value: 'gemini-generate-content', label: 'Gemini generateContent' },
];
const providerDialog = ref(false);
const modelDialog = ref(false);
const providerEditing = ref(false);
const modelEditing = ref(false);
const savingItem = ref(false);
const savingLlm = ref(false);
const testing = ref(false);
const testResult = ref(null);
const testModelName = ref('');
const testPrompt = ref('你好，请回复“连接正常”');
const providerForm = reactive({ name: '', baseUrl: '', requester: 'openai-chat-completions', apiKey: '', timeoutMs: 20000 });
const modelForm = reactive({ name: '', provider: '', modelId: '', temperature: 0.7, maxTokens: 2048, systemPrompt: '' });
const llm = reactive({
  enabled: false, defaultModel: '', maxHistory: 5, historyTtlMin: 60,
  systemPrompt: '', fallbackOnHint: true, fallbackOnError: false, timeoutMs: 20000,
  ragEnabled: true, ragTopK: 3,
});

function docCount(row) { return (row.documents || []).length; }
function applyCatalog(r) {
  catalog.value = r || catalog.value;
  Object.assign(llm, r?.llm || {});
}

async function loadSection() {
  loading.value = true;
  try {
    const jobs = [loadAll(), fetchBotConsole().then(applyCatalog)];
    if (section.value === 'accounts') jobs.push(loadBots());
    if (section.value === 'runners') jobs.push(loadPipelines());
    if (['schedules', 'extensions'].includes(section.value)) jobs.push(fetchCron().then((r) => { cronItems.value = Array.isArray(r?.items) ? r.items : (Array.isArray(r) ? r : []); }));
    await Promise.all(jobs);
  } catch (e) { ElMessage.error(e.message || '加载失败'); }
  finally { loading.value = false; }
}

async function addItem(kind) {
  try {
    const label = kind === 'knowledge' ? '知识库名称' : '扩展名称';
    const { value } = await ElMessageBox.prompt(label, '新增登记', { inputPlaceholder: label });
    if (!value || !value.trim()) return;
    const payload = { name: value.trim() };
    if (kind === 'knowledge') Object.assign(payload, { engine: 'local-fulltext', documents: [] });
    if (kind === 'extensions') Object.assign(payload, { kind: 'plugin', endpoint: '' });
    const r = await saveBotConsole(kind, 'add', payload);
    if (r && r.ok === false) throw new Error(r.error || '保存失败');
    applyCatalog(r);
    ElMessage.success('已登记');
  } catch (e) { if (e !== 'cancel' && e !== 'close' && e?.message) ElMessage.error(e.message); }
}

async function removeItem(kind, row) {
  try {
    const r = await saveBotConsole(kind, 'remove', { name: row.name });
    applyCatalog(r);
    ElMessage.success('已删除');
  } catch (e) { ElMessage.error(e.message || '删除失败'); }
}

async function writeDocuments(base, docs) {
  const r = await saveBotConsole('knowledge', 'update', { name: base, documents: docs });
  if (r && r.ok === false) throw new Error(r.error || '保存失败');
  applyCatalog(r);
}

async function addDocument() {
  if (!docForm.base || !docForm.title.trim() || !docForm.content.trim()) {
    ElMessage.error('请选择知识库并填写标题与正文');
    return;
  }
  const kb = (catalog.value.knowledge || []).find((k) => k.name === docForm.base);
  savingDoc.value = true;
  try {
    await writeDocuments(docForm.base, [...(kb?.documents || []), { title: docForm.title.trim(), content: docForm.content.trim() }]);
    docForm.title = ''; docForm.content = '';
    ElMessage.success('文档已登记');
  } catch (e) { ElMessage.error(e.message || '登记失败'); }
  finally { savingDoc.value = false; }
}

async function removeDocument(row) {
  const kb = (catalog.value.knowledge || []).find((k) => k.name === row.base);
  if (!kb) return;
  try {
    await writeDocuments(row.base, (kb.documents || []).filter((d) => d.title !== row.title));
    ElMessage.success('文档已删除');
  } catch (e) { ElMessage.error(e.message || '删除失败'); }
}

async function doSearch() {
  if (!query.value.trim()) return;
  searching.value = true;
  try {
    const r = await searchBotConsole(query.value.trim());
    hits.value = Array.isArray(r?.hits) ? r.hits : [];
  } catch (e) { ElMessage.error(e.message || '检索失败'); }
  finally { searching.value = false; }
}

function openProvider(row) {
  providerEditing.value = !!row;
  Object.assign(providerForm, {
    name: row?.name || '', baseUrl: row?.baseUrl || '',
    requester: row?.requester || 'openai-chat-completions',
    apiKey: row?.apiKey || '', timeoutMs: row?.timeoutMs || 20000,
  });
  providerDialog.value = true;
}

async function saveProvider() {
  if (!providerForm.name.trim() || !providerForm.baseUrl.trim()) { ElMessage.error('请填写名称与 Base URL'); return; }
  savingItem.value = true;
  try {
    const r = await saveBotConsole('providers', providerEditing.value ? 'update' : 'add', { ...providerForm });
    if (r && r.ok === false) throw new Error(r.error || '保存失败');
    applyCatalog(r);
    providerDialog.value = false;
    ElMessage.success('供应商已保存');
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
  finally { savingItem.value = false; }
}

function openModel(row) {
  modelEditing.value = !!row;
  Object.assign(modelForm, {
    name: row?.name || '', provider: row?.provider || (catalog.value.providers || [])[0]?.name || '',
    modelId: row?.modelId || '', temperature: row?.temperature ?? 0.7,
    maxTokens: row?.maxTokens || 2048, systemPrompt: row?.systemPrompt || '',
  });
  modelDialog.value = true;
}

async function saveModel() {
  if (!modelForm.name.trim()) { ElMessage.error('请填写配置名'); return; }
  savingItem.value = true;
  try {
    const r = await saveBotConsole('models', modelEditing.value ? 'update' : 'add', { ...modelForm });
    if (r && r.ok === false) throw new Error(r.error || '保存失败');
    applyCatalog(r);
    modelDialog.value = false;
    ElMessage.success('模型已保存');
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
  finally { savingItem.value = false; }
}

async function saveLlm() {
  savingLlm.value = true;
  try {
    const r = await saveBotLlmSettings({ ...llm });
    if (r && r.ok === false) throw new Error(r.error || '保存失败');
    applyCatalog(r);
    ElMessage.success('回落设置已保存');
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
  finally { savingLlm.value = false; }
}

async function doTest() {
  const model = testModelName.value || llm.defaultModel;
  if (!model) { ElMessage.error('请先选择模型'); return; }
  testing.value = true;
  testResult.value = null;
  try { testResult.value = await testBotModel(model, testPrompt.value); }
  catch (e) { testResult.value = { ok: false, error: e.message || '调用失败' }; }
  finally { testing.value = false; }
}

onMounted(() => { activate(); void loadSection(); });
// 同一组件承载多个二级路由，切回时刷新对应分栏（首次由 onMounted 触发）。
watch(section, () => { void loadSection(); });
onUnmounted(deactivate);
</script>

<style scoped>
.bs { padding: var(--sp-20); }
.bs-head { margin-bottom: var(--sp-16); }
.v-title { margin: 0; font-size: var(--el-font-size-extra-large); }
.bs .el-card { margin-bottom: var(--sp-16); }
.bs .el-card h3 { margin: 0 0 var(--sp-12); font-size: var(--el-font-size-medium); }
.bs-h { display: flex; align-items: center; justify-content: space-between; margin-bottom: var(--sp-12); }
.bs-h h3 { margin: 0; }
.bs-pipeline-actions { display: flex; align-items: center; gap: 8px; }
.bs-pipeline-body { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 14px; align-items: start; }
.bs-pipeline-list { border-right: 1px solid var(--el-border-color-lighter); padding-right: 10px; }
.bs-pipeline-item { display: flex; align-items: center; gap: 6px; padding: 8px 10px; border-radius: 6px; cursor: pointer; }
.bs-pipeline-item:hover { background: var(--el-fill-color-light); }
.bs-pipeline-item.active { background: var(--el-color-primary-light-9); }
.bs-pipeline-emoji { font-size: 16px; }
.bs-pipeline-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
.bs-pipeline-detail { min-width: 0; }
.bs-pipeline-title { display: flex; align-items: center; gap: 8px; }
.bs-run-overview { display: flex; flex-wrap: wrap; gap: var(--sp-16); margin-bottom: var(--sp-10); font-size: 12px; color: var(--el-text-color-secondary); }
.bs-run-overview b { color: var(--el-text-color-primary); font-size: 14px; margin-left: 4px; }
.bs-sub { margin: var(--sp-14) 0 var(--sp-8); font-weight: var(--fw-semibold); }
.bs-tip { margin: var(--sp-10) 0 0; font-size: 12px; }
.bs-search { display: flex; gap: var(--sp-8); margin-bottom: var(--sp-12); }
.bs-doc { display: flex; gap: var(--sp-8); flex-wrap: wrap; align-items: center; margin-bottom: var(--sp-12); }
.bs-doc .el-input { flex: 1; min-width: 220px; }
.bs-cmds { display: flex; flex-wrap: wrap; gap: var(--sp-8); }
.bs-form { max-width: 820px; }
.bs-result { white-space: pre-wrap; margin-top: var(--sp-8); }
.bs-inline { margin-left: var(--sp-10); font-size: 12px; }
.bs-create-panel { display: grid; grid-template-columns: 320px minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr) auto; height: calc(100vh - 180px); min-height: 560px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: #fff; overflow: hidden; }
.bs-create-header { grid-column: 1 / -1; padding: 16px 20px; border-bottom: 1px solid var(--el-border-color-lighter); font-size: 18px; font-weight: 600; }
.bs-create-side { grid-row: 2; padding: 20px; border-right: 1px solid var(--el-border-color-lighter); background: var(--el-fill-color-lighter); overflow-y: auto; }
.bs-create-side h3 { margin: 0 0 4px; font-size: 15px; }
.bs-create-side h3:not(:first-child) { margin-top: 26px; padding-top: 18px; border-top: 1px solid var(--el-border-color-lighter); }
.bs-create-side p { margin: 0 0 20px; font-size: 12px; }
.bs-create-side .el-form-item { margin-bottom: 16px; }
.bs-create-side .el-form-item__label { padding-bottom: 4px; font-size: 12px; }
.bs-create-qr { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.bs-create-qr .muted { font-size: 12px; }
.bs-create-qr-note { margin: 0 0 14px !important; font-size: 11px; line-height: 1.5; color: var(--el-text-color-secondary); }
.bs-create-footer { grid-column: 1 / -1; display: flex; justify-content: flex-end; gap: 8px; padding: 12px 20px; border-top: 1px solid var(--el-border-color-lighter); }
.bs-create-main { grid-row: 2; display: flex; flex-direction: column; padding: 20px 24px; min-width: 0; }
.bs-create-main-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 18px; }
.bs-create-main-head h3 { margin: 0 0 6px; font-size: 16px; }
.bs-create-main-head p { margin: 0; font-size: 12px; }
.bs-create-search { width: 220px; flex: none; }
.bs-create-groups { flex: 1; min-height: 0; overflow-y: auto; padding-right: 6px; }
.bs-adapter-group { margin-bottom: 22px; }
.bs-adapter-group-head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.bs-adapter-group-head h4 { margin: 0; font-size: 14px; }
.bs-adapter-group-head span { font-size: 12px; color: var(--el-text-color-secondary); }
.bs-adapter-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; }
.bs-adapter-card { display: flex; align-items: flex-start; gap: 10px; min-height: 112px; padding: 14px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: #fff; text-align: left; cursor: pointer; transition: all .15s; }
.bs-adapter-card:hover { border-color: var(--el-color-primary-light-5); background: var(--el-fill-color-lighter); }
.bs-adapter-card.active { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); box-shadow: 0 0 0 1px var(--el-color-primary) inset; }
.bs-adapter-icon { width: 40px; height: 40px; flex: none; object-fit: contain; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 4px; background: #fff; }
.bs-adapter-text { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1; }
.bs-adapter-name { font-size: 13px; font-weight: 600; color: var(--el-text-color-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bs-adapter-badge { align-self: flex-start; font-size: 10px; color: var(--el-color-info); }
/* 过时＝上游旧版适配器（LangBot legacyAdapterBadge）；未实现＝本项目扩展：
   LangBot 的所有适配器都有真实实现，本项目只实现了 3 条渠道，其余只能保存配置不会建连。 */
.bs-adapter-badge.is-legacy { color: var(--el-color-warning); }
.bs-adapter-badge.is-unsupported { color: var(--el-text-color-secondary); }
.bs-adapter-desc { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-size: 11px; line-height: 1.5; color: var(--el-text-color-secondary); }
.bs-adapter-note { font-size: 10px; color: var(--el-color-warning); }
.bs-create-error { font-size: 12px; color: var(--el-color-danger); margin-top: 4px; }
.bs-create-error-adapter { margin: 0 0 8px; }
.bs-adapter-arrow { flex: none; margin-top: 12px; font-size: 14px; color: var(--el-text-color-placeholder); }
.bs-adapter-card.active .bs-adapter-arrow { color: var(--el-color-primary); }
@media (max-width: 900px) { .bs-adapter-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.muted { color: var(--el-text-color-secondary); }
.bot-layout { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 16px; align-items: start; }
.bot-list { border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: #fff; padding: 10px; }
.bot-list-head { display: flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 600; padding: 2px 4px 10px; }
.bot-count { color: var(--el-text-color-secondary); font-weight: 400; }
.bot-list-head .el-button { margin-left: auto; }
.bot-list-empty { padding: 18px 6px; font-size: 12px; color: var(--el-text-color-secondary); text-align: center; }
.bot-item { display: flex; flex-direction: column; gap: 4px; width: 100%; text-align: left; padding: 10px 12px; margin-bottom: 6px; border: 1px solid transparent; border-radius: 6px; background: var(--el-fill-color-lighter); cursor: pointer; }
.bot-item:hover { background: var(--el-fill-color); }
.bot-item.active { background: var(--el-color-primary-light-9); border-color: var(--el-color-primary-light-5); }
.bot-item-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.bot-item-name { font-size: 13px; font-weight: 600; color: var(--el-text-color-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bot-item-meta { font-size: 12px; color: var(--el-text-color-secondary); }
.bot-item-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--el-text-color-placeholder); flex: none; }
.bot-item-dot.on { background: var(--el-color-success); }
.bot-detail { min-width: 0; }
@media (max-width: 1100px) { .bot-layout { grid-template-columns: 1fr; } .bot-list { display: flex; flex-wrap: wrap; gap: 6px; } .bot-list-head { width: 100%; } .bot-item { width: auto; min-width: 180px; margin-bottom: 0; } }
@media (max-width: 900px) { .bs-create-panel { grid-template-columns: 1fr; height: auto; } .bs-create-side, .bs-create-main { grid-row: auto; } .bs-create-side { border-right: 0; border-bottom: 1px solid var(--el-border-color-lighter); } .bs-create-groups { max-height: 60vh; } }
</style>
