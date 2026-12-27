# dsh-prompt-refractor

[English](README.md) | 中文

一个 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) Web 插件：**在消息发给模型之前，先用 DeepSeek Flash 结合完整对话上下文把当前提示词细化、扩写**。生成后，输入区切换为可编辑的内联卡片；你修改确认后，最终提示词才发给模型。

> 社区插件，不是 DeepSeek 官方包。DeepSeek Harness 及相关名称归其各自所有者所有。

- **包名：** [`dsh-prompt-refractor`](https://www.npmjs.com/package/dsh-prompt-refractor)（发布后）
- **许可证：** MIT
- **兼容性：** DSH `>=0.2.1-rc.2 <0.3.0`（已在 `0.2.1-rc.2` 验证），Web profile，Node.js >= 20

## 效果

| 加载中 | 可编辑结果（浅色） |
| --- | --- |
| ![加载中](docs/refine-loading-dark.png) | ![浅色编辑卡片](docs/refine-light.png) |

深色主题：

![深色编辑卡片](docs/refine-dark.png)

卡片沿用宿主输入区 token（`--dsw-alias-*`、圆角、阴影、输入卡片底色），与 DSH 自带的问答/审批接管卡片一致，跟随明暗主题和中英文界面。

## 交互流程

1. 在任意会话输入框写好消息，按 `Enter`、`Cmd/Ctrl+Enter` 或点击发送。
2. 消息不会立即发给模型；输入区切换为 **Prompt Refractor** 卡片，并调用 `deepseek-flash`，携带：
   - 当前会话的**完整派生历史**（`agent.session.deriveMessages()`：用户、助手、工具结果、开发者上下文；系统提示与推理内容不包含在内）；
   - 当前草稿。
3. 结果返回后显示为可编辑文本框：
   - **发送**（或 `Cmd/Ctrl+Enter`）：把编辑后的文本发给模型；原草稿的图片/文件附件仍会保留。
   - **重新细化**：基于原始草稿重新生成。
   - **直接发送原文**：跳过细化，原样发送。
   - **取消**、`Esc` 或右上角 `×`：关闭卡片，原始草稿不变。
4. 真正进入会话日志、发给模型的是**你确认后的最终提示词**。细化请求本身是一次辅助模型调用，不写入会话日志。

以下情况不会拦截，按 DSH 原有逻辑发送：

- 以 `/` 开头的草稿与斜杠命令（它们不是普通模型消息）；
- 草稿为空、只有附件的消息。

### 失败处理

细化失败时，卡片会显示本地化错误，并提供重试/发送原文/取消。覆盖：会话失效、结果为空、模型鉴权/额度/限流、上下文超限、超时、网络错误、空结果等。如果细化结果以 `/` 开头，编辑器会阻止发送，防止误触发斜杠命令；Host 侧也会剥离模型输出开头的 `/` 作为第二道保护。

### 隐私与数据流

- 插件本身不发送遥测。它额外产生的唯一网络请求是浏览器同源 POST 到本 Host 的 `/prompt-refractor/refine`。
- 细化时，当前草稿与上述会话历史会通过 DSH 配置的 LLM 路由（默认 `deepseek-official` / `deepseek-flash`）发往对应模型提供方；这与你的正常模型请求使用同一提供方，受你的 DSH/DeepSeek 账户设置与数据保留策略约束。
- 细化请求与原始草稿不写入会话日志；确认后的最终提示词按 DSH 正常输入路径提交。
- 两个 Host 路由都先经过 `ctx.connection.admit(req)`，与 DSH Web API 使用相同的 Host/Origin 与会话 Cookie 校验；未认证请求返回 `401`。

## 环境要求

- DSH Web profile，`0.2.1-rc.2` 至 `0.2.x`（`engines.dsh` 为 `>=0.2.1-rc.2 <0.3.0`）。
- 细化模型路由可用。默认配置为 `provider: deepseek-official`、`model: deepseek-flash`；请确保你的 DSH profile 中该路由可用并已配置凭据（插件本身不存储、不读取凭据）。
- 开发/打包需要 Node.js 20+。

## 安装

### 从 npm 安装（发布后推荐）

```bash
dsh plugin --profile web add dsh-prompt-refractor
```

然后启动 `dsh web`，或刷新已打开的页面。如果你的 DSH 版本不会热加载新安装的 bundle，重启 `dsh web`。

### 从 GitHub Release 的 tarball 安装

从 Release 页面下载 `dsh-prompt-refractor-0.1.0.tgz`，然后：

```bash
dsh plugin --profile web add /absolute/path/to/dsh-prompt-refractor-0.1.0.tgz
```

CLI 会在需要时初始化 web profile，并把该 bundle 加入 profile。之后刷新页面/重启 DSH Web。

### 从本地源码安装

```bash
pnpm install
dsh plugin --profile web add "$PWD"
```

profile 会链接到该目录，之后的改动会在 DSH 下次重新组合或重启时生效。运行测试与打包前同样先执行 `pnpm install` 安装 dev 依赖。

### 验证安装

- 在 DSH Web → Plugins 中，应能看到并启用 **Prompt Refractor** bundle；标题/描述来自 `locale/en.json` 与 `locale/zh.json`，图标为 `icon.svg`。
- 在已打开的 Web 页面控制台执行：
  ```js
  await (await fetch('/prompt-refractor/health')).json()
  // { ok: true, provider: 'deepseek-official', model: 'deepseek-flash', hasLlm: true, routeResolved: true, modelName: '…' }
  ```
  此接口不产生模型调用。
- 发送一条消息：输入区应切换为细化卡片并显示生成结果。

### 移除 / 禁用

在 DSH 的 Plugins 页面禁用或移除该 bundle，或从 profile 依赖中移除（例如 `dsh plugin --profile web remove dsh-prompt-refractor`）。bundle patch 只插入一行（`id: prompt-refractor`）；如果你曾把该行复制到自己的 patch，请一并删除。插件不拥有任何会话数据或存储 schema，卸载无数据损失。

## 配置

bundle patch 会用以下默认值插入该行；可在 profile 的 `cordis.patch.yml` 中覆盖 `id: prompt-refractor`：

```yaml
- id: prompt-refractor
  config:
    provider: deepseek-official
    model: deepseek-flash
    maxOutputTokens: 4096
    timeoutMs: 60000
```

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `provider` | `deepseek-official` | 细化使用的 DSH LLM 路由 |
| `model` | `deepseek-flash` | 细化模型 id |
| `maxOutputTokens` | `4096` | 单次细化输出上限（1–1,000,000） |
| `timeoutMs` | `60000` | 单次调用端到端超时（1–600,000 ms） |

Host 以真正的 Cordis/schemastery `Config` 暴露这些字段，DSH 会在激活时校验，Plugin Manager 也能读取其 schema。细化调用选择该路由支持的最低推理强度（`deepseek-flash` 为 `low`），尽量减少辅助调用延迟。

卡片上的模型名固定显示为 “DeepSeek Flash”，不会动态读取配置；若改成其他 `provider`/`model`，实际调用会按配置执行，但卡片文案仍可能显示 DeepSeek Flash。需要不同文案时修改 `client.js`。

## 兼容性与范围

- 需要 DSH **Web** 应用（`webServer` + `connection` 服务）。缺少这些服务或 `llm`/`agents` 时，插件保持惰性，不注册路由。
- Host 侧基于 DSH `0.2.1-rc.2` 的公开内部接口：`ctx.llm`、`ctx.agents`、`ctx.webServer`、`ctx.connection`、`session.deriveMessages()`，以及浏览器的 `conversation.composer` 链、`uiSession.registerPendingInteraction` 与输入状态机。DSH 大版本不兼容变化可能需要更新插件；`engines.dsh` 有意收窄。
- 草稿里的 `@` 引用会被 DSH 输入区投影为文本；细化后在编辑框中以纯文本呈现（不会重建引用 chip）。草稿上的图片/文件附件会保留。
- 会话忙碌时，确认细化走输入区的默认提交路径；原来 `Cmd/Ctrl+Enter` 的插话意图不保证保留。斜杠命令始终不会被拦截。
- 取消/`Esc` 后焦点回到页面而非输入框；原始草稿仍在，点击输入框即可继续编辑。
- 默认发送完整历史；仅当序列化后的历史超过 12 MB 时，才从最早消息开始省略，并在系统提示中说明省略条数。提供方上下文窗口超限会返回可读的 `422 context-overflow` 错误。

## 开发

需要 Node.js >= 20、pnpm，以及安装 dev 依赖时的网络访问（用于 Cordis 真实运行时测试）。

```bash
pnpm install
pnpm test        # node --test test/
```

测试共 67 项：

- `test/host.test.mjs`：Host 假上下文测试，覆盖完整历史转写、输入框架与语言选择、流式组装、超时/中断、认证拦截、错误映射、方法与请求体校验、配置校验等。
- `test/cordis.test.mjs`：真实 `@deepseek-ai/cordis` 激活测试，覆盖 `inject` 作用域内的服务访问、路由 effect 的注册与释放、非法配置拒绝、缺失服务时保持惰性。未安装 dev 依赖时会自动跳过。

浏览器端到端验证使用 Playwright，在隔离的 DSH profile（独立 `DSH_HOME`、真实模型凭据）中完成：Enter/点击拦截、编辑后发送、第二轮上下文延续、取消/Esc、发送原文、斜杠保护、错误状态、中英文界面与明暗主题。同时，也用真实 tarball 安装到一个全新的 DSH profile，通过 `/prompt-refractor/health` 与完整「细化 → 编辑 → 发送」流程验证了发布包。

### 目录结构

| 路径 | 作用 |
| --- | --- |
| `index.js` | Host 插件：带认证的 HTTP 路由、历史转写、LLM 调用与流式组装、超时/错误映射 |
| `client.js` | 浏览器插件：发送拦截、pending interaction、输入区接管编辑器、本地化词典、基于 token 的样式 |
| `cordis.patch.yml` | Bundle patch：插入 `prompt-refractor` 行与默认配置 |
| `locale/*.json` | Plugin Manager / bundle 展示用标题与描述 |
| `icon.svg` | 原创图标 |
| `README.md`、`README.zh.md` | 英文与中文文档 |
| `docs/` | UI 截图 |
| `test/` | Host 与 Cordis 测试 |

### 设计说明

- **一个操作只有一个 Host 实现。** 浏览器只调用两个同源路由；模型逻辑不在客户端。
- **通过官方扩展点接管输入区。** 插件发布 `SessionPendingInteraction`（`kind: 'prompt-refinement'`，优先级 5），并注册 `conversation.composer` 链入口。默认输入区仍挂载在下层，关闭后恢复；不替换应用根节点，也不向组件外写 DOM。
- **不依赖外部 Client 包。** 只使用宿主模块表提供的 React；控件用原生元素加宿主 token 实现，不导入 `dsh-client-ui-primitives`。
- **对会话只读。** 不追加新会话事件类型，不修改历史；确认后仅通过正常输入路径提交。
- **运行时除 schemastery 外不静态依赖 DSH 包。** 所有 Harness 服务来自 Cordis context；`@deepseek-ai/schemastery` 是运行时依赖，`@deepseek-ai/cordis` 仅作为真实运行时测试的 dev 依赖。

## 打包与发布

仓库已按 npm 与 GitHub Release 发布方式配置：

```bash
# 1. 安装 dev 依赖并测试
pnpm install
pnpm test

# 2. 生成发布 tarball（prepack 会再跑一次测试；输出到被 .gitignore 忽略的 release/）
npm pack --pack-destination release
tar -tzf release/dsh-prompt-refractor-0.1.0.tgz     # 检查精确文件清单
npm pack --dry-run                                  # 可选：预览内容/体积

# 3. 发布到 npm（需要 npm login，并拥有该包名）
npm login
npm publish --dry-run
npm publish            # publishConfig.access = public；prepack 会再次运行测试

# 4. 打 tag 并创建 GitHub Release，将 tarball 作为附件上传
git tag v0.1.0
git push --tags
```

首次发布前：

1. 仓库元数据已指向 **<https://github.com/houmy555809/dsh-prompt-refractor>**。如果你从 fork 或改名后的仓库发布，请先更新 `package.json` 的 `repository`、`homepage`、`bugs`、`author` 以及两个 README 中的链接。
2. 准备本包时 npm 名称 `dsh-prompt-refractor` 尚无人占用；发布前请再次确认（`npm view dsh-prompt-refractor version` 应返回 404）。如果已被占用，请换名，并同步更新 `name`、`cordis.patch.yml`、`client.js` 的加载器 `id` 与 README 安装命令。
3. 核对 `engines.dsh` 与目标 DSH 版本；当前范围是 `>=0.2.1-rc.2 <0.3.0`。
4. 不要提交 `node_modules/` 或 `release/`；二者已被 `.gitignore` 忽略。

`npm pack` 生成的 tarball 在运行期是自包含的：包含 `index.js`、`client.js`、bundle patch、locale、icon、README（中英）、LICENSE、docs 与测试。`@deepseek-ai/schemastery` 由包管理器作为运行时依赖安装；`@deepseek-ai/cordis` 仅用于开发/运行时测试，正式安装时无需安装。

## 许可证

[MIT](LICENSE) © 2026 Hou Muyang。
