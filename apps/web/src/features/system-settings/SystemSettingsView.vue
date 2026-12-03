<template>
  <div class="sys">
    <h2 class="v-title">系统设置</h2>
    <p class="muted">系统级集成与外部服务配置。以下为当前已接入的设置模块：</p>
    <div class="cards">
      <RouterLink to="/settings/integrations" class="card">
        <div>
          <div class="card-t">三方集成</div>
          <div class="card-d">钉钉（授权 / SSO / dws CLI）与企业微信（官方 CLI 授权与命令调用）两个 tab；机器人凭据与实例请在「机器人」模块管理</div>
        </div>
        <el-icon class="card-arw"><ArrowRight /></el-icon>
      </RouterLink>
      <RouterLink to="/settings/credentials" class="card">
        <div>
          <div class="card-t">外部凭证</div>
          <div class="card-d">风神（Aeolus）登录账号与 MinIO 图床连接（endpoint / bucket / 密钥），保存后热生效</div>
        </div>
        <el-icon class="card-arw"><ArrowRight /></el-icon>
      </RouterLink>
      <RouterLink to="/settings/sources" class="card">
        <div>
          <div class="card-t">取数基座</div>
          <div class="card-d">当前全部取数服务的只读盘点：状态、入口与关联看板</div>
        </div>
        <el-icon class="card-arw"><ArrowRight /></el-icon>
      </RouterLink>
      <RouterLink to="/settings/ai" class="card">
        <div>
          <div class="card-t">AI 设置</div>
          <div class="card-d">DeepSeek Harness 的 API Key / Base URL / 模型与超时配置，保存后热生效</div>
        </div>
        <el-icon class="card-arw"><ArrowRight /></el-icon>
      </RouterLink>
      <RouterLink to="/settings/rbac" class="card">
        <div>
          <div class="card-t">权限管理</div>
          <div class="card-d">账号、角色、密码策略与个人改密（账号管理 / 角色管理 / 密码策略 / 个人改密）</div>
        </div>
        <el-icon class="card-arw"><ArrowRight /></el-icon>
      </RouterLink>
    </div>
  </div>
</template>

<script setup>
</script>

<style scoped>
.sys { padding: var(--sp-20); max-width: 980px; }
.v-title { margin: 0 0 var(--sp-16); font-size: var(--el-font-size-extra-large); }
.muted { color: var(--el-text-color-secondary); }
.cards { display: flex; flex-direction: column; gap: var(--sp-12); margin-top: var(--sp-12); }
.card {
  display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12);
  max-width: 420px;
  padding: var(--sp-16); border: 1px solid #ebeef5; border-radius: 8px;
  text-decoration: none; color: var(--el-text-color-primary);
  transition: border-color .15s, box-shadow .15s;
}
.card:hover { border-color: var(--el-color-primary); box-shadow: 0 2px 12px rgba(0,0,0,.06); }
.card-t { font-weight: var(--fw-semibold); font-size: var(--el-font-size-medium); }
.card-d { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); margin-top: 4px; }
.card-arw { font-size: 18px; color: var(--el-text-color-secondary); }
</style>
