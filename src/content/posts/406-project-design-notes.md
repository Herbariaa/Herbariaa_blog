---
title: 四个开源项目的设计取舍、指标口径与边界
published: 2026-12-27
updated: 2026-12-28
description: 整理 docrag、invest-opt-engine、agent-guard 和 ai-prod-bench 的设计理由、指标来源与已知限制。
tags:
  - 项目复盘
  - 设计取舍
  - 指标口径
  - 工程实践
category: 项目复盘
---

这几个项目最初的公开版本于 2026-12-26 发布，之后按 Issue / PR 的方式继续迭代。这篇说明整理每个项目的设计理由、指标来源与已知限制；具体运行方式见各仓库 README。

## 快速对照

| 项目 | 解决的问题 | 核心取舍 | 关键指标（公开可复现） | 主要限制 |
| --- | --- | --- | --- | --- |
| docrag | 中文文档 RAG 检索与引用 | 结构感知分块 + BM25/向量 RRF + 可替换重排；默认离线 | 改写集 BGE 混合 R@1 0.5833→0.9167、MRR 0.7500→0.9444（对比哈希混合） | 评测集仅 12 / 26 条；答案级评测未完成 |
| invest-opt-engine | 带箱约束的均值-方差优化 | 精确投影 + FISTA；Python/C++ 同构实现，用 KKT 残差与随机问题对拍 | 示例 6 次迭代收敛；60 组随机问题权重最大差 2.22e-16、KKT < 1e-9；示例中位耗时 1.310→0.204 ms | 只支持预算+箱约束；回测是简化模型 |
| agent-guard | 工具调用型 Agent 的运行时边界 | 策略、审批、预算、重试、审计放在模型之外；写操作默认不重试 | 拒绝/通过审批两条路径：steps=7，tool_calls=7/8，outbox=0/1；外部登记接口 3 次尝试 | 无强制超时；幂等键、异步运行时未实现 |
| ai-prod-bench | 把生产指标拆成可复现的合成 benchmark | 生产结果与合成结果严格分开；GPU 结果由真实运行补齐 | RAG：200 查询/400 chunk，Recall@5 0.850→0.955，+0.070（95% CI 0.035–0.110），p=0.00052；CUDA（RTX 3070）：CPU 412.17 ms → CUDA 5.905 ms（69.80×），max_abs_diff 4.17e-6；TensorRT（RTX 3070）：FP32/FP16 p50≈0.0225 ms，AUC 0.890829，latency_speedup 1.0014× | 3070 合成结果与 4090 生产参考不同口径；合成数据不能复现生产绝对值 |

## docrag

**为什么这样设计**

- 分块跟着 Markdown 标题层级走并保留 `heading_path`，引用可以落到章节；超长章节再按句子滑窗。
- 稀疏（BM25）与稠密（向量）通过 RRF 合并，只用排名，不需要为两个分数找归一化常数。
- 重排器是可替换接口：默认词面重排零下载、可解释；`v0.2.0` 加入可选的 BGE embedding 与 cross-encoder，不安装可选依赖时离线路径不变。
- 没有 LLM 或 LLM 调用失败时退回抽取式回答，仍带 `[n]` 引用。

**指标怎么来**

- 两套查询：26 条接近文档用语的标准集，12 条口语化改写集；qrels 标到「文档 + 章节」，命中对应章节即算相关。
- 离线基线：标准集各配置饱和（R@5 都是 1.0），只适合冒烟；改写集上哈希向量 R@3 只有 0.75，说明词面特征不懂同义改写。
- 语义后端：改写集上 BGE 混合 R@1 从 0.5833 到 0.9167、MRR 从 0.7500 到 0.9444；`bge-reranker-base` 在这 12 条上没有提升（R@3 1.0→0.8333，约 581 ms），因此默认不启用。

**已知限制与后续工作**

- 评测集太小，不能下显著性结论；下一步是更大规模的标注集和答案级评测（引用正确率、拒答率、忠实度）。
- 哈希向量不是语义模型；BGE 的结果也只在当前合成语料上，换真实文档要重跑。
- 目前是内存索引，没有持久化、鉴权、流式输出；OCR/版面解析不在这个仓库。

## invest-opt-engine

**为什么这样设计**

- 问题选成“预算约束 + 箱约束”的最小完整 QP：约束用精确投影处理（二分求平移量），梯度步只面对光滑目标，便于写 KKT 残差证书。
- Python 参考实现与 C++17 实现是同一算法的两次编码，通过 C ABI + ctypes 调用；这样才能用随机问题对拍证明数值一致，而不只是“C++ 更快”。
- 回测按滚动窗口估计 → 优化 → 持有 → 定期再平衡，并按换手计成本；合成数据只为验证流程。

**指标怎么来**

- 示例（8 资产，1000 期合成数据，λ=2，上限 0.35）：6 次迭代收敛，权重 `[0, 0, 0, 0.35, 0, 0.3, 0, 0.35]`，目标值 −0.40988063。
- 双后端：60 组随机问题（2–19 资产）权重最大差 2.22e-16、KKT 残差最大 9.38e-10；示例中位求解耗时 Python 1.310 ms → C++ 0.204 ms（6.41×，仅适用于该小规模问题）。
- 回测年化收益 19.37%、Sharpe 1.0663、最大回撤 16.48% 只是流程跑通的记录，不说明策略有效。

**已知限制与后续工作**

- 没有行业/因子暴露和换手约束；下一步接 OSQP/Clarabel 做对照，或扩展投影算子。
- 协方差收缩是向对角线目标，不是完整 Ledoit-Wolf；回测未建模滑点、冲击成本、整手和税费。
- 不含 CUDA/TensorRT；GPU 推理实验在 ai-prod-bench 里单独做。

## agent-guard

**为什么这样设计**

- 权限和审批放在模型之外：模型只能提议动作，是否执行由 `GuardedAgent` 依次做注册表 → 策略 → 参数校验 → 审批 → 预算 → 重试 → 审计。
- 审批 fail-closed：没有 handler、handler 返回假值或抛异常都按拒绝处理；审批人看到的是脱敏参数，工具实际执行仍用原值。
- 重试只针对可重试的瞬时错误且工具允许重试；写操作默认不重试，避免“已经成功但响应超时”的重复副作用。
- 预算按尝试次数计数，重试不能绕过上限；被拒绝的调用作为 `ok=false` 的 Observation 回传，planner 可以改走降级路径。

**指标怎么来**

- 离线 demo 的固定流程：3 次证据检索 + 1 次指标读取 + 1 次会前两次超时的外部登记查询 + 1 次 `send_memo` 审批。
- 默认拒绝：steps=7、tool_calls=7、outbox=0；审批通过：steps=7、tool_calls=8、outbox=1、message_id=MSG-001；`query_registry` 的 3 次尝试 seq 为 19/21/23。

**已知限制与后续工作**

- `max_seconds` 只在步骤/尝试前检查，不能抢占式中断阻塞工具；需要异步运行时或子进程隔离。
- 没有幂等键存储、分布式预算、持久化审批队列；这些已开 Issue 作为后续任务。
- 不能完全防 prompt injection；工具级数据权限要单独做。

## ai-prod-bench

**为什么这样设计**

- 生产指标来自公司项目，代码、模型和数据不能公开；但测量方法可以公开。仓库用合成负载提供同方法的 benchmark，并把“生产结果”和“合成结果”分开写，绝不把合成数字当成生产数字。
- CUDA：CPU 参考实现与 CUDA kernel 使用同一套输入与指标（期末价值、最大回撤、年化波动率），并做数值对拍。
- TensorRT：训练 64→128→64→1 的合成风险 MLP，导出 ONNX，记录 FP32 基线与 ONNX Runtime 误差；TensorRT FP32/FP16 引擎、延迟与 AUC 回归已在 RTX 3070 上运行。
- RAG：200 条合成查询 / 400 chunks，对比 BM25、BGE 向量、RRF 混合与 bge-reranker，并用配对 bootstrap CI 与 McNemar 检验避免只看单点均值；v0.3.0 起这套统计可以由 `prodbench-rag-report` 从逐查询 JSON 离线重算。

**指标怎么来**

- RAG（M4 Pro，MPS）：BM25 Recall@5 0.850 → Hybrid + Rerank 0.955；配对差异 +0.070，95% CI [0.035, 0.110]，McNemar p=0.00052（1 条丢失、15 条新增）；重排 P50 约 95.8 ms。
- CUDA（RTX 3070 8GB，sm_86，CUDA 12.8.61）：100,000 资产 × 2,520 天 × 4 因子，CPU 中位 412.17 ms → CUDA 中位 5.905 ms，speedup 69.80×，`max_abs_diff` 4.17e-6；M4 Pro 的 CPU-only 参考仍保留为 257.48 ms（`cuda: null`）。
- TensorRT（RTX 3070 8GB，TensorRT 10.13.3.9）：FP32/FP16 p50 分别 0.02256 / 0.022528 ms，AUC 均为 0.890829，`latency_speedup` 1.0014×；小模型 batch=32 主要受 launch 开销影响，FP16 几乎没有延迟收益，不能等同于生产 8.5→4.2 ms。
- vLLM serving（RTX 3070 8GB，Qwen2.5-0.5B-Instruct，每档 8 个请求、0 错误）：并发 1/4/8 的 TTFT P50 为 8.53 / 14.57 / 25.60 ms，输出吞吐 265.8 / 999.6 / 1882.3 tokens/s，requests/s 4.15 / 15.62 / 29.41；这是单卡 0.5B 的合成压测，不是生产 serving 结论。

**已知限制与后续工作**

- GPU 结果已在 RTX 3070（sm_86）上实测（PR #5 by @linox1953）；生产同款的 RTX 4090 24GB 结果尚未复现（Issue #1 保留），3070 与 4090 的数字不能直接等同。
- RAG 是合成语料，绝对分数与生产不同；能迁移的是评测协议和结论方向。
- vLLM serving 已在 RTX 3070 上完成合成压测（结果见 `results/serving_results.json` 与第 408 篇）；QLoRA 训练仍在等待 GPU 运行，尚无公开训练结果。

## 公开证据边界

下面这张表区分「已有公开实测」「仅有生产经历」「待补实验」，避免把公司经历、学习笔记和公开 benchmark 混在一起：

| 方向 | 公开仓库中的证据 | 状态 |
| --- | --- | --- |
| RAG 检索 / 重排 | docrag（BM25、哈希向量、BGE、RRF、重排、FastAPI）与 ai-prod-bench `rag/` | 已实测，合成语料；评测集较小 |
| C++ 数值优化 | invest-opt-engine（Python / C++ 双后端、KKT、对拍、回测） | 已实测，合成数据 |
| Agent 工具调用护栏 | agent-guard（策略、审批、预算、重试、审计、离线 demo） | 已实测，确定性回放 |
| 文档 / 媒体解析 | Any2MD（原 Word2MD）：DOCX / PDF / 图片 / 音频 / 视频 → Markdown，在线服务 + 本地安装包 | 已上线，有测试；在线 OCR 可用，音视频建议使用本地安装包 |
| CUDA 数值加速 | ai-prod-bench `cuda/`：RTX 3070 8GB 实测 CPU 412.17 ms → CUDA 5.905 ms（69.80×），`max_abs_diff` 4.17e-6 | 已实测（RTX 3070，sm_86） |
| TensorRT FP16 | ai-prod-bench `tensorrt/`：RTX 3070 8GB 实测 FP32/FP16 p50 ≈0.0225 ms，AUC 0.890829，latency_speedup 1.0014× | 已实测（RTX 3070，sm_86） |
| OCR / 文档解析 | Any2MD（原 Word2MD）：DOCX / PDF / 图片 OCR / 音频 / 视频 → Markdown | 已上线，有测试；在线 OCR 可用，音视频建议本地安装包 |
| vLLM serving（TTFT / TPOT / 吞吐） | ai-prod-bench `serving/` benchmark harness；RTX 3070 8GB 上 Qwen2.5-0.5B-Instruct 实测（并发 1/4/8，0 错误，原始 JSON 在 `results/serving_results.json`） | 已实测（RTX 3070，sm_86）；单卡 0.5B 合成负载 |
| LoRA / QLoRA | finetune-lab：Qwen2.5-0.5B 的 4-bit QLoRA 配置、合成数据、训练/评测脚本与 5 个测试 | **RTX 3070 训练待运行**（Issue #1）；无公开训练结果 |
| Spring Boot / MySQL / Redis | militai-gateway v0.1.0：工具注册表、调用记录（MySQL）、Redis/内存限流，Docker Compose + 4 个测试 | 已实现基础网关；工具代理、鉴权、Prometheus 仍是后续 Issue |
| Milvus / Elasticsearch / Kubernetes / Prometheus/Grafana | docrag 已提供 FAISS 可选后端；其余目前主要是博客笔记与公司经历 | **Milvus / ES / K8s / Prometheus 暂无独立可运行 demo** |

## 复现入口

- docrag：`pip install -e ".[dev]" && pytest`；BGE 对比需 `pip install -e ".[neural]"`，命令与原始 JSON 见 README。
- invest-opt-engine：`make && pytest && python examples/demo.py`。
- agent-guard：`pytest`，以及 `python examples/due_diligence_demo.py --approve-send`。
- ai-prod-bench：`pytest`，`python -m prodbench.rag.evaluate --config configs/rag.json --out results/rag_results.json`，或只读已提交结果复算统计 `prodbench-rag-report --input results/rag_results.json --out-dir reports`；GPU 脚本见 `scripts/run_gpu.sh`。

这些项目只公开可复现的部分；未完成或无法公开的内容会在各仓库的 README 与 Issue 中说明。
