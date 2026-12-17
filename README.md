# VibeRelay · 移动编程工作台

在手机上查看电脑端的编程会话、检查文件变更，并在需要时继续对话。

![手机配对 → 本地服务 → 编程会话](flow.svg)

## 一次代码检查如何完成

假设你离开电脑后想确认一个修复是否只改了目标文件。手机端可以打开已有会话，先看变更，再决定是否继续。

```mermaid
sequenceDiagram
    actor U as 开发者
    participant M as 手机
    participant S as 电脑端服务
    U->>M: 选择已配对的电脑
    M->>S: 请求会话列表
    S-->>M: 返回会话
    U->>M: 打开目标会话
    M->>S: 读取工作区变更
    S-->>M: 返回文件差异
    U->>M: 核对改动并补充要求
```

## 从哪一层开始读

| 目录 | 职责 |
| --- | --- |
| `client/apps/mobile/src` | 配对、会话、文件预览和终端界面 |
| `client/packages` | 客户端依赖的工作区模块和原生网络桥接 |
| `server/packages/deepseek-remote/src` | 电脑端会话管理与请求处理 |
| `license-service/src` | 设备绑定与授权校验，独立于会话服务 |

## 开发步骤

使用 Node.js 和 pnpm 11.2.2。在仓库根目录分别运行下面两组命令。先在电脑端启动本地服务，保持该终端开启。

```sh
cd server
pnpm install
pnpm dev
```

在另一个终端生成编辑器和终端所需的内嵌页面，再启动 Metro。

```sh
cd client
pnpm install
pnpm --dir apps/mobile build:workspace-code-editor
pnpm --dir apps/mobile build:workspace-ssh-terminal
pnpm dev:mobile
```

Metro 需要配合已构建的 Expo 开发客户端。首次构建前请使用自己的应用标识、EAS 项目及签名。Android 需要自行配置 Google 服务和调试签名。热更新需要重新生成匹配的签名密钥对，并替换原生配置中的验签公钥。

### 授权服务

在 `license-service` 中执行 `pnpm install` 和 `pnpm dev`。通过运行环境设置 `LICENSE_ADMIN_TOKEN`，仅在服务端保存。示例中的回环地址在真机上指向手机自身，请按部署环境配置可信地址。不要将工作区、终端或管理端口直接开放给公网。

## 来源

保留 DeepSeek Remote 的源码结构、许可和商标说明。移动端与独立服务端的同名包版本存在差异，故分别保留。修改涉及服务地址、示例配置和发布文件筛选。见 [客户端许可](client/LICENSE) 和 [服务端许可](server/LICENSE)。
