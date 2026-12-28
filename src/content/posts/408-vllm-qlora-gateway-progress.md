---
title: 补齐 vLLM / QLoRA / Spring Boot 网关：三个仓库的当前进度与边界
published: 2026-12-27
updated: 2026-12-28
description: 把简历里的 vLLM、LoRA/QLoRA、Spring Boot + MySQL/Redis 变成可运行代码：vLLM serving 已在 RTX 3070 实测，QLoRA 训练与网关代理仍待完成。
tags:
  - 项目复盘
  - vLLM
  - QLoRA
  - Spring Boot
category: 项目复盘
---

这一轮把之前只停留在简历和笔记里的几项技术做成了仓库：vLLM serving benchmark、finetune-lab（QLoRA）和 militai-gateway（Spring Boot + MySQL/Redis）。这里记录每个项目当前到底做到了哪一步，避免把“代码已写”说成“结果已验证”。

## 1. ai-prod-bench：vLLM serving benchmark（RTX 3070 已实测）

- 新增 `prodbench/serving/benchmark.py`，仅用 Python 标准库调用 OpenAI 兼容的 `/v1/chat/completions` 流式接口；
- 测量 TTFT、TPOT、P50/P95 延迟、输出 tokens/s、requests/s，按 concurrency 1/4/8 分档；
- 4 个本地 mock SSE server 测试通过；仓库测试总数 22 个（v0.3.0 新增 10 个 RAG 统计报告测试）；
- 已发布 v0.2.0，合并 PR #7；
- 协作者 @linox1953 已在 RTX 3070 8GB 上跑完并提交 `results/serving_results.json`（PR #8，Issue #6 已关闭），v0.3.0 的 README 已同步结果。模型 Qwen2.5-0.5B-Instruct，每档 8 个请求、全部成功、0 错误：

| Concurrency | TTFT P50 | TPOT P50 | 输出 tokens/s | requests/s |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 8.53 ms | 3.68 ms | 265.8 | 4.15 |
| 4 | 14.57 ms | 3.81 ms | 999.6 | 15.62 |
| 8 | 25.60 ms | 3.89 ms | 1882.3 | 29.41 |

这是单卡 0.5B 模型、64 个最大输出 token 的合成负载，不是生产 serving 结论；TTFT 随并发上升、吞吐随并发提升的取舍与常规预期一致。

## 2. finetune-lab：小模型 QLoRA（代码与测试已就绪，训练待跑）

- 新仓库：https://github.com/Herbariaa/finetune-lab ，v0.1.0；
- QLoRA 配置：Qwen2.5-0.5B-Instruct，4-bit NF4，LoRA `r=8, alpha=16`，7 个投影层；
- 16 条合成指令数据，加载/格式化/确定性切分；训练脚本只对 answer 计算 loss；
- 评测：Exact Match / Token F1 打分（CPU 可跑）与加载适配器生成（GPU）；
- CLI：`finetune-lab info / plan / score`；5 个单元测试通过，CI success；
- **还没有 GPU 训练结果**：RTX 3070 操作说明见 `docs/RTX3070_QLORA_RUNBOOK.md`，Issue #1 由 @linox1953 运行。

## 3. docrag：FAISS 后端（已实测）

- 新增可选 `FAISSVectorIndex`（`IndexFlatIP` / `IndexIVFFlat`），`--index-backend {numpy,faiss}`；
- 12 条改写集 / 40 chunks 上，FAISS 与 numpy 的检索指标完全一致（hybrid R@1 0.5833、MRR 0.7500）；
- 向量单路平均延迟从 0.039 ms 变为 0.132 ms：这个规模太小，FAISS 调用开销占主导，如实记录；它的价值在更大语料的 ANN 索引；
- v0.3.0，22 个测试通过；Milvus 适配与 JSON 持久化仍开放。

## 4. militai-gateway：Spring Boot + MySQL + Redis（基础版已实现）

- 新仓库：https://github.com/Herbariaa/militai-gateway ，v0.1.0；
- Spring Boot 3.3 / Java 17：`/api/health`、`/api/tools`、`/api/calls`、`/api/calls/stats`；
- MySQL 保存调用记录，Redis / 内存固定窗口限流（默认 60 次 / 60 秒）；
- Dockerfile 多阶段构建 + docker-compose（MySQL 8 + Redis 7 + gateway）；
- 4 个 MockMvc 集成测试（H2 + 内存限流）通过，CI success；
- **尚未实现工具代理转发与鉴权**：当前只是注册表、调用记录与限流，Issue #1/#2 跟踪；MilitAI 前端暂时仍直接调用 Any2MD 服务 / 浏览器内计算。

## 边界说明

- vLLM serving 已有 RTX 3070 的真实结果（见上）；QLoRA 的脚本与测试已就绪，但真实训练结果仍需要 RTX 3070 跑完后提交，在结果文件出现之前不会写任何实测数字。
- Spring Boot 网关已经实现注册、调用记录与限流，但“代理实际工具请求”“用户鉴权”“Prometheus / Grafana”仍是后续任务；Milvus / Elasticsearch 也还没有独立可运行 demo。
- 公开仓库里的数字都附命令或原始 JSON；生产参考值来自公司项目，与合成 benchmark 分开记录。
