#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
root="$PWD"
tools_dir="${IOTORACLE_TOOLS:-$HOME/.local/zk-iotoracle-m1}"
export PATH="$tools_dir/bin:$tools_dir/go/bin:$HOME/.cargo/bin:$PATH"
if [[ -f "$tools_dir/llvm/usr/lib/x86_64-linux-gnu/libclang-18.so.1" ]]; then
    export LIBCLANG_PATH="${LIBCLANG_PATH:-$tools_dir/llvm/usr/lib/x86_64-linux-gnu}"
    export LD_LIBRARY_PATH="$LIBCLANG_PATH${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
fi
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$HOME/.cache/zk-iotoracle-m1/target}"
export RUSTUP_TOOLCHAIN="${RUSTUP_TOOLCHAIN:-1.96.0}"
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}"
export RAYON_NUM_THREADS="${RAYON_NUM_THREADS:-${SLURM_CPUS_PER_TASK:-8}}"
export SP1_PROVER=cpu
run_dir="${IOTORACLE_RUN_DIR:-$root/evidence/runs/local}"
mkdir -p "$run_dir"
run_dir="$(realpath "$run_dir")"
elf="$run_dir/iotoracle.elf"

measure() {
    local label="$1"
    shift
    LC_ALL=C /usr/bin/time -v -o "$run_dir/$label.time.txt" "$@" 2>&1 | tee "$run_dir/$label.log"
}

case "${1:-}" in
    reference)
        measure fixture-generation python3 scripts/fixtures.py
        measure native-reference cargo test --locked -p iotoracle-protocol
        ;;
    build)
        {
            date -Is
            uname -smr
            rustc --version
            cargo prove --version
            rustup run succinct rustc --version
            go version
            protoc --version
            nproc
            free -m
        } | tee "$run_dir/environment.txt"
        if [[ ! -f Cargo.lock ]]; then cargo generate-lockfile; fi
        (
            cd program
            measure guest-build cargo prove build --locked --output-directory "$run_dir" --elf-name iotoracle.elf
        )
        measure host-build cargo build --release --locked -p iotoracle-host
        sha256sum "$elf" "$root/Cargo.lock" > "$run_dir/build.sha256"
        ;;
    execute|prove|verify)
        mode="$1" case_name="${2:-}"
        case "$case_name" in numeric|source_missing) ;; *) echo 'Specify numeric or source_missing.' >&2; exit 2 ;; esac
        measure "$case_name-$mode" "$CARGO_TARGET_DIR/release/iotoracle-host" \
            "$mode" "$elf" "$root/fixtures/$case_name.json" "$run_dir/$case_name"
        if [[ "$mode" == prove ]]; then
            (cd "$run_dir/$case_name" && sha256sum proof.bin proof.json > sha256.txt)
        fi
        ;;
    *) echo 'Usage: run-m1.sh reference|build|execute CASE|prove CASE|verify CASE' >&2; exit 2 ;;
esac
