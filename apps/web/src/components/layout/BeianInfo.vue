<template>
  <span class="beian-sep">·</span>
  <a class="beian-link" href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">
    <img class="beian-icon" src="/beian-icp.png?v=2" alt="ICP备案图标" />
    <span>蜀ICP备2025175951号-1</span>
  </a>
  <span class="beian-sep">·</span>
  <a class="beian-link" href="https://beian.mps.gov.cn/#/query/webSearch?code=51132302000165" target="_blank" rel="noopener noreferrer">
    <img class="beian-icon" src="/gongan.png" alt="公安备案图标" />
    <span>川公网安备51132302000165号</span>
  </a>
</template>

<style scoped>
.beian-sep { opacity: 0.5; }
.beian-link { display: inline-flex; align-items: center; gap: 4px; color: inherit; text-decoration: none; }
.beian-link:hover { color: var(--el-color-primary); text-decoration: underline; }
.beian-icon { width: 18px; height: 18px; flex: none; }
</style>
