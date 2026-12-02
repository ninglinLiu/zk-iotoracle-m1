#!/usr/bin/env bash
set -euo pipefail

project_dir="${IOTORACLE_PROJECT_DIR:-${SLURM_SUBMIT_DIR:-}}"
if [[ -z "$project_dir" || ! -f "$project_dir/scripts/run-m1.sh" ]]; then
    echo 'Submit from the project root or set IOTORACLE_PROJECT_DIR.' >&2
    exit 2
fi
export IOTORACLE_RUN_DIR="${IOTORACLE_RUN_DIR:-$project_dir/evidence/runs/hpc}"
export CARGO_BUILD_JOBS="${SLURM_CPUS_PER_TASK:-4}"
cd "$project_dir"
printf 'job=%s start=%s\n' "${SLURM_JOB_ID:-none}" "$(date -Is)"
bash scripts/run-m1.sh "$@"
printf 'job=%s end=%s\n' "${SLURM_JOB_ID:-none}" "$(date -Is)"
