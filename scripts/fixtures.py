"""Generate deterministic inputs and independent expected ABI values for the M1 pilot."""

import argparse
import hashlib
import json
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
N = 64
MISSING_SLOT = 17
DEFAULT_CONTRACT = "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512"


def write_json(path, obj):
    path.write_text(json.dumps(obj, indent=2) + "\n", encoding="utf-8")


def merkle(commitments):
    levels = [commitments]
    while len(levels[-1]) > 1:
        nodes = levels[-1]
        levels.append([
            hashlib.sha256(b"\x01" + nodes[i] + nodes[i + 1]).digest()
            for i in range(0, len(nodes), 2)
        ])
    return levels


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chain-id", type=int, default=31337)
    parser.add_argument("--contract", default=DEFAULT_CONTRACT)
    parser.add_argument("--out", type=Path, default=ROOT / "fixtures")
    args = parser.parse_args()
    contract = bytes.fromhex(args.contract.removeprefix("0x"))
    if len(contract) != 20 or not any(contract):
        parser.error("--contract must be a nonzero 20-byte address")
    args.out.mkdir(parents=True, exist_ok=True)
    spec = dict(device_id=1, channel_id=1, start_time=1735689600,
                interval_seconds=60, slot_count=N)
    packed = struct.pack(">IIQIHB", *spec.values(), 1)
    task = hashlib.sha256(b"zk-iotoracle/m1/task/v1\x00" + packed).digest()
    expectations = {}

    for kind, name in enumerate(("numeric", "source_missing"), start=1):
        values = [20000 + 10 * slot for slot in range(N)]
        rows = [dict(slot=i, missing=kind == 2 and i == MISSING_SLOT,
                     value_milli_c=val if kind == 1 or i != MISSING_SLOT else 0)
                for i, val in enumerate(values)]
        tree = merkle([
            hashlib.sha256(b"\x00" + task + struct.pack(
                ">HBi", row["slot"], row["missing"], row["value_milli_c"])).digest()
            for row in rows
        ])
        root = tree[-1][0]
        if kind == 1:
            witness = {name: rows}
            payload, coverage = sum(values) // N, N
        else:
            path = [list(nodes[(MISSING_SLOT >> depth) ^ 1])
                    for depth, nodes in enumerate(tree[:-1])]
            witness = {name: {"leaf": rows[MISSING_SLOT], "path": path}}
            payload, coverage = MISSING_SLOT, 0

        snapshot_id, nonce = kind, 100 + kind
        write_json(args.out / f"{name}.json", dict(
            spec=spec, root=list(root), snapshot_id=snapshot_id, chain_id=args.chain_id,
            contract=list(contract), nonce=nonce, witness=witness))
        fields = [kind, task, root, snapshot_id, N, payload, coverage,
                  args.chain_id, contract, nonce]
        abi = b"".join(x.to_bytes(32, "big", signed=x < 0) if isinstance(x, int)
                       else x.rjust(32, b"\x00") for x in fields)
        expectations[name] = dict(kind=kind, payload=payload, coverage=coverage,
                                  nonce=nonce, task_digest="0x" + task.hex(),
                                  root="0x" + root.hex(), public_values="0x" + abi.hex())

    write_json(args.out / "expected.json", expectations)
    print("numeric: 64 slots, mean = 20315 m°C (20.315 °C)")
    print("source_missing: authenticated marker at zero-based slot 17")


if __name__ == "__main__":
    main()
