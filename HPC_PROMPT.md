# 可直接发给已经登录 HPC 的终端助手

我已通过学校批准的账号登录 HPC。请帮我跑 zk-IoTOracle 的 M1 小试验，目标是拿到真实证据，能向导师汇报。使用 Slurm 正式计算节点和项目账号，不在登录节点编译或证明。项目包在我的本机 `<repo>`。如果你能访问本机，把源码目录传到 HPC 的项目工作目录，排除 `target`、`node_modules` 和 `evidence/runs`。如果你只能操作 HPC，请先做第 1 步，告诉我已确认的上传目录。

1. 先只读确认当前账号能用的 partition、QoS、核数、内存上限、walltime、工作目录的空间和软件模块。查看 `sinfo`、`scontrol show partition`、`squeue -u "$USER"`，能访问时再查询自己的 Slurm association。记录实际环境及限制。只在规则允许的队列提交；若正常 CPU 队列权限不足，反馈实际错误，不反复试配额。
2. 优先用 CPU。SP1 SDK/CLI 使用 v6.10.0，宿主 Rust 用 1.96.0，检查 `cargo prove`、Succinct Rust 工具链、Go、`protoc`、`libclang`（Gnark FFI 构建需要）、Python 3 和 GNU time。项目的 `scripts/bootstrap-wsl.sh` 是 x86_64 Linux 用户目录安装脚本，可在集群规则允许时参考。优先用集群现有模块或用户目录工具链，无需 sudo。能联网的受允许节点只下载依赖，计算任务通过 `sbatch` 跑。从项目根目录用 `scripts/hpc-job.sh` 作提交脚本，依次传入 `reference`、`build`、`execute numeric`、`execute source_missing`。保留 ELF、固定依赖版本和日志，区分 guest 执行与证明生成。
3. 在满足权限的正规 CPU 队列，先只提交一个证明作业。建议请求 16 个 CPU 核、32 GiB RAM 和 2 小时时限，按集群实际限制调整，先跑 `scripts/hpc-job.sh prove numeric`。成功后再串行跑 `scripts/hpc-job.sh prove source_missing`。脚本使用显式 CPU 后端并在本地验证真实 Groth16。两个用例分别应得 64 个槽的平均温度 `20315 m°C` 和已登记树里从 0 数的第 `17` 个缺失槽。只有真实 proof bytes 和 SDK 验证均通过，才计为成功。构建、执行、证明使用同一个 `IOTORACLE_RUN_DIR`，Slurm 提交脚本默认 `evidence/runs/hpc`。依赖缓存及构建建议放在可用的 scratch 或项目工作区。不要启用 mock、第三方证明网络或额外付费资源。
4. 作业结束后保留实际命令、`environment.txt`、`build.sha256`、每个用例的 `execution.json`、`proof.bin`、`proof.json`、`sha256.txt`、详细 `.log` 和 `/usr/bin/time -v` 结果。可用时附 `sacct -j <job_id> --format=JobID,State,Elapsed,AllocCPUS,MaxRSS,ExitCode`，记录作业号及峰值内存。将 `evidence/runs/hpc/` 中的两份证明和上述记录回传本机，用于同一计划下的本地合约验证。共享前检查文件仅来自合成试验，去掉凭证及集群私有信息。
5. 回传一份五项状态：两个用例、真实证明的本地生成与验证、合约提交、错误输入测试、耗时/内存。明确哪些跑完，哪些暂未运行，失败处附第一条可操作错误及原始日志。合约步骤由本机拿到真实证明后执行。任何结果都按实测填写。
