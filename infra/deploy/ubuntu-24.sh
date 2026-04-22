#!/usr/bin/env bash
set -euo pipefail

# Deploy script for Ubuntu 24.04
# This script installs dependencies, deploys the app with Docker Compose,
# configures Caddy as reverse proxy, and enables HTTPS automatically.

if [[ "${EUID}" -ne 0 ]]; then
  echo "Reexecutando com sudo..."
  exec sudo bash "$0" "$@"
fi

DOMAIN="${DOMAIN:-api.example.com}"
REPO_URL="${REPO_URL:-https://github.com/jeffersonadware/disparadador.git}"
APP_DIR="${APP_DIR:-/opt/disparadador}"
INTERNAL_API_KEY="${INTERNAL_API_KEY:-change_me_super_secret}"
DB_PASSWORD="${DB_PASSWORD:-change_me_db_password}"
ZAPI_WEBHOOK_SECRET="${ZAPI_WEBHOOK_SECRET:-}"

if [[ "${DOMAIN}" == "api.example.com" ]]; then
  echo "Defina DOMAIN com seu dominio real antes de rodar."
  echo "Exemplo:"
  echo "  DOMAIN=api.seudominio.com INTERNAL_API_KEY='...' DB_PASSWORD='...' bash infra/deploy/ubuntu-24.sh"
  exit 1
fi

echo "[1/7] Instalando pacotes..."
apt-get update
apt-get install -y git curl docker.io caddy ufw
if apt-cache show docker-compose-plugin >/dev/null 2>&1; then
  apt-get install -y docker-compose-plugin
elif apt-cache show docker-compose-v2 >/dev/null 2>&1; then
  apt-get install -y docker-compose-v2
fi

systemctl enable --now docker
systemctl enable --now caddy

if id "${SUDO_USER:-}" >/dev/null 2>&1; then
  usermod -aG docker "${SUDO_USER}" || true
fi

echo "[2/7] Clonando/atualizando repositorio..."
if [[ -d "${APP_DIR}/.git" ]]; then
  git -C "${APP_DIR}" fetch --all --prune
  git -C "${APP_DIR}" pull --ff-only
else
  rm -rf "${APP_DIR}"
  git clone "${REPO_URL}" "${APP_DIR}"
fi

ENV_FILE="${APP_DIR}/app/.env"
ENV_EXAMPLE="${APP_DIR}/app/.env.example"

if [[ ! -f "${ENV_FILE}" ]]; then
  cp "${ENV_EXAMPLE}" "${ENV_FILE}"
fi

set_env() {
  local key="$1"
  local value="$2"
  local file="$3"
  if grep -qE "^${key}=" "${file}"; then
    sed -i "s|^${key}=.*|${key}=${value}|" "${file}"
  else
    echo "${key}=${value}" >>"${file}"
  fi
}

echo "[3/7] Ajustando variaveis de ambiente..."
set_env "INTERNAL_API_KEY" "${INTERNAL_API_KEY}" "${ENV_FILE}"
set_env "DB_PASSWORD" "${DB_PASSWORD}" "${ENV_FILE}"
if [[ -n "${ZAPI_WEBHOOK_SECRET}" ]]; then
  set_env "ZAPI_WEBHOOK_SECRET" "${ZAPI_WEBHOOK_SECRET}" "${ENV_FILE}"
fi

echo "[4/7] Subindo containers..."
cd "${APP_DIR}"
docker compose up -d --build

echo "[5/7] Configurando Caddy..."
cat >/etc/caddy/Caddyfile <<EOF
${DOMAIN} {
  encode gzip
  reverse_proxy 127.0.0.1:3000
}
EOF

systemctl restart caddy

echo "[6/7] Ajustando firewall..."
ufw allow OpenSSH || true
ufw allow 80 || true
ufw allow 443 || true
ufw --force enable || true

echo "[7/7] Validando servicos..."
docker compose ps

echo
echo "Deploy concluido."
echo "Healthcheck: https://${DOMAIN}/health"
echo "Painel de instancias: https://${DOMAIN}/instances?key=${INTERNAL_API_KEY}"
echo
echo "Para configurar webhook da instancia ativa:"
echo "curl -X POST https://${DOMAIN}/zapi/configure-webhooks \\"
echo "  -H 'Content-Type: application/json' \\"
echo "  -H 'x-internal-key: ${INTERNAL_API_KEY}' \\"
echo "  -d '{\"baseUrl\":\"https://${DOMAIN}\",\"notifySentByMe\":true}'"
