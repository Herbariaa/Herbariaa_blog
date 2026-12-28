---
title: 工具调用型 Agent 的运行时检查：审批、预算、重试与审计
published: 2026-12-26
updated: 2026-12-28
description: agent-guard 的实现记录：工具注册、参数校验、风险分级、人工审批、运行预算、重试策略、参数脱敏和 JSONL 审计轨迹，并附一个离线演示。
tags:
  - Agent
  - 工具调用
  - 工程实践
category: 项目复盘
pinned: true
---

在工具调用型 Agent 中，模型负责给出下一步动作，工具是否执行、以什么参数执行、失败后是否重试，需要由外层代码决定。agent-guard 在 planner 和工具之间加入一组运行时检查，处理以下几类问题：调用未注册的工具、传入非法参数、未审批的写操作、对非幂等操作的重复执行、运行超出预算，以及缺少可核对的调用记录。

项目地址：[Herbariaa/agent-guard](https://github.com/Herbariaa/agent-guard)。

## 一次工具调用的处理顺序

`GuardedAgent` 的主循环中，`planner(state, tools)` 返回 `CallTool(name, args)` 或 `Finish(answer)`。返回 `CallTool` 时，依次执行：

```text
1. 注册表查找        未知工具 → unknown_tool，不执行
2. 策略              白名单 / 黑名单 / max_risk
3. 参数校验          缺失、多余或非 object → invalid_arguments
4. 人工审批          risk ≥ 阈值 → approval_handler；缺失、拒绝或异常 → approval_denied
5. 预算与执行        每次尝试计一次 max_tool_calls；只对可重试的瞬时错误退避重试
6. 记录结果          Observation + 脱敏的 JSONL 审计事件
```

策略拒绝、参数错误和重试失败会作为 `ok=False` 的 `Observation` 返回给 planner，并带有 `error_code`。planner 可以根据这些信息调整后续动作或结束运行。只有预算耗尽时，整个 run 才会以 `budget_exhausted` 状态结束。

## 几项具体规则

### 审批默认拒绝

`approval_at_or_above` 默认是 `SIDE_EFFECT`，发送邮件、写 CRM、提交工单等操作需要人工批准。如果调用方没有传入 `approval_handler`、handler 返回假值，或者 handler 抛出异常，都按拒绝处理，工具不会执行。

审批器收到的参数会脱敏，`api_key`、`password`、`token` 等键显示为 `***`；工具实际执行时使用原始参数。审批人只需要判断操作是否允许，不需要看到密钥。

### 写操作不自动重试

重试的前提是幂等。写请求超时可能意味着服务端已经处理成功，只是响应丢失；此时重试会产生重复扣款或重复发送。

实现中的条件有两条：异常必须是 `TransientToolError`（超时、503 等），并且工具本身设置了 `retryable=True`。默认只有 `READ_ONLY` 工具可以重试；`SIDE_EFFECT` 和 `IRREVERSIBLE` 工具即使抛出瞬时异常，也只执行一次。如果要重试写操作，需要显式开启 `retryable` 并配合幂等键；幂等键存储目前还没有实现。

### 预算按尝试次数计算

一个 `CallTool` 动作在指数退避下可能触发多次实际调用。如果预算只统计动作数量，重试会绕过上限。因此每次 `tool_attempt` 之前都会调用 `charge_tool_call()`。`max_steps`、`max_tool_calls`、`max_seconds`、`max_tokens` 任一超限，都会让 run 以 `budget_exhausted` 结束，并在 trace 中记录触发的资源和上限。

### 审计事件使用结构化格式

每个事件包含 `seq`、UTC 时间戳、`run_id` 和 `kind`。事件类型有 `run_started`、`tool_call_requested`、`tool_attempt`、`tool_error`、`approval_requested`、`approval_resolved`、`tool_result`、`observation`、`budget_exhausted`、`planner_error`、`run_finished`。长字符串截断到 500 字符，密钥类字段和 `Bearer` token 递归脱敏，`TraceRecorder.write_jsonl()` 可以追加写文件。

## 示例：尽调资料核查助手

`examples/due_diligence_demo.py` 使用虚构公司「星河精密」、6 条本地合成证据、2 个财务指标和一个模拟不稳定的外部登记查询，演示上述机制：

1. 3 次 `search_evidence` 和 1 次 `get_financial_ratio`（只读），返回结果带 `EV-02`、`FIN-01` 等证据编号；
2. `query_registry` 前两次抛出 `TransientToolError`，第 3 次成功，trace 中记录 2 条 `tool_error` 和 3 条 `tool_attempt`；
3. 生成带编号的尽调摘要，调用 `send_memo`（`SIDE_EFFECT`）时触发审批；
4. 默认审批拒绝：`approval_denied`，outbox 为 0，运行状态仍为 `completed`，回答中注明未发送；
5. 使用 `--approve-send` 时审批通过：`send_memo` 执行一次，outbox 为 1，`message_id=MSG-001`。

trace 片段：

```text
19 tool_attempt      tool=query_registry attempt=1
20 tool_error        tool=query_registry TransientToolError: registry timeout (attempt 1)
21 tool_attempt      tool=query_registry attempt=2
22 tool_error        tool=query_registry TransientToolError: registry timeout (attempt 2)
23 tool_attempt      tool=query_registry attempt=3
24 tool_result       tool=query_registry ok=True ...
28 approval_resolved tool=send_memo approved=False reason=rejected_by_approver
```

两次运行的用量：默认 `steps=7, tool_calls=7, outbox=0`；审批通过 `steps=7, tool_calls=8, outbox=1`。多出的 1 次是 `send_memo`，`query_registry` 的 3 次尝试也计入 `tool_calls`。

## 接入 LLM

演示中的 planner 是确定性的，不依赖 LLM 或 API Key。接入大模型时可以使用 `JsonLLMPlanner(llm)`：它把目标、工具清单（名称、说明、风险等级、参数）和已有 observations 序列化给模型，要求模型只返回一个 JSON 对象，例如 `{"action":"tool","tool":"...","args":{...}}` 或 `{"action":"finish","answer":"..."}`。模型返回的工具动作仍然经过相同的检查流程；JSON 解析失败或动作不合法时，运行以 `planner_error` 结束。

`JsonLLMPlanner` 只负责协议适配，不判断模型选择的工具是否合理。权限和风险控制由白名单、风险上限、审批和预算负责。

## v0.2.0：异步运行时与单工具硬超时

v0.1.0 的控制逻辑是同步的，而且 `max_seconds` 只在步骤和尝试之前检查：一个工具如果卡住不返回，运行就只能跟着等。v0.2.0 增加了 `AsyncGuardedAgent`，补上了这一块。

新运行时的主循环基于 asyncio，策略、默认拒绝的审批、预算、仅瞬时错误重试和脱敏 trace 与同步运行时保持一致。调用方传入的 planner 和审批回调既可以是普通函数，也可以是协程函数；整个 run 用 `await agent.run(goal)` 驱动。原有的 `GuardedAgent` 没有改动，同步调用方不受影响。

超时分两种情况处理：

- **协程工具**在自己的 `asyncio.Task` 中执行。到达截止时间后运行时取消该任务，让工具走自身的 `finally` 或取消处理释放资源，随后返回 `tool_timeout`。取消之后还会给一小段清理宽限（`cleanup_grace_s`，默认 0.1 秒），避免工具在清理路径上耗时过长而拖住运行。在离线示例里，一个 10 秒的慢查询在 0.1 秒时限下被取消，清理代码正常执行，整个 run 约 0.101 秒结束，随后 planner 改为用本地资料作答。
- **阻塞的同步工具**放进守护线程里执行。运行在到达截止时间后立即返回 `tool_timeout`，不会等待线程结束。需要说明的是，Python 无法强行终止一个正在运行的线程，所以线程本身会在后台自然结束；对必须真正中止的外部调用，仍应放到可以杀掉的子进程里。

截止时间可以按工具单独设置（`Tool(timeout_s=...)`），也可以给整个运行时一个默认值（`tool_timeout_s`，默认 30 秒），单工具设置优先。超时的结果是明确的、不可重试的 `tool_timeout`：它和瞬时错误不同，重试一个已经超过时限的工具只会再占用一轮预算，所以 `Observation` 中 `attempts=1`，trace 里会多出一条 `tool_timeout` 事件，记录工具名、时限和调用编号。planner 拿到这个 `Observation` 后可以换工具、降级回答或结束运行。

这一版新增了 10 个测试，覆盖同步与协程工具混用、超时取消与清理、阻塞工具不拖住 run、单工具时限覆盖默认值、超时不重试、异步退避、异步审批回调通过/抛异常两条路径以及参数校验；本地与 Python 3.10 / 3.12 的 CI 均通过，共 37 个测试。离线示例是 `examples/async_timeout_demo.py`。

## 当前未覆盖的情况

- 不能完全防止 prompt injection。检查逻辑限制的是执行后果：默认只读、写操作审批、风险上限、预算封顶。如果模型有权读取敏感数据，被诱导后仍可能通过允许调用的只读接口传出数据；工具级的数据权限需要单独实现。
- 阻塞的同步工具无法被强制终止：超时后 run 会立即返回，但工作线程会在后台运行到自然结束。需要真正中止的外部调用应放到子进程中。
- 审批是同步回调，没有持久化审批队列、审批超时和多级审批。
- 没有实现分布式预算、断点续跑和幂等键存储。

## 仓库

- 源码、测试与示例：[Herbariaa/agent-guard](https://github.com/Herbariaa/agent-guard)
- 本地运行：`pip install -e ".[dev]" && pytest`（37 个测试），以及 `python examples/due_diligence_demo.py --approve-send`、`python examples/async_timeout_demo.py`
- 测试覆盖：未知工具、白名单与黑名单、`max_risk`、参数校验先于审批、审批缺失/拒绝/异常、瞬时错误退避、写操作不重试、预算按尝试计数、脱敏与 JSONL 导出、LLM 输出格式错误、异步运行时与单工具硬超时等
