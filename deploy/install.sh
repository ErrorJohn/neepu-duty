#!/usr/bin/env bash
# 在 Debian / OMV 上一键安装或升级 NEEPU 值班排班服务。
# 用法（root 执行）：
#   ./install.sh            安装/升级，保留已有数据与密码
#   ./install.sh --fresh    清空数据与配置（谨慎）
set -euo pipefail

APP_DIR=/opt/neepu-duty
DATA_DIR=/var/lib/neepu-duty
ENV_FILE=/etc/neepu-duty.env
SERVICE=neepu-duty
RUN_USER=neepu
SRC_DIR=$(cd "$(dirname "$0")/.." && pwd)
FRESH=0
[[ "${1:-}" == "--fresh" ]] && FRESH=1

say() { printf '\033[1;36m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m错误:\033[0m %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "请用 root 执行（sudo ./install.sh）"

say "检查 Node.js 版本（需要 >= 20）"
if ! command -v node >/dev/null 2>&1 || [[ $(node -p 'process.versions.node.split(".")[0]') -lt 20 ]]; then
  die "未找到 Node.js 20+。请先安装：见 README 的“安装 Node.js”一节"
fi
node -v

say "创建系统用户与目录"
id -u "$RUN_USER" >/dev/null 2>&1 || useradd --system --home "$DATA_DIR" --shell /usr/sbin/nologin "$RUN_USER"
mkdir -p "$APP_DIR" "$DATA_DIR"

if [[ $FRESH -eq 1 ]]; then
  say "清空旧数据与配置（--fresh）"
  rm -rf "${APP_DIR:?}"/* "$DATA_DIR/groups.json" "$ENV_FILE"
fi

say "同步程序文件到 $APP_DIR"
# 保留数据目录与配置，不动它们
tar -C "$SRC_DIR" -cf - \
  --exclude='./data' --exclude='./test' --exclude='./tools' \
  --exclude='./legacy' --exclude='*.png' --exclude='*.log' \
  server.mjs package.json README.md lib public deploy \
  | tar -C "$APP_DIR" -xf -

if [[ ! -f "$ENV_FILE" ]]; then
  say "生成配置文件 $ENV_FILE"
  PASSWORD=$(head -c 18 /dev/urandom | base64 | tr -d '=+/' | cut -c1-16)
  cat > "$ENV_FILE" <<EOF
HOST=0.0.0.0
PORT=8787
ADMIN_PASSWORD=$PASSWORD
DATA_FILE=$DATA_DIR/groups.json
EOF
  chmod 600 "$ENV_FILE"
  echo
  echo "  后台管理密码：$PASSWORD"
  echo "  已写入 $ENV_FILE，可用编辑器修改后 systemctl restart $SERVICE"
  echo
else
  say "保留已有配置 $ENV_FILE"
fi

say "修复权限"
chown -R root:root "$APP_DIR"
chown -R "$RUN_USER:$RUN_USER" "$DATA_DIR"
chmod 600 "$ENV_FILE"

say "安装 systemd 服务"
install -m 644 "$APP_DIR/deploy/$SERVICE.service" "/etc/systemd/system/$SERVICE.service"
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null
systemctl restart "$SERVICE"

sleep 2
if systemctl is-active --quiet "$SERVICE"; then
  say "服务已启动"
else
  die "服务启动失败，查看日志：journalctl -u $SERVICE -n 50 --no-pager"
fi

PORT=$(grep -E '^PORT=' "$ENV_FILE" | cut -d= -f2)
IP=$(hostname -I | awk '{print $1}')
echo
echo "  成员入口: http://$IP:${PORT:-8787}/"
echo "  管理后台: http://$IP:${PORT:-8787}/admin"
echo "  健康检查: curl http://127.0.0.1:${PORT:-8787}/api/health"
echo
