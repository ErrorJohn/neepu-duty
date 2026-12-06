set -eu
STAMP=$(date +%Y%m%d-%H%M%S)
WORK=/home/neepu-dev/deploy-$STAMP
mkdir -p "$WORK"
tar xzf /home/neepu-dev/neepu-duty-1.7.0.tar.gz -C "$WORK"
SRC="$WORK/neepu-duty-server"
echo "=== 新版本文件 ==="
grep '"version"' "$SRC/package.json"
ls "$SRC/public" | tr '\n' ' '; echo

echo "=== 同步到 /opt/neepu-duty（保留服务器上的 data 与 deploy）==="
rsync -a --delete \
  --exclude 'data/' \
  "$SRC/" /opt/neepu-duty/
chmod -R a+rX /opt/neepu-duty
echo "=== 同步后清单 ==="
find /opt/neepu-duty -type f | sort
echo "=== 属主 ==="
ls -l /opt/neepu-duty | head -10
