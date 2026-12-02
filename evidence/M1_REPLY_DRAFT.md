# Draft reply to Dr. Oswaldo — M1 pilot status (2026-12-02)

> Paste into an email; adjust greeting/signature as needed.
> Attach: `evidence/M1_EVIDENCE_2026-12-02.md` (or the `evidence/runs/local/` folder).

---

Dear Dr. Oswaldo,

Thank you for checking in. Here is the M1 status, point by point, with measured numbers.

**1. The two test cases are built and cross-checked.**
`numeric` covers 64 temperature slots with the fixed schedule in `fixtures/numeric.json`;
the public result is `kind = 1`, `payload = 20315 m°C` (mean 20.315 °C), `coverage = 64`.
`source_missing` marks the slot at zero-based index 17 as MISSING and proves that the marker
is inside the registered Merkle tree; the public result is `kind = 2`, `payload = 17`,
`coverage = 0`. Both fixtures are generated deterministically by `scripts/fixtures.py`, and
the expected ABI encoding is independently reproduced by the Rust reference
(`cargo test -p iotoracle-protocol`, 3 tests passed) and by the Python generator. The two
encodings agree byte for byte.

**2. Real zero-knowledge proofs are generated and verified locally.**
Both cases were proven with SP1 6.10.0 in `cpu_groth16` mode (no mock prover, no external
proving service) and verified with the SDK before being written to disk; `proof.json`
records `verified_locally = true`. Proof bytes are 356 bytes of EVM-encodable Groth16 data
(`proof.bin` 2,014 bytes including SP1 framing), and both proofs share the same program
verifying key `0x0099b31c…41acbc`.

**3. The proofs are accepted by the contract on a local chain.**
`evm/check.mjs` compiles `IoTOracle.sol` with solc 0.8.28, deploys the pinned SP1 Groth16
verifier (`v6.1.0`, contracts commit `d3629729`) on a disposable Anvil chain (id 31337), and
submits both proofs:
- `numeric` → `NumericAccepted`, gas 287,895, tx `0x41e53a52…4f36c3`
- `source_missing` → `SourceMissingAccepted`, gas 287,996, tx `0xf3de7658…e54952`

After submission the contract stores `outcome = kind`, `numericResults = 20315` and
`missingSlots = 17`, i.e. the on-chain state matches the public values.

**4. Deliberate cheating tests are implemented and all reject.**
For each case we mutate the public values and the proof: changed task digest, changed
Merkle root, wrong chain id, wrong contract address, changed payload, changed kind,
single-byte-flipped proof, and a replayed nonce. All **16/16** variants revert with
`CALL_EXCEPTION`; only the genuine proof for the matching registration is accepted, and a
replay of an accepted proof is rejected.

**5. Early timing and memory measurements (single machine, CPU-only).**

| | numeric | source_missing |
|---|---|---|
| guest cycles (execute) | 880,193 | 96,215 |
| execute wall time | 0.046 s | 0.023 s |
| setup | 5.4 s | 12.7 s |
| Groth16 prove | 1456.3 s (24.3 min) | 2104.4 s (35.1 min) |
| SDK verify | 0.47 s | 0.54 s |
| peak RSS | 26.85 GiB | 25.90 GiB |
| on-chain verification | 287,895 gas | 287,996 gas |

Hardware: 16 logical cores, 32 GiB RAM, x86_64 Linux (WSL2). Proof generation is
CPU-bound and memory-hungry; the numbers above are single-run and should be treated as
upper bounds for this machine class.

**Note on cluster resources.** HPC access for this project has already been approved, but the
cluster cannot run this workload yet. Both blockers are on the infrastructure side, not on the
research side: (a) the Slurm association for my account currently has no QoS attached, so every
`sbatch` is rejected before queuing with `Invalid qos specification` — this looks like a
provisioning step that still needs to be completed by the cluster administrators; and (b) the
login and build nodes run Rocky Linux 8.6 (glibc 2.28) while the SP1 guest toolchain requires
glibc ≥ 2.34, and the available `glibc` modules top out at 2.32. The project is already staged
on the cluster (`~/projects/zk-iotoracle-m1`) together with the SP1 circuit artifacts, so moving
the two proving jobs there is a matter of completing the QoS assignment and providing either a
container image with a newer glibc or a node with a newer OS image. In the meantime the results
above were produced end-to-end on my own machine, and they are directly comparable.

Everything here is reproducible from the repo: `scripts/run-m1.sh reference|build|execute|
prove` for the proving pipeline, and `node evm/check.mjs` for the contract side. A full
evidence bundle (hashes, `/usr/bin/time -v` output, proofs, contract receipts) is attached.

Best regards,
Yu Liu

---

## One-line answers if a short reply is preferred

1. Yes — both cases built and cross-checked (numeric: 64 slots, mean 20.315 °C; missing: slot 17).
2. Yes — two real SP1 Groth16 proofs, SDK-verified locally (356-byte EVM proof each).
3. Yes — both accepted on local Anvil; 287,895 / 287,996 gas.
4. Yes — 16/16 tampered or replayed variants rejected.
5. Yes — prove 24.3 / 35.1 min, peak RSS 26.9 / 25.9 GiB, execute 46 / 23 ms.
   HPC access is approved, but the QoS is not yet attached to my Slurm association and the
   cluster OS ships an older glibc; everything above ran locally in the meantime.
