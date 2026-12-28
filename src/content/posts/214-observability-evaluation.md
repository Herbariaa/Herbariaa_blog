---
title: "LangSmith 与 Langfuse 笔记：追踪、评估与提示词优化"
published: 2026-12-28
description: "LLM 应用可观测性实践：@traceable 与调用链追踪、数据集与评估器、LLM-as-Judge、提示词版本管理与优化闭环，以及 LangSmith / Langfuse 的选型。"
tags:
  - "LangSmith"
  - "Langfuse"
  - "可观测性"
  - "评估"
category: "LLM 应用与 Agent"
---

### 一、为什么需要可观测性

LLM 应用是概率性系统：同样的输入可能得到不同输出，出错时很难判断是提示词、检索、工具调用、模型还是网络的问题。没有追踪与评估，优化只能靠感觉。**追踪（Tracing）+ 数据集（Dataset）+ 评估器（Evaluator）+ 提示词版本管理**，是把 AI 应用从「能跑」推进到「可持续优化」的基础设施。

- **LangSmith**：LangChain 官方平台，提供追踪、评估、数据集管理、提示词管理、监控与部署；商业功能更强。
- **Langfuse**：开源可自托管，追踪与评估的使用方式与 LangSmith 类似，是常见的平替；对数据隐私敏感或希望本地部署时优先考虑。

两者都支持通过环境变量一键接入：设置 `LANGSMITH_TRACING=true`、`LANGSMITH_API_KEY`、`LANGSMITH_PROJECT`（Langfuse 对应 `LANGFUSE_PUBLIC_KEY / SECRET_KEY / HOST`），LangChain / LangGraph 的调用会自动上报。

### 二、追踪（Tracing）：看清每一步

**1. 基础追踪**

- 接入后，一次 `invoke` / `stream` 的完整调用链会以树形结构呈现：LLM 调用、检索器（Retriever）、工具、提示词模板、解析器，每一层的输入、输出、耗时、token 消耗都可查看。
- 常见 Run 类型：`llm`、`chat_model`、`chain`、`retriever`、`tool`、`prompt`、`parser` 等；不同类型的展示重点不同。
- 追踪页面可查看每一步实际发送给模型的完整消息（System / Human / AI），这是排查「模型为什么这样回答」的最直接依据。

**2. 用 `@traceable` 装饰自定义函数**

```python
from langsmith import traceable

@traceable(name="retrieve_docs", metadata={"version": "v2"})
def retrieve(query: str):
    ...
```

任何函数都可以用 `@traceable` 纳入追踪树。还可以通过 `metadata` 附加任意键值对（应用版本、环境、用户类型、实验分组），便于筛选与对比；运行过程中也可动态添加 `runtime metadata`。不传参数时自动记录函数入参、返回值与耗时。

**3. 流式输出与追踪**

流式场景需要把增量 chunk 合并成完整结果再上报：对 `stream` / `astream` 的结果做聚合（如把 chunk 拼接成完整文本，自定义 `reduce_fn` 解析最终输出），否则追踪里只能看到零散增量。注意不同模型提供商返回格式不同，有的需要额外适配才能在监控中正确展示。

**4. 追踪能回答的问题**

- 本次请求的总耗时由哪些环节构成（检索 0.3s vs 生成 2.5s）？瓶颈在哪？
- 检索器实际召回了哪些文档、哪些进入了上下文？
- 模型是否调用了正确的工具？入参与返回是什么？
- 哪个提示词版本、哪个模型、哪组参数产生了更优结果？
- 失败请求的完整上下文是什么，能否复现？

### 三、数据集与评估（Evaluation）

**1. 数据集**

- 在 LangSmith 中创建 Dataset，每条数据（Example）包含 `inputs` 与可选的 `reference_outputs`（标准答案 / 参考输出）；可设置 Input Schema / Output Schema 约束字段类型。
- 可先录入 10 条左右覆盖典型场景的样本，随项目迭代持续补充难例与失败案例。
- 数据集支持版本、标签、筛选：可对特定子集、特定标签或特定版本做回归测试。

**2. 评估器（Evaluator）**

评估器接收 `inputs`、`reference_outputs`、`outputs` 等参数，返回 `{key, score, comment}`。常见类型：

| 类型 | 说明 | 适用 |
|---|---|---|
| 精确匹配 / 包含关键词 | 确定性强，但过于严格 | 分类、抽取、固定格式答案 |
| 语义相似度 | 用 embedding 或 LLM 判断答案与参考答案的语义接近程度（如 1–10 分） | 开放问答、RAG 答案 |
| LLM-as-Judge | 用强模型按评分标准打分（正确性、相关性、完整性、幻觉） | 主观质量、长回答 |
| 代码 / 规则校验 | 执行 SQL、校验 JSON Schema、单测 | 结构化输出、Text-to-SQL、代码生成 |
| 自定义指标 | 工具调用准确率、检索命中率、端到端成功率、延迟、成本 | Agent 与 RAG 系统 |

课堂示例用「语义相似度」给 RAG 答案打分，并定义评分标准（1 = 完全不相关，10 = 基本完全一致）。

**3. 运行评估实验**

- 在 LangSmith 中创建实验：选择数据集、目标函数（要评估的应用或链）与评估器，平台自动对每条样本运行并汇总分数。
- 可在 SDK 中编程运行：`evaluate(target_fn, data=dataset_name, evaluators=[...], experiment_prefix="...")`，便于接入 CI 做回归。
- 对比不同模型（如 qwen3-max / plus / 其他）、不同提示词版本、不同参数在**同一数据集**上的得分、延迟（P50 / P99）与成本。
- 支持对子集评估、重复多次运行（repeating）以观察稳定性、按实验 ID 对比结果。
- 评估的意义在于形成闭环：发现问题 → 改提示词 / 检索 / 模型 → 重跑评估 → 对比是否提升且无回归。

### 四、提示词管理与优化

- 在 LangSmith 的 Prompt 页面创建、版本化、测试提示词，记录每次修改与对应评估结果。
- 提示词可带版本号与提交说明，应用通过名称 + 版本拉取，实现「提示词即配置」：不发版代码也能调整话术，且可随时回滚。
- 优化方法：基于追踪找出失败样本 → 归因（是提示不清、缺示例、工具描述模糊，还是检索没召回）→ 修改提示词 → 在数据集上重跑评估 → 对比结果。避免凭感觉一次性大改，提倡小步、可量化。
- 提示词版本与评估实验应结合：同一提示词版本在不同模型/参数下的得分应记录在案。

### 五、落地建议

1. 开发阶段就用 `LANGSMITH_TRACING=true` 或 Langfuse 接入，别等上线后再补。
2. 从 10–20 条真实问题建立第一个数据集，覆盖核心场景与边界情况。
3. 至少配置一个确定性的规则评估器 + 一个 LLM-as-Judge 评估器，互相校验。
4. 每次提示词、检索策略或模型变更都跑一次评估，记录得分、延迟与成本的变化。
5. 生产环境关注 P50 / P99 延迟、错误率、token 成本；对失败请求打标签并回流到数据集。
6. 数据合规：LangSmith 是云服务，敏感数据场景选择自托管 Langfuse 或脱敏后上报。

### 六、相关笔记

- LangGraph：图执行、流式、中断
- LangGraph-v1企业级应用：企业级工作流与可观测性
- LangChain-v1新特性与高级组件：Agent 调试与调用链
- SGG11-掌柜问数：`stream_mode="custom"` 阶段进度推送的工程实现
