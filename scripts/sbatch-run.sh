#!/bin/bash
#SBATCH --job-name=iot-m1
#SBATCH --partition=cpudebug
#SBATCH --cpus-per-task=16
#SBATCH --mem=32G
#SBATCH --time=02:00:00
#SBATCH --output=%x-%j.out
#SBATCH --error=%x-%j.err

set -euo pipefail

export CARGO_HOME="$HOME/.cargo"
export RUSTUP_HOME="$HOME/.rustup"
export IOTORACLE_TOOLS="$HOME/.local/zk-iotoracle-m1"
export PATH="$CARGO_HOME/bin:$IOTORACLE_TOOLS/bin:$IOTORACLE_TOOLS/go/bin:$PATH"
export RUSTUP_TOOLCHAIN="${RUSTUP_TOOLCHAIN:-1.96.0}"
export IOTORACLE_RUN_DIR="${IOTORACLE_RUN_DIR:-$HOME/projects/zk-iotoracle-m1/evidence/runs/local}"

cd "$HOME/projects/zk-iotoracle-m1"

echo "===== node=$(hostname) date=$(date -Is) ====="
echo "===== args=$* ====="
echo "===== run_dir=$IOTORACLE_RUN_DIR ====="
echo "cpus=$(nproc)"
free -m | head -2

echo "===== begin ====="
bash scripts/run-m1.sh "$@"
rc=$?
echo "===== done rc=$rc at $(date -Is) ====="
exit $rc
