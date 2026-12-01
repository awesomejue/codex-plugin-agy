# codex-plugin-agy

Antigravity (AGY) 编排、本地 Codex CLI 分角色执行的插件。支持 AGY 自主调度，也支持显式斜杠命令触发。

## 三个角色

| 入口 | 模型家族（自动选最新） | 职责 | 沙箱 / 配置 | 会话模式 |
| :--- | :--- | :--- | :--- | :--- |
| `/codex-audit` | `astra`（自动读取本机最新） | 只读代码/设计审计，内置反过度设计与反过度脱敏双层过滤 | `read-only` + `--ignore-user-config` + `--output-schema` | 一次性（`ephemeral`） |
| `/codex-dev` | `sol`（自动读取本机最新） | 主力日常编码、修 bug、补测试 | 直接写工作区（`workspace-write`，可选 `--worktree`） | 可续跑（`--resume`） |
| `/codex-ops` | `terra`（自动读取本机最新） | 桌面 App / 浏览器自动化与 Computer Use | 继承 `~/.codex/config.toml`（完整 CUA/MCP）+ 不限 Git 目录 | 可续跑（`--resume`） |

模型家族与兜底配置见 [config/profiles.json](./config/profiles.json)：默认从 `${CODEX_HOME:-~/.codex}/models_cache.json` 自动解析各家族最新版本，也可通过环境变量 `CODEX_AUDIT_MODEL`、`CODEX_DEV_MODEL`、`CODEX_OPS_MODEL`、`CODEX_TIMEOUT_MS` 或 `--model` / `--effort` 参数手动固定。

## 安装与使用

依赖 Git、Node.js 20+、本机已登录的 Codex CLI。

```sh
agy plugin validate --strict ~/code/ai/codex-plugin-agy
agy plugin install ~/code/ai/codex-plugin-agy
```

> 若从旧版 `jay-codex-bridge` 升级，请先执行 `agy plugin uninstall jay-codex-bridge`。

### 命令行直接测试

```sh
# 1. Astra 审计当前未提交改动（自动过滤过度设计/过度脱敏；加 --raw 看原文）
node ~/code/ai/codex-plugin-agy/skills/codex-audit/scripts/audit.mjs --uncommitted
node ~/code/ai/codex-plugin-agy/skills/codex-audit/scripts/audit.mjs --base main

# 2. Sol 日常编码（直接写工作区，支持 --resume 续跑或 --worktree 隔离）
node ~/code/ai/codex-plugin-agy/skills/codex-dev/scripts/dev.mjs --msg "补齐边界条件测试并运行 npm test"
node ~/code/ai/codex-plugin-agy/skills/codex-dev/scripts/dev.mjs --resume --msg "把刚才失败的那个用例修好"

# 3. Terra Computer Use 操作（继承用户完整 CUA / Browser MCP 配置）
node ~/code/ai/codex-plugin-agy/skills/codex-ops/scripts/ops.mjs --msg "打开本地页面检查布局是否错位"
```

## 开发与验证

```sh
npm test
agy plugin validate --strict .
```
