---
title: RAG Recall@5 0.72→0.86：200 条评测集、重排收益与失败分析
published: 2026-12-27
updated: 2026-12-28
description: 生产 RAG 在 200 条人工标注集上 Recall@5 从 0.72 提升到 0.86；公开仓库用 200 条合成查询、400 个 chunk 复现评测协议、配对置信区间和延迟代价。
tags:
  - RAG
  - 检索评测
  - 重排
category: 项目复盘
pinned: true
---

生产 RAG 的评测需要分别回答三个问题：**评测集怎么造、提升在统计上是否站得住、延迟代价是多少**。生产项目里的数字是 200 条人工标注查询上 Recall@5 从 0.72 到 0.86；公开仓库用 200 条合成查询复现了同一套评测协议，但绝对分数不同，原因写在下面。

公开复现：[Herbariaa/ai-prod-bench](https://github.com/Herbariaa/ai-prod-bench) 的 `rag/` 目录。数据集、qrels、逐查询结果和原始 JSON 都在仓库里，运行一条命令即可复现。

## 生产结果与公开结果的对照

| 项目 | 生产结果（公司环境） | 公开合成 benchmark |
| --- | --- | --- |
| 查询数 | 200 条人工标注 | 200 条程序生成 |
| 语料 | BP、投研制度、尽调报告、研报；OCR/版面解析后分块 | 40 家虚构公司 × 10 个 section，共 400 个 chunk |
| 检索 | 语义分块 + Embedding + Milvus + 重排 | BM25 / BGE-small-zh / RRF hybrid / bge-reranker-base |
| Recall@5 | **0.72 → 0.86（+0.14）** | **0.885 → 0.955（+0.070）** |
| 延迟 | 检索 P99 180ms | P50 5.43ms → 95.80ms（M4 Pro，MPS） |

生产数字是公司项目结果；公开数字是合成语料上的实测。两者不是同一个系统，不能把 0.955 写成“生产 Recall@5”。可以迁移的是**评测方法**：固定语料、固定 qrels、只切换重排开关，报告配对差异和置信区间，同时报告延迟。

## 合成评测集怎么造

语料是 40 家虚构公司，每家公司 10 个 section：公司概况、经营表现、财务结构、客户与风险、研发与创新、行业与竞争、管理层、未来规划、客户结构、现金流管理。每个 chunk 开头重复一行公司元数据（公司名、行业、特征），这样“那家做流体控制设备、出海业务占比高的公司”这类查询才有机会在任意 section 里匹配到公司。

200 条查询分两类：

- **named 80 条**：直接出现公司名，例如“星河精密2025年的营业收入同比增速是多少？”；
- **descriptor 120 条**：不出现公司名，用行业和经营特征的近义表达描述公司，例如“那家做流体控制设备、出海业务占比高的公司，2025年的资产负债率是多少？”。

qrels 精确到 section：问营收增速就标“经营表现”，问资产负债率就标“财务结构”，问客户集中度就标“客户与风险”。这是程序生成的精确标注，不是人工标注；它没有真实业务文档里的 OCR 噪声、表格错位和跨页指代。

## 四种检索配置

1. **BM25**：jieba 分词 + 中文 bigram，Okapi BM25；
2. **Dense**：`BAAI/bge-small-zh-v1.5`，query 侧使用模型自带的 query prompt；
3. **Hybrid**：BM25 与 Dense 各取 top 20，RRF（k=60）融合；
4. **Hybrid + Rerank**：对 Hybrid 的 top 20 用 `BAAI/bge-reranker-base` 重排。

所有配置都取 top 20 候选，Recall@K 的 K 取 1/3/5；重排不会看到超过 20 的候选，因此它无法恢复“不在候选池里”的 query。

## 实测结果

![RAG 检索评测结果](/assets/images/ai-prod-bench/rag_recall.png)

| 配置 | Recall@1 | Recall@3 | Recall@5 | MRR | nDCG@5 | P50 延迟 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| BM25 | 0.400 | 0.645 | 0.850 | 0.573 | 0.630 | 0.78 ms |
| Dense (BGE) | 0.435 | 0.680 | 0.885 | 0.594 | 0.661 | 3.83 ms |
| Hybrid (RRF) | 0.425 | 0.685 | 0.885 | 0.593 | 0.658 | 5.43 ms |
| **Hybrid + Rerank** | **0.500** | **0.750** | **0.955** | **0.651** | **0.723** | 95.80 ms |

环境：Apple M4 Pro / macOS 27.3.1 / Python 3.12.8 / torch 2.16.0 / sentence-transformers 6.3.0，MPS。延迟是单查询端到端检索耗时，包含 query 编码和重排；不是压测结果。

重排把 Recall@5 从 0.885 提到 0.955，绝对 +0.070；对 200 条查询做配对 bootstrap（2000 次重采样），95% CI 是 **[0.035, 0.110]**；精确 McNemar 检验 **p=0.00052**，重排后 15 条由不命中变命中，1 条由命中变不命中。也就是说，这次提升不只是“平均分好看”，配对差异在统计上站得住。

## 失败分析

**Named 查询几乎不区分配置。** 80 条 named 查询在四种配置下 Recall@5 都是 1.0；真正拉开差距的是 120 条 descriptor 查询：Hybrid 的 Recall@5 是 0.808，重排后是 0.925。重排的主要价值是把正确 section 从第 2–5 名提到第 1 名：descriptor 的 Recall@1 从 0.125 提到 0.183。

**有三条查询，重排也救不回来。** Hybrid 和 Hybrid + Rerank 都有 3 条 descriptor 查询的正确 chunk 不在 top 20 候选里（rank=0）。重排只能重排候选池，不能召回池外内容；这三条应该回到 embedding/分块/查询改写层解决，而不是继续调 reranker。

**重排有代价。** Hybrid P50 是 5.43ms，加上重排后是 95.80ms；P95 从 7.08ms 到 109.26ms。对 20 个候选做 cross-encoder 推理是主要成本。生产 P99 180ms 是另一个环境/候选深度下的结果，不能直接和这里的 95.80ms 比较；但趋势是一致的：**重排是拿延迟换精度**。如果线上预算紧，应该测 candidate_k=10/20/50 的精度-延迟曲线，而不是默认 20 最好。

**BM25 不弱，Dense 也没有全面碾压。** BM25 的 Recall@5 是 0.850，Dense 是 0.885；Hybrid 与 Dense 持平。这个结果说明合成语料里公司名、行业词和 section 标题仍然提供了很强的词面信号；在真实文档里，语义改写和 OCR 噪声更重，Dense/Hybrid 的相对收益可能更大，但这需要真实评测集验证。

## 为什么生产是 +0.14，合成是 +0.07

生产语料更脏：BP 的排版不规则、图表混排、扫描件 OCR 噪声、跨页章节，chunk 边界也更不确定；重排能纠正的错误更多，提升空间更大。合成语料干净、每家公司只有 10 个 section、qrels 精确到 section，BM25 本身已经能到 0.85，重排的边际收益自然小一些。

所以这两个数字的正确读法是：**生产结果回答“在真实业务上值不值得上”，合成 benchmark 回答“这套评测和统计方法能不能复现、延迟代价是多少”。** 两者不互相替代。

## 这个 benchmark 不证明什么

- 不证明答案忠实度或引用正确率：这里只评检索，没有 LLM 生成、引用正确率、拒答率；
- 不证明表格、图片、跨页多跳问题的效果；
- 不证明权限过滤、多租户、增量索引和线上流量下的表现；
- 不证明 BGE-small/bge-reranker-base 是生产最优；生产可能用更大的 embedding/reranker 或不同候选深度；
- 不证明 200 条合成查询足以代表真实业务分布。

## 复现

```bash
uv venv .venv && source .venv/bin/activate
uv pip install -e ".[dev,rag]"
python -m prodbench.rag.generate --out data
python -m prodbench.rag.evaluate --config configs/rag.json --out results/rag_results.json
python scripts/plot_rag.py
```

结果文件 `results/rag_results.json` 里有逐查询的 rank、hit@K、MRR、nDCG、延迟，以及配对 bootstrap 和 McNemar 的原始字段。模型和语料都会变化，但评测协议应该保持固定。

## 不加载模型，离线重算统计

前面那些置信区间和 p 值最早是评测脚本 `evaluate.py` 在跑完模型后顺手算出来的，想单独复核就要重新加载 embedding 和 reranker。v0.3.0 把统计部分拆成了一个独立 CLI，只读逐查询结果：

```bash
prodbench-rag-report --input results/rag_results.json --out-dir reports
```

它按 `query_id` 对齐基线和候选的逐查询行，重算四个配置的 Recall@1/3/5、MRR、nDCG@5，并给出 Recall@K 的配对差值、2000 次 bootstrap 的 95% 百分位置信区间、A 独有命中 / B 独有命中 / 不一致对数量以及双侧精确 McNemar p 值，输出 Markdown 表格和 JSON 两份文件。默认基线是 `hybrid`、候选是 `hybrid_rerank`、指标是 Recall@5、随机种子 20261227——**重算结果与仓库里 `rag_results.json` 的每个指标和配对统计逐值相等**（+0.070，95% CI [0.035, 0.110]，A-only 1 / B-only 15，p = 0.000518798828125），仓库里有一个直接对 committed 结果做相等断言的测试。想比较别的配置可以用 `--baseline` / `--candidate`，想换指标用 `--k 1` 或 `--k 3`。

输入不完整时它不会悄悄给出一个数：query_id 缺失、重复、两边数量不一致，或者 hit 值不是 0/1（McNemar 需要二值结果），都会直接报错退出。这样它既能在 CI 里当回归检查，也方便审稿时只读一个 JSON 就复核统计。

## 下一步

- 用同一套 qrels 对比 `bge-base-zh`、`bge-m3` 和更大的 reranker；
- 扫 candidate_k 和 RRF k，画精度-延迟曲线；
- 加答案级评测：引用正确率、忠实度、拒答率；
- 用真实脱敏文档做第二套评测集，和合成结果并排报告；
- 把 OCR/版面解析后的 chunk 边界纳入误差分析。

- 仓库：[Herbariaa/ai-prod-bench](https://github.com/Herbariaa/ai-prod-bench)
- 相关文章：[CUDA 回测 benchmark](/posts/403-cuda-backtest-benchmark/)、[TensorRT FP16 精度回归](/posts/404-tensorrt-fp16-accuracy-regression/)、[docrag 实现记录](/posts/400-docrag-rag-evaluation/)
