# zk-IoTOracle M1 pilot

This pilot covers one synthetic single-channel temperature window with 64 ordered slots. The complete window yields an integer mean of 20,315 millidegrees Celsius. The second fixture proves membership of the source's committed `MISSING` marker at zero-based slot 17. The missing claim says what the registered snapshot contains.

Python computes the expected root, result and 320 public-value bytes without calling Rust. The Rust protocol library is used by the SP1 guest. The application contract pins the SP1 verifier and program key, verifies the proof against the exact encoded public values and accepts one outcome per registered nonce. Leaves and internal nodes have distinct SHA-256 prefixes. Both branches bind the task, snapshot, chain, contract and nonce. The fixtures are synthetic and public.

On x86-64 Linux use SP1 6.10.0, Rust 1.96.0, the corresponding `succinct` toolchain, Go, `protoc`, `libclang`, Python 3 and GNU time. Use the system or cluster `libclang` when available. On Ubuntu 24.04 the `libclang-ubuntu` bootstrap step stages the libraries in the user's project tools directory. Run one proof process at a time. The saved `Cargo.lock` fixes dependency resolution. On Slurm submit `scripts/hpc-job.sh` from this directory using your permitted partition, account and resource limits. See `HPC_PROMPT.md` for the batch order and evidence checklist.

```bash
bash scripts/run-m1.sh reference
bash scripts/run-m1.sh build
bash scripts/run-m1.sh execute numeric
bash scripts/run-m1.sh execute source_missing
bash scripts/run-m1.sh prove numeric
bash scripts/run-m1.sh prove source_missing
```

`reference` checks the Python/Rust result and nine rejected input variations. `execute` runs the compiled guest and records instruction count. `prove` generates a CPU Groth16 proof, independently invokes the SDK verification method and saves the encoded proof, public inputs and measurements. The run directory can be selected with `IOTORACLE_RUN_DIR`. Keep it constant during build, execute and prove.

After both `proof.json` files exist, use Node.js and a local Anvil binary for the contract check. On Windows `scripts/install-anvil-windows.ps1` installs a checksum-pinned copy into the user tools directory and prints its path. Set `IOTORACLE_ANVIL_BIN` to that path if Anvil is absent from `PATH`.

```bash
cd evm
npm ci --ignore-scripts
npm run compile
npm run verify -- ../evidence/runs/local
```

The verifier script launches a fresh loopback Anvil chain, using its development signer and no external network RPC. The fixture uses chain ID 31337 and the deterministic second deployment address. The script checks this binding before submission and saves actual receipts and rejection results to `anvil-results.json`. For proofs returned from HPC use the corresponding run directory. This pilot covers a local contract run. A separately registered application domain is required for a public testnet.

## Evidence bundle (M1 pilot, 2026-12-02)

Everything under `evidence/runs/local/` was produced by the commands above on a single
16-core / 32 GiB x86_64 machine.

| Path | Contents |
|---|---|
| `evidence/M1_EVIDENCE_2026-12-02.md` | all measured numbers, hashes and receipts in one page |
| `environment.txt` | toolchain and machine snapshot |
| `build.sha256` | guest ELF and Cargo.lock hashes |
| `iotoracle.elf` | compiled guest program (198,664 B) |
| `numeric/proof.bin`, `numeric/proof.json` | real SP1 Groth16 proof and metadata, case 1 |
| `source_missing/proof.bin`, `source_missing/proof.json` | same for case 2 |
| `*/execution.json` | execution-only result and instruction count |
| `*/verification.json` | independent SDK verification of the stored proof |
| `anvil-results.json` | contract acceptance receipts and the 16 rejected variants |
| `*.time.txt` | `/usr/bin/time -v` output (wall clock, peak RSS) |

Measured: prove 24.3 min / 35.1 min, peak RSS 26.9 GiB / 25.9 GiB, on-chain verification
287,895 / 287,996 gas, execute 46 ms / 23 ms.

Both proofs are CPU Groth16 (`SP1_PROVER=cpu`), verified by the SDK before being saved and
re-verified afterwards by loading them from disk.
