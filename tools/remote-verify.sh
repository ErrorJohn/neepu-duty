echo "=== 数据文件 ==="
sha256sum /var/lib/neepu-duty/groups.json
stat -c '%s bytes  mtime=%y  owner=%U:%G' /var/lib/neepu-duty/groups.json
python3 - <<'PY'
import json
d = json.load(open('/var/lib/neepu-duty/groups.json'))
m = d['org']['members']
print('members:', len(m))
print('member count:', len(m))
print('has unavailable field:', any('unavailable' in v for v in m.values()))
PY
echo "=== 服务日志（最近 12 行）==="
sudo -n /usr/local/sbin/neepu-duty-ctl logs | tail -12
echo "=== 监听端口 ==="
ss -ltnp 2>/dev/null | grep 8787 || echo '(需要权限查看进程名)'
