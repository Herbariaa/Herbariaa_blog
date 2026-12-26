---
title: "C++ 动态库与 ctypes 封装笔记：C ABI 设计与跨语言调用"
published: 2026-11-25
description: "把 C++ 数值核心封装成动态库供 Python 调用的实践笔记：C ABI、extern \"C\"、内存与错误处理、ctypes 参数类型、跨平台构建和数值对拍。"
tags:
  - "C++"
  - "ctypes"
  - "动态库"
  - "C ABI"
  - "Python"
category: "推理加速与部署"
---

Python 适合做原型和业务编排，但计算密集的部分可能成为瓶颈。把核心逻辑写成 C++ 动态库、通过 ctypes 或 pybind11 暴露给 Python，是一种常见做法。ctypes 不需要额外编译绑定层，适合接口简单的数值函数。

## 接口设计原则

- 只暴露 C ABI：函数用 `extern "C"` 导出，避免 C++ 名称修饰导致的符号找不到。
- 参数用基本类型和指针：`int`、`double`、`const double*`、输出指针；不要把 `std::string`、`std::vector` 直接跨边界传递。
- 明确内存所有权：调用方分配输入和输出缓冲区，库函数只读写指定范围；库内部不保存调用方指针。
- 返回错误码（0 表示成功），输出结果通过指针写回；不要跨语言抛 C++ 异常。
- 输入校验在库入口完成：空指针、负数维度、非法范围都返回错误码。

```cpp
extern "C" int add_arrays(const double* a, const double* b,
                          double* out, int n) {
    if (!a || !b || !out || n <= 0) return 1;
    for (int i = 0; i < n; ++i) out[i] = a[i] + b[i];
    return 0;
}
```

## 编译与加载

```bash
# macOS
c++ -O3 -std=c++17 -shared -fPIC core.cpp -o libcore.dylib
# Linux
g++ -O3 -std=c++17 -shared -fPIC core.cpp -o libcore.so
```

```python
import ctypes
import numpy as np

lib = ctypes.CDLL("./libcore.dylib")
lib.add_arrays.argtypes = [
    ctypes.POINTER(ctypes.c_double),
    ctypes.POINTER(ctypes.c_double),
    ctypes.POINTER(ctypes.c_double),
    ctypes.c_int,
]
lib.add_arrays.restype = ctypes.c_int

a = np.array([1.0, 2.0], dtype=np.float64)
b = np.array([3.0, 4.0], dtype=np.float64)
out = np.empty_like(a)
rc = lib.add_arrays(
    a.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
    b.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
    out.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
    a.size,
)
if rc != 0:
    raise RuntimeError(f"native call failed: {rc}")
```

- 必须设置 `argtypes` / `restype`，否则指针可能被截断成 32 位整数，导致崩溃。
- numpy 数组使用 `float64` 且 C 连续内存（`np.ascontiguousarray`）；不要把 Python list 直接传指针。
- 动态库查找可以封装成自动探测 `.so` / `.dylib` 路径，找不到时回退到纯 Python 实现。

## 测试与性能

- **数值对拍**：用同一组随机输入分别运行 Python 参考实现和 C++ 实现，比较输出、目标值、约束满足情况和误差上界。
- **边界测试**：空数组、单元素、非法参数、极端数值；验证错误码而不是让进程崩溃。
- **性能测试**：在相同环境、相同输入下比较端到端耗时，包含 ctypes 调用和参数校验开销；小问题上 C++ 不一定更快。
- **内存检查**：使用 AddressSanitizer / Valgrind 检查越界和泄漏；Python 侧确保输出数组生命周期覆盖调用。

## 常见坑

1. 忘记 `extern "C"`，`CDLL` 找不到符号（`AttributeError`）。
2. 指针类型/维度错误导致段错误，进程直接退出。
3. 在库内部分配内存让 Python 释放，所有权不清；建议调用方分配输出。
4. 不同平台动态库后缀和编译参数不同，CI 要分别构建。
5. 只测性能不做数值对拍，精度或边界逻辑出错难以发现。

`invest-opt-engine` 就是这种结构：C++ 求解器导出 C ABI，Python 用 ctypes 调用，并与纯 Python 参考实现做随机问题对拍；具体数据和代码见[实现记录](/posts/401-invest-opt-engine-python-cpp/)。
