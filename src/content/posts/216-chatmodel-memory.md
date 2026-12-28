---
title: "ChatModel 与 Memory 笔记：消息、提示词模板与记忆机制"
published: 2026-12-28
description: "LangChain 的 ChatModel 接口、消息类型、提示词模板与记忆机制演进：从手动拼接与 ConversationMemory 到 checkpointer、trim_messages 与 Store 长期记忆。"
tags:
  - "LangChain"
  - "ChatModel"
  - "Memory"
category: "LLM 应用与 Agent"
---

### 一、ChatModel 接口与消息

LangChain 把模型交互抽象为消息驱动的 `ChatModel`。四种核心消息：

| 消息 | 角色 | 说明 |
|---|---|---|
| `SystemMessage` | system | 角色设定、规则、输出约束 |
| `HumanMessage` | user | 用户输入（文本或多模态内容） |
| `AIMessage` | assistant | 模型回复，可携带 `tool_calls` 与 `usage_metadata` |
| `ToolMessage` | tool | 工具执行结果，通过 `tool_call_id` 与调用关联 |

模型接入方式：

```python
from langchain.chat_models import init_chat_model
llm = init_chat_model("openai:gpt-4o-mini", temperature=0)       # 或 "anthropic:..." / "deepseek:..."
# 或直接使用具体类
from langchain_openai import ChatOpenAI
llm = ChatOpenAI(model="qwen-plus", base_url="...", api_key="...", temperature=0)
```

**常用参数**：`model`、`temperature`（0 适合确定性任务）、`max_tokens`、`timeout`、`max_retries`、`top_p`、`streaming`、`stop`、`model_kwargs`（透传供应商参数）。支持 `bind_tools([...])` 绑定工具、`with_structured_output(Schema)` 强制结构化输出、`with_retry(...)`、`with_fallbacks([...])`。

**调用方式**：`invoke`（单次）、`stream`（流式）、`batch`（批量并行）、`ainvoke / astream / abatch`（异步）。返回的 `AIMessage` 包含 `.content`、`.tool_calls`、`.response_metadata`、`.usage_metadata`。

**多模态**：消息 content 可以是内容块列表（文本块 + 图片 URL / base64），让模型理解图片；需要模型本身支持视觉输入。

### 二、提示词模板

- `PromptTemplate`（字符串模板，适合单轮）与 `ChatPromptTemplate`（消息列表模板，推荐）。常用 `from_messages([("system", "..."), ("human", "{query}")])` 或 `MessagesPlaceholder("history")` 插入历史消息。
- 模板变量用 `{var}` 占位，`partial` 预填固定变量；`FewShotChatMessagePromptTemplate` 用于少样本示例。
- 提示词外置到文件（`prompt/*.txt` / `*.md`），通过加载函数读取，便于非开发人员迭代。

### 三、Memory：从手动拼接到持久化

**早期方式（0.x）**：`ConversationBufferMemory`、`ConversationBufferWindowMemory`、`ConversationSummaryMemory`、`ConversationSummaryBufferMemory`，配合 `ConversationChain`、`RunnableWithMessageHistory` 使用。核心思想是维护消息列表，并在每轮调用前按策略（全量 / 最近 K 轮 / 摘要 / 摘要 + 最近 K 轮）注入上下文。

**现代方式（v1 / LangGraph）**：

- **短期记忆**：`checkpointer` + `thread_id`，同一会话线程自动累积 `messages`，无需手工拼接；
- **消息裁剪**：`trim_messages` 保留最近 N 条或 N 个 token；
- **消息删除 / 总结**：超过阈值时调用 LLM 生成摘要，用摘要替换旧消息；
- **长期记忆**：`Store` 按 `namespace + key` 保存用户画像、偏好与事实，跨会话读取；
- **自定义记忆**：把用户偏好、历史工单等写入数据库，在构造提示词时按需注入（RAG 思路）。

**工程要点**：

1. `thread_id` 按用户/会话生成，不能写死，避免并发串话。
2. 历史消息不能无限增长：设置窗口 / token 上限，超限时摘要。
3. 多智能体共享历史时，注意各 Agent 的上下文边界，避免 Prompt 污染。
4. 记忆内容涉及隐私时要做脱敏与访问控制。
5. 业务槽位（如订单号、用户身份）用结构化状态保存，不要只放在自然语言历史里让模型自己「记」。

### 四、流式与回调

`stream` 返回 `AIMessageChunk`，可 `+` 拼接成完整消息；`astream_events` 提供细粒度事件（模型开始、token、工具开始/结束）。回调（Callbacks）可用于日志、监控、UI 推送；生产环境通常接入 LangSmith / Langfuse 做追踪。

### 五、相关笔记

- LangChain、LangChain-v1新特性与高级组件
- LangGraph：checkpointer、Store 与消息管理
- SGG09-点餐智能体：工具内预留上下文注入位置
