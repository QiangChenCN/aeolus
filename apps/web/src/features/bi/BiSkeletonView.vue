<template>
  <div class="bi-skeleton">
    <section class="bi-card">
      <p class="bi-card__eyebrow">AEOLUS BI · PHASE 0</p>
      <h1>BI 骨架</h1>
      <p class="bi-card__desc">契约与骨架已就绪。后续阶段将在此接入数据源、数据集、查询、图表与仪表盘。</p>
      <dl class="bi-card__meta">
        <div><dt>页面路由</dt><dd>/bi</dd></div>
        <div><dt>API 前缀</dt><dd>/api/bi</dd></div>
      </dl>
    </section>
  </div>
</template>

<style scoped>
.bi-skeleton {
  padding: 24px;
}

.bi-card {
  width: min(560px, 100%);
  padding: 32px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 16px;
  background: var(--el-bg-color);
  box-shadow: 0 12px 32px rgba(31, 35, 41, 0.06);
}

.bi-card__eyebrow {
  margin: 0 0 12px;
  color: var(--el-color-primary);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.12em;
}

h1 {
  margin: 0 0 12px;
  font-size: 28px;
  line-height: 1.3;
}

.bi-card__desc {
  margin: 0 0 24px;
  color: var(--el-text-color-regular);
  line-height: 1.7;
}

.bi-card__meta {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin: 0;
  padding-top: 20px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.bi-card__meta div {
  padding: 12px 14px;
  border-radius: 10px;
  background: var(--el-fill-color-light);
}

dt {
  margin-bottom: 6px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

dd {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 14px;
  font-weight: 600;
}
</style>
