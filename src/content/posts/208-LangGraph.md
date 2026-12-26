---
title: "LangGraph 笔记：状态图、检查点与人工介入"
published: 2026-07-10
description: "用状态图组织 Agent 工作流：节点与边、条件路由、检查点与恢复、重试、人工介入和流式输出。"
tags:
  - "LangGraph"
  - "Agent"
  - "状态机"
  - "人工介入"
category: "LLM 应用与 Agent"
---

LangGraph 把 Agent 的执行过程建模为状态图：节点是处理函数，边决定下一步去哪。相比线性的链式调用，它更适合带循环、分支、重试和人工介入的工作流。

## 核心概念

- **State**：在节点之间传递的共享状态，通常是一个 TypedDict 或 Pydantic 模型。每个字段可以配置 reducer（例如消息列表用追加合并，普通字段直接覆盖）。
- **Node**：接收 state，返回需要更新的字段；节点本身是普通函数或可调用对象。
- **Edge**：普通边表示固定顺序，条件边通过路由函数根据 state 返回下一个节点名称。
- **START / END**：图的入口和出口。
- **Checkpointer**：按 `thread_id` 保存每一步状态，用于多轮会话、断点恢复和人工审批后继续执行。

```python
from typing import TypedDict
from langgraph.graph import StateGraph, START, END

class State(TypedDict):
    question: str
    documents: list[str]
    answer: str

def retrieve(state: State):
    return {"documents": search(state["question"])}

def generate(state: State):
    return {"answer": llm_answer(state["question"], state["documents"])}

builder = StateGraph(State)
builder.add_node("retrieve", retrieve)
builder.add_node("generate", generate)
builder.add_edge(START, "retrieve")
builder.add_edge("retrieve", "generate")
builder.add_edge("generate", END)
graph = builder.compile()
result = graph.invoke({"question": "最大回撤怎么计算？"})
```

## 条件路由与循环

条件边适合「检索是否足够 → 不够就改写查询再检索」这类流程：

```python
def route(state: State) -> str:
    return "rewrite" if need_more(state) else "generate"

builder.add_conditional_edges("retrieve", route, {"rewrite": "rewrite", "generate": "generate"})
builder.add_edge("rewrite", "retrieve")
```

循环一定要有终止条件，并设置 `recursion_limit` 防止无限循环；每轮循环应该缩小问题或增加约束，否则状态会不断膨胀。

## 检查点与人工介入

- 开发阶段用 `MemorySaver`，生产可以用 SQLite / Postgres 等持久化 checkpointer；调用时通过 `config={"configurable": {"thread_id": "..."}}` 关联会话。
- 人工审批场景：在敏感节点前使用 `interrupt()` 暂停，把待审批信息返回给前端；审批通过后使用 `Command(resume=...)` 恢复执行。这比在提示词里要求模型「不要调用危险工具」可靠得多。
- 工具调用失败可以在节点上配置重试策略（重试次数、退避间隔）；只对幂等的只读工具自动重试，写操作应交给审批或人工处理。

## 流式输出

`graph.stream(..., stream_mode="updates")` 可以按节点返回增量更新，适合前端展示执行进度；`stream_mode="messages"` 可以在 LLM 节点流式输出 token。多智能体场景可以订阅各子图的输出。

## 常见问题

1. **状态覆盖**：节点返回的字典只包含要更新的字段；列表类字段要配置 reducer，否则后一次会覆盖前一次。
2. **可变对象**：不要在节点里直接修改 state 中的列表或字典，返回新值，避免 checkpoint 序列化和回放出现偏差。
3. **路由遗漏**：条件边的映射要覆盖所有返回值，否则运行时报错；路由函数尽量返回明确的字符串。
4. **中断恢复**：使用 checkpointer 时，恢复执行要使用相同的 `thread_id` 和线程配置。
5. **复杂度控制**：图不是越复杂越好。简单流程用顺序边即可，只有确实需要分支、循环、人工介入时才引入条件边和子图。

## 和自研 Agent 运行时的关系

LangGraph 负责编排（谁在什么时候执行），运行时护栏负责边界（能不能调用、要不要审批、失败怎么办、是否超预算）。两者可以组合：把工具执行包装成带策略检查的节点，在节点内部接入超时、重试、脱敏日志；人工审批用 `interrupt` 暂停，审批结果写回状态。这样既保留图的可视化与恢复能力，也能对副作用做统一控制。
