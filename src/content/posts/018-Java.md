---
title: "Java 后端笔记：集合、并发与 JVM 基础"
published: 2026-03-02
description: "Java 集合框架、并发编程与 JVM 内存模型的核心知识整理，以及 Spring Boot 开发中常用的语言特性。"
tags:
  - "Java"
  - "集合"
  - "并发"
  - "JVM"
category: "后端与数据存储"
---

后端开发中常用的 Java 知识集中在三块：集合、并发和 JVM。这篇笔记只整理与 Spring Boot 服务开发最相关的部分，偏实践，不做语言规范大全。

## 集合框架

- `ArrayList` 基于动态数组，随机访问快，中间插入删除要搬移元素；`LinkedList` 链表结构，头尾操作快，但缓存局部性差，实际业务里大多数场景仍优先 `ArrayList`。
- `HashMap` 是数组 + 链表 + 红黑树（链表长度 ≥ 8 且容量 ≥ 64 时树化）。默认容量 16，负载因子 0.75，扩容时容量翻倍；key 的 hashCode 会做扰动，减少低位冲突。
- `HashMap` 线程不安全，并发写可能丢数据或触发扩容异常；并发场景使用 `ConcurrentHashMap`，它按桶加锁（CAS + synchronized），读操作大多无锁。
- 遍历时删除元素用 `Iterator.remove()` 或 `removeIf`，不要在 for-each 中直接调用集合的 `remove`。
- 需要排序的 Map 用 `TreeMap`；需要保持插入顺序用 `LinkedHashMap`，也可以用它实现简单的 LRU。

```java
// 以访问顺序的 LinkedHashMap 实现一个最简单的 LRU
Map<Integer, Integer> lru = new LinkedHashMap<>(16, 0.75f, true) {
    @Override
    protected boolean removeEldestEntry(Map.Entry<Integer, Integer> eldest) {
        return size() > capacity;
    }
};
```

## 并发编程

### 线程池

`ThreadPoolExecutor` 的核心参数需要能解释清楚：

| 参数 | 含义 |
| --- | --- |
| `corePoolSize` / `maximumPoolSize` | 核心线程数与最大线程数 |
| `workQueue` | 任务队列，队列满后才继续创建非核心线程 |
| `keepAliveTime` | 非核心线程空闲存活时间 |
| `handler` | 队列和线程都满时的拒绝策略 |

常见坑：使用无界队列（如默认 `LinkedBlockingQueue`）时 `maximumPoolSize` 不会生效，任务堆积可能导致 OOM；生产环境一般要自定义线程工厂（命名、是否守护线程）和拒绝策略。IO 密集型任务线程数可以比 CPU 核数大一些，计算密集型任务则接近核数，但最终要通过压测确定。

### 锁与内存可见性

- `volatile` 保证可见性和有序性，不保证原子性；适合状态标志位。
- `synchronized` 是 JVM 层面的可重入锁，JDK 6 之后有偏向锁、轻量级锁、重量级锁的升级路径（新版本 JDK 中偏向锁已逐步废弃）。
- `ReentrantLock` 支持可中断、超时、公平锁和多条件变量，需要在 `finally` 中释放。
- `ThreadLocal` 适合保存请求上下文（如 traceId），线程池场景用完必须 `remove()`，否则会造成内存泄漏或上下文串用。
- CAS 与 `AtomicInteger` 适合低竞争计数；高竞争下自旋开销会上升。

## JVM 基础

- 运行时内存：堆、虚拟机栈、本地方法栈、程序计数器、元空间。堆又分新生代（Eden、Survivor）和老年代。
- 类加载采用双亲委派，自定义类加载器可以打破；常见问题包括 `ClassNotFoundException` 与 `NoClassDefFoundError` 的区别。
- 常见垃圾收集器：G1 是服务端默认选择之一，关注暂停时间；ZGC / Shenandoah 面向更低停顿。
- 排查命令：`jps` 看进程，`jstat -gc` 看 GC，`jmap -histo` 看对象分布，`jstack` 看线程栈，`jcmd` 做综合诊断；线上也可以使用 Arthas 做方法追踪和热更新。

## Spring Boot 常用要点

- 分层：Controller 负责参数校验和返回结构，Service 放业务逻辑与事务边界，Repository / Mapper 访问数据库。
- `@Transactional` 常见失效场景：同类内部方法自调用、方法不是 `public`、异常被 catch 后没有重新抛出、抛出的是受检异常但默认只回滚 `RuntimeException`、数据库引擎不支持事务。复杂场景要明确传播行为和回滚规则。
- 统一异常处理用 `@RestControllerAdvice`，配合自定义业务异常和错误码；接口返回结构固定，方便前端和监控解析。
- 配置分环境（`application-dev.yml` / `application-prod.yml`），敏感信息走环境变量或配置中心，不提交到仓库。

## 小结

- 集合关注底层结构与线程安全，能说清 `HashMap` 和 `ConcurrentHashMap` 的实现差异。
- 并发重点关注线程池参数、锁的取舍和 `ThreadLocal` 清理。
- JVM 不必死记参数，但看到 CPU 飙高、内存泄漏、频繁 Full GC 时要知道用什么工具查。
