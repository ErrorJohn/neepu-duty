# Debian 部署指南

```
成员入口   http://<服务器IP>:8787/
管理后台   http://<服务器IP>:8787/admin
```

---

## 1. 安装 Node.js 20+

Debian 自带的是 Node 18，跑不了本项目（要求 ≥ 20）。用 NodeSource 官方源：

```bash
sudo apt update
sudo apt install -y curl ca-certificates
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
node -v     # 应显示 v20.x 或更高
```

如果服务器访问外网受限，也可以下载官方二进制包：

```bash
cd /tmp
curl -fsSLO https://nodejs.org/dist/v20.18.1/node-v20.18.1-linux-x64.tar.xz
sudo tar -xJf node-v20.18.1-linux-x64.tar.xz -C /opt
sudo ln -sf /opt/node-v20.18.1-linux-x64/bin/node /usr/bin/node
sudo ln -sf /opt/node-v20.18.1-linux-x64/bin/npm  /usr/bin/npm
node -v
```

## 3. 一键安装

```bash
sudo bash deploy/install.sh
```

脚本会：

1. 检查 Node 版本；
2. 创建系统用户 `neepu`；
3. 把程序装到 `/opt/neepu-duty`；
4. 首次运行时生成 `/etc/neepu-duty.env`，**随机生成一个后台密码并打印出来**；
5. 建 `/var/lib/neepu-duty` 存数据（升级不覆盖）；
6. 安装并启动 `neepu-duty.service`。

```bash
sudo nano /etc/neepu-duty.env     # 改 ADMIN_PASSWORD
sudo systemctl restart neepu-duty
```

## 4. 验证

```bash
systemctl status neepu-duty --no-pager
journalctl -u neepu-duty -n 30 --no-pager
curl -s http://127.0.0.1:8787/api/health
```

期望：

```json
{"ok":true,"groups":1,"sessions":1,"uptimeSeconds":5}
```

浏览器打开 `http://<服务器IP>:8787/`。

## 5. 网络与防火墙

- **EasyTier**：在 OMV 上装 Linux 版 EasyTier，加入同一个虚拟网络；然后手机用 OMV 的虚拟网 IP 访问，例如 `http://10.126.126.2:8787/`。
- **局域网**：直接用 OMV 的 LAN IP。
- **防火墙**：如果开了 nftables/ufw，放行端口：

```bash
sudo ufw allow 8787/tcp          # 用 ufw 的话
# 或 nftables 自行加 rule
```

OMV 面板里的防火墙（如果启用）也要放行对应端口。


## 7. 迁移现有数据

数据只在 `data/groups.json` 一个文件里。
```
/tmp/neepu/neepu-duty-server/data/groups.json
```

直接搬过去即可：

```bash
sudo install -o neepu -g neepu -m 600 \
  /tmp/neepu/neepu-duty-server/data/groups.json \
  /var/lib/neepu-duty/groups.json
sudo systemctl restart neepu-duty
```

如果你是从别的机器另行拷贝，也可以用 scp：

```powershell
scp .\neepu-duty-server\data\groups.json root@192.168.1.50:/root/groups.json
```

```bash
sudo install -o neepu -g neepu -m 600 /root/groups.json /var/lib/neepu-duty/groups.json
sudo systemctl restart neepu-duty
```

验证：

```bash
curl -s http://127.0.0.1:8787/api/health
# 成员名单仅能在 /admin 登录后查看
```

## 8. 备份与升级

**备份**：

```bash
sudo cp /var/lib/neepu-duty/groups.json /var/lib/neepu-duty/groups-$(date +%F).json
```

**升级**：重新执行安装脚本，数据和 `/etc/neepu-duty.env` 都会保留：

```bash
cd /tmp/neepu-new/neepu-duty-server
sudo bash deploy/install.sh
```

**重装/清空**（谨慎，会删数据）：

```bash
sudo bash deploy/install.sh --fresh
```

## 9. 常用运维命令

```bash
systemctl status neepu-duty        # 状态
systemctl restart neepu-duty       # 重启
journalctl -u neepu-duty -f        # 实时日志
journalctl -u neepu-duty -n 100    # 最近 100 行
ss -lntp | grep 8787               # 确认监听
```

## 10. 常见问题

**Q：后台密码忘了？**
改 `/etc/neepu-duty.env` 里的 `ADMIN_PASSWORD`，`systemctl restart neepu-duty`。成员数据不受影响。

**Q：`systemctl status` 显示 failed，日志里 `EADDRINUSE`？**
端口被占用：改 `PORT` 或 `ss -lntp | grep 8787` 找出占用进程。

**Q：Node 版本报错 `Unsupported engine` 或语法错误？**
确认 `node -v` ≥ 20；systemd 里写死 `/usr/bin/node`，如果你装在别处，要改 service 文件的 `ExecStart`。

