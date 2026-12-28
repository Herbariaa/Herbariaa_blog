---
title: "OpenAI API 开发笔记：参数、流式、多模态与工具调用"
published: 2026-12-28
description: "OpenAI 兼容 API 的工程实践：核心参数、消息与会话管理、SSE 流式输出、多模态输入、Function Calling、Streamlit 原型与客户端封装要点。"
tags:
  - "OpenAI"
  - "API"
  - "流式输出"
  - "Function Calling"
category: "LLM 应用与 Agent"
---

### 一、从 API 到应用

OpenAI 兼容 API 是目前最通用的模型调用协议（OpenAI、DeepSeek、通义/百炼、硅基流动、本地 vLLM/Ollama 等均支持）。核心接口：

- `POST /v1/chat/completions`：对话补全（`messages`、`model`、`temperature`、`max_tokens`、`stream`、`tools` 等）；
- `POST /v1/embeddings`：文本向量化；
- `GET /v1/models`：模型列表。

```python
from openai import OpenAI
client = OpenAI(api_key="...", base_url="...")
resp = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{"role": "system", "content": "你是...用户是..."},
              {"role": "user", "content": "..."}],
    temperature=0.7, max_tokens=1024, stream=False,
)
print(resp.choices[0].message.content)
```

### 二、关键参数详解

| 参数 | 作用 | 建议 |
|---|---|---|
| `model` | 模型名称 | 按任务分级选型；记录版本 |
| `messages` | 消息列表（system / user / assistant / tool） | 指令放 system，数据放 user；多轮保留必要历史 |
| `temperature` | 采样随机性（0–2） | 确定性任务 0–0.3；创意任务 0.7–1.0 |
| `top_p` | 核采样 | 一般只调 temperature 或 top_p 之一 |
| `max_tokens` | 最大输出长度 | 控制成本与延迟，留足答案长度 |
| `stream` | 流式输出 | 聊天界面开启，逐 chunk 拼接 |
| `tools` / `tool_choice` | 工具定义与选择策略 | Function Calling / Agent |
| `response_format` | JSON 模式 / JSON Schema | 结构化输出，配合校验 |
| `stop` | 停止词 | 控制生成边界 |
| `presence_penalty` / `frequency_penalty` | 重复惩罚 | 长文本生成时适度使用 |
| `seed` | 随机种子 | 尽量复现（并非所有供应商支持） |
| `n` | 生成候选数 | 自洽性投票或多方案比较 |

### 三、消息与会话管理

- **System**：角色、规则、安全约束；**User**：用户输入；**Assistant**：模型回复（含 tool_calls）；**Tool**：工具结果（`tool_call_id` 关联）。
- **多轮会话**：服务端无状态，需要客户端/应用保存历史并在每次请求时带上。策略：全量（短对话）、滑动窗口（最近 N 轮）、摘要（长对话）、摘要 + 最近 N 轮（推荐）。
- **会话存储**：数据库 / Redis 按 `session_id` 存取消息列表；注意并发隔离与用户权限。
- **Token 预算**：历史 + 系统提示 + 检索上下文 + 输出 ≤ 模型上下文上限；对历史做裁剪、对资料做压缩。

### 四、流式输出（Streaming）

```python
stream = client.chat.completions.create(model="...", messages=[...], stream=True)
for chunk in stream:
    delta = chunk.choices[0].delta.content or ""
    print(delta, end="", flush=True)
```

- SSE（Server-Sent Events）是常见的服务端推送方式：`Content-Type: text/event-stream`，每条 `data: ...\n\n`；FastAPI 用 `StreamingResponse` 实现（见 SGG11、SGG10）。
- 流式输出需处理：首 token 延迟（TTFT）、增量拼接、结束信号、错误与超时、客户端断线重连。
- 前端逐步渲染，并可用 `flush` / 缓冲策略控制刷新频率。

### 五、多模态与 Function Calling

- **多模态**：消息 content 支持内容块数组（文本 + 图片 URL / base64），实现图片理解、截图问答、图表解析；需要模型支持视觉。
- **Function Calling / Tools**：把工具以 JSON Schema 形式传给模型，模型返回 `tool_calls`，应用执行后把结果作为 `tool` 消息回传，再次请求模型得到最终回答。要点：工具描述清晰、参数 Schema 严格、执行结果简洁、限制最大循环次数。

### 六、Streamlit 快速搭建界面

- `st.chat_message`、`st.chat_input`、`st.session_state` 可快速实现多轮聊天界面；
- 流式输出用 `st.write_stream` 或生成器 yield；
- 文件上传（`st.file_uploader`）配合 RAG 做知识库问答 Demo；
- 注意 Streamlit 每次交互会重跑脚本，会话状态与缓存需显式管理（`st.session_state`、`st.cache_resource`）。

### 七、工程实践

- API Key 通过环境变量注入，禁止硬编码；按环境区分 Key 与配额。
- 统一封装客户端：超时、重试（指数退避）、限流、降级备用模型、日志与用量统计。
- 结构化输出配合 Pydantic 校验，失败重试并带上错误信息。
- 记录请求 ID 与调用链，便于排查与评估。
- 关注模型返回的 `usage`（prompt / completion tokens）做成本核算。

### 八、相关笔记

- ChatModel与Memory：LangChain 消息与记忆
- LangChain：LCEL 与模型调用
- 模型服务平台：模型选型与网关
