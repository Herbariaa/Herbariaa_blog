---
title: "向量数据库笔记：FAISS 索引与 Milvus 使用要点"
published: 2026-07-02
description: "向量检索基础：Flat、IVF、HNSW、PQ 等索引结构，FAISS 与 Milvus 的使用方式、参数含义、召回率与延迟的权衡，以及常见工程坑。"
tags:
  - "向量检索"
  - "FAISS"
  - "Milvus"
  - "HNSW"
  - "ANN"
category: "LLM 应用与 Agent"
---

向量检索要解决的是：给定查询向量，从百万到十亿级向量里快速找到最相似的 top-k。精确检索是 O(N)，数据量大时不可接受，所以实际系统都使用近似最近邻（ANN）索引，在召回率和延迟之间取平衡。

## 索引结构

| 索引 | 思路 | 特点 |
| --- | --- | --- |
| Flat | 暴力计算全部向量 | 结果精确，适合小规模或作为对照基线 |
| IVF | 先聚成 `nlist` 个簇，查询时只搜索 `nprobe` 个簇 | 训练简单，召回率受 `nprobe` 影响；数据分布变化后需要重训 |
| HNSW | 多层可导航小世界图，逐层贪心搜索 | 高召回、低延迟，内存占用较大；参数 `M`、`efConstruction`、`efSearch` |
| PQ / SQ | 乘积量化或标量量化压缩向量 | 节省内存，会有精度损失，常与 IVF 组合使用 |

距离度量要统一：向量检索常用内积（IP）或余弦相似度。使用余弦时通常先把向量 L2 归一化，再用内积索引。

## FAISS

FAISS 是进程内库，适合原型、离线批处理和单机服务：

```python
import faiss
import numpy as np

xb = np.random.random((10000, 768)).astype("float32")
faiss.normalize_L2(xb)

# 精确检索基线
index = faiss.IndexFlatIP(768)
index.add(xb)

# IVF：先训练，再添加向量
quantizer = faiss.IndexFlatIP(768)
ivf = faiss.IndexIVFFlat(quantizer, 768, 100, faiss.METRIC_INNER_PRODUCT)
ivf.train(xb)
ivf.add(xb)
ivf.nprobe = 10

D, I = index.search(xb[:5], 5)
```

- `nlist` 一般取 `4 * sqrt(N)` 到 `16 * sqrt(N)`，`nprobe` 越大召回越高、延迟越大。
- 需要保存和加载索引时用 `faiss.write_index` / `faiss.read_index`，同时保存 id 到文档元数据的映射。
- FAISS 不负责持久化、过滤、多租户和权限，业务字段过滤需要自己做 id 映射或换用向量数据库。

## Milvus

Milvus 是独立的向量数据库服务，适合需要持久化、标量过滤、多集合和水平扩展的场景。

- **Collection / Schema**：定义主键、向量字段和标量字段（如 `doc_id`、`category`、`published_at`）。
- **Index**：常见索引类型有 `IVF_FLAT`、`HNSW`、`DISKANN` 等；参数与 FAISS 类似，`M` / `efConstruction` 影响构建和召回。
- **一致性级别**：`Strong` 保证读到最新写入，但延迟较高；`Bounded` / `Eventually` 适合写入吞吐优先的检索场景。
- **混合检索**：可以对多个向量字段分别检索再做融合，也可以把标量过滤条件下推到检索阶段。
- **部署**：本地开发可用 Docker Compose，生产环境通常使用集群版并配合对象存储。

## 选型与调参

- 数据量 < 100 万、单进程、无复杂过滤：FAISS 或内存索引足够。
- 需要增删改、标量过滤、多租户、持久化：选 Milvus、Elasticsearch 向量字段或托管向量库。
- 调参时先固定 embedding 模型和评测集，分别扫描 `nprobe` / `efSearch`，画召回率—延迟曲线，再决定参数。
- 换 embedding 模型必须重建索引；不同模型、不同维度的向量不能混在一个索引里。

## 常见坑

1. 入库前归一化、查询时忘了归一化，导致相似度分布异常。
2. 只看「检索到了」，不验证 top-k 与业务过滤条件是否同时生效。
3. 删除文档后只删数据库、不删向量索引，出现「幽灵结果」。
4. 索引参数在开发集上过拟合，上线后数据分布变化导致召回下降。
5. 把向量库当主数据库使用，缺少原始文本与版本管理。
