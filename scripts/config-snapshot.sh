#!/usr/bin/env bash
# 配置活数据快照：把「不进 git 的运行期配置/凭据」按时间戳打包，供误删/误改后恢复。
# 与代码发布/回滚解耦：代码回滚只动 git 跟踪文件，本脚本产物在 gitignore 的 runtime/backups 下。
#
# 覆盖范围（单一声明来源 apps/api/src/config/config.registry.ts）：
#   · secret 层：bot_config.json / minio_config.json / qweather_config.json（含明文密钥）
#   · runtime 层：teams.json / standard_grade_settings.json / .service_quality_targets.json / bot_manifest.json
#   · 快照 glob：period_config_*.json（按月份）
# 不包含 raw/、results/、jobs/ 等可重新取数的大体积缓存——它们不是配置，体积以 GB 计。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="${ROOT}/apps/api/runtime/backups"
RETENTION_DAYS="${CONFIG_SNAPSHOT_RETENTION_DAYS:-30}"

# 相对仓库根的活数据文件清单（与 config.registry.ts 的 secret/runtime 层 + SNAPSHOT_GLOBS 对齐）。
FILES=(
  "apps/api/config/bot_config.json"
  "apps/api/runtime/minio_config.json"
  "apps/api/runtime/qweather_config.json"
  "apps/api/runtime/teams.json"
  "apps/api/runtime/.service_quality_targets.json"
  "apps/api/runtime/bot_manifest.json"
  "services/compute/dashboard/standard/standard_grade_settings.json"
)
GLOBS=(
  "services/compute/analytics/core/period_config_*.json"
)

mkdir -p "${OUT_DIR}"
chmod 700 "${OUT_DIR}" 2>/dev/null || true
STAMP="$(date +%Y%m%d_%H%M%S)"
ARCHIVE="${OUT_DIR}/config_${STAMP}.tar.gz"
TMP_LIST="$(mktemp)"
trap 'rm -f "${TMP_LIST}"' EXIT

# 只收录存在的文件，缺失项写入清单备注，避免打包失败。
: > "${TMP_LIST}"
for rel in "${FILES[@]}"; do
  if [[ -f "${ROOT}/${rel}" ]]; then
    echo "${rel}" >> "${TMP_LIST}"
  else
    echo "# 缺失（跳过）：${rel}" >> "${TMP_LIST}"
  fi
done
shopt -s nullglob
for pattern in "${GLOBS[@]}"; do
  for f in ${ROOT}/${pattern}; do
    echo "${f#"${ROOT}/"}" >> "${TMP_LIST}"
  done
done
shopt -u nullglob

# 在仓库根打包，使归档内为相对路径，恢复时 `tar xzf -C <repo>` 即可原位还原。
tar -czf "${ARCHIVE}" -C "${ROOT}" -T "${TMP_LIST}"
chmod 600 "${ARCHIVE}"

find "${OUT_DIR}" -name 'config_*.tar.gz' -type f -mtime "+${RETENTION_DAYS}" -delete
echo "配置快照完成：${ARCHIVE}"
echo "注意：归档含明文凭据，权限 600，请勿外传或提交。"
