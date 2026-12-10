<template>
  <div class="ov">
    <div class="ov-bar">
      <div>
        <p class="ov-eyebrow">AEOLUS BI · PHASE 7</p>
        <h1 class="ov-title">开放平台</h1>
      </div>
      <el-tag :type="canAdmin ? 'success' : canEdit ? 'warning' : 'info'" effect="light">
        {{ canAdmin ? '管理员' : canEdit ? '可编辑' : '只读' }}
      </el-tag>
    </div>

    <el-tabs v-model="tab" class="ov-tabs">
      <el-tab-pane label="API Key" name="keys">
        <div class="ov-cols">
          <div class="ov-panel">
            <div class="ov-panel-head">已签发 Key</div>
            <el-table :data="keys" border size="small" height="560">
              <el-table-column prop="name" label="名称" min-width="140" show-overflow-tooltip />
              <el-table-column prop="prefix" label="前缀" width="130" />
              <el-table-column label="Scopes" width="150">
                <template #default="{ row }">{{ (row.scopes || []).join(', ') }}</template>
              </el-table-column>
              <el-table-column prop="owner" label="创建人" width="120" />
              <el-table-column prop="expiresAt" label="过期时间" width="180" />
              <el-table-column prop="useCount" label="调用数" width="90" align="right" />
              <el-table-column label="状态" width="90">
                <template #default="{ row }">
                  <el-tag :type="row.revoked ? 'info' : 'success'" size="small">{{ row.revoked ? '已撤销' : '有效' }}</el-tag>
                </template>
              </el-table-column>
              <el-table-column v-if="canAdmin" label="操作" width="90" fixed="right">
                <template #default="{ row }">
                  <el-button link type="danger" :disabled="row.revoked" @click="revokeKey(row)">撤销</el-button>
                </template>
              </el-table-column>
            </el-table>
          </div>
          <div v-if="canAdmin" class="ov-panel">
            <div class="ov-panel-head">签发新 Key</div>
            <el-form :model="keyDraft" label-width="100px" size="small">
              <el-form-item label="名称"><el-input v-model="keyDraft.name" placeholder="例如：数据中台同步" /></el-form-item>
              <el-form-item label="Scopes">
                <el-select v-model="keyDraft.scopes" multiple style="width: 100%">
                  <el-option v-for="s in SCOPES" :key="s" :label="s" :value="s" />
                </el-select>
              </el-form-item>
              <el-form-item label="有效期（天）"><el-input-number v-model="keyDraft.expiresInDays" :min="1" :max="90" /></el-form-item>
              <el-form-item><el-button type="primary" @click="createKey">签发</el-button></el-form-item>
            </el-form>
            <el-alert type="warning" :closable="false">
              Token 仅创建时展示一次，服务端只保存 SHA-256 哈希。scope 决定受限会话角色：view→viewer、edit→operator、admin→admin。
            </el-alert>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="Webhook" name="webhooks">
        <div class="ov-cols">
          <div class="ov-panel">
            <div class="ov-panel-head">事件订阅</div>
            <el-table :data="webhooks" border size="small" height="560">
              <el-table-column prop="event" label="事件" width="180" />
              <el-table-column prop="url" label="URL" min-width="220" show-overflow-tooltip />
              <el-table-column label="密钥" width="90">
                <template #default="{ row }">{{ row.hasSecret ? '已配置' : '无' }}</template>
              </el-table-column>
              <el-table-column prop="owner" label="创建人" width="120" />
              <el-table-column label="启用" width="90">
                <template #default="{ row }">
                  <el-switch :model-value="!!row.enabled" :disabled="!canEdit" @change="(v) => toggleHook(row, v)" />
                </template>
              </el-table-column>
              <el-table-column v-if="canEdit" label="操作" width="80" fixed="right">
                <template #default="{ row }">
                  <el-button link type="danger" @click="removeHook(row)">删除</el-button>
                </template>
              </el-table-column>
            </el-table>
          </div>
          <div v-if="canEdit" class="ov-panel">
            <div class="ov-panel-head">新增订阅</div>
            <el-form :model="hookDraft" label-width="90px" size="small">
              <el-form-item label="事件">
                <el-select v-model="hookDraft.event" style="width: 100%">
                  <el-option v-for="e in EVENTS" :key="e" :label="e" :value="e" />
                </el-select>
              </el-form-item>
              <el-form-item label="URL"><el-input v-model="hookDraft.url" placeholder="https://..." /></el-form-item>
              <el-form-item label="密钥"><el-input v-model="hookDraft.secret" placeholder="可选，用于 X-BI-Signature 签名" /></el-form-item>
              <el-form-item><el-button type="primary" @click="createHook">添加</el-button></el-form-item>
            </el-form>
            <el-alert type="info" :closable="false">
              签名算法：HMAC-SHA256(secret, 原始请求体)，放在 <code>X-BI-Signature</code> 头。单个订阅失败只会记审计，不影响业务主流程。
            </el-alert>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="插件" name="plugins">
        <div class="ov-cols">
          <div class="ov-panel">
            <div class="ov-panel-head">已注册插件</div>
            <el-table :data="plugins" border size="small" height="560" highlight-current-row @row-click="editPlugin">
              <el-table-column prop="name" label="名称" min-width="150" show-overflow-tooltip />
              <el-table-column prop="version" label="版本" width="90" />
              <el-table-column prop="kind" label="类型" width="100" />
              <el-table-column label="图表类型" min-width="180">
                <template #default="{ row }">{{ chartTypesOf(row).join(', ') }}</template>
              </el-table-column>
              <el-table-column label="启用" width="90">
                <template #default="{ row }">
                  <el-switch :model-value="!!row.enabled" :disabled="!canAdmin" @change="(v) => togglePlg(row, v)" />
                </template>
              </el-table-column>
              <el-table-column v-if="canAdmin" label="操作" width="150" fixed="right">
                <template #default="{ row }">
                  <el-button link type="primary" @click.stop="editPlugin(row)">编辑</el-button>
                  <el-button link type="danger" @click.stop="removePlg(row)">删除</el-button>
                </template>
              </el-table-column>
            </el-table>
          </div>
          <div v-if="canAdmin" class="ov-panel">
            <div class="ov-panel-head">{{ pluginDraft.id ? '编辑插件' : '新增插件' }}</div>
            <el-form :model="pluginDraft" label-width="76px" size="small">
              <el-form-item label="ID"><el-input v-model="pluginDraft.id" :disabled="!!pluginDraft.id" placeholder="留空自动生成" /></el-form-item>
              <el-form-item label="名称"><el-input v-model="pluginDraft.name" /></el-form-item>
              <el-form-item label="版本"><el-input v-model="pluginDraft.version" placeholder="1.0.0" /></el-form-item>
              <el-form-item label="类型">
                <el-select v-model="pluginDraft.kind" style="width: 130px">
                  <el-option v-for="k in KINDS" :key="k" :label="k" :value="k" />
                </el-select>
              </el-form-item>
            </el-form>
            <div class="ov-panel-head">Manifest（JSON）</div>
            <CodeEditor v-model="pluginManifestText" placeholder='{"chartTypes":[{"type":"step_line","label":"阶梯线","builder":{"series":[{"type":"line","step":"end","data":"$values"}]}}]}' />
            <div class="ov-stack">
              <el-button type="primary" :loading="savingPlugin" @click="savePlugin">保存插件</el-button>
              <el-button :disabled="!pluginDraft.id" @click="resetPlugin">清空编辑</el-button>
            </div>
            <el-alert type="info" :closable="false" class="ov-desc">
              只接受声明式 JSON，不执行插件代码。可用占位符：<code>$categories</code> / <code>$values</code> / <code>$pairs</code> /
              <code>$rows</code> / <code>$xField</code> / <code>$yField</code> / <code>$label</code> / <code>$max</code> / <code>$color</code>，
              也可在字符串中用 <code v-text="'{{ $token }}'" /> 插值。
            </el-alert>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="自然语言解析" name="nl">
        <div class="ov-cols">
          <div class="ov-panel">
            <div class="ov-panel-head">NL → 语义层 AST</div>
            <el-form :model="nlDraft" label-width="90px" size="small">
              <el-form-item label="数据集">
                <el-select v-model="nlDraft.datasetId" filterable style="width: 100%">
                  <el-option v-for="d in datasets" :key="d.id" :label="d.name || d.id" :value="d.id" />
                </el-select>
              </el-form-item>
              <el-form-item label="问题">
                <el-input v-model="nlDraft.question" placeholder="例如：上周各团队超时最多的前 10 名" />
              </el-form-item>
              <el-form-item><el-button type="primary" :loading="parsing" @click="parseQuestion">解析</el-button></el-form-item>
            </el-form>
            <template v-if="nlResult">
              <el-descriptions :column="2" border size="small">
                <el-descriptions-item label="置信度">{{ nlResult.confidence }}</el-descriptions-item>
                <el-descriptions-item label="需人工完善">{{ nlResult.needsBuilder ? '是' : '否' }}</el-descriptions-item>
              </el-descriptions>
              <div v-if="nlResult.explanation?.length" class="ov-stack">
                <div v-for="(line, i) in nlResult.explanation" :key="`e${i}`">· {{ line }}</div>
              </div>
              <div v-if="nlResult.suggestions?.length" class="ov-stack">
                <div v-for="(line, i) in nlResult.suggestions" :key="`s${i}`" class="ov-dim">建议：{{ line }}</div>
              </div>
            </template>
          </div>
          <div class="ov-panel">
            <div class="ov-panel-head">AST</div>
            <CodeEditor :model-value="nlJson" readonly placeholder="解析结果" />
            <div class="ov-dim">低置信度时 AST 可能为 null，由查询构建器补全后执行。</div>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="接入指南" name="guide">
        <div class="ov-panel">
          <div class="ov-panel-head">开放 API v1</div>
          <p class="ov-dim">所有接口在 <code>/api/v1/bi</code> 下，请求头携带 <code>X-BI-API-Key: bi_...</code>（也支持 Authorization: Bearer bi_...）。限流 120 次/分钟/Key。</p>
          <pre class="ov-code">{{ guide.curl }}</pre>
          <div class="ov-panel-head">TypeScript SDK</div>
          <pre class="ov-code">{{ guide.sdk }}</pre>
          <div class="ov-panel-head">可用端点</div>
          <el-table :data="guide.endpoints" border size="small">
            <el-table-column prop="method" label="方法" width="90" />
            <el-table-column prop="path" label="路径" min-width="240" />
            <el-table-column prop="desc" label="说明" min-width="220" />
          </el-table>
          <div class="ov-panel-head">Webhook 验签</div>
          <pre class="ov-code">{{ guide.verify }}</pre>
        </div>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { biApi } from './api.js';
import { useBiPerm } from './use-bi-perm.js';
import CodeEditor from './CodeEditor.vue';
import { reloadPluginCharts } from './chart-registry.js';

const SCOPES = ['view', 'edit', 'admin'];
const EVENTS = ['dataset.updated', 'alert.fired', 'dashboard.published'];
const KINDS = ['chart', 'datasource', 'renderer'];

const { canEdit, canAdmin } = useBiPerm();
const tab = ref('keys');
const keys = ref([]);
const webhooks = ref([]);
const plugins = ref([]);
const datasets = ref([]);
const nlResult = ref(null);
const parsing = ref(false);
const savingPlugin = ref(false);

const keyDraft = reactive({ name: '', scopes: ['view'], expiresInDays: 30 });
const hookDraft = reactive({ event: 'dataset.updated', url: '', secret: '' });
const pluginDraft = reactive({ id: '', name: '', version: '1.0.0', kind: 'chart' });
const pluginManifestText = ref('{\n  "chartTypes": []\n}');
const nlDraft = reactive({ question: '', datasetId: '' });

const nlJson = computed(() => (nlResult.value ? JSON.stringify(nlResult.value.ast, null, 2) : ''));
const chartTypesOf = (row) => (row.manifest?.chartTypes || []).map((t) => t.type);

const guide = {
  curl: `curl -H 'X-BI-API-Key: bi_你的token' \\
  'http://<host>/api/v1/bi/datasets'`,
  sdk: `import { BiClient } from '@aeolus/shared';\n\nconst bi = new BiClient({ baseUrl: 'http://<host>', apiKey: process.env.BI_API_KEY });\nconst datasets = await bi.datasets();\nconst result = await bi.query({ datasetId: datasets[0].id, metrics: [], dimensions: [] });`,
  verify: `const expected = createHmac('sha256', secret).update(rawBody).digest('hex');\nif (expected !== req.headers['x-bi-signature']) throw new Error('bad signature');`,
  endpoints: [
    { method: 'GET', path: '/api/v1/bi/health', desc: '连通性与身份探测' },
    { method: 'GET', path: '/api/v1/bi/datasets', desc: '可见数据集列表' },
    { method: 'POST', path: '/api/v1/bi/query', desc: '执行语义层查询' },
    { method: 'GET', path: '/api/v1/bi/dashboards', desc: '看板列表' },
    { method: 'GET', path: '/api/v1/bi/dashboards/:id/data', desc: '取看板组件数据' },
    { method: 'POST', path: '/api/v1/bi/nl', desc: '自然语言解析为 AST' },
    { method: 'GET', path: '/api/v1/bi/plugins', desc: '已启用插件清单' },
    { method: 'GET', path: '/api/v1/bi/ai/mcp/tools', desc: 'AI MCP 工具清单' },
    { method: 'POST', path: '/api/v1/bi/ai/mcp/call', desc: '调用 AI MCP 工具' },
  ],
};

async function loadKeys() {
  try { keys.value = await biApi.listApiKeys(); } catch (e) { ElMessage.error(e.message || '加载 API Key 失败'); }
}

async function createKey() {
  try {
    const res = await biApi.createApiKey({ ...keyDraft });
    await loadKeys();
    await ElMessageBox.alert(`请立即复制并妥善保存（仅展示一次）：\n${res.token}`, 'API Key 已签发', { type: 'warning' });
  } catch (e) { if (e !== 'cancel' && e?.message) ElMessage.error(e.message); }
}

async function revokeKey(row) {
  try {
    await ElMessageBox.confirm(`撤销「${row.name}」？撤销后立即失效。`, '提示', { type: 'warning' });
    await biApi.revokeApiKey(row.id);
    await loadKeys();
  } catch (e) { if (e !== 'cancel' && e?.message) ElMessage.error(e.message); }
}

async function loadHooks() {
  try { webhooks.value = await biApi.listWebhooks(); } catch (e) { ElMessage.error(e.message || '加载 Webhook 失败'); }
}

async function createHook() {
  try {
    await biApi.createWebhook({ ...hookDraft });
    hookDraft.url = '';
    hookDraft.secret = '';
    await loadHooks();
    ElMessage.success('订阅已添加');
  } catch (e) { ElMessage.error(e.message || '添加失败'); }
}

async function toggleHook(row, enabled) {
  try { await biApi.toggleWebhook(row.id, enabled); await loadHooks(); }
  catch (e) { ElMessage.error(e.message || '操作失败'); }
}

async function removeHook(row) {
  try {
    await ElMessageBox.confirm('删除该订阅？', '提示', { type: 'warning' });
    await biApi.removeWebhook(row.id);
    await loadHooks();
  } catch (e) { if (e !== 'cancel' && e?.message) ElMessage.error(e.message); }
}

async function loadPlugins() {
  try { plugins.value = await biApi.listPlugins(); } catch (e) { ElMessage.error(e.message || '加载插件失败'); }
}

function editPlugin(row) {
  pluginDraft.id = row.id;
  pluginDraft.name = row.name || '';
  pluginDraft.version = row.version || '1.0.0';
  pluginDraft.kind = row.kind || 'chart';
  pluginManifestText.value = JSON.stringify(row.manifest || {}, null, 2);
}

function resetPlugin() {
  pluginDraft.id = '';
  pluginDraft.name = '';
  pluginDraft.version = '1.0.0';
  pluginDraft.kind = 'chart';
  pluginManifestText.value = '{\n  "chartTypes": []\n}';
}

async function savePlugin() {
  let manifest;
  try { manifest = JSON.parse(pluginManifestText.value); }
  catch (e) { ElMessage.error(`Manifest 不是合法 JSON：${e.message}`); return; }
  savingPlugin.value = true;
  try {
    const body = { ...pluginDraft, manifest };
    if (pluginDraft.id) await biApi.updatePlugin(pluginDraft.id, body);
    else await biApi.createPlugin(body);
    await loadPlugins();
    void reloadPluginCharts();
    resetPlugin();
    ElMessage.success('插件已保存');
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
  finally { savingPlugin.value = false; }
}

async function togglePlg(row, enabled) {
  try {
    await biApi.togglePlugin(row.id, enabled);
    await loadPlugins();
    void reloadPluginCharts();
  } catch (e) { ElMessage.error(e.message || '操作失败'); }
}

async function removePlg(row) {
  try {
    await ElMessageBox.confirm(`删除插件「${row.name}」？`, '提示', { type: 'warning' });
    await biApi.removePlugin(row.id);
    if (pluginDraft.id === row.id) resetPlugin();
    await loadPlugins();
    void reloadPluginCharts();
  } catch (e) { if (e !== 'cancel' && e?.message) ElMessage.error(e.message); }
}

async function loadDatasets() {
  try {
    datasets.value = await biApi.listDatasets();
    if (!nlDraft.datasetId) nlDraft.datasetId = datasets.value[0]?.id || '';
  } catch (e) { ElMessage.error(e.message || '加载数据集失败'); }
}

async function parseQuestion() {
  parsing.value = true;
  try { nlResult.value = await biApi.parseNl({ ...nlDraft }); }
  catch (e) { ElMessage.error(e.message || '解析失败'); }
  finally { parsing.value = false; }
}

function loadCurrent() {
  const map = { keys: loadKeys, webhooks: loadHooks, plugins: loadPlugins, nl: loadDatasets };
  return (map[tab.value] || (() => Promise.resolve()))();
}

watch(tab, () => void loadCurrent());
onMounted(() => { if (canEdit.value || canAdmin.value) void loadPlugins(); void loadCurrent(); });
</script>

<style scoped>
.ov { padding: 4px 0 24px; }
.ov-bar { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; }
.ov-eyebrow { margin: 0 0 4px; color: var(--el-color-primary); font-size: 11px; font-weight: 700; letter-spacing: 0.14em; }
.ov-title { margin: 0; font-size: 20px; font-weight: 600; }
.ov-tabs { margin-top: 12px; }
.ov-cols { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(300px, 0.7fr); gap: 16px; }
.ov-panel { min-width: 0; padding: 14px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); }
.ov-panel + .ov-panel { margin-top: 14px; }
.ov-cols > .ov-panel + .ov-panel { margin-top: 0; }
.ov-panel-head { margin-bottom: 10px; font-size: 13px; font-weight: 600; }
.ov-stack { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
.ov-desc { margin-top: 10px; }
.ov-dim { color: var(--el-text-color-secondary); font-size: 12px; }
.ov-code { padding: 12px; overflow: auto; border-radius: 6px; background: var(--el-fill-color-light); font-size: 12px; line-height: 1.6; }
code { color: var(--el-color-primary); }
@media (max-width: 1200px) { .ov-cols { grid-template-columns: 1fr; } }
</style>
