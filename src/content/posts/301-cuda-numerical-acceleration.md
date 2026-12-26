---
title: "CUDA 数值计算加速笔记：kernel 合并、访存与显存优化"
published: 2026-10-10
description: "面向批量数值计算的 CUDA 优化笔记：线程层次与访存合并、kernel 合并与算子融合、pinned memory 异步拷贝、混合精度与分块归约，以及正确性校验。"
tags:
  - "CUDA"
  - "GPU"
  - "kernel融合"
  - "访存合并"
  - "数值计算"
category: "推理加速与部署"
---

批量资产估值、策略回测这类计算有一个共同点：单个任务不复杂，但任务数量多、数据规模大，CPU 串行处理会成为瓶颈。CUDA 优化通常从减少 kernel 启动次数、提高访存效率和控制显存占用入手。

## 执行模型与瓶颈

- Grid / Block / Thread：block 内线程可共享 shared memory 和同步，grid 之间不能直接同步。
- Warp 是调度单位（32 线程）；分支发散会让同一个 warp 串行执行不同路径。
- 显存带宽通常是首先遇到的瓶颈，计算能力反而常常没有跑满；优化前先用 Nsight Compute / Nsight Systems 确认是带宽、延迟还是 occupancy 问题。
- Host 与 Device 之间的传输要走 PCIe，频繁的小数据拷贝和隐式同步会把 GPU 时间吃掉。

## 访存合并与数据结构

连续线程访问连续地址时，显存事务可以合并；跨步访问会浪费带宽。

- 使用结构体数组（AoS）时，如果每个线程只取其中一个字段，容易产生跨步访问；把数据拆成多个字段数组（SoA），让同一字段连续存放。
- 输入输出尽量使用连续内存，避免每行单独分配。
- 注意 32 字节/128 字节对齐，避免未对齐访问。
- 共享内存归约时避免 bank conflict：可以按线程索引加 padding，或使用交错寻址。

```cpp
// SoA：每个字段单独一个数组，按资产维度连续存放
// values[i], weights[i], factors[i] 连续，线程 i 读取第 i 个元素
__global__ void scale(const float* values, const float* factors, float* out, int n) {
    int i = blockIdx.x * blockDim.x + threadIdx.x;
    if (i < n) out[i] = values[i] * factors[i];
}
```

## Kernel 合并与算子融合

多个逐元素操作如果分别启动 kernel，每一步都要把结果写回 HBM 再读出来。把它们合并到一个 kernel 中，中间结果留在寄存器或 shared memory，可以显著减少访存和启动开销。

```text
未融合：a = x * k1; b = a + k2; c = relu(b)      // 3 次 kernel，6 次全局内存读写
融合后：c = relu(x * k1 + k2)                    // 1 次 kernel，2 次全局内存读写
```

对于「按资产计算，再跨资产汇总」的流程，可以让一个 block 负责一批资产：每个线程计算一个资产的中间值，再用 shared memory 做分块归约，最后只写回一个汇总结果，避免每个阶段都启动独立 kernel。

## 异步拷贝与显存控制

- 使用 `cudaHostAlloc` / `cudaMallocHost` 分配 pinned memory，配合 `cudaMemcpyAsync` 和多个 stream，让 H2D 拷贝、计算、D2H 拷贝重叠。
- 只有 pinned memory 才能保证异步拷贝真正异步；普通可分页内存可能被驱动退化为同步拷贝。
- 分块处理（tile）输入，控制同时驻留的中间张量大小；大数组可以按 chunk 迭代，避免显存峰值过高。
- 计算精度：存储可用 FP16/BF16 降低显存和带宽，但累加通常仍用 FP32，避免求和顺序导致的数值误差；涉及金融计算时要检查相对误差。
- 归约操作使用树形归约而不是让一个线程串行累加，减少串行依赖并提高并行度。

## 正确性与性能验证

- 先写 CPU 参考实现，随机生成小规模输入逐元素对比；关注相对误差、绝对误差和最大值位置。
- 用 CUDA Event 或 Nsight 计时，区分 kernel 时间、拷贝时间和端到端时间；测试前先 warm-up。
- 检查显存峰值（`cudaMemGetInfo` 或框架统计），确认没有泄漏。
- 对比不同实现时固定输入规模和 GPU 型号，记录优化前后数据和误差，而不是只给一个加速比。

## 一个实践案例

在批量资产估值与策略回测场景中，原始实现按资产逐个在 CPU 上计算，单批次 10 万级资产回测耗时约 15 分钟。优化过程包括：按资产维度划分 batch、合并高频估值/优化算子、调整为合并访存、使用 pinned memory + 异步拷贝隐藏传输开销，以及混合精度与分块归约控制显存。最终在单卡 RTX 4090 24GB 上耗时降到约 2 分钟（约 7 倍），显存峰值从 18GB 降到 9GB，结果相对误差小于 1e-6。

## 常见坑

1. 忽略隐式同步：`cudaMemcpy`（非异步）会等待设备完成，破坏流水线。
2. 线程数/块大小随意设置，occupancy 过低或寄存器溢出。
3. 用半精度累加大规模求和，误差超出业务容忍范围。
4. 只测 kernel 时间，不看端到端延迟和显存峰值。
5. 没有 CPU 对拍，边界索引写错导致越界或静默错误。
