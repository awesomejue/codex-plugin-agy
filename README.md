# codex-plugin-agy

给 Antigravity CLI 的本地 Codex 桥接插件。AGY 负责对话，Codex 负责审查或只读分析。参考 [OpenAI codex-plugin-cc](https://github.com/openai/codex-plugin-cc) 的使用场景；首版不依赖其 broker 或源码。

## 安装与使用

依赖 Git、Node.js 20+、可从 AGY 的终端 PATH 找到的 Codex CLI，以及已登录的 Codex 账户。本仓库不会登录、导出或复制凭据。

```sh
agy plugin validate --strict ~/code/ai/codex-plugin-agy
agy plugin install ~/code/ai/codex-plugin-agy
```

在想审查的 Git 仓库重新打开 `agy`：

- `/codex-local-review`：审查暂存、未暂存和未跟踪的修改。
- `/codex-local-review --base main`：对比指定本地 Git 引用，不联网拉分支。
- `/codex-task 解释这段实现的边界条件，列出建议补的测试`：只读委派，返回 Codex 的最终文本。

插件 ID 为 `jay-codex-bridge`，审查入口用 `/codex-local-review` 避免覆盖已有插件的 `/codex-review`。

也可以在目标仓库直接运行：

```sh
node ~/code/ai/codex-plugin-agy/skills/codex-local-review/scripts/review.mjs --uncommitted
printf '%s\n' '列出这个仓库的测试入口，不改文件。' |
  node ~/code/ai/codex-plugin-agy/skills/codex-task/scripts/task.mjs
```

## 边界

只有两个显式入口；不注册 MCP、hooks 或后台任务。桥接按参数数组启动 Codex，不通过 shell 展开任务文本。Codex 采用 read-only 沙箱、禁止提权审批、关闭 hooks、ephemeral 会话、不加载用户级 Codex 配置（仍使用本机认证）。只读不等于「只允许读本仓库」：只对你信任、且允许交给 OpenAI 处理的仓库运行。Codex 会读取完成任务所需的代码并用模型处理；这不是离线工具，也不是 AGY 底层模型替换。

## 开发

```sh
npm test
agy plugin validate --strict .
```

第二阶段按需增加持久任务、进度、取消和续跑，再考虑复用 OpenAI App Server。此版本不装它、不启动 broker。
