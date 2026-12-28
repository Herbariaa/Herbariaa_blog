---
title: "LangChain v1 笔记：create_agent、中间件与 MCP"
published: 2026-12-28
description: "LangChain v1 的核心变化与生产级组件：create_agent、消息与工具、中间件、运行时上下文、结构化输出、流式、MCP、人机交互与 RAG 工具化。"
tags:
  - "LangChain"
  - "Agent"
  - "MCP"
  - "中间件"
category: "LLM 应用与 Agent"
---

### 一、v1 的定位：从「链」到「Agent 运行时」

LangChain v1 是一次大版本重构：0.x 的不少导入路径与写法不再兼容，**`create_agent` 成为构建 Agent 的标准入口**（原 LangGraph 的 `create_react_agent` 迁移而来，底层仍由 LangGraph 驱动）。职责划分也更清晰：

- **LangChain**：模型 + 工具 + 中间件 + 上下文 + `create_agent`，负责 Agent 层的开发体验；
- **LangGraph**：更底层的状态图、持久化、流式与精细控制，用于需要自定义工作流时；
- **LangSmith**：追踪、评估、提示词管理与部署。

安装 `langchain` v1 会带入 LangGraph、LangSmith 相关包；可选集成（Ollama、MCP 等）需要单独安装并注意版本兼容。推荐 Python 3.10–3.13（优先 3.11–3.13）。

### 二、最小 Agent

```python
from langchain.agents import create_agent

agent = create_agent(
    model=model,                  # ChatOpenAI / init_chat_model(...) / Ollama 等
    tools=[my_tool],              # 工具列表
    system_prompt="...",          # 角色与行为约束
    context_schema=MyContext,     # 可选：运行时上下文
    middleware=[...],             # 可选：中间件
)
result = agent.invoke({"messages": [{"role": "user", "content": "..."}]})
```

- 默认生成的是 **ReAct 风格 Agent**：推理 → 调用工具 → 观察结果 → 再推理 / 最终回答。
- Agent 自动把每轮的人类消息、AI 消息、工具消息追加到 `state["messages"]`，不需要手工拼接。
- `agent.get_graph()` 可查看内部状态图，便于调试每个节点的输入输出。

### 三、消息与工具

**消息类型**：`SystemMessage`（角色规则）、`HumanMessage`（用户输入）、`AIMessage`（模型回复，可携带 tool calls）、`ToolMessage`（工具返回）。`invoke` 时可传字符串或简写字典，框架会按上下文自动转换；复杂场景建议显式写角色。

**工具定义**：

- 用 `@tool` 装饰 Python 函数；**函数名、docstring、参数类型与返回说明共同构成给模型看的工具描述**。描述越清晰、参数约束越明确，模型越容易正确调用。
- 工具可以通过 `runtime.context` 读取运行时注入的数据库连接、租户 ID 等依赖，避免全局变量，也便于测试与权限隔离。
- 除自定义 `@tool` 外，还有内置工具、MCP 工具与动态工具加载。
- 工具应单一职责：负责取数或执行动作，返回干净、结构化的数据，不在工具内部替代模型做复杂推理。

### 四、中间件（Middleware）：v1 的核心扩展点

中间件类似 Java 的 AOP / 切面，可拦截**模型调用、工具调用与 Agent 生命周期**，用于：

- 动态注入系统提示或上下文（如按用户身份决定可见规则）；
- 权限校验、内容护栏、敏感操作拦截；
- 人机交互（HITL）审批：敏感工具执行前暂停，等待人工确认；
- 消息摘要压缩、日志与追踪；
- 动态筛选/注入工具；
- 自定义重试与错误处理。

中间件分内置与自定义两类。它让「横切关注点」从业务提示词中剥离，Agent 的核心提示可以保持简洁。

### 五、Runtime Context 与结构化输出

- **Runtime Context**：通过 `context_schema` 定义上下文类型，在工具与中间件中读取 `runtime.context`。适合传数据库连接、租户、权限等运行时依赖，不写死在提示词里。
- **Structured Output**：Agent 最终结果可以是 Pydantic BaseModel、TypedDict、dataclass 或 JSON Schema 定义的对象，而不仅是自然语言。适合直接交给后端 API、前端或下游流程。复杂校验优先 Pydantic；结构化输出通常用 `invoke` 一次性获取完整结果，而不是逐 token 流式。

### 六、流式输出

`agent.stream(...)` 支持流式返回，常见 `stream_mode`：

| 模式 | 含义 |
|---|---|
| `values` | 每次返回完整状态 |
| `messages` | 逐 token 推送模型消息，适合聊天界面 |
| `updates` | 只推送节点更新 |
| `custom` | 工具内部自定义进度事件（如「正在检索知识库」） |

原则：面向用户界面的文本用流式；结构化 JSON 给下游 API 时用一次性调用。

### 七、记忆与 Checkpointer

Agent 默认不跨调用保留会话历史。短期记忆通过 `checkpointer` 实现：

- 开发测试：`InMemorySaver`；
- 生产：PostgreSQL、Redis 等持久化实现。

调用时传入 `config={"configurable": {"thread_id": "..."}}`，同一线程共享历史；**`thread_id` 必须按用户/会话动态生成，不能写死**，否则会串话。持久化 Checkpointer 同时支持中断后的恢复，相关表由框架自动创建。跨线程的长期记忆则用 Store（见 LangGraph 笔记）。

### 八、MCP 与工具生态

MCP（Model Context Protocol）让 Agent 通过统一协议接入外部工具与资源：

- 创建 MCP Client（如 `MultiServerMCPClient` 一类），连接一个或多个 MCP Server；
- 调用 `get_tools()` 获取工具列表，直接传给 `create_agent(tools=...)`；
- MCP Server 可暴露工具、资源（Resources）与 Prompt，课堂主要用工具；
- 多个 Server 的工具会合并，模型根据名称/描述与用户问题自行选择，不需要在 system prompt 中手工罗列全部工具说明。

### 九、人机交互（HITL）

敏感工具执行前调用 `interrupt(...)` 暂停 Agent，把待审批信息返回给前端/用户；用户可以选择同意、拒绝并说明原因、或编辑参数后再执行；恢复时用 `Command(resume=...)` 把人工决定传回。生产环境中这些决定必须来自真实 UI 或审批系统，不能写死。配合 Checkpointer 才能暂停与恢复。

### 十、RAG 与工具结合

课堂示例把「从指定 URL 拉取文档并转 Markdown」封装为工具，再切分、建向量库、提供检索工具给 Agent 按需调用。关键安全点：

- 校验 URL 域名白名单，防 SSRF 与任意地址访问；
- 设置网络超时与最大文档大小；
- 工具描述与参数校验同样重要。

另一种方式是把完整 RAG 管道封装成一个工具交给 Agent；复杂检索仍可交给专门的 RAG 框架。**按需检索优于一次性全量检索**：模型先判断需要什么，再调用检索工具，可显著减少上下文噪声与耗时。

### 十一、多 Agent 模式

- **工具调用型**：把其他 Agent 当作工具调用；
- **Handoffs**：主 Agent 把任务转交给子 Agent；
- **Supervisor（主管）**：主 Agent 理解请求、分派给专家 Agent，再汇总结果——较常用的多 Agent 结构。

工程建议：不要一开始就做复杂多 Agent。先单 Agent + 工具 + 清晰流程，确有分工需要再扩展。

### 十二、工程实践清单

1. 先判断需求是否适合 AI、用 RAG 还是 Agent、是否需要工具/工作流，再写代码。
2. 先做最小可用版本，准备测试集验证幻觉、工具调用准确率、延迟与成本，再迭代。
3. 关注可观测性：消息记录、工具入参/返回值、LangSmith 调用链；排错顺序是「选对工具 → 参数正确 → 工具返回正确 → 最终回答遵循上下文」。
4. 生产系统把模型、工具、数据访问、审批、重试与回退当作一个整体设计。
5. 遇到导入/调用错误先检查可选集成包与核心包的版本兼容性；旧版 0.x 代码不能直接照搬。

### 十三、相关笔记

- LangChain：LangChain 体系与基础组件
- LangGraph：状态图、持久化、中断、子图与多智能体
- Agent-Skills：用 Skill 沉淀程序性知识
- 可观测性与评估-LangSmith与Langfuse：追踪与评估
