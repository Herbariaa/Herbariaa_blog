---
title: "MySQL 分区表与 Redis 缓存实践笔记"
published: 2026-03-08
description: "MySQL 分区表与 Redis 缓存组合实践：分区类型与裁剪、分区键选择、缓存读写模式、穿透/击穿/雪崩、一致性与分布式锁。"
tags:
  - "MySQL"
  - "分区表"
  - "Redis"
  - "缓存"
  - "一致性"
category: "后端与数据存储"
---

当业务数据量增长后，单表越来越大，查询和归档都变困难。常见的组合是：MySQL 存主数据，历史快照按月分区，Redis 缓存热点查询结果。

## MySQL 分区表

分区把一张逻辑表拆成多个物理分区，查询时优化器根据分区键做裁剪，只扫描相关分区。

| 分区方式 | 适用场景 |
| --- | --- |
| `RANGE` | 按时间范围分区，如按月、按年 |
| `LIST` | 按离散枚举值分区，如地区、类型 |
| `HASH` / `KEY` | 数据均匀打散，适合无范围查询的场景 |

```sql
CREATE TABLE portfolio_snapshot (
  id BIGINT NOT NULL,
  portfolio_id BIGINT NOT NULL,
  snapshot_date DATE NOT NULL,
  nav DECIMAL(18, 6) NOT NULL,
  PRIMARY KEY (id, snapshot_date),
  KEY idx_portfolio_date (portfolio_id, snapshot_date)
) ENGINE=InnoDB
PARTITION BY RANGE COLUMNS(snapshot_date) (
  PARTITION p202601 VALUES LESS THAN ('2026-02-01'),
  PARTITION p202602 VALUES LESS THAN ('2026-03-01'),
  PARTITION p202603 VALUES LESS THAN ('2026-04-01'),
  PARTITION pmax VALUES LESS THAN (MAXVALUE)
);
```

要点：

- 唯一键和主键必须包含分区列，否则无法建分区表。
- 查询条件带上分区键，才能触发分区裁剪；否则可能扫描全部分区。
- 分区数量不宜过多，否则打开文件、元数据管理和查询优化开销会上升。
- 历史分区可以通过 `DROP PARTITION` 快速清理，或 `EXCHANGE PARTITION` 归档到历史表。
- 分区表不能替代索引设计，分区内仍需合理的联合索引。

## Redis 缓存模式

### Cache Aside

最常用的读写模式：

```text
读：先读缓存 → 未命中读数据库 → 回填缓存（设置 TTL）
写：更新数据库 → 删除缓存（而不是直接更新缓存）
```

更新数据库后删除缓存，下一次读会自然回填。数据库主从延迟可能导致读到旧值，可以延迟双删或通过 binlog 订阅删除缓存。

### 三个经典问题

- **缓存穿透**：查询不存在的数据，每次都打到数据库。缓存空值并设置较短 TTL，或使用布隆过滤器。
- **缓存击穿**：热点 key 过期瞬间大量请求同时回源。用互斥锁或逻辑过期：只让一个线程重建缓存，其余等待或返回旧值。
- **缓存雪崩**：大量 key 同时过期或 Redis 故障。给 TTL 加随机抖动、多级缓存、限流降级和 Redis 高可用。

### 分布式锁

```text
SET lock:resource token NX PX 30000
```

- 锁必须设置过期时间，value 使用唯一 token，释放时用 Lua 脚本校验 token 后再删除，避免误删别人的锁。
- 业务执行时间可能超过锁租期时，需要看门狗续期；Redlock 在时钟漂移和网络分区下有争议，强一致场景要谨慎评估。
- 更简单的方案是使用数据库唯一约束或消息队列做幂等，而不是依赖锁保证正确性。

## 组合实践

- 热点配置、计算结果和列表页适合缓存；强一致、频繁变化的账户余额等数据不适合长时间缓存。
- 缓存 key 要带版本或业务前缀，避免不同版本数据混用；删除缓存失败时要有重试或补偿。
- 监控缓存命中率、Redis 内存、慢查询、大 key 和热 key；大 key 要拆分，热 key 可以加本地缓存或副本。
- 缓存只是性能优化，数据库仍然是事实来源；系统必须能在 Redis 不可用时降级运行。
