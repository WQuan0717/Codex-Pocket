# 源码构建与发行检查

[返回首页](../README.md) · [使用手册](../使用说明.md) · [中转管理](../relay/管理员说明.md)

本页供 Windows 维护者使用。只想使用 Pocket 时，从 [Releases](https://github.com/WQuan0717/Codex-Pocket/releases) 下载 Windows 安装程序和标准 APK 即可。源码仓库不包含生产签名凭据、配对数据、服务器数据库或打包后的程序。

## Windows

使用 PowerShell 7、Node.js 和 npm、系统 .NET Framework 4.x 编译器及 Windows Installer。打包 MSI 需 Windows 版 CPython 3.12 和随附的 `msilib`。本项目在 Node.js 24 和 Windows 上验证。下列命令均在仓库根目录执行。

```powershell
npm ci --prefix windows --ignore-scripts --no-audit --no-fund
.\build-tray.ps1
.\package.ps1 -Python 'C:\Python312\python.exe'
```

请把 Python 路径换成自己的实际路径。省略 `-Python` 时，脚本先查找 Codex 本地工具链，再查找 PATH 中的 `python.exe`。

- `build-tray.ps1` 生成托盘图标和 `Codex Pocket.exe`，运行隔离的托盘菜单、DPI、自启动快捷方式测试。修改托盘后先重新构建，避免使用旧文件。
- `package.ps1` 调用 `package-tray.ps1` 生成便携 ZIP，再调用 `build-setup.ps1` 生成含 MSI 的 EXE。仅打包便携版时可直接运行第一步。
- Windows 的依赖版本记录在 [package-lock.json](../windows/package-lock.json)。只打包二维码生成所需的运行文件。程序包内的说明、图片和本机管理页面均来自源码树。
- `tests/Verify-Setup.ps1` 验证安装计划与目录选择，使用管理解包检查文件清单，再用临时用户目录启动后台。该步骤不向当前用户注册应用。上线前仍需在测试机上体验安装、修复和卸载。

## Android 标准版

在 PowerShell 设置 `$env:POCKET_ANDROID_TOOLS`，指向下列工具目录。也可在忽略提交的 `.private/android-tools.txt` 中写一行绝对路径，或把工具放在仓库根目录的 `.tools` 下。

```text
<tools>/
  jdk-17.0.21.1+2/bin/   java.exe、javac.exe、jar.exe、keytool.exe
  android-15/             aapt2.exe、zipalign.exe、lib/d8.jar、lib/apksigner.jar
  android-35/android.jar
  zxing.jar
  json.jar                仅 Java 集成测试使用
```

```powershell
$env:POCKET_ANDROID_TOOLS = 'D:\Toolchains\Pocket'
.\build.ps1
```

首次独立构建会在本机 `.private` 内生成开发签名。自建签名无法覆盖安装已发布的标准版。正式升级时请在持有原始签名的 Windows 用户下指定 `-ExistingSigningDirectory`，目录内需有 `pocket-sign.p12` 与 `pocket.dpapi`。切勿将两者放进仓库、安装包或 Release。

构建器编译 Android 资源和 Java 代码，生成 DEX，逐项检查阅读器资源，再对齐、签名并验证 APK。标准版包名为 `top.wquan0717.codexpocket`，最低 API 28，目标 API 35。历史兼容开关只用于本地回归。正式分发只发布标准版。

## 本地验证

| 命令 | 范围 |
| --- | --- |
| `node tests/catalog-dedup.mjs` | 同一会话跨页重复、同名不同会话、时间排序、目录隐私和重复游标 |
| `node tests/phone-sync.mjs` | 使用临时配对检查目录字段、切换授权、并发保存、重启和撤销。需要 Node.js 24 和可解析的 jsqr |
| `node tests/manager-sync.mjs` | 使用 Edge、playwright-core 和 jsqr 检查电脑管理页的勾选、冲突、换机和窄窗口布局 |
| `.\tests\cloud.ps1 -Custom` | 本地模拟两台电脑和两部手机，用安卓端的网络及选择逻辑验证目录授权、保存和中转重连 |
| `node tests/shelf.mjs` | 使用 `dist` 里的**已发布**标准版 APK 测试哈希匹配、会话隔离与目录跳转保护。独立签名构建的哈希不同 |
| `node tests/ownership/assistant.mjs` | 使用本地 Codex CLI、临时配置与回环模拟模型测试提问助手 |
| `.\tests\cloud.ps1 -Python <python.exe>` | 在本机启动测试中转，使用独立的模拟设备和证书。需要 Java、Python、`json.jar` 及可解析的 `jsqr` 模块 |
| `node tests/manager.mjs` 和 `node tests/reader.mjs` | 用示例会话和阅读内容生成界面截图。另需 `playwright-core` 与本机 Edge（管理页）、Chrome（阅读器） |

`tests/verify.ps1` 会向指定的真实测试会话发消息。`tests/cloud.ps1 -Live` 会操作线上测试登记。`-Staging` 和历史路由实验也依赖外部环境。旧版 public-route 测试会读取本机配对数据并请求默认中转，默认跳过。它们都不属于日常离线回归。

### 1.2 连接回归

- `node tests/connections.mjs` 模拟两类网卡，仅以回环地址连接，检查配对、重启和撤销。
- `node tests/monitor.mjs` 使用示例数据测试本机管理页、来源和访问令牌校验、邀请和移除操作。
- `.\tests\cloud.ps1 -Custom -Python <python.exe>` 用本地 TLS 代理模拟独立域名和非默认端口，同时测试两台电脑。省略 `-Custom` 可验证升级旧登记。
- `python scripts/bundle.py` 打包中转源码与 APK 副本，并为最终五个文件生成 SHA-256 清单。`windows/package.json` 中的 `version` 指定 Windows 版本，`pocketApkVersion` 指定文件白名单对应的 APK 版本。两端可以分别发补丁。保留白名单对应的 APK 及其校验文件供脚本核对。新版 APK 从花园或 Release 下载。

## 发行顺序

1. 同步 Android 的版本名与版本码、托盘版本、Windows 服务版本和安装说明。检查外部资源许可证。
2. 先用原签名构建标准 APK，核对应用标识、签名和 SHA-256，再更新 `windows/files.mjs` 中允许分享的文件名与哈希。之后构建 Windows 程序。
3. 在隔离目录复核 Windows 产物。实机检查首次登记、扫码、保存授权、手机端发出消息和桌面端接收回复。
4. 仅上传安装 EXE、标准 APK、Windows 便携 ZIP、标准 APK 的 ZIP 副本、中转源码 ZIP，以及 `SHA256SUMS.txt`。APK 的 ZIP 只含对应 APK。校验值应基于最终文件。
5. 核对 GitHub 仓库可见范围、发行标签、附件下载和 README 链接。不要上传本机重装工具、实际管理页截图、个人会话或密钥材料。

## 依赖许可

Android 阅读器的 Markdown、数学公式、字体和高亮实现随源码保留许可证，见 [reader](../app/src/main/assets/reader) 和 [ZXing 授权文件](../app/src/main/assets/zxing-LICENSE.txt)。Windows 端的第三方库使用各自的开源许可证。
