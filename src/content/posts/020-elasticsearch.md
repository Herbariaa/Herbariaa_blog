---
title: "Elasticsearch 笔记：倒排索引、查询 DSL 与数据同步"
published: 2026-03-05
description: "Elasticsearch 核心概念与工程实践：倒排索引、分词器、Mapping、Query DSL、聚合、分页、索引生命周期，以及与 MySQL 的数据同步方式。"
tags:
  - "Elasticsearch"
  - "倒排索引"
  - "全文检索"
  - "聚合"
  - "数据同步"
category: "后端与数据存储"
---

Elasticsearch 常用于全文检索、日志检索和聚合分析。它擅长的是「在一堆文本里快速找到相关文档」，而不是替代 MySQL 做事务型主存储。

## 核心概念

- **索引（Index）**：一类文档的集合，类似数据库的表；文档是 JSON。
- **分片与副本**：主分片决定水平扩展能力，副本提供高可用和读吞吐；主分片数创建后不能直接修改。
- **倒排索引**：记录每个词出现在哪些文档中；查询时先查词项再取文档交集。
- **分析器（Analyzer）**：字符过滤、分词、token 过滤。中文通常使用 IK 分词器或按业务选择其他分词方案。

## Mapping 设计

- 字段类型要明确：`keyword` 用于精确匹配、排序和聚合；`text` 用于全文检索。同一个字符串字段常见做法是同时建 `text` 和 `keyword` 子字段。
- 时间字段用 `date` 并指定格式；数值用 `long` / `double`，不要全部映射成字符串。
- 不需要检索的字段设置 `index: false`；不需要的字段可以不写入。
- 关闭不需要的 `_source` 字段会降低灵活性，一般建议保留。
- 避免字段爆炸：动态 mapping 可能因为日志字段名带 ID 而创建大量字段，生产环境通常关闭动态映射或限制字段数。

## 常用查询

```json
{
  "query": {
    "bool": {
      "must": [
        { "match": { "content": "重排 召回率" } }
      ],
      "filter": [
        { "term": { "doc_id": "docrag" } },
        { "range": { "published_at": { "gte": "2026-01-01" } } }
      ]
    }
  },
  "size": 10
}
```

- `match` 会分词并计算相关性；`term` 用于精确匹配 keyword 字段；`range` 做范围过滤。
- `bool` 组合 `must`、`should`、`must_not` 和 `filter`；过滤条件不参与打分，性能也更好。
- 相关性默认使用 BM25，可以通过 `boost` 调整字段权重。
- 聚合（`terms`、`date_histogram`、`cardinality`）适合统计报表，但高基数聚合很耗内存。

## 分页与性能

- 浅分页用 `from` / `size`，但 `from + size` 超过 `index.max_result_window`（默认 10000）会报错。
- 深分页用 `search_after` + 排序值，或使用 scroll / PIT（point in time）。
- 查询尽量带过滤条件，避免通配符前缀和正则表达式；用 `profile` API 分析慢查询。
- 写入使用批量 `_bulk`，控制批量大小；索引生命周期管理（ILM）按时间滚动索引，方便清理冷数据。

## 与 MySQL 的数据同步

1. **双写**：业务写入 MySQL 后同步写 ES。实现简单，但失败重试和一致性问题需要处理。
2. **异步消息**：业务提交成功后发送 MQ，消费者更新 ES；适合已有消息队列的系统。
3. **CDC / binlog**：Canal、Debezium 等监听 MySQL binlog，准实时同步；对业务侵入小，但需要维护同步链路和位点。
4. **定时全量 / 增量**：简单场景可以定时同步，实时性较差。

无论哪种方式，都需要全量重建索引的脚本和对账机制；ES 中的文档应以 MySQL 为准。

## 常见坑

1. 中文没有配置合适的分词器，搜索效果差。
2. 用 `term` 查询 `text` 字段，结果为空。
3. 字段类型设计成 `text` 后无法做精确聚合。
4. 深分页拖垮集群；应该改用 `search_after`。
5. 把 ES 当作唯一数据源，没有持久化主库和重建方案。
