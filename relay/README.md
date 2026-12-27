# Codex Pocket 中转

手机使用移动网络时，Windows 电脑和手机都可以主动连接同一台 HTTPS 中转。每台电脑需要一份邀请。电脑持有人自行决定配对哪部手机、允许访问哪些会话。已有可互通的 Tailscale 网络或可信局域网时，可直接使用 Pocket 1.2 的直连功能，跳过本目录。

本目录按 [MIT](LICENSE) 授权。示例域名 `relay.example.org`、SSH 别名 `pocket-host` 均须替换成自己的配置。

## 1　首次部署

准备支持 systemd 的 Linux 主机、Python 3.11 及以上、SQLite 3.38 及以上、Nginx 和一个可用的 HTTPS 域名。Python 只用标准库。管理员需要有权使用 SSH，在远端以 root 身份执行本目录的管理命令。给朋友使用时，只发送邀请，保留 SSH 管理权限。

1. 将域名解析到主机并配置有效的 HTTPS 证书。仅对外提供 HTTPS 入口，保留自己已有的 SSH 管理通道。中转进程只在 `127.0.0.1:18761` 接收 Nginx 请求。
2. 将此目录复制到服务器上的独立目录。检查源码，在该目录执行下列命令。部署脚本遇到已有安装或数据库会退出。

```bash
sudo bash deploy.sh
sudo systemctl status pocket-relay-v2 --no-pager
sudo /opt/pocket-relay-v2/admin status
```

脚本会安装 `/opt/pocket-relay-v2` 和 systemd 单元，启动服务并启用开机自启。数据库在 `/var/lib/pocket-relay-v2/registry.db`。脚本不修改 Nginx、证书、防火墙和 SSH。

3. 备份现有 Nginx 配置。在 `http { ... }` 内加入一行，整个 Nginx 实例只引入一次。

```nginx
include /opt/pocket-relay-v2/zones.conf;
```

4. 在所选域名的 HTTPS `server { ... }` 内加入下面这行。已有同路径路由时先处理冲突。把它放在宽泛的正则匹配之前，避免被站点的其他路由接管。

```nginx
include /opt/pocket-relay-v2/nginx.conf;
```

5. 检查 Nginx 配置，测试成功后再重载对应服务。以下命令假设服务名为 nginx，使用默认配置文件。测试请求不携带凭据，预期 HTTP 403。

```bash
sudo nginx -t && sudo systemctl reload nginx
curl -sS -o /dev/null -w '%{http_code}\n' -X POST https://relay.example.org/pocket/v2/enroll
```

中转的三条路径是 `/pocket/v2/enroll`、`/pocket/v2/host`、`/pocket/v2/link`。后两条需要代理支持 HTTP/1.1 Upgrade 和长连接。所有路径均无公网管理功能。若域名另设了端口，请在管理工具和电脑端都使用 `relay.example.org:端口`。

## 2　邀请和管理

在管理员自己的电脑上，先验证 SSH 别名和主机公钥，确认可直接执行 `ssh pocket-host /opt/pocket-relay-v2/admin status`。工具使用现有 SSH 认证，要求已知主机和免交互登录，可使用 SSH 代理。无需为此开启 root 密码登录。

在本目录用 Node.js 运行下方命令，开发验证使用 Node.js 24。Windows 会尝试打开浏览器，其他平台在同一台电脑上打开终端显示的链接。请勿分享该链接或终端截图。关闭标签页后，可重新使用原链接。结束管理时按 Ctrl+C。

```powershell
node monitor.mjs pocket-host relay.example.org
```

- **邀请**　填写方便识别的备注，例如「小林的笔记本」，选择有效期并创建。将完整一行私发给收件人。邀请码只在创建时显示，丢失后可撤销并重发。
- **登记**　对方在 Windows 选择「自建中转」，粘贴整行邀请并核对域名，点「登记这台电脑」。手机打开 Pocket 1.2 扫描自己电脑上的二维码。电脑勾选会话后点「保存选择」。
- **核对**　确认「最近动态」里出现对应的登记和配对记录。网页在前台每 15 秒刷新，可手动刷新。备注代表邀请的预期使用者，无法证实实际使用者身份。可以记录发送给谁，遇到异常再向对方核实。
- **重命名**　在「已登记的电脑」中点「重命名」，核对编号后保存新名称。允许文字、数字、空格、点号、短横线及下划线，首字符用文字或数字。更名保留配对和当前连接，历史事件保留原名。
- **移除**　未使用的邀请可直接撤销。已登记的电脑点「移除电脑」并核对编号。服务会撤销登记，通常在下一次约一秒的检查内断开该电脑的中转连接。再次加入需要新邀请。移除不删除对方的本地数据，不会停止电脑上的任务，也不会影响直连。若手机丢失，应同时在电脑上撤销手机配对。

管理页只在本机回环地址监听，通过 SSH 获取中转状态或执行选定操作。没有浏览器时可在服务器上运行以下命令。撤销时将示例编号替换为实际完整的 16 位编号。切勿转发命令输出中的邀请。

```bash
sudo /opt/pocket-relay-v2/admin invite lab01 --hours 24
sudo /opt/pocket-relay-v2/admin list
sudo /opt/pocket-relay-v2/admin status
sudo /opt/pocket-relay-v2/admin rename 0123456789abcdef '小林 的笔记本'
sudo /opt/pocket-relay-v2/admin revoke 0123456789abcdef
```

## 3　记录与边界

- 中转保存登记编号、备注、凭据摘要、在线和使用时间、配对标记、连接计数和最近 100 条邀请、登记、配对及撤销事件。旧客户端未上报时显示「配对状态未知」。离线时配对标记是最后一次上报值。在线状态有短暂延迟。
- 连接次数包含重连和后台同步。一次连接可以传输多条消息。网络层可见连接地址、时刻和流量大小。监控数据库没有 IP 地址、消息正文、会话标题或文件名。Nginx 模板已关闭这三条路径的访问日志，其他代理或主机日志请自行检查。
- 手机通过扫码取得电脑证书指纹，在内层 TLS 连接中传输对话和文件。保管好原始邀请、配对码、SSH 密钥、登记数据库和备份。避免将认证头写入调试日志。
- 管理工具仅在打开期间刷新。登记和撤销记录随服务保存，可供下次查看。本版本不推送告警。

## 4　已有 v2 中转升级

请在空闲时操作，重启会短暂断开连接。先确认原服务路径和 Nginx 的实际引入文件。停服务后完整备份安装目录、systemd 单元、Nginx 配置和数据库目录的实际内容，注意 systemd 的 DynamicUser 可能使用符号链接。备份放在只有管理员能读的位置，记录权限和属主。

沿用原数据库、主机名与端口。替换 `pocket.py`、`admin` 和 Nginx 实际引入的路由文件，保持原属主及权限。新版需要透传 `X-Pocket-Paired`。已引入的限流配置无需重复添加。启动时会补建状态与事件表，原登记沿用。检查配置并重载 Nginx，再启动中转。用 `admin status` 和现有配对设备验证。旧版设备首次上报已配对状态时可能产生一条配对记录，时间代表首次观测。

回退时停服务，恢复原程序与 Nginx 配置，检查后再重载和启动。旧程序可忽略新增表。若恢复数据库快照，需先核对快照之后撤销的登记，避免已撤销的授权重新生效。
