set -eu
STAMP=$(date +%Y%m%d-%H%M%S)
echo "=== 备份当前程序 ==="
tar czf "/home/neepu-dev/neepu-duty-app-backup-$STAMP.tar.gz" -C /opt neepu-duty
ls -l "/home/neepu-dev/neepu-duty-app-backup-$STAMP.tar.gz"
echo "=== 备份数据文件 ==="
cp -p /var/lib/neepu-duty/groups.json "/home/neepu-dev/groups-backup-$STAMP.json"
ls -l "/home/neepu-dev/groups-backup-$STAMP.json"
echo "=== 校验数据可解析 ==="
python3 - <<'PY'
import json
d=json.load(open('/var/lib/neepu-duty/groups.json'))
m=d['org']['members']
print('member count:', len(m))
PY
echo "=== 记录当前文件清单 ==="
find /opt/neepu-duty -type f | sort | head -40
echo "=== 备份完成: $STAMP ==="
