set -u
echo "=== sudo 免密 ==="; sudo -n true 2>/dev/null && echo yes || echo no
echo "=== ctl status ==="; sudo -n /usr/local/sbin/neepu-duty-ctl status 2>&1 | head -20
echo "=== 安装目录 ==="; ls -l /opt/neepu-duty | head -15
echo "=== 版本 ==="; grep '"version"' /opt/neepu-duty/package.json
echo "=== 数据文件 ==="; ls -l /var/lib/neepu-duty/
echo "=== 成员数 ==="; sudo -n python3 -c "import json;d=json.load(open('/var/lib/neepu-duty/groups.json'));g=d.get('org',{});print('members',len(g.get('members',{})),'overrides',len(g.get('overrides',{})))" 2>&1
echo "=== 环境配置 ==="; sudo -n grep -E '^(HOST|PORT|DATA_FILE)=' /etc/neepu-duty.env
