---
title: "Kubernetes 笔记：工作负载、服务暴露与弹性伸缩"
published: 2026-10-18
description: "Kubernetes 核心对象与部署实践：Pod、Deployment、Service、Ingress、ConfigMap/Secret、探针与资源限制、HPA、滚动更新和常用排障命令。"
tags:
  - "Kubernetes"
  - "Docker"
  - "Deployment"
  - "Ingress"
  - "HPA"
category: "推理加速与部署"
---

Kubernetes 用来编排容器化服务：声明期望状态，由控制面不断把实际状态调整到期望状态。对于 AI 服务，最常见的诉求是多实例部署、滚动更新、按负载扩缩容和统一监控。

## 核心对象

| 对象 | 作用 |
| --- | --- |
| Pod | 最小调度单元，包含一个或多个容器 |
| Deployment | 管理无状态 Pod 的副本数、滚动更新和回滚 |
| Service | 为一组 Pod 提供稳定访问入口和负载均衡 |
| Ingress | 七层路由，把域名/路径转发到不同 Service |
| ConfigMap / Secret | 配置与敏感信息注入 |
| StatefulSet / PVC | 有状态服务和持久化存储 |
| Job / CronJob | 一次性任务与定时任务 |

## 一个 Deployment 示例

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: docrag-api
spec:
  replicas: 2
  selector:
    matchLabels: { app: docrag-api }
  template:
    metadata:
      labels: { app: docrag-api }
    spec:
      containers:
        - name: api
          image: registry.example.com/docrag-api:0.1.0
          ports:
            - containerPort: 8000
          resources:
            requests: { cpu: "250m", memory: "512Mi" }
            limits: { cpu: "1", memory: "1Gi" }
          readinessProbe:
            httpGet: { path: /healthz, port: 8000 }
            initialDelaySeconds: 5
            periodSeconds: 10
          livenessProbe:
            httpGet: { path: /healthz, port: 8000 }
            initialDelaySeconds: 15
```

- requests 影响调度和 HPA 计算，limits 防止单个 Pod 吃光节点资源；Java 服务要同时设置堆内存和容器内存限制。
- readiness 探针失败会从 Service 后端摘除，liveness 失败会重启容器；不要把依赖不稳定的外部服务直接放进 liveness。
- 镜像 tag 使用明确版本，不要在生产使用 `latest`；私有仓库配置 imagePullSecret。

## Service 与 Ingress

- ClusterIP 用于集群内访问，NodePort 用于测试，LoadBalancer 需要云厂商支持。
- Ingress 配置域名、TLS 和路径转发；配合 cert-manager 自动管理证书。
- 网关层可以统一做鉴权、限流、超时和跨域，内部服务只监听集群网络。

## 扩缩容与更新

- HPA 根据 CPU、内存或自定义指标（如队列长度）调整副本数；需要安装 metrics-server。
- 滚动更新默认 `maxSurge` / `maxUnavailable` 控制同时替换的 Pod 数；配合 readiness 探针实现零停机。
- 配置变更通过 ConfigMap/Secret 挂载或环境变量注入，修改后滚动重启；敏感信息用 Secret 只是 base64 编码，仍要配合 RBAC 和加密存储。
- 节点亲和性、污点与容忍用于把 GPU 任务调度到 GPU 节点；GPU 资源通过 `nvidia.com/gpu` 申请。

## 常用排障

```bash
kubectl get pods -o wide
kubectl describe pod <pod>          # 看事件：镜像拉取、调度、探针失败
kubectl logs <pod> --previous       # 看上一次崩溃日志
kubectl exec -it <pod> -- sh
kubectl get svc,ingress
kubectl top pod / node
```

## 常见坑

1. 没有设置 resources，Pod 被 OOMKilled 或挤占节点资源。
2. 探针配置不合理，服务启动慢导致反复重启。
3. 把配置直接写死在镜像里，环境切换需要重新构建。
4. 没有设置 PodDisruptionBudget，节点维护时服务全部中断。
5. 只看 Pod Running，不看 Service Endpoints 和 Ingress 是否真正打通。
