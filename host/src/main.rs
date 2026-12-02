use iotoracle_protocol::{evaluate, Input};
use sp1_sdk::{
    blocking::{ProveRequest, Prover, ProverClient},
    Elf, HashableKey, ProvingKey, SP1ProofWithPublicValues, SP1Stdin,
};
use std::{env, error::Error, fs, path::Path, time::Instant};

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = env::args().skip(1).collect();
    if args.len() != 4 || !matches!(args[0].as_str(), "execute" | "prove" | "verify") {
        return Err(
            "usage: iotoracle-host execute|prove|verify GUEST_ELF FIXTURE_JSON OUTPUT_DIR".into(),
        );
    }
    let mode = &args[0];
    let elf = Elf::from(fs::read(&args[1])?);
    let input: Input = serde_json::from_slice(&fs::read(&args[2])?)?;
    let output = Path::new(&args[3]);
    fs::create_dir_all(output)?;
    let expected = evaluate(&input).map_err(|error| format!("invalid fixture: {error:?}"))?;

    sp1_sdk::utils::setup_logger();
    let client = ProverClient::builder().cpu().build();
    let mut stdin = SP1Stdin::new();
    stdin.write(&input);
    let expected_bytes = expected.abi_encode();
    if mode == "execute" {
        let started = Instant::now();
        let (values, report) = client.execute(elf, stdin).run()?;
        if values.as_slice() != expected_bytes {
            return Err("guest execution did not produce the expected encoding".into());
        }
        let run = serde_json::json!({"mode": "execute_only", "seconds": started.elapsed().as_secs_f64(),
            "cycles": report.total_instruction_count(), "kind": expected.kind, "payload": expected.payload,
            "public_values": hex_string(values.as_slice())});
        fs::write(
            output.join("execution.json"),
            serde_json::to_vec_pretty(&run)?,
        )?;
        println!("{run}");
        return Ok(());
    }

    let setup_started = Instant::now();
    let key = client.setup(elf)?;
    let setup_s = setup_started.elapsed().as_secs_f64();
    let proving_started = Instant::now();
    let proof_file = output.join("proof.bin");
    let (proof, prove_s) = if mode == "prove" {
        let proof = client.prove(&key, stdin).groth16().run()?;
        (proof, Some(proving_started.elapsed().as_secs_f64()))
    } else {
        (SP1ProofWithPublicValues::load(&proof_file)?, None)
    };
    if proof.public_values.as_slice() != expected_bytes {
        return Err("proof public values differ from the expected encoding".into());
    }
    let proof_bytes = proof.bytes();
    if proof_bytes.is_empty() {
        return Err("refusing to report a proof with empty EVM proof bytes".into());
    }
    let verifying_started = Instant::now();
    client.verify(&proof, key.verifying_key(), None)?;
    let verify_s = verifying_started.elapsed().as_secs_f64();
    if mode == "prove" {
        proof.save(&proof_file)?;
    }
    let run = serde_json::json!({"mode": "cpu_groth16", "verified_locally": true,
        "kind": expected.kind, "payload": expected.payload, "coverage": expected.coverage,
        "program_vkey": key.verifying_key().bytes32().to_string(), "public_values": hex_string(&expected_bytes),
        "proof": hex_string(&proof_bytes), "proof_bytes": proof_bytes.len(),
        "setup_seconds": setup_s, "prove_seconds": prove_s, "verify_seconds": verify_s});
    let output_name = if mode == "prove" {
        "proof.json"
    } else {
        "verification.json"
    };
    fs::write(output.join(output_name), serde_json::to_vec_pretty(&run)?)?;
    println!(
        "local verification passed; public kind={}, payload={}",
        expected.kind, expected.payload
    );
    Ok(())
}

fn hex_string(bytes: &[u8]) -> String {
    format!("0x{}", hex::encode(bytes))
}
