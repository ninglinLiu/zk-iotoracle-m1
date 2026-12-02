#!/usr/bin/env bash
set -euo pipefail

tools_dir="${IOTORACLE_TOOLS:-$HOME/.local/zk-iotoracle-m1}"
mkdir -p "$tools_dir/bin" "$tools_dir/downloads"
export PATH="$tools_dir/bin:$tools_dir/go/bin:$HOME/.cargo/bin:$PATH"

fetch() {
    local url="$1" file="$tools_dir/downloads/$2"
    if [[ ! -s "$file" ]]; then
        curl --fail --location --silent --show-error --retry 2 --connect-timeout 12 --max-time 300 "$url" -o "$file.partial"
        mv "$file.partial" "$file"
    fi
}

setup_sp1() {
    fetch 'https://github.com/succinctlabs/sp1/releases/download/v6.10.0/cargo_prove_v6.10.0_linux_amd64.tar.gz' 'cargo-prove-v6.10.0.tar.gz'
    printf '%s  %s\n' '10394a834a0ab325b3736a74d0b7087274f2c6a66e2b38f96ecf3e9ecdf9e7b5' "$tools_dir/downloads/cargo-prove-v6.10.0.tar.gz" | sha256sum -c -
    tar -xzf "$tools_dir/downloads/cargo-prove-v6.10.0.tar.gz" -C "$tools_dir/bin"
    cargo prove --version
    if [[ -d "$HOME/.sp1" || -L "$HOME/.rustup/toolchains/succinct" ]]; then
        if [[ "${IOTORACLE_REFRESH_SP1:-0}" != 1 ]]; then
            echo 'Existing SP1 installation detected. Check its version and reuse it if compatible.' >&2
            echo 'The official installer replaces ~/.sp1. Use IOTORACLE_REFRESH_SP1=1 only for a disposable or backed-up installation.' >&2
            exit 2
        fi
    fi
    cargo prove install-toolchain
    rustup run succinct rustc --version
}

setup_compiler() {
    rustup toolchain install 1.96.0 --profile minimal
    fetch 'https://go.dev/dl/go1.24.7.linux-amd64.tar.gz' 'go1.24.7.linux-amd64.tar.gz'
    tar -xzf "$tools_dir/downloads/go1.24.7.linux-amd64.tar.gz" -C "$tools_dir"
    go version
    fetch 'https://github.com/protocolbuffers/protobuf/releases/download/v29.3/protoc-29.3-linux-x86_64.zip' 'protoc-29.3-linux-x86_64.zip'
    python3 -m zipfile -e "$tools_dir/downloads/protoc-29.3-linux-x86_64.zip" "$tools_dir/protoc"
    chmod +x "$tools_dir/protoc/bin/protoc"
    ln -sfn "$tools_dir/protoc/bin/protoc" "$tools_dir/bin/protoc"
    protoc --version
}

setup_libclang_ubuntu() {
    # Keep Ubuntu's build dependency in the project tool directory without apt install.
    cd "$tools_dir/downloads"
    apt-get -o Acquire::Retries=2 download libclang1-18 libllvm18
    for package in libclang1-18_*_amd64.deb libllvm18_*_amd64.deb; do
        dpkg-deb --extract "$package" "$tools_dir/llvm"
    done
    local lib_dir="$tools_dir/llvm/usr/lib/x86_64-linux-gnu"
    LD_LIBRARY_PATH="$lib_dir${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" ldd "$lib_dir/libclang-18.so.1"
}

case "${1:-}" in
    sp1) setup_sp1 ;;
    compiler) setup_compiler ;;
    libclang-ubuntu) setup_libclang_ubuntu ;;
    *) echo 'Usage: bootstrap-wsl.sh sp1|compiler|libclang-ubuntu' >&2; exit 2 ;;
esac
