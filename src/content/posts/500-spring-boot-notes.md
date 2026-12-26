---
title: "Spring Boot 笔记：RESTful API、数据访问与事务"
published: 2026-09-12
description: "Spring Boot 后端开发笔记：分层结构与 RESTful API、参数校验、统一异常处理、MyBatis / JPA 数据访问、事务与 Redis 集成、Actuator 监控。"
tags:
  - "Spring Boot"
  - "Java"
  - "RESTful API"
  - "MyBatis"
  - "事务"
category: "后端与数据存储"
---

Spring Boot 是 Java 后端最常见的开发框架。这里整理与业务系统开发最相关的部分：接口分层、参数校验、异常处理、数据访问、事务和基础监控。

## 分层结构

```text
controller  →  参数接收、校验、返回 DTO
service     →  业务逻辑、事务边界、调用多个 repository
repository  →  MyBatis Mapper 或 Spring Data JPA
entity/dto  →  数据库实体与对外传输对象分离
```

- Controller 不直接写 SQL 或复杂业务；Service 不返回数据库实体给前端。
- DTO 使用 record 或普通类，配合 Bean Validation 注解（`@NotBlank`、`@Min`、`@Valid`）。
- 统一返回结构（如 `code`、`message`、`data`）时，在 `@RestControllerAdvice` 中统一处理异常。

```java
@RestController
@RequestMapping("/api/v1/portfolios")
public class PortfolioController {
    private final PortfolioService service;

    public PortfolioController(PortfolioService service) {
        this.service = service;
    }

    @PostMapping
    public PortfolioDto create(@Valid @RequestBody CreatePortfolioRequest request) {
        return service.create(request);
    }
}
```

## 参数校验与异常处理

- 请求体用 `@Valid`，路径和查询参数用 `@PathVariable` / `@RequestParam` 配合校验注解；校验失败统一返回 400 和字段级错误信息。
- 业务异常定义错误码，例如 `PORTFOLIO_NOT_FOUND`、`INSUFFICIENT_POSITION`；全局异常处理器把业务异常映射为对应 HTTP 状态码，未知异常记录日志并返回 500，不暴露堆栈。
- 对外接口做幂等设计：创建类接口可以要求客户端传 `Idempotency-Key`，服务端用唯一索引或 Redis 记录处理结果。

## 数据访问

- **MyBatis**：SQL 可控，适合复杂查询和报表；用 `#{}` 预编译参数防 SQL 注入，禁止 `${}` 拼接用户输入。
- **Spring Data JPA**：简单 CRUD 方便，复杂查询注意 N+1 问题，可以用 `@EntityGraph` 或批量查询。
- 分页查询使用数据库分页，避免一次性把大结果集加载进内存；导出等场景使用游标或流式查询。
- 数据库索引根据查询条件设计，更新频繁的字段谨慎建索引；上线前用 `EXPLAIN` 检查执行计划。

## 事务

- `@Transactional` 放在 Service 的 public 方法上；默认只对 `RuntimeException` 回滚，受检异常需显式配置 `rollbackFor`。
- 常见失效场景：同类内部自调用（绕过代理）、方法不是 public、异常被 catch 后没有重新抛出、多数据源未配置事务管理器。
- 事务中不要做远程调用、发消息等耗时操作，否则长事务会占用连接和锁；可以用事务消息或本地消息表保证最终一致。
- 传播行为要明确：默认 `REQUIRED` 会加入已有事务，某些独立记录场景可以用 `REQUIRES_NEW`。

## Redis 与配置

- 用 `StringRedisTemplate` 或自定义序列化器，key 设计带业务前缀和版本；缓存逻辑集中在 Service 或专门的 Cache 组件。
- 配置按环境拆分，敏感配置走环境变量或配置中心；不要在仓库中提交密码和密钥。
- 引入 `spring-boot-starter-actuator` 暴露健康检查和指标，生产环境限制敏感端点访问。

## 测试与部署

- 单元测试用 JUnit 5 + Mockito；接口测试用 `@SpringBootTest` + MockMvc，数据库可用 Testcontainers 启动真实 MySQL。
- 打包为可执行 jar，容器镜像使用多阶段构建或精简基础镜像；通过环境变量配置 JVM 内存和 Spring profile。
- 启动时检查依赖（数据库、Redis）可用性，就绪探针通过后再接入流量。
