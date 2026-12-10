#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="${ROOT}/.env"
OUT_DIR="${ROOT}/apps/api/runtime/backups"
RETENTION_DAYS="${BI_BACKUP_RETENTION_DAYS:-14}"

if ! command -v pg_dump >/dev/null 2>&1; then
  echo "pg_dump 不存在，请先安装 PostgreSQL 客户端工具" >&2
  exit 1
fi
if [[ -f "${ENV_FILE}" ]]; then
  DATABASE_URL="$(grep -E '^DATABASE_URL=' "${ENV_FILE}" | tail -1 | cut -d= -f2- | tr -d '\r\n"')"
  export DATABASE_URL
fi
if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "缺少 DATABASE_URL（请在仓库根 .env 配置或导出环境变量）" >&2
  exit 1
fi

mkdir -p "${OUT_DIR}"
STAMP="$(date +%Y%m%d_%H%M%S)"
FILE="${OUT_DIR}/bi_${STAMP}.sql"

TABLES=(
  bi_datasource bi_dataset bi_field bi_rls_rule bi_query bi_query_history bi_cache
  bi_chart bi_chart_version bi_dashboard bi_dashboard_version
  bi_alert_rule bi_alert_event bi_alert_subscription bi_report
  bi_audit bi_usage bi_lineage bi_catalog_item bi_validation bi_review bi_comment
  bi_api_key bi_webhook bi_plugin bi_nl_query
  bi_ai_agent bi_ai_setting bi_preagg_rule bi_preagg_result
)

ARGS=()
for table in "${TABLES[@]}"; do
  ARGS+=(--table "${table}")
done

pg_dump "${ARGS[@]}" --data-only --column-inserts --no-owner --no-privileges \
  "${DATABASE_URL}" > "${FILE}"

find "${OUT_DIR}" -name 'bi_*.sql' -type f -mtime "+${RETENTION_DAYS}" -delete
echo "BI 备份完成：${FILE}"
