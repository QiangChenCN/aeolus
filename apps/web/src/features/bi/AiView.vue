<template>
  <div class="av">
    <div class="av-bar">
      <div>
        <p class="av-eyebrow">AEOLUS BI · PHASE 8</p>
        <h1 class="av-title">AI 工作台</h1>
      </div>
      <el-tag :type="settings?.enabled === false ? 'info' : 'success'" effect="light">
        {{ settings?.enabled === false ? 'AI 已停用' : 'AI 已启用' }}
      </el-tag>
    </div>

    <el-tabs v-model="tab" class="av-tabs">
      <el-tab-pane label="自然语言问答" name="ask">
        <div class="av-cols">
          <div class="av-panel">
            <div class="av-panel-head">提问</div>
            <el-form :model="askDraft" label-width="90px" size="small">
              <el-form-item label="数据集">
                <el-select v-model="askDraft.datasetId" filterable clearable style="width: 100%">
                  <el-option v-for="d in datasets" :key="d.id" :label="d.name || d.id" :value="d.id" />
                </el-select>
              </el-form-item>
              <el-form-item label="Agent">
                <el-select v-model="askDraft.agentId" style="width: 100%">
                  <el-option label="BI 助手（内置）" value="bi-assistant" />
                  <el-option v-for="a in agents" :key="a.id" :label="a.name" :value="a.id" />
                </el-select>
              </el-form-item>
              <el-form-item label="问题">
                <el-input v-model="askDraft.question" placeholder="例如：上周各团队超时最多的前 10 名" />
              </el-form-item>
              <el-form-item label="执行查询">
                <el-switch v-model="askDraft.execute" />
              </el-form-item>
              <el-form-item><el-button type="primary" :loading="asking" @click="runAsk">提问</el-button></el-form-item>
            </el-form>
            <el-alert type="info" :closable="false">
              AI 只生成语义层 AST，查询仍走统一编译引擎；数据权限、RLS 与对象权限对用户身份原样生效。
            </el-alert>
          </div>
          <div class="av-panel">
            <div class="av-panel-head">解析结果</div>
            <template v-if="askResult">
              <p class="av-dim">置信度 {{ askResult.confidence }} · Agent {{ askResult.agentId }}</p>
              <div v-for="(line, i) in askResult.explanation" :key="`e${i}`" class="av-line">· {{ line }}</div>
              <div v-for="(line, i) in askResult.suggestions" :key="`s${i}`" class="av-line av-warn">建议：{{ line }}</div>
              <div class="av-panel-head av-gap">AST</div>
              <CodeEditor :model-value="askAstJson" readonly placeholder="语义层 AST" />
              <template v-if="askResult.result">
                <div class="av-panel-head av-gap">查询结果</div>
                <el-table :data="askResult.result.rows" border size="small" height="320">
                  <el-table-column
                    v-for="c in resultColumns" :key="c.name" :prop="c.name" :label="c.label || c.name" min-width="130"
                    show-overflow-tooltip
                  />
                </el-table>
                <p class="av-dim">共 {{ askResult.result.total }} 行，耗时 {{ askResult.result.elapsedMs }}ms</p>
              </template>
            </template>
            <p v-else class="av-dim">输入问题后查看 AST 与查询结果。</p>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="生成配置" name="generate">
        <div class="av-cols">
          <div class="av-panel">
            <div class="av-panel-head">输入</div>
            <el-form :model="genDraft" label-width="90px" size="small">
              <el-form-item label="数据集">
                <el-select v-model="genDraft.datasetId" filterable clearable style="width: 100%">
                  <el-option v-for="d in datasets" :key="d.id" :label="d.name || d.id" :value="d.id" />
                </el-select>
              </el-form-item>
              <el-form-item label="查询">
                <el-select v-model="genDraft.queryId" filterable clearable style="width: 100%">
                  <el-option v-for="q in queries" :key="q.id" :label="q.name || q.id" :value="q.id" />
                </el-select>
              </el-form-item>
              <el-form-item label="问题"><el-input v-model="genDraft.question" placeholder="用于判断图表类型" /></el-form-item>
              <el-form-item label="图表 ID">
                <el-input v-model="genDraft.chartIds" placeholder="多个用逗号分隔，用于生成看板" />
              </el-form-item>
              <el-form-item label="看板名称"><el-input v-model="genDraft.name" placeholder="AI 推荐看板" /></el-form-item>
              <el-form-item>
                <el-button type="primary" :loading="generating" @click="runGenerate('chart')">生成图表配置</el-button>
                <el-button :loading="generating" @click="runGenerate('dashboard')">生成看板配置</el-button>
              </el-form-item>
            </el-form>
          </div>
          <div class="av-panel">
            <div class="av-panel-head">{{ generated?.name || '生成结果' }}</div>
            <p v-if="generated?.reason" class="av-dim">{{ generated.reason }}</p>
            <CodeEditor :model-value="generatedJson" readonly placeholder="生成的配置 JSON" />
            <div class="av-stack">
              <el-button :disabled="!generated" @click="copyGenerated">复制 JSON</el-button>
              <el-button
                v-if="generatedKind === 'chart' && generated?.queryId"
                type="primary" @click="saveGeneratedChart"
              >保存为图表</el-button>
            </div>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="洞察与研究" name="insights">
        <div class="av-cols">
          <div class="av-panel">
            <div class="av-panel-head">分析范围</div>
            <el-form :model="insightDraft" label-width="90px" size="small">
              <el-form-item label="数据集">
                <el-select v-model="insightDraft.datasetId" filterable clearable style="width: 100%">
                  <el-option v-for="d in datasets" :key="d.id" :label="d.name || d.id" :value="d.id" />
                </el-select>
              </el-form-item>
              <el-form-item label="查询">
                <el-select v-model="insightDraft.queryId" filterable clearable style="width: 100%">
                  <el-option v-for="q in queries" :key="q.id" :label="q.name || q.id" :value="q.id" />
                </el-select>
              </el-form-item>
              <el-form-item label="问题"><el-input v-model="insightDraft.question" placeholder="可选，用于生成分析 AST" /></el-form-item>
              <el-form-item>
                <el-button type="primary" :loading="analyzing" @click="runInsight('insights')">生成摘要</el-button>
                <el-button :loading="analyzing" @click="runInsight('research')">深度研究</el-button>
              </el-form-item>
            </el-form>
          </div>
          <div class="av-panel">
            <div class="av-panel-head">洞察结论</div>
            <div v-for="(item, i) in insightList" :key="i" class="av-insight">
              <div class="av-insight-title">
                <el-tag :type="item.severity === 'warn' ? 'warning' : 'info'" size="small">{{ item.kind }}</el-tag>
                {{ item.title }}
              </div>
              <div class="av-dim">{{ item.detail }}</div>
            </div>
            <p v-if="!insightList.length" class="av-dim">运行分析后展示摘要、趋势、分布与异常结论。</p>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="Agent 管理" name="agents">
        <div class="av-cols">
          <div class="av-panel">
            <div class="av-panel-head">Agent 列表</div>
            <el-table :data="agents" border size="small" height="560" highlight-current-row @row-click="editAgent">
              <el-table-column prop="name" label="名称" min-width="140" />
              <el-table-column label="动作" min-width="200">
                <template #default="{ row }">{{ (row.actions || []).join(', ') }}</template>
              </el-table-column>
              <el-table-column label="数据集白名单" width="160">
                <template #default="{ row }">{{ row.datasetIds?.length ? `${row.datasetIds.length} 个` : '不限' }}</template>
              </el-table-column>
              <el-table-column label="启用" width="90">
                <template #default="{ row }">
                  <el-switch :model-value="!!row.enabled" :disabled="!canAdmin" @change="(v) => toggleAgent(row, v)" />
                </template>
              </el-table-column>
              <el-table-column v-if="canAdmin" label="操作" width="150" fixed="right">
                <template #default="{ row }">
                  <el-button link type="primary" @click.stop="editAgent(row)">编辑</el-button>
                  <el-button link type="danger" @click.stop="removeAgent(row)">删除</el-button>
                </template>
              </el-table-column>
            </el-table>
            <el-alert type="info" :closable="false" class="av-gap">
              内置 BI 助手始终可用。自定义 Agent 只能收窄动作与数据集范围，数据权限仍取调用者会话。
            </el-alert>
          </div>
          <div v-if="canAdmin" class="av-panel">
            <div class="av-panel-head">{{ agentDraft.id ? '编辑 Agent' : '新建 Agent' }}</div>
            <el-form :model="agentDraft" label-width="90px" size="small">
              <el-form-item label="ID"><el-input v-model="agentDraft.id" :disabled="!!agentDraft.id" placeholder="留空自动生成" /></el-form-item>
              <el-form-item label="名称"><el-input v-model="agentDraft.name" /></el-form-item>
              <el-form-item label="说明"><el-input v-model="agentDraft.description" /></el-form-item>
              <el-form-item label="允许动作">
                <el-select v-model="agentDraft.actions" multiple style="width: 100%">
                  <el-option v-for="a in ACTIONS" :key="a" :label="a" :value="a" />
                </el-select>
              </el-form-item>
              <el-form-item label="数据集">
                <el-select v-model="agentDraft.datasetIds" multiple filterable style="width: 100%">
                  <el-option v-for="d in datasets" :key="d.id" :label="d.name || d.id" :value="d.id" />
                </el-select>
              </el-form-item>
              <el-form-item>
                <el-button type="primary" @click="saveAgent">保存</el-button>
                <el-button @click="resetAgent">清空</el-button>
              </el-form-item>
            </el-form>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="设置与 MCP" name="mcp">
        <div class="av-cols">
          <div class="av-panel">
            <div class="av-panel-head">AI 设置</div>
            <el-form v-if="settings" :model="settings" label-width="110px" size="small">
              <el-form-item label="启用 AI"><el-switch v-model="settings.enabled" :disabled="!canAdmin" /></el-form-item>
              <el-form-item label="单次最大行数"><el-input-number v-model="settings.maxRows" :min="100" :max="20000" :disabled="!canAdmin" /></el-form-item>
              <el-form-item label="Provider"><el-input v-model="settings.provider" :disabled="!canAdmin" /></el-form-item>
              <el-form-item v-if="canAdmin"><el-button type="primary" @click="saveSettings">保存设置</el-button></el-form-item>
            </el-form>
            <el-alert type="info" :closable="false">
              当前使用内置规则引擎（provider=rule-based），不调用外部模型、不直连业务库；后续可替换为模型 Provider。
            </el-alert>
          </div>
          <div class="av-panel">
            <div class="av-panel-head">MCP 工具</div>
            <el-table :data="tools" border size="small" height="300" highlight-current-row @row-click="onToolClick">
              <el-table-column prop="name" label="工具名" min-width="180" />
              <el-table-column prop="description" label="说明" min-width="240" show-overflow-tooltip />
            </el-table>
            <div class="av-panel-head av-gap">调用参数（JSON）</div>
            <CodeEditor v-model="mcpArgsText" placeholder='{"question":"近 7 天超时最多的前 5 名"}' />
            <div class="av-stack">
              <el-button type="primary" :loading="callingMcp" @click="callTool">调用</el-button>
            </div>
            <div class="av-panel-head av-gap">调用结果</div>
            <CodeEditor :model-value="mcpResultJson" readonly placeholder="MCP 调用结果" />
          </div>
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

const ACTIONS = ['ask', 'chart', 'dashboard', 'insights', 'research', 'mcp'];

const { canAdmin } = useBiPerm();
const tab = ref('ask');
const datasets = ref([]);
const queries = ref([]);
const agents = ref([]);
const settings = ref(null);
const tools = ref([]);
const asking = ref(false);
const generating = ref(false);
const analyzing = ref(false);
const callingMcp = ref(false);

const askDraft = reactive({ question: '', datasetId: '', agentId: 'bi-assistant', execute: true });
const genDraft = reactive({ question: '', datasetId: '', queryId: '', chartIds: '', name: '' });
const insightDraft = reactive({ question: '', datasetId: '', queryId: '' });
const agentDraft = reactive({ id: '', name: '', description: '', actions: [...ACTIONS], datasetIds: [] });
const mcpArgsText = ref('{\n  "question": "近 7 天超时最多的前 5 名"\n}');

const askResult = ref(null);
const generated = ref(null);
const generatedKind = ref('chart');
const insightList = ref([]);
const mcpResult = ref(null);

const askAstJson = computed(() => (askResult.value ? JSON.stringify(askResult.value.ast, null, 2) : ''));
const generatedJson = computed(() => (generated.value ? JSON.stringify(generated.value.config || generated.value, null, 2) : ''));
const mcpResultJson = computed(() => (mcpResult.value === null ? '' : JSON.stringify(mcpResult.value, null, 2)));
const resultColumns = computed(() => {
  const cols = askResult.value?.result?.columns || [];
  return cols.map((c) => (typeof c === 'string' ? { name: c, label: c } : { name: c.name, label: c.label || c.name }));
});

async function loadBase() {
  try {
    const [ds, qs, ag, st, tl] = await Promise.all([
      biApi.listDatasets(), biApi.listSavedQueries(), biApi.listAiAgents(),
      biApi.aiSettings(), biApi.aiMcpTools(),
    ]);
    datasets.value = ds;
    queries.value = qs;
    agents.value = ag;
    settings.value = st;
    tools.value = tl;
    if (!currentTool.value && tl.length) currentTool.value = tl[0].name;
    if (!askDraft.datasetId) askDraft.datasetId = ds[0]?.id || '';
    if (!genDraft.datasetId) genDraft.datasetId = ds[0]?.id || '';
    if (!insightDraft.datasetId) insightDraft.datasetId = ds[0]?.id || '';
  } catch (e) { ElMessage.error(e.message || '加载 AI 基础数据失败'); }
}

async function runAsk() {
  asking.value = true;
  try {
    askResult.value = await biApi.aiAsk({
      question: askDraft.question, execute: askDraft.execute, agentId: askDraft.agentId,
      ...(askDraft.datasetId ? { datasetId: askDraft.datasetId } : {}),
    });
  } catch (e) { ElMessage.error(e.message || '提问失败'); }
  finally { asking.value = false; }
}

async function runGenerate(kind) {
  generating.value = true;
  try {
    const body = {
      agentId: askDraft.agentId,
      question: genDraft.question,
      ...(genDraft.datasetId ? { datasetId: genDraft.datasetId } : {}),
      ...(genDraft.queryId ? { queryId: genDraft.queryId } : {}),
      ...(genDraft.name ? { name: genDraft.name } : {}),
      chartIds: genDraft.chartIds.split(',').map((s) => s.trim()).filter(Boolean),
      queryIds: genDraft.queryId ? [genDraft.queryId] : [],
    };
    generated.value = kind === 'chart' ? await biApi.aiChart(body) : await biApi.aiDashboard(body);
    generatedKind.value = kind;
  } catch (e) { ElMessage.error(e.message || '生成失败'); }
  finally { generating.value = false; }
}

async function saveGeneratedChart() {
  try {
    await biApi.createChart({
      name: generated.value.name,
      queryId: generated.value.queryId,
      config: generated.value.config,
    });
    ElMessage.success('图表已保存');
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
}

async function copyGenerated() {
  try {
    await navigator.clipboard.writeText(generatedJson.value);
    ElMessage.success('JSON 已复制');
  } catch { ElMessage.error('复制失败，请手动选择文本'); }
}

async function runInsight(kind) {
  analyzing.value = true;
  try {
    const body = {
      agentId: askDraft.agentId,
      question: insightDraft.question,
      ...(insightDraft.datasetId ? { datasetId: insightDraft.datasetId } : {}),
      ...(insightDraft.queryId ? { queryId: insightDraft.queryId } : {}),
    };
    const res = kind === 'insights' ? await biApi.aiInsights(body) : await biApi.aiResearch(body);
    insightList.value = res.insights || [];
  } catch (e) { ElMessage.error(e.message || '分析失败'); }
  finally { analyzing.value = false; }
}

function editAgent(row) {
  agentDraft.id = row.id;
  agentDraft.name = row.name;
  agentDraft.description = row.description || '';
  agentDraft.actions = [...(row.actions || [])];
  agentDraft.datasetIds = [...(row.datasetIds || [])];
}

function resetAgent() {
  agentDraft.id = '';
  agentDraft.name = '';
  agentDraft.description = '';
  agentDraft.actions = [...ACTIONS];
  agentDraft.datasetIds = [];
}

async function saveAgent() {
  try {
    const body = { ...agentDraft };
    if (agentDraft.id) await biApi.updateAiAgent(agentDraft.id, body);
    else await biApi.createAiAgent(body);
    agents.value = await biApi.listAiAgents();
    resetAgent();
    ElMessage.success('Agent 已保存');
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
}

async function toggleAgent(row, enabled) {
  try {
    await biApi.toggleAiAgent(row.id, enabled);
    agents.value = await biApi.listAiAgents();
  } catch (e) { ElMessage.error(e.message || '操作失败'); }
}

async function removeAgent(row) {
  try {
    await ElMessageBox.confirm(`删除 Agent「${row.name}」？`, '提示', { type: 'warning' });
    await biApi.removeAiAgent(row.id);
    agents.value = await biApi.listAiAgents();
  } catch (e) { if (e !== 'cancel' && e?.message) ElMessage.error(e.message); }
}

async function saveSettings() {
  try {
    settings.value = await biApi.saveAiSettings({
      enabled: settings.value.enabled, maxRows: settings.value.maxRows, provider: settings.value.provider,
    });
    ElMessage.success('设置已保存');
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
}

function pickTool(row) {
  const schema = row.inputSchema?.properties || {};
  const args = {};
  for (const key of Object.keys(schema)) args[key] = '';
  mcpArgsText.value = JSON.stringify(args, null, 2);
}

async function callTool() {
  let args;
  try { args = JSON.parse(mcpArgsText.value); }
  catch (e) { ElMessage.error(`参数不是合法 JSON：${e.message}`); return; }
  callingMcp.value = true;
  try {
    mcpResult.value = await biApi.aiMcpCall(currentTool.value || tools.value[0]?.name, args);
  } catch (e) { ElMessage.error(e.message || '调用失败'); }
  finally { callingMcp.value = false; }
}

const currentTool = ref('');
function onToolClick(row) { currentTool.value = row.name; pickTool(row); }

onMounted(() => void loadBase());
watch(tab, () => { if (tab.value === 'agents') void biApi.listAiAgents().then((r) => { agents.value = r; }); });
</script>

<style scoped>
.av { padding: 4px 0 24px; }
.av-bar { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; }
.av-eyebrow { margin: 0 0 4px; color: var(--el-color-primary); font-size: 11px; font-weight: 700; letter-spacing: 0.14em; }
.av-title { margin: 0; font-size: 20px; font-weight: 600; }
.av-tabs { margin-top: 12px; }
.av-cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; }
.av-panel { min-width: 0; padding: 14px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); }
.av-panel-head { margin-bottom: 10px; font-size: 13px; font-weight: 600; }
.av-gap { margin-top: 12px; }
.av-line { margin: 4px 0; font-size: 12px; }
.av-warn { color: var(--el-color-warning); }
.av-dim { color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }
.av-stack { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.av-insight { margin-bottom: 10px; padding: 10px; border-radius: 6px; background: var(--el-fill-color-light); }
.av-insight-title { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; font-size: 13px; font-weight: 600; }
@media (max-width: 1200px) { .av-cols { grid-template-columns: 1fr; } }
</style>
