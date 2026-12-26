---
title: 给工具调用型 Agent 加五道闸：审批、预算、重试、脱敏与审计
published: 2026-12-26
description: Agent 项目最容易出事的不是模型不够聪明，而是工具调用没有边界。agent-guard 把策略、人工审批 fail-closed、预算、只读重试和审计轨迹做成模型之外的强制层——附尽调助手的离线演示。
tags:
  - Agent
  - 工具调用
  - 工程实践
category: 项目复盘
pinned: true
---

我见过也踩过一些 Agent demo 的坑：模型编造一个不存在的工具名；给「发送邮件」的调用里多塞了一个字段；外部接口超时后，框架对写操作重试了三次，结果发了三封邮件；循环停不下来，回过神来账单已经上去了；出事之后只能看聊天记录，没有一条可核对的调用轨迹。

这些问题的共同点是：**模型只负责提议动作，但没人负责执行前的检查。** 靠 system prompt 写「请不要调用危险工具」是软约束，会被诱导绕过。所以我写了 **[agent-guard](https://github.com/Herbariaa/agent-guard)**：一个零第三方依赖的运行时护栏库，把权限、审批、预算、重试和审计做成模型之外的强制层。

## 一次工具调用必须经过什么

`GuardedAgent` 的主循环很短：`planner(state, tools)` 返回 `CallTool(name, args)` 或 `Finish(answer)`。只要返回的是 `CallTool`，就必须走下面的链路：

```text
Planner 提议
   ↓
1. 注册表查找        未知工具 → unknown_tool（不执行）
   ↓
2. 策略              白/黑名单、max_risk
   ↓
3. 参数校验          缺失 / 多余 / 非 object → invalid_arguments
   ↓
4. 人工审批          risk ≥ 阈值 → approval_handler；缺失/拒绝/异常 → approval_denied
   ↓
5. 预算 + 执行       每次尝试计一次 max_tool_calls；只对可重试的瞬时错误退避重试
   ↓
Observation + 脱敏 JSONL 审计事件
```

最关键的一点：**策略拒绝不是崩溃，而是回传给 planner 的失败观察**（`ok=False` + `error_code`）。Agent 可以据此改用本地降级路径，或者直接收尾说明原因。只有预算耗尽才会终止整个 run。

## 四个我坚持的取舍

### 1. 审批 fail-closed：没人批就是不准

`approval_at_or_above` 默认是 `SIDE_EFFECT`：发邮件、写 CRM、提交工单都需要人工批准。如果调用方没传 `approval_handler`、handler 返回假值、或者 handler 自己抛了异常，全部按「拒绝」处理，工具**一次都不会执行**。

审批器收到的是脱敏后的参数（`api_key`、`password`、`token` 这类键显示为 `***`）；但工具真正执行时拿到的仍是原始值——审批人只需要判断「这个动作要不要做」，不需要看到密钥，也不能因为脱敏导致工具收到错误的参数。

### 2. 写操作默认不重试，只重试「可重试的瞬时错误」

重试的前提是幂等。一个写请求超时，可能意味着服务端已经处理成功、只是响应丢了；这时自动重试会制造重复扣款或重复发送。

所以规则是双重的：异常必须是 `TransientToolError`（超时、503 之类），**并且**工具本身 `retryable=True`。默认只有 `READ_ONLY` 工具可重试；`SIDE_EFFECT` / `IRREVERSIBLE` 即使抛的是瞬时异常，也只执行一次。要重试写操作，必须显式声明可重试并配套幂等键——后者这个库还没内置，是 roadmap 的第一项。

### 3. 预算按「尝试」计，不只是按「动作」计

一个 Agent 动作（`CallTool`）在指数退避下可能触发多次实际调用。如果预算只算动作数，重试就能绕开上限。所以每次 `tool_attempt` 前都会 `charge_tool_call()`；`max_steps`、`max_tool_calls`、`max_seconds`、`max_tokens` 任一超限都会让 run 以 `budget_exhausted` 结束，并在 trace 中记录被触发的资源与上限。

### 4. 审计轨迹是结构化事件，不是聊天摘要

每个事件都有 `seq`、UTC 时间戳、`run_id`、`kind`。类型包括 `run_started`、`tool_call_requested`、`tool_attempt`、`tool_error`、`approval_requested`、`approval_resolved`、`tool_result`、`observation`、`budget_exhausted`、`planner_error`、`run_finished`。长字符串截断到 500 字符，密钥类字段与 `Bearer` token 递归脱敏，`TraceRecorder.write_jsonl()` 可以追加写文件。

也就是说，事后追查时你可以回答：**第 3 步为什么失败、重试了几次、谁批准了这个写操作、花了多少额度**，而不是只能翻对话。

## 离线 demo：尽调资料核查助手

仓库里的 `examples/due_diligence_demo.py` 用一家**虚构公司「星河精密」**和 6 条本地合成证据，把机制串了一遍：

1. 3 次 `search_evidence` + 1 次 `get_financial_ratio`（只读），结果带 `EV-02`、`FIN-01` 这类证据编号；
2. 1 次 `query_registry`（外部登记查询）故意做成不稳定：前两次抛 `TransientToolError`，退避后第 3 次成功；
3. 生成逐条带编号的尽调摘要，然后调用 `send_memo`（`SIDE_EFFECT`）发送，触发审批；
4. 默认审批拒绝 → `approval_denied`，outbox 为 0，但 run 仍然 `completed`，回答里写明「未发送，备忘录仅保留在本地」；
5. 加 `--approve-send` → 审批通过，outbox 为 1，`message_id=MSG-001`。

关键 trace 片段（真实输出）：

```text
19 tool_attempt      tool=query_registry attempt=1
20 tool_error        tool=query_registry TransientToolError: registry timeout (attempt 1)
21 tool_attempt      tool=query_registry attempt=2
22 tool_error        tool=query_registry TransientToolError: registry timeout (attempt 2)
23 tool_attempt      tool=query_registry attempt=3
24 tool_result       tool=query_registry ok=True ...
28 approval_resolved tool=send_memo approved=False reason=rejected_by_approver
```

两次运行的用量对比：默认 `steps=7, tool_calls=7, outbox=0`；审批通过 `steps=7, tool_calls=8, outbox=1`。多出来的 1 次是 `send_memo`，`query_registry` 的 3 次尝试也都计入了 `tool_calls`。

## 接真实 LLM 也走同一条路

演示 planner 是确定性的，不依赖 LLM 或 API Key。要接大模型，用 `JsonLLMPlanner(llm)`：它把目标、工具清单（名称、说明、风险等级、参数）和已有 observations 序列化给模型，要求模型只返回一个 JSON 对象——要么 `{"action":"tool","tool":"...","args":{...}}`，要么 `{"action":"finish","answer":"..."}`。模型返回的每一个工具动作仍然要过上面五道闸；JSON 解析失败或动作不合法会以 `planner_error` 结束，而不是让异常栈冒出来。

这个适配器刻意保持很薄。它不保证模型选的工具在语义上合理，也不试图在 prompt 里解决安全问题；安全边界在白名单、风险上限、审批与预算里。

## 它防不住什么

- **不能完全防 prompt injection**：护栏限制的是后果面（默认只读、写操作审批、超风险拒绝、预算封顶）。如果模型有权读取敏感数据，被诱导后仍可能把数据发到它有权调用的只读接口；工具级数据权限要单独做。
- **不能抢占式中断阻塞的工具**：`max_seconds` 在步骤与尝试前检查；如果工具函数自身卡死，本库无法强制终止。生产应把工具放进子进程或独立线程并设置超时强制 kill。
- **审批是同步回调**：没有持久化审批队列、审批超时与多级审批；`approval_handler` 需要自行处理这些。
- **没有分布式预算、断点续跑、异步运行时、幂等键存储**：都写在 README 的局限与 roadmap 里，不假装已经支持。

## 仓库

- 源码、测试与 demo：[Herbariaa/agent-guard](https://github.com/Herbariaa/agent-guard)
- 本地体验：`pip install -e ".[dev]" && pytest`（27 个测试）以及 `python examples/due_diligence_demo.py --approve-send`
- 27 个测试覆盖：未知工具、白/黑名单、`max_risk`、参数校验先于审批、审批缺失/拒绝/异常三种 fail-closed 路径、瞬时错误指数退避、写操作不重试、预算按尝试计数、脱敏与 JSONL 导出、LLM 畸形输出

做 Agent 应用越往后我越觉得，**可靠的 Agent 不是更聪明的 prompt，而是更清楚的边界**：模型可以提议，但执行前要有人（或规则）说可以；失败要可解释；花销要有上限；事后要留证据。这个库不大，但它把这几句话变成了可以测试的代码。
