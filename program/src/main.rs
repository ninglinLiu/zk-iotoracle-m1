#![no_main]

use iotoracle_protocol::{evaluate, Input};

sp1_zkvm::entrypoint!(main);

pub fn main() {
    let input = sp1_zkvm::io::read::<Input>();
    let output = evaluate(&input).expect("invalid IoT witness");
    sp1_zkvm::io::commit_slice(&output.abi_encode());
}
