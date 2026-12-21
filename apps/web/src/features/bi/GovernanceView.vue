<template>
  <div class="gv">
    <div class="gv-bar">
      <div>
        <p class="gv-eyebrow">AEOLUS BI · PHASE 6</p>
        <h1 class="gv-title">权限与治理</h1>
      </div>
      <el-tag :type="canAdmin ? 'success' : 'info'" effect="light">
        {{ canAdmin ? '管理员视图' : '只读视图' }}
      </el-tag>
    </div>

    <el-tabs v-model="tab" class="gv-tabs">
      <el-tab-pane label="审计日志" name="audit">
        <div class="gv-filter">
          <el-input v-model="auditFilters.username" placeholder="用户" clearable style="width: 150px" />
          <el-input v-model="auditFilters.action" placeholder="操作（模糊）" clearable style="width: 170px" />
          <el-input v-model="auditFilters.objectType" placeholder="对象类型" clearable style="width: 150px" />
          <el-button @click="loadAudit">查询</el-button>
        </div>
        <el-table :data="auditRows" border size="small" height="600">
          <el-table-column prop="id" label="ID" width="90" />
          <el-table-column prop="username" label="用户" width="130" />
          <el-table-column prop="action" label="操作" width="200" show-overflow-tooltip />
          <el-table-column prop="object_type" label="对象类型" width="130" />
          <el-table-column prop="object_id" label="对象 ID" min-width="160" show-overflow-tooltip />
          <el-table-column prop="created_at" label="时间" width="190" />
          <el-table-column label="详情" min-width="220">
            <template #default="{ row }"><code>{{ JSON.stringify(row.detail).slice(0, 140) }}</code></template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <el-tab-pane label="使用分析" name="usage">
        <div v-if="usage" class="gv-cols3">
          <div v-for="block in usageBlocks" :key="block.title" class="gv-panel">
            <div class="gv-panel-head">{{ block.title }}</div>
            <el-table :data="block.rows" border size="small" height="520">
              <el-table-column prop="label" label="维度" min-width="140" show-overflow-tooltip />
              <el-table-column prop="count" label="次数" width="100" align="right" />
            </el-table>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane v-if="canAdmin" label="对象权限" name="perms">
        <div class="gv-cols">
          <div class="gv-panel">
            <div class="gv-panel-head">授权列表</div>
            <el-table :data="perms" border size="small" height="520">
              <el-table-column prop="subjectType" label="主体" width="100" />
              <el-table-column prop="subjectId" label="主体 ID" min-width="130" show-overflow-tooltip />
              <el-table-column prop="objectType" label="对象" width="110" />
              <el-table-column prop="objectId" label="对象 ID" min-width="140" show-overflow-tooltip />
              <el-table-column prop="action" label="动作" width="100" />
              <el-table-column label="操作" width="80">
                <template #default="{ row }">
                  <el-button link type="danger" @click="revokePerm(row)">撤销</el-button>
                </template>
              </el-table-column>
            </el-table>
          </div>
          <div class="gv-panel">
            <div class="gv-panel-head">新增授权</div>
            <el-form :model="permDraft" label-width="100px" size="small">
              <el-form-item label="主体类型">
                <el-select v-model="permDraft.subjectType" style="width: 160px">
                  <el-option label="用户 user" value="user" />
                  <el-option label="角色 role" value="role" />
                  <el-option label="组 group" value="group" />
                </el-select>
              </el-form-item>
              <el-form-item label="主体 ID"><el-input v-model="permDraft.subjectId" /></el-form-item>
              <el-form-item label="对象类型">
                <el-select v-model="permDraft.objectType" style="width: 180px">
                  <el-option v-for="o in OBJECT_TYPES" :key="o" :label="o" :value="o" />
                </el-select>
              </el-form-item>
              <el-form-item label="对象 ID"><el-input v-model="permDraft.objectId" placeholder="* 表示全部" /></el-form-item>
              <el-form-item label="动作">
                <el-select v-model="permDraft.action" style="width: 160px">
                  <el-option label="view 查看" value="view" />
                  <el-option label="edit 编辑" value="edit" />
                  <el-option label="admin 管理" value="admin" />
                  <el-option label="sensitive 敏感字段" value="sensitive" />
                </el-select>
              </el-form-item>
              <el-form-item><el-button type="primary" @click="grantPerm">授权</el-button></el-form-item>
            </el-form>
            <el-alert type="info" :closable="false">
              对象未配置任何授权时默认放行；一旦配置，仅命中授权的用户/角色放行，admin 角色始终放行。
              `sensitive` 为独立能力，需单独授予或由 admin 拥有。
            </el-alert>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="目录与血缘" name="catalog">
        <div class="gv-cols">
          <div class="gv-panel">
            <div class="gv-panel-head">指标目录（数据集 / 字段）</div>
            <el-table :data="catalog" border size="small" height="520">
              <el-table-column type="expand">
                <template #default="{ row }">
                  <el-table :data="row.fields" border size="small">
                    <el-table-column prop="name" label="字段" min-width="160" />
                    <el-table-column prop="label" label="名称" min-width="140" />
                    <el-table-column prop="kind" label="类型" width="100" />
                    <el-table-column label="敏感" width="80">
                      <template #default="{ row: f }">
                        <el-tag v-if="f.sensitive" type="danger" size="small">是</el-tag>
                        <span v-else>否</span>
                      </template>
                    </el-table-column>
                  </el-table>
                </template>
              </el-table-column>
              <el-table-column prop="name" label="数据集" min-width="160" show-overflow-tooltip />
              <el-table-column prop="sourceRef" label="来源" min-width="160" show-overflow-tooltip />
              <el-table-column prop="owner" label="负责人" width="120" />
              <el-table-column label="验证" width="100">
                <template #default="{ row }"><el-tag size="small" :type="row.verified === 'verified' ? 'success' : 'info'">{{ row.verified }}</el-tag></template>
              </el-table-column>
            </el-table>
          </div>
          <div class="gv-panel">
            <div class="gv-panel-head">数据血缘</div>
            <el-table :data="lineage" border size="small" height="380">
              <el-table-column prop="fromType" label="来源类型" width="120" />
              <el-table-column prop="fromId" label="来源 ID" min-width="150" show-overflow-tooltip />
              <el-table-column prop="toType" label="目标类型" width="120" />
              <el-table-column prop="toId" label="目标 ID" min-width="150" show-overflow-tooltip />
              <el-table-column v-if="canAdmin" label="操作" width="70">
                <template #default="{ row }"><el-button link type="danger" @click="removeLineageRow(row)">删</el-button></template>
              </el-table-column>
            </el-table>
            <el-form v-if="canAdmin" :model="lineageDraft" inline size="small" class="gv-inline">
              <el-form-item><el-input v-model="lineageDraft.fromType" placeholder="来源类型" style="width: 120px" /></el-form-item>
              <el-form-item><el-input v-model="lineageDraft.fromId" placeholder="来源 ID" style="width: 150px" /></el-form-item>
              <el-form-item><el-input v-model="lineageDraft.toType" placeholder="目标类型" style="width: 120px" /></el-form-item>
              <el-form-item><el-input v-model="lineageDraft.toId" placeholder="目标 ID" style="width: 150px" /></el-form-item>
              <el-form-item><el-button @click="addLineageRow">添加</el-button></el-form-item>
            </el-form>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="验证 / 审核 / 评论" name="govern">
        <div class="gv-cols3">
          <div class="gv-panel">
            <div class="gv-panel-head">内容验证标记</div>
            <el-table :data="verifications" border size="small" height="360">
              <el-table-column prop="objectType" label="对象" width="110" />
              <el-table-column prop="objectId" label="ID" min-width="140" show-overflow-tooltip />
              <el-table-column prop="status" label="状态" width="110" />
            </el-table>
            <el-form v-if="canAdmin" :model="verifyDraft" size="small" class="gv-stack">
              <el-input v-model="verifyDraft.objectType" placeholder="对象类型（dataset/chart/dashboard）" />
              <el-input v-model="verifyDraft.objectId" placeholder="对象 ID" />
              <el-select v-model="verifyDraft.status">
                <el-option label="unverified" value="unverified" />
                <el-option label="verified" value="verified" />
                <el-option label="rejected" value="rejected" />
              </el-select>
              <el-input v-model="verifyDraft.note" placeholder="备注" />
              <el-button @click="saveVerification">保存标记</el-button>
            </el-form>
          </div>

          <div class="gv-panel">
            <div class="gv-panel-head">审核（JSON 版本 + 状态）</div>
            <el-table :data="reviews" border size="small" height="360">
              <el-table-column prop="objectType" label="对象" width="100" />
              <el-table-column prop="objectId" label="ID" min-width="120" show-overflow-tooltip />
              <el-table-column prop="version" label="版本" width="70" />
              <el-table-column prop="status" label="状态" width="90" />
              <el-table-column v-if="canAdmin" label="操作" width="130">
                <template #default="{ row }">
                  <el-button v-if="row.status === 'pending'" link type="primary" @click="decide(row, 'approved')">通过</el-button>
                  <el-button v-if="row.status === 'pending'" link type="danger" @click="decide(row, 'rejected')">驳回</el-button>
                </template>
              </el-table-column>
            </el-table>
            <el-form v-if="canEdit" :model="reviewDraft" size="small" class="gv-stack">
              <el-input v-model="reviewDraft.objectType" placeholder="对象类型" />
              <el-input v-model="reviewDraft.objectId" placeholder="对象 ID" />
              <el-input-number v-model="reviewDraft.version" :min="1" controls-position="right" />
              <el-input v-model="reviewDraft.note" placeholder="说明" />
              <el-button @click="requestReview">提交审核</el-button>
            </el-form>
          </div>

          <div class="gv-panel">
            <div class="gv-panel-head">评论</div>
            <div class="gv-filter">
              <el-input v-model="commentQuery.objectType" placeholder="对象类型" style="width: 130px" />
              <el-input v-model="commentQuery.objectId" placeholder="对象 ID" style="width: 150px" />
              <el-button @click="loadComments">加载</el-button>
            </div>
            <el-table :data="comments" border size="small" height="300">
              <el-table-column prop="username" label="用户" width="110" />
              <el-table-column prop="content" label="内容" min-width="180" show-overflow-tooltip />
              <el-table-column prop="createdAt" label="时间" width="170" />
              <el-table-column v-if="canEdit" label="操作" width="60">
                <template #default="{ row }"><el-button link type="danger" @click="removeCommentRow(row)">删</el-button></template>
              </el-table-column>
            </el-table>
            <el-form v-if="canEdit" :model="commentDraft" size="small" class="gv-stack">
              <el-input v-model="commentDraft.objectType" placeholder="对象类型" />
              <el-input v-model="commentDraft.objectId" placeholder="对象 ID" />
              <el-input v-model="commentDraft.content" type="textarea" :rows="2" placeholder="评论内容" />
              <el-button @click="addCommentRow">发表评论</el-button>
            </el-form>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="安全态势" name="security">
        <el-descriptions v-if="security" :column="2" border class="gv-desc">
          <el-descriptions-item label="统一登录 SSO">{{ security.sso }}</el-descriptions-item>
          <el-descriptions-item label="机器令牌">{{ security.machineToken ? '已启用' : '未启用' }}</el-descriptions-item>
          <el-descriptions-item label="2FA / MFA">{{ security.mfa ? '已启用' : '未启用' }}</el-descriptions-item>
          <el-descriptions-item label="用户 API Key">{{ apiKeyText }}</el-descriptions-item>
          <el-descriptions-item label="说明" :span="2">{{ security.note }}</el-descriptions-item>
        </el-descriptions>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useAuthStore } from '@shared/stores/auth.js';
import { ElMessage, ElMessageBox } from 'element-plus';
import { biApi } from './api.js';

const OBJECT_TYPES = ['datasource', 'dataset', 'query', 'chart', 'dashboard', 'alert', 'report'];
const auth = useAuthStore();
const canAdmin = computed(() => auth.hasPerm('bi:admin'));
const canEdit = computed(() => auth.hasPerm('bi:edit') || canAdmin.value);

const tab = ref('audit');
const auditFilters = reactive({ username: '', action: '', objectType: '', limit: 200 });
const auditRows = ref([]);
const usage = ref(null);
const perms = ref([]);
const lineage = ref([]);
const catalog = ref([]);
const verifications = ref([]);
const reviews = ref([]);
const comments = ref([]);
const security = ref(null);

const permDraft = reactive({ subjectType: 'user', subjectId: '', objectType: 'dataset', objectId: '*', action: 'view' });
const lineageDraft = reactive({ fromType: 'datasource', fromId: '', toType: 'dataset', toId: '' });
const verifyDraft = reactive({ objectType: 'dataset', objectId: '', status: 'verified', note: '' });
const reviewDraft = reactive({ objectType: 'chart', objectId: '', version: 1, note: '' });
const commentQuery = reactive({ objectType: 'chart', objectId: '' });
const commentDraft = reactive({ objectType: 'chart', objectId: '', content: '' });

const usageBlocks = computed(() => [
  { title: '按日期', rows: (usage.value?.byDay || []).map((r) => ({ label: r.day, count: r.count })) },
  { title: '按操作', rows: (usage.value?.byAction || []).map((r) => ({ label: r.action, count: r.count })) },
  { title: '按用户', rows: (usage.value?.byUser || []).map((r) => ({ label: r.username, count: r.count })) },
]);

/** API Key 状态按后端真实统计展示（生效中的 Key 数量），不再只给「已启用/未启用」。 */
const apiKeyText = computed(() => {
  const s = security.value || {};
  if (!s.apiKey) return '未启用（尚未发放生效中的 API Key）';
  const n = Number(s.apiKeyActiveCount || 0);
  return n > 0 ? `已启用（生效中 ${n} 个）` : '已启用';
});

async function loadAudit() {
  try {
    const filters = Object.fromEntries(Object.entries(auditFilters).filter(([, v]) => v !== '' && v !== null));
    auditRows.value = await biApi.governanceAudit(filters);
  } catch (e) { ElMessage.error(e.message || '加载审计失败'); }
}

async function loadUsage() {
  try { usage.value = await biApi.governanceUsage(); } catch (e) { ElMessage.error(e.message || '加载使用分析失败'); }
}

async function loadPerms() {
  try { perms.value = await biApi.listPermissions(); } catch (e) { ElMessage.error(e.message || '加载权限失败'); }
}

async function grantPerm() {
  try {
    await biApi.grantPermission({ ...permDraft, objectId: permDraft.objectId || '*' });
    await loadPerms();
    ElMessage.success('授权已保存');
  } catch (e) { ElMessage.error(e.message || '授权失败'); }
}

async function revokePerm(row) {
  try {
    await biApi.revokePermission(row.id);
    await loadPerms();
    ElMessage.success('已撤销');
  } catch (e) { ElMessage.error(e.message || '撤销失败'); }
}

async function loadCatalog() {
  try {
    const [cat, lin] = await Promise.all([biApi.governanceCatalog(), biApi.governanceLineage()]);
    catalog.value = cat;
    lineage.value = lin;
  } catch (e) { ElMessage.error(e.message || '加载目录失败'); }
}

async function addLineageRow() {
  try {
    await biApi.addLineage({ ...lineageDraft });
    await loadCatalog();
    ElMessage.success('血缘已添加');
  } catch (e) { ElMessage.error(e.message || '添加失败'); }
}

async function removeLineageRow(row) {
  try {
    await biApi.removeLineage(row.id);
    await loadCatalog();
  } catch (e) { ElMessage.error(e.message || '删除失败'); }
}

async function loadGovern() {
  try {
    const [vs, rs] = await Promise.all([biApi.governanceVerifications(), biApi.governanceReviews()]);
    verifications.value = vs;
    reviews.value = rs;
    await loadComments();
  } catch (e) { ElMessage.error(e.message || '加载治理数据失败'); }
}

async function saveVerification() {
  try {
    await biApi.setVerification({ ...verifyDraft });
    await loadGovern();
    ElMessage.success('验证标记已保存');
  } catch (e) { ElMessage.error(e.message || '保存失败'); }
}

async function requestReview() {
  try {
    await biApi.createReview({ ...reviewDraft });
    await loadGovern();
    ElMessage.success('已提交审核');
  } catch (e) { ElMessage.error(e.message || '提交失败'); }
}

async function decide(row, status) {
  try {
    await biApi.decideReview(row.id, { status, note: row.note || '' });
    await loadGovern();
    ElMessage.success(`已${status === 'approved' ? '通过' : '驳回'}`);
  } catch (e) { ElMessage.error(e.message || '操作失败'); }
}

async function loadComments() {
  try {
    comments.value = await biApi.governanceComments(commentQuery.objectType, commentQuery.objectId);
  } catch (e) { ElMessage.error(e.message || '加载评论失败'); }
}

async function addCommentRow() {
  try {
    await biApi.addComment({ ...commentDraft });
    await loadComments();
    commentDraft.content = '';
    ElMessage.success('评论已发表');
  } catch (e) { ElMessage.error(e.message || '发表失败'); }
}

async function removeCommentRow(row) {
  try {
    await ElMessageBox.confirm('删除该评论？', '提示', { type: 'warning' });
    await biApi.removeComment(row.id);
    await loadComments();
  } catch (e) { if (e !== 'cancel' && e?.message) ElMessage.error(e.message); }
}

async function loadSecurity() {
  try { security.value = await biApi.securityStatus(); } catch (e) { ElMessage.error(e.message || '加载安全状态失败'); }
}

function loadCurrent() {
  const map = {
    audit: loadAudit,
    usage: loadUsage,
    perms: loadPerms,
    catalog: loadCatalog,
    govern: loadGovern,
    security: loadSecurity,
  };
  return (map[tab.value] || loadAudit)();
}

watch(tab, () => void loadCurrent());
onMounted(() => void loadCurrent());
</script>

<style scoped>
.gv { padding: 4px 0 24px; }
.gv-bar { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; }
.gv-eyebrow { margin: 0 0 4px; color: var(--el-color-primary); font-size: 11px; font-weight: 700; letter-spacing: 0.14em; }
.gv-title { margin: 0; font-size: 20px; font-weight: 600; }
.gv-tabs { margin-top: 12px; }
.gv-filter { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.gv-cols { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(280px, 0.8fr); gap: 16px; }
.gv-cols3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
.gv-panel { min-width: 0; padding: 14px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); }
.gv-panel-head { margin-bottom: 10px; font-size: 13px; font-weight: 600; }
.gv-inline { flex-wrap: wrap; margin-top: 10px; }
.gv-stack { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
.gv-desc { margin-top: 10px; }
code { color: var(--el-text-color-secondary); font-size: 12px; }
@media (max-width: 1200px) { .gv-cols, .gv-cols3 { grid-template-columns: 1fr; } }
</style>
