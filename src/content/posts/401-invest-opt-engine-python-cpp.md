---
title: 用 Python 和 C++ 实现带约束的均值-方差优化
published: 2026-12-26
updated: 2026-12-28
description: invest-opt-engine 的实现记录：均值-方差 QP 的投影梯度求解、FISTA 自适应重启、Python 与 C++ 双实现对拍，以及 OSQP / Clarabel 对比与回测结果。
tags:
  - 数值优化
  - C++
  - 投资组合
category: 项目复盘
pinned: true
---

投资组合优化中的均值-方差模型，通常写成带预算约束和持仓上下限的二次规划。这个项目用 Python 实现了一份参考求解器，又用 C++17 写了同样的算法，通过 ctypes 提供给 Python 调用，另外提供 FastAPI 接口和滚动回测。

项目地址：[Herbariaa/invest-opt-engine](https://github.com/Herbariaa/invest-opt-engine)。

## 问题定义

给定 $n$ 个资产的期望收益 $\mu$、年化协方差 $\Sigma$、风险厌恶系数 $\lambda$，以及每个资产的持仓上下限 $l_i, u_i$：

$$
\min_{w}\ \tfrac12 w^\top \Sigma w - \lambda \mu^\top w
\qquad \text{s.t.}\quad \sum_{i=1}^{n} w_i = 1,\quad l_i \le w_i \le u_i .
$$

默认 $l_i=0$ 表示不做空，$u_i=1$ 表示不限制单个资产的权重上限。这是一个带箱约束的凸二次规划，可行域是单位单纯形和盒约束的交集。

项目只处理预算约束和箱约束。行业集中度、换手上限、因子暴露等约束需要更通用的锥规划求解器，不在当前实现范围内。

## 用投影处理约束

直接求解带约束的二次规划需要处理不等式约束。另一种做法是每步先做无约束梯度更新，再投影回可行域。常见错误是先裁剪、再归一化，这样得到的点一般不是原问题的欧氏投影，也无法用 KKT 条件检查最优性。

对任意向量 $v$，欧氏投影定义为

$$
\Pi(v) = \arg\min_{\sum w_i = 1,\ l_i \le w_i \le u_i} \tfrac12 \|w - v\|_2^2 .
$$

引入预算约束的拉格朗日乘子后，解可以写成

$$
w_i(\tau) = \mathrm{clip}(v_i - \tau,\ l_i,\ u_i).
$$

$w_i(\tau)$ 关于 $\tau$ 单调不增，所以 $\sum_i w_i(\tau)$ 也单调不增。二分可以找到满足 $\sum_i w_i(\tau)=1$ 的 $\tau$。求解前需要检查 $\sum_i l_i \le 1 \le \sum_i u_i$ 是否成立。Python 和 C++ 实现都做 100 次二分。

处理完约束后，梯度步面对的目标是光滑的，其梯度为

$$
g(w) = \Sigma w - \lambda \mu .
$$

## 步长、加速与收敛判断

目标函数的梯度 Lipschitz 常数为 $\Sigma$ 的最大特征值 $L$，步长取 $1/L$。代码用幂迭代估计 $L$（最多 200 次；$\Sigma$ 半正定时收敛到最大特征值，零矩阵则使用步长 1）。

在这个步长下使用 FISTA 的 Nesterov 加速，并加入两种重启条件：

1. 候选点的目标值比当前点差（超过 $10^{-12}$）时，放弃这一步的动量，退回普通投影梯度步；
2. 当 $(y - w^+)^\top (w^+ - w) > 0$ 时，说明动量方向与进展方向相反，重置动量。

收敛判据是相邻两次迭代的权重最大变化小于 `tol=1e-9`，单次求解最多迭代 5000 次。结果中返回 `iterations`、`converged`，以及由投影梯度映射计算的 KKT 残差：

```text
kkt = max |w − Π(w − step · (Σw − λμ))| / step
```

## Python 与 C++ 两份实现

`optengine/cpp/solver.cpp` 用 C++17 实现了与 Python 版本相同的投影二分、幂迭代、FISTA 循环和重启逻辑，只暴露一个 C ABI 函数。Python 通过 `ctypes` 加载 `liboptengine.dylib`（macOS）或 `.so`（Linux）。`backend="auto"` 在动态库存在时使用 C++，否则回退到 Python；`backend="native"` 在找不到动态库时直接报错。

两份实现使用同一个算法，因此可以在随机问题上直接比较数值结果。测试套件中固化了 25 组随机问题（2–18 个资产，随机风险厌恶系数和协方差），要求权重最大差小于 `1e-7`。另外做过一轮 60 组随机问题（2–19 个资产）的检查：

| 指标 | 结果 |
| --- | ---: |
| 权重最大绝对差 `|w_python − w_native|` | 2.22e-16 |
| 独立 KKT 残差最大值 | 9.38e-10 |
| 未收敛问题数 | 0 / 60 |

## 示例运行结果

示例数据为 1000 期 × 8 资产的一因子合成收益（seed=2026），协方差向对角线收缩后年化，上下限为 `[0, 0.35]`，$\lambda=2.0$。运行 `python examples/demo.py` 的输出：

```text
python: iterations=6 converged=True objective=-0.40988063
        return=0.2152 vol=0.2023 sharpe=1.0637 kkt=0.00e+00
native: iterations=6 converged=True objective=-0.40988063
        return=0.2152 vol=0.2023 sharpe=1.0637 kkt=0.00e+00
max |w_python - w_native| = 0.00e+00
weights (native): [0.0, 0.0, 0.0, 0.35, 0.0, 0.3, 0.0, 0.35]
median solve latency over 300 calls: python=1.310 ms, native=0.204 ms, speedup=6.41x
```

环境为 Apple M4 Pro / macOS 27.3.1 / Apple clang 21 `-O3`。计时包含参数校验、幂迭代和 ctypes 调用开销，取 300 次求解的中位数。

这个 6.41× 只适用于上述小规模示例。问题只有 8 个资产，6 次迭代即收敛；C++ 的耗时优势中，有相当一部分来自 Python 层的循环、numpy 小矩阵操作和参数校验的固定成本。资产数、约束紧度和协方差条件数变化后，比例也会变化。在更大规模的问题上，求解器选择和热启动通常比语言切换更重要。

回测参数为 lookback=120、每 20 期调仓、单边换手费率 10 bps。合成数据上的结果：

| 指标 | 数值 |
| --- | ---: |
| 年化收益 | 19.37% |
| 年化波动 | 18.17% |
| Sharpe | 1.0663 |
| 最大回撤 | 16.48% |
| 调仓次数 / 总换手 / 总成本 | 44 / 23.79 / 0.0238 |

回测模型比较简单：日频收益、按换手线性收费，没有冲击成本、滑点、涨跌停、整手、税费和行业约束。这里的数字只用于确认回测流程可以运行，不能用于判断策略在真实市场中的表现。

## 已知限制与后续计划

当前仓库不包含 CUDA、TensorRT 或 vLLM 代码。实现范围是 Python 参考求解器、C++ 动态库和 FastAPI 服务。

尚未完成的部分：

- 行业或因子暴露约束、换手上限（OSQP / Clarabel 对比已在 v0.2.0 完成，见下文）；
- 热启动和 activity-set 精修，用于改善病态协方差下的收敛速度；
- 批量或在线求解、增量协方差更新，替代当前 Python 层的回测算术循环；
- 完整的 Ledoit-Wolf 常量相关目标，以及对厚尾、非同步交易的处理（当前使用向对角线收缩和高斯近似方差）。

## 仓库

- 源码、测试与示例：[Herbariaa/invest-opt-engine](https://github.com/Herbariaa/invest-opt-engine)
- 本地运行：`make && pip install -e ".[dev]" && pytest && python examples/demo.py`
- 28 个测试，覆盖投影、KKT 残差、边界条件、退化情形、协方差收缩、回测、FastAPI 接口和 QP 求解器对比

## 2026-12-28 更新：与 OSQP / Clarabel 的 60 题对比

v0.2.0 新增了 `optengine/solver_benchmark.py` 与可选依赖 `[bench]`（osqp / clarabel / scipy），把同一组随机均值-方差 QP 交给 Python FISTA、C++ FISTA、OSQP 与 Clarabel 求解：

```bash
pip install -e ".[bench]"
python -m optengine.solver_benchmark --problems 60 --repeats 3 \
  --out results/qp_solver_benchmark.json
```

60 组问题、2–20 个资产、固定种子 `20261228`、随机风险厌恶系数；计时为单次「设置 + 求解」的中位数（重复 3 次，不做 warm start）。环境：Apple M4 Pro / Python 3.12.8 / numpy 2.5.5 / OSQP 1.1.3 / Clarabel 0.11.1 / SciPy 1.18.1。

| 求解器 | 中位耗时 | 平均耗时 | P95 耗时 | 最大约束违反 | 最大 KKT 残差 | 最大目标值差 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Python FISTA | 1.451 ms | 2.257 ms | 5.345 ms | 1.78e-15 | 4.04e-11 | 5.55e-16 |
| C++ FISTA（native） | 0.325 ms | 0.357 ms | 0.584 ms | 1.11e-15 | 4.04e-11 | 0 |
| OSQP | 0.395 ms | 0.437 ms | 0.618 ms | 2.22e-16 | 3.85e-17 | 4.44e-16 |
| Clarabel | 0.183 ms | 0.194 ms | 0.302 ms | 1.87e-10 | 7.13e-07 | 5.51e-10 |

结果说明：

1. 在这个小规模问题上，C++ FISTA 与 OSQP 速度接近（中位数 0.325 vs 0.395 ms），Clarabel 更快（0.183 ms）；四者目标值差都在 1e-9 以内，说明求解的是同一个 QP。
2. KKT 残差差异比目标值更明显：OSQP 最小（3.85e-17），Clarabel 最大（7.13e-7），与停止准则和精度设置有关；不能只看目标值接近。
3. 没有 warm start，问题规模小、约束结构简单；结果只说明当前实现与成熟求解器在同一量级，不代表大规模或复杂约束下的性能。需要行业暴露、换手等一般线性约束时，OSQP / Clarabel 更合适；当前 FISTA 路径仍只支持预算 + 箱约束。
4. 原始逐题结果见仓库 [`results/qp_solver_benchmark.json`](https://github.com/Herbariaa/invest-opt-engine/blob/main/results/qp_solver_benchmark.json)。
