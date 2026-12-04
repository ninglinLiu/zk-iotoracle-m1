# GPU 证明尝试记录（2026-12-04）

> 结论先写：**在这台集群上跑不通 SP1 CUDA prover**，卡在基础设施，不在我们的代码。
> 但**不需要 GPU**——集群 CPU 已经把两份证明压到 5.5–6 分钟，远低于 30 分钟目标。

---

## 1. 三次尝试与各自的第一处可执行错误

| # | 作业号 | 队列 | 做法 | 结果 | 根因 |
|---|---|---|---|---|---|
| 1 | 3286228 | gpudebug | 原生跑 CUDA 版宿主 | 失败 | 脚本把 `LD_LIBRARY_PATH` 覆盖了，`sp1-gpu-server` 找不到 `libcudart.so.12` |
| 2 | 3286495 | gpudebug | 同上，改为追加 `LD_LIBRARY_PATH` | 失败 | `sp1-gpu-server` 是预编译二进制，**要求 glibc ≥ 2.34**，宿主是 2.28 |
| 3 | 3286591 | gpudebug | 把证明放进 Ubuntu 24.04 容器（glibc 2.39）+ `singularity --nv` | 失败 | 容器里 **没有 GPU**：集群没装 `nvidia-container-cli`，`--nv` 无法注入设备；且 `/usr/lib64/libcuda.so.1` 不存在 |

### 尝试 2 的原始报错

```
<home>/.sp1/bin/sp1-gpu-server: /lib64/libc.so.6:
  version `GLIBC_2.32' not found (required by sp1-gpu-server)
  version `GLIBC_2.33' not found
  version `GLIBC_2.34' not found
Failed to create the CUDA prover impl: CudaClientError: Connect(Os { code: 2 })
Context: "Could not connect to `sp1-gpu-server` socket"
```

### 尝试 3 的原始报错

```
sp1-gpu/crates/cuda/src/task.rs:195: called `Result::unwrap()` on an `Err` value:
  Other(CudaRustError: CUDA driver version is insufficient for CUDA runtime version)
```

容器外核查：

```
$ command -v nvidia-container-cli
  （缺失）
$ ls /usr/lib64/libcuda.so.1
  （不存在）
$ nvidia-smi
  Driver Version: 565.77   CUDA Version: 12.7      ← 驱动本身完全够新
```

---

## 2. 这两个约束互相锁死

- **原生跑**：`sp1-gpu-server`（SP1 官方预编译）要 glibc ≥ 2.34，集群是 2.28 → 起不来。
- **容器跑**（glibc 2.39 能满足）：容器拿不到 GPU，因为 `singularity --nv` 依赖
  `nvidia-container-cli`（未安装），且驱动库不在标准路径。

要打通，需要管理员做其中一件：

1. 安装 `nvidia-container-toolkit`（提供 `nvidia-container-cli`），让 `singularity --nv` 可用；
2. 或者提供一个**自带 glibc ≥ 2.34** 且能访问 GPU 的运行环境（例如用 `--nv` 的老版
   `sp1-gpu-server`，或让 SP1 支持 musl/静态链接版本）。

已把这一点作为给 HPC 团队的具体技术问题记录下来（可以直接转给管理员）。

---

## 3. 但 GPU 并不是必需的 —— 集群 CPU 已经远超目标

导师第 4 问的靶子是"每份 64 行证明 ≤ 30 分钟"：

| 环境 | numeric | source_missing | 相对 30 分钟 |
|---|---|---|---|
| 本机 WSL（16 核 / 32 GB） | 1456.3 s = **24.3 min** | 2104.4 s = **35.1 min** | 一个达标、一个超标 |
| 集群 gpu4090（16 核，CPU proving） | 338.5 / 335.7 / 346.6 s = **5.6–5.8 min** | 331.9 s = **5.5 min** | **两个都远低于 30 分钟** |

也就是说：**只要把作业放到集群的 CPU 上，导师的 30 分钟指标就已经满足**，
而且是靠纯 CPU、无需任何 GPU 特性。GPU 最多是"再快一点"的优化，不是达标的必要条件。

---

## 4. 复现方式

```bash
# 这条能跑（集群 CPU，已验证三次）
sbatch scripts/slurm-m1-prove.sbatch numeric r1

# 这条目前跑不通（原因是上面两个基础设施约束）
sbatch -p gpudebug --qos=gpudebug --gres=gpu:1 scripts/slurm-m1-cuda.sbatch
```

CUDA 版代码改动（已在主工程里，默认关闭不影响标准构建）：

```toml
# host/Cargo.toml
[features]
cuda = ["sp1-sdk/cuda"]
```

```rust
// host/src/main.rs
#[cfg(feature = "cuda")]
let client = ProverClient::builder().cuda().build();
#[cfg(not(feature = "cuda"))]
let client = ProverClient::builder().cpu().build();
```

构建命令：`cargo build --release --features cuda -p iotoracle-host`（在 GPU 节点上，
先 `module load cuda/12.6.0-gcc-13.1.0-65s2yve`）。**这一步本身是成功的**——
46 MB 的 CUDA 版二进制编译通过，只是运行时卡在 glibc 与驱动注入。
