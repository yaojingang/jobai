#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT_DIR/.env"
EXAMPLE_FILE="$ROOT_DIR/.env.example"

if [[ -f "$ENV_FILE" ]]; then
  echo "[skip] $ENV_FILE 已存在。如需重新生成，请先备份或删除现有 .env 文件。"
  exit 0
fi

if ! command -v node >/dev/null 2>&1 && ! command -v openssl >/dev/null 2>&1; then
  echo "[error] 需要 node 或 openssl 来生成随机密钥。" >&2
  exit 1
fi

gen_b64_32() {
  if command -v node >/dev/null 2>&1; then
    node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  else
    openssl rand -base64 32
  fi
}

gen_hex_16() {
  if command -v node >/dev/null 2>&1; then
    node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"
  else
    openssl rand -hex 16
  fi
}

SESSION_SECRET="$(gen_b64_32)"
CONTACT_ENC_KEY="$(gen_b64_32)"
PG_PASS="hire_$(gen_hex_16)"

cp "$EXAMPLE_FILE" "$ENV_FILE"

if command -v node >/dev/null 2>&1; then
  node -e '
    const fs = require("node:fs");
    const [file, sessionSecret, encKey, pgPass] = process.argv.slice(1);
    let content = fs.readFileSync(file, "utf8");
    content = content
      .replace(/^POSTGRES_PASSWORD=.*$/m, `POSTGRES_PASSWORD=${pgPass}`)
      .replace(/^SESSION_SECRET=.*$/m, `SESSION_SECRET=${sessionSecret}`)
      .replace(/^CONTACT_ENC_KEY=.*$/m, `CONTACT_ENC_KEY=${encKey}`);
    fs.writeFileSync(file, content, "utf8");
  ' "$ENV_FILE" "$SESSION_SECRET" "$CONTACT_ENC_KEY" "$PG_PASS"
else
  # Fallback using python3 if node is absent
  python3 - "$ENV_FILE" "$SESSION_SECRET" "$CONTACT_ENC_KEY" "$PG_PASS" <<'PY'
import pathlib, re, sys
p = pathlib.Path(sys.argv[1])
s = p.read_text(encoding="utf-8")
s = re.sub(r"^POSTGRES_PASSWORD=.*$", f"POSTGRES_PASSWORD={sys.argv[4]}", s, flags=re.M)
s = re.sub(r"^SESSION_SECRET=.*$", f"SESSION_SECRET={sys.argv[2]}", s, flags=re.M)
s = re.sub(r"^CONTACT_ENC_KEY=.*$", f"CONTACT_ENC_KEY={sys.argv[3]}", s, flags=re.M)
p.write_text(s, encoding="utf-8")
PY
fi

chmod 600 "$ENV_FILE"
echo "[ok] 已生成 $ENV_FILE（权限 600），并自动填充随机 SESSION_SECRET / CONTACT_ENC_KEY / POSTGRES_PASSWORD。"
echo "[next] 请按需修改 .env 中的 PUBLIC_BASE_URL、ADMIN_PASSWORD 与 AI 模型 Key，然后运行："
echo "       docker compose -f compose.prod.yaml up -d --build"
