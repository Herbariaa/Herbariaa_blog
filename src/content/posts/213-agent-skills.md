---
title: "Agent Skills 笔记：用 SKILL.md 给智能体装上 SOP"
published: 2026-12-28
description: "Agent Skill 的结构、渐进式披露与上下文按需加载机制，Skill 与 MCP 的协作流程、在 Claude Code 与 LangChain 中的用法及安全边界。"
tags:
  - "Agent"
  - "Skills"
  - "MCP"
  - "上下文工程"
category: "LLM 应用与 Agent"
---

### 一、Agent Skill 是什么

Skill 是给智能体使用的**领域知识 + 程序性知识（SOP）的打包格式**。形式上是一个文件夹，核心文件是 `SKILL.md`：

- YAML front matter：`name`、`description` 等元数据；
- 正文：告诉 Agent **如何完成某类任务**的详细指令；
- 可选：脚本、参考资料、模板、数据文件等。

一句话类比：**MCP 给 Agent 提供「手」（工具）；Skill 给 Agent 提供「操作手册 / SOP」**，让 Agent 按可靠流程做事，而不是随意发挥。

### 二、解决的核心问题：上下文按需加载

传统做法把大量工具说明、文档、规则一次性塞进 system prompt，造成上下文膨胀、成本高、指令遵循差。Skill 采用**渐进式披露（Progressive Disclosure）**：

1. **启动时只加载元数据**：`name` + `description`，让模型知道「有哪些技能、何时该用」；
2. **命中相关技能后加载完整 `SKILL.md`**：读取该技能的详细步骤与领域规则；
3. **执行时按需读取脚本/资料或调用工具**：例如让本地 Python 脚本处理 1GB 数据文件，只把结果摘要放回上下文，而不是把整个文件塞给模型。

好处：上下文更省、知识容量不受窗口限制；领域规则集中在 Skill 中便于维护与复用；把「专业知识」从庞大的 system prompt 中解耦出来。

### 三、标准 Skill 的结构

```text
my-skill/
├── SKILL.md          # 必须：name、description、instructions
├── scripts/          # 可选：可执行脚本
├── references/       # 可选：参考资料
└── assets/           # 可选：模板、数据等
```

- `name` 常见规范：1–64 个字符，小写字母、数字、连字符，不能以连字符开头或结尾，不能有连续连字符。
- `description` 要同时说明**做什么 + 什么时候用**，因为模型主要靠它判断是否加载该 Skill。

### 四、与 MCP 的协作流程

课堂示例：分析「公司内部谁的话语权最高」。

1. **Skill 层**识别这是数据分析任务，加载对应 Skill；
2. Skill 中的指令把任务拆成子步骤：查管理层级、比较薪资、看任职时长、看跨部门影响力等；
3. **MCP 层**执行具体的 SQL 查询或工具调用，返回原始结果；
4. Skill 提供领域解释规则，Agent 综合结果并生成结构化答案。

课堂还演示了 PDF Skill：让 Agent 按 Skill 的流程解析 PDF 表格，再生成 Excel；具体文件处理交给脚本/工具，模型负责决策与解释。

### 五、在 Claude Code 与 LangChain 中怎么用

- **Claude Code**：可通过插件市场安装官方/第三方 Skills，也可在项目或用户目录放置自定义 Skill。用户用自然语言提出任务后，Agent 先看 Skill 列表，再按需加载完整 Skill 并执行。
- **LangChain 自建 Agent**：编写工具或中间件，读取 `SKILL.md` 元数据，把可用 Skill 列表注入 system prompt / 上下文；第一次 LLM 调用先做「思考 / 路由」，判断需要哪个 Skill；命中后加载完整内容，再调用模型与工具执行。示例中把 SQL 查询 Skill 放在中间件里，模型生成 SQL，由数据库工具执行并解释结果。系统 prompt 可以更简洁，但基础依赖、运行环境和脚本仍要自己解决。

### 六、适用场景与边界

- 适合需要固定流程与专业规则的任务：PDF 解析、数据分析、文档生成、客服 SOP、代码审查清单。
- Skill 更偏向**单 Agent / ReAct Agent 的程序性知识增强**，不等于工作流引擎；生产环境仍可把 Skill 与 Agent Workflow 结合。
- 它解决「如何做事」的知识复用，但不自动解决依赖安装、权限、数据隔离与所有工具调用问题。

### 七、风险与注意事项

- **代码注入**：Skill 可包含可执行脚本；不要盲目加载、运行不可信来源的 Skill。
- **第三方可信度**：Skill 可能包含提示词注入、恶意脚本或错误指令；优先使用自己开发或经过审计的 Skill。
- 把 Skill 纳入版本管理，像代码一样评审、测试与回滚。

### 八、相关笔记

- Tools与Agent：工具设计与 Agent 基础
- LangChain-v1新特性与高级组件：middleware 与 MCP
- ReAct与Agent开发范式：Agent 三种范式
