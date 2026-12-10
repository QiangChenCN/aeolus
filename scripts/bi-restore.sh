#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FILE="${1:-}"
if [[ -z "${FILE}" || ! -f "${FILE}" ]]; then
  echo "用法：bash scripts/bi-restore.sh <备份文件.sql>" >&2
  exit 1
fi
if ! command -v psql >/dev/null 2>&1; then
  echo "psql 不存在，请先安装 PostgreSQL 客户端工具" >&2
  exit 1
fi

ENV_FILE="${ROOT}/.env"
if [[ -f "${ENV_FILE}" ]]; then
  DATABASE_URL="$(grep -E '^DATABASE_URL=' "${ENV_FILE}" | tail -1 | cut -d= -f2- | tr -d '\r\n"')"
  export DATABASE_URL
fi
if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "缺少 DATABASE_URL" >&2
  exit 1
fi

echo "即将从 ${FILE} 恢复 BI 元数据（会覆盖同主键数据），请确认目标库无误。"
read -r -p "输入 yes 继续： " CONFIRM
[[ "${CONFIRM}" == "yes" ]] || { echo "已取消"; exit 0; }

psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -f "${FILE}"
echo "恢复完成；请重启后端与 BI worker 以刷新内存态。"
