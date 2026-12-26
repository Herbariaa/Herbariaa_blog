---
title: "Prometheus 与 Grafana 监控笔记：指标、告警与压测基线"
published: 2026-11-15
description: "监控与压测笔记：Prometheus 拉取模型、四种指标类型、PromQL 常用查询、Grafana 面板、告警规则与延迟/吞吐/资源基线。"
tags:
  - "Prometheus"
  - "Grafana"
  - "监控"
  - "告警"
  - "压测"
category: "推理加速与部署"
---

服务上线后需要回答三个问题：现在是否正常、变慢或出错时哪里有问题、容量还够不够。Prometheus + Grafana 是常见的开源组合：前者采集和查询时序指标，后者做可视化。

## 指标类型

| 类型 | 特点 | 例子 |
| --- | --- | --- |
| Counter | 只增不减 | 请求总数、错误总数 |
| Gauge | 可增可减 | 当前并发数、显存使用量、队列长度 |
| Histogram | 分桶统计分布 | 请求延迟（可计算分位数） |
| Summary | 客户端计算分位数 | 延迟分位数（聚合较困难） |

应用通过 `/metrics` 端点暴露指标，Prometheus 按 `scrape_interval` 定时拉取。请求延迟建议用 Histogram，桶边界根据业务 SLA 设置（例如 10ms、50ms、100ms、500ms、1s、2s、5s）。

## PromQL 常用查询

```promql
# 每秒请求数（rate 需要配合计数器）
sum(rate(http_requests_total[5m])) by (service)

# 5xx 错误率
sum(rate(http_requests_total{status=~"5.."}[5m]))
/ sum(rate(http_requests_total[5m]))

# P99 延迟
histogram_quantile(0.99,
  sum(rate(http_request_duration_seconds_bucket[5m])) by (le, service))

# GPU 显存使用率（假设指标已采集）
gpu_memory_used_bytes / gpu_memory_total_bytes

# 队列长度与等待请求
vllm_num_requests_waiting
```

- 标签基数要控制：不要用用户 ID、request_id 作为 label，否则时间序列数量会爆炸。
- `rate` / `increase` 只适用于 Counter；Gauge 直接查询或用 `avg_over_time`。
- 告警规则常用：错误率持续 5 分钟超过 1%、P99 延迟超过 SLA、实例不可达、GPU 显存持续高于 90%、队列持续增长。

## Grafana 面板

- 服务总览：QPS、错误率、P50/P95/P99 延迟、在线实例数。
- 资源面板：CPU、内存、GPU 利用率与显存、网络流量、磁盘。
- 模型服务面板：队列长度、KV cache 使用率、输出 token 吞吐、首 token 延迟。
- 面板时间范围和数据源一致；图上标注发布/变更时间，方便对照。

## 压测方法与基线

- 明确目标：验证容量、找瓶颈、验证降级，不同目标使用不同场景。
- 固定输入长度、输出长度和到达模式；从低并发逐步增加，记录每个并发级别的 QPS、延迟分位数、错误率和资源使用。
- 记录环境：GPU/CPU 型号、实例数、模型版本、参数配置；没有这些信息的压测数字没有可比性。
- 找到拐点：延迟开始快速上升、队列堆积或错误率上升时的并发即为容量上限的参考值，线上保留安全余量。
- 压测后把基线写入 POC 报告，并设置对应告警阈值。

## 常见坑

1. 只监控机器 CPU/内存，不监控业务指标和延迟分布。
2. 延迟只看平均值，长尾问题被掩盖。
3. 告警阈值拍脑袋，导致告警风暴或从不触发。
4. 压测时并发模型和线上不一致，结果无法复现。
5. 忘记采集数据保留周期和磁盘容量，Prometheus 自身把磁盘写满。
