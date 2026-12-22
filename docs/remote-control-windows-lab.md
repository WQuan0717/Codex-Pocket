# Codex Pocket 连接 Windows Remote Control 的实验

2026-12-22 · Windows · Codex CLI 0.179.0 · Node.js 24.18.0 · Pocket 0.5.4

**Windows 上的 Remote Control 消息收发已经在本地实验里跑通。Pocket 仍未取得 OpenAI 云端的独立设备授权，不能用目前的 APK 扫官方二维码登录。**

## 实验边界

使用笔记本上安装的 `codex.exe app-server --stdio`，在临时配置中通过 `remoteControl/enable` 的 `ephemeral` 选项启用 Remote Control。模拟电脑界面走标准输入输出，远程客户端走 Codex 主动连接本机测试服务的 Remote Control 通道。全程没有给桌面应用指定另一个后台。

测试复用了 Pocket 的 [operations.mjs](../windows/operations.mjs)，通过实验适配代码订阅同一个会话，订阅时保留原有权限设置。电脑界面、手机界面、云端设备登记、中转和模型都由测试程序模拟。真实手机、正式桌面界面、云端授权、跨网传输、桌面插件及权限批准后的执行都没有验证。断线重连模拟的是客户端关闭连接后以新会话流重新订阅，未模拟公网中转故障。

## 连续三轮的结果

| 场景 | 结果 |
| --- | --- |
| 默认模式提问后，远程客户端才订阅 | 收到相同的请求编号。断开重连后仍能回答，原任务继续，测试客户端拒绝重复回答 |
| 电脑先答 | 远程端收到已解决事件，Pocket 在本轮结束前清除卡片 |
| Plan 模式阻塞提问 | 远程端作答，原任务收到答案并完成 |
| 远程操作 | 两端看到流式文本，可插话、在同一会话发起下一轮并停止 |
| 异步提问 | 晚加入可读取问题和选项。运行时将答案插入同一轮，空闲时从原会话开始下一轮。检查历史后，两次回复各保存一份 |
| 申请权限 | 远程端收到原请求并拒绝，没有执行提权操作 |
| 模拟设备 | 出现在测试列表中，撤销后消失。测试后台随后禁用 Remote Control |

## 独立后台为什么会排队

独立进程能读到已经进入历史的异步问题。对仍由另一个进程加载的测试会话，尝试直接插话或开始新一轮均得到 `-32600 thread not found`。改用队列后的观测如下。

| 状态 | 实验观测 |
| --- | --- |
| 有正在运行的任务 | 入队后 0.5 秒时仍未送达，模拟模型结束原回复后，答案被取走 |
| 后台已加载，任务空闲 | 从入队到模拟模型收到答案分别为 5.788、5.627、5.939 秒 |
| 原后台已退出，其他进程未加载该会话 | 另一次普通消息对照实验中，等待 12.5 秒仍在队列。直接启动队列提示要先恢复会话。重新加载后自动执行一次 |

这些数值来自本机测试，不能作为生产环境的超时阈值。此前的排队截图没有显示后台加载状态，无法据此认定是哪一种情况。后续设计应当区分排队、模型已收到和已完成，保留原消息编号，避免重复提交。

## 接入官方服务还缺什么

本机生成的实验性接口清单包括启用、禁用、读状态、发起配对、查配对状态、查设备和撤销设备。没有找到供第三方客户端凭码登记独立设备并加入官方中转的公开流程。只读连接当前默认的 `codex app-server proxy` 也在初始化前报 Windows 错误 10050。此错误只说明默认本地入口不可用，无法判断官方云服务状态。

实机验收应验证 Pocket 在真实账户的设备列表中可识别、能单独撤销，并能在手机移动网络下回答原生 Windows 桌面已有会话的问题。还需要核对桌面卡片关闭、插件可用性和重连后不重复投递。

## 复测

在项目根目录运行 `node tests/ownership/rc-shared.mjs`。使用现有 Node.js 和 Codex。脚本只处理自己创建的实验会话。运行时产生独立的临时配置，结束时尝试清理。无后台加载的附加对照使用 [desktop-queue.mjs](../tests/ownership/desktop-queue.mjs)，在内存中把原脚本 1.4 秒的等待延长到 12.5 秒。

- [Remote Control 收发与队列实验](../tests/ownership/rc-shared.mjs)
- [本机测试中转](../tests/ownership/rc-local-backend.mjs)
- [OpenAI 官方集成测试](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/app-server/tests/suite/v2/remote_control.rs#L1046-L1135)
- [OpenAI 远程连接说明](https://learn.chatgpt.com/docs/remote-connections)
- [Codex 异步提问实现](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/core/src/tools/handlers/request_user_input_async.rs#L130-L147) 和 [回答格式](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/context-fragments/src/answered_question.rs)
