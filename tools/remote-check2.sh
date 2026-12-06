set -u
echo "=== unit ==="; cat /etc/systemd/system/neepu-duty.service
echo "=== ctl ==="; ls -l /usr/local/sbin/neepu-duty-ctl; head -30 /usr/local/sbin/neepu-duty-ctl 2>/dev/null || echo "(不可读)"
echo "=== 权限 ==="; test -w /opt/neepu-duty && echo "opt 可写" || echo "opt 不可写"
echo "=== 数据可读 ==="; head -c 120 /var/lib/neepu-duty/groups.json; echo
echo "=== 成员数（不sudo）==="; python3 - <<'PY'
import json
d=json.load(open('/var/lib/neepu-duty/groups.json'))
g=d.get('org',{})
print('member count', len(g.get('members',{})))
print('overrides weeks', list(g.get('overrides',{}).keys()))
PY
echo "=== env 可读？ ==="; ls -l /etc/neepu-duty.env; grep -E '^(HOST|PORT|DATA_FILE)=' /etc/neepu-duty.env 2>/dev/null || echo "(需 root)"
echo "=== 磁盘 ==="; df -h /opt /var/lib | tail -3
echo "=== node ==="; node -v; which node
