# codex-plugin-agy

Antigravity (AGY) 编排、本地 Codex CLI 分角色执行的插件。AGY 负责对话理解、任务拆解与最终裁决，Codex 按三个专职角色执行任务；支持 AGY 自主调度，也支持显式斜杠命令触发。

## 三个角色

| 入口 | 模型家族（自动选最新） | 职责 | 沙箱 / 配置 | 会话模式 |
| :--- | :--- | :--- | :--- | :--- |
| `/codex-audit` | `astra` | 只读代码/设计审计，内置结构化输出 + 反过度设计/反过度脱敏过滤 | `read-only` + `--ignore-user-config` + `--output-schema` | 一次性（`ephemeral`） |
| `/codex-dev` | `sol` | 主力日常编码、修 bug、写测试 | 直接写工作区（`workspace-write`，可选 `--worktree` 隔离） | 可续跑（`--resume`） |
| `/codex-ops` | `terra` | 桌面 App / 浏览器自动化与 Computer Use | 继承 `~/.codex/config.toml`（完整 CUA/MCP）+ 不限 Git 目录 | 可续跑（`--resume`） |

### Astra 审计降噪机制

`/codex-audit` 通过 Codex 原生 `--output-schema`（[config/audit.schema.json](./config/audit.schema.json)）要求每条结论必须给出可复现触发路径（`concrete_trigger`）与最小修复方案（`minimal_fix`），并在桥接层自动过滤 `over_engineering`、`over_sanitization`、`speculative_hardening`、`style` 及无具体触发路径的低信号条目（传 `--raw` 可查看未过滤原文）。

## 环境要求

- Git
- Node.js 20+
- 已安装并登录的本地 [Codex CLI](https://github.com/openai/codex)（`codex` 在终端 `PATH` 中可见）
- [Antigravity CLI](https://antigravity.google) (`agy`)

本插件不会登录、导出或复制凭据，直接复用本机 Codex CLI 认证。

## 安装

克隆本仓库后校验并安装：

```sh
git clone <your-repo-url> codex-plugin-agy
agy plugin validate --strict ./codex-plugin-agy
agy plugin install ./codex-plugin-agy
```

安装完成后重启或新开一个 `agy` 会话即可生效。插件会自动注册 3 个 Skills（`codex-audit`、`codex-dev`、`codex-ops`）和 1 份路由规则（[rules/AGENTS.md](./rules/AGENTS.md)）。

## 使用方式

### 在 AGY 对话中

- **自主调度**：直接提出编码、代码审计或桌面/浏览器操作需求，AGY 会按规则自动委派给对应角色。
- **显式触发**：
  - `/codex-audit`：审计当前未提交改动（或 `/codex-audit --base main` 对比指定分支的 `merge-base`）。
  - `/codex-dev <任务描述>`：交给 `sol` 在当前工作区直接编码并跑测试。
  - `/codex-ops <操作描述>`：交给 `terra` 执行桌面 App / 浏览器操作与验收。

### 命令行直接运行

```sh
# 1. Astra 审计未提交改动或分支差异（加 --raw 查看未过滤原文）
node ./skills/codex-audit/scripts/audit.mjs --uncommitted
node ./skills/codex-audit/scripts/audit.mjs --base main

# 2. Sol 日常编码（直接写工作区，支持 --resume 续跑或 --worktree 隔离）
node ./skills/codex-dev/scripts/dev.mjs --msg "补齐边界条件测试并运行 npm test"
node ./skills/codex-dev/scripts/dev.mjs --resume --msg "修复刚才失败的用例"

# 3. Terra Computer Use 操作（继承 ~/.codex/config.toml 中的完整 CUA/MCP 配置）
node ./skills/codex-ops/scripts/ops.mjs --msg "打开本地页面检查布局是否错位"
```

## 模型与配置

角色默认配置见 [config/profiles.json](./config/profiles.json)。模型解析优先级：

1. 命令行参数 `--model <slug>`（同时支持 `--effort <level>`）
2. 环境变量：`CODEX_AUDIT_MODEL`、`CODEX_DEV_MODEL`、`CODEX_OPS_MODEL`、`CODEX_TIMEOUT_MS`
3. 自动扫描 `${CODEX_HOME:-~/.codex}/models_cache*.json`，按版本号选取各家族最新可用模型
4. 若本地无模型缓存，回退至 `profiles.json` 中的 `fallbackModel`

## 目录结构

```text
codex-plugin-agy/
├── assets/logo.svg                 # 插件图标
├── config/
│   ├── audit.schema.json           # Astra 结构化审计输出 Schema
│   └── profiles.json               # 三角色模型家族、沙箱与超时配置
├── rules/AGENTS.md                 # AGY 自主调度与 Astra 二次裁决规则
├── scripts/bridge.mjs              # 统一桥接脚本（PATH 解析、会话持久化、审计过滤）
├── skills/
│   ├── codex-audit/                # /codex-audit Skill 与入口脚本
│   ├── codex-dev/                  # /codex-dev Skill 与入口脚本
│   └── codex-ops/                  # /codex-ops Skill 与入口脚本
├── test/bridge.test.mjs            # Node 原生单测（零外部依赖）
├── plugin.json                     # AGY 插件清单
└── package.json
```

## 安全与边界

- 所有子进程均以参数数组（`shell: false`）启动，不通过 shell 展开任务文本。
- 若 AGY 默认终端沙箱拦截 Codex（联网或读取 `~/.codex`），AGY 会通过正常宿主权限弹窗申请仅在沙箱外运行这一条桥接命令，不削弱 Codex 自身沙箱设置。
- `codex-ops` 具备桌面/浏览器操作权限，涉及支付、删除远端数据、发送外部消息等不可逆操作前必须由用户明确授权。

## 开发与测试

```sh
npm test
agy plugin validate --strict .
```

## License

[MIT](./LICENSE)
