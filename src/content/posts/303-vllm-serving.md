---
title: "vLLM 推理服务笔记：PagedAttention、连续批处理与压测"
published: 2026-11-08
description: "vLLM 部署与服务化笔记：PagedAttention、连续批处理、prefix caching、张量并行、OpenAI 兼容 API、Prometheus 指标与压测方法。"
tags:
  - "vLLM"
  - "PagedAttention"
  - "连续批处理"
  - "推理服务"
  - "压测"
category: "推理加速与部署"
---

vLLM 是常用的大模型推理服务框架，核心特点是高吞吐的连续批处理和基于 PagedAttention 的 KV cache 管理。部署时除了启动服务，还要关注显存配置、并发能力、延迟指标和监控。

## 关键机制

- **PagedAttention**：把 KV cache 按块管理，类似操作系统的分页，减少显存碎片和预留浪费；并发请求越多，收益越明显。
- **Continuous Batching**：请求在 token 级别动态进出批次，不再等待一个 batch 全部完成，提升 GPU 利用率。
- **Prefix Caching**：相同系统提示词或长前缀可以复用 KV cache，适合固定 system prompt 的多轮对话；需要显式开启。
- **Tensor Parallel**：多卡张量并行，通过 `--tensor-parallel-size` 指定；单卡放不下模型或需要更低延迟时使用。
- **OpenAI 兼容服务**：`vllm serve <model>` 提供 `/v1/chat/completions`、`/v1/completions`、`/v1/models` 等接口，便于直接对接现有客户端。

## 启动参数

```bash
vllm serve Qwen/Qwen2.5-7B-Instruct \
  --host 0.0.0.0 --port 8000 \
  --tensor-parallel-size 1 \
  --gpu-memory-utilization 0.85 \
  --max-model-len 8192 \
  --max-num-seqs 64 \
  --enable-prefix-caching
```

- `gpu-memory-utilization` 控制可用于 KV cache 的显存比例；过高容易 OOM，过低并发受限。
- `max-model-len` 要与业务最大上下文匹配，设置过大会浪费 KV cache 容量。
- `max-num-seqs` 限制同时调度的序列数，影响吞吐与单请求延迟。
- 量化模型（AWQ / GPTQ / FP8）可以降低显存占用，但要验证精度与输出稳定性。

## 服务化与监控

- vLLM 暴露 Prometheus 指标（如请求数、运行/等待队列、KV cache 使用率、token 吞吐），可接入 Prometheus + Grafana。
- 容器化部署时配置健康检查（`/health`）、就绪探针和资源限制；在网关层做鉴权、限流和超时。
- 流式输出需要处理客户端断开、取消请求和后端超时，避免生成任务一直占用资源。
- 模型加载和 CUDA graph 捕获可能需要几十秒，滚动发布时要设置足够的启动宽限期。

## 压测指标

压测工具可用 Locust、k6 或自己写异步客户端，重点看：

| 指标 | 说明 |
| --- | --- |
| TTFT | 首 token 延迟，受 prefill、排队和批处理影响 |
| TPOT / ITL | 每个输出 token 的间隔，反映 decode 速度 |
| 吞吐 | 每秒输出 token 数和每秒完成请求数 |
| P95 / P99 延迟 | 长尾请求，尤其是长上下文和高并发时 |
| 错误率与超时 | 队列满、OOM、客户端超时 |
| GPU 利用率 / 显存 | 判断瓶颈在计算、显存还是调度 |

测试时要固定输入长度、输出长度和到达模式（固定并发 vs 固定 QPS），分别测试短对话、长上下文和流式请求；否则不同报告的延迟无法比较。

## 常见坑

1. 并发一高就 OOM：`gpu-memory-utilization`、`max-model-len`、`max-num-seqs` 没有按显存核算。
2. 只看平均延迟，忽略 P99 和排队时间。
3. 压测时输出长度不固定，吞吐数字不可比；应限制 max_tokens 并记录实际 token 数。
4. 网关超时比模型生成长度短，长回答被提前断开。
5. 忽略模型许可证和下载源，生产环境要做模型版本固定与离线缓存。
