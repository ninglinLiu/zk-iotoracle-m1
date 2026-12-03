import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { AbiCoder, ContractFactory, JsonRpcProvider } from 'ethers';
import solc from 'solc';

const here = dirname(fileURLToPath(import.meta.url));
const sources = { 'IoTOracle.sol': { content: await readFile(join(here, 'IoTOracle.sol'), 'utf8') } };
const abi = AbiCoder.defaultAbiCoder();
const types = ['uint8', 'bytes32', 'bytes32', 'uint64', 'uint16', 'int64', 'uint16', 'uint64', 'address', 'uint64'];
const pinnedContracts = 'd3629729c3216eb51bd4859d027a8eb729399fa4';
const verifierVersions = { '0x0e78f4db': 'v6.0.0', '0x4388a21c': 'v6.1.0' };

function compile() {
    const output = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources,
        settings: { optimizer: { enabled: true, runs: 200 }, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
    const errors = output.errors?.filter(({ severity }) => severity === 'error') ?? [];
    if (errors.length) throw new Error(errors.map(({ formattedMessage }) => formattedMessage).join('\n'));
    return output.contracts;
}

if (process.argv.includes('--compile-only')) {
    compile();
    console.log(`IoTOracle.sol compiled with ${solc.version()}`);
} else {
    const runDir = resolve(process.argv[2] ?? join(here, '../evidence/runs/local'));
    const names = ['numeric', 'source_missing'];
    const expected = JSON.parse(await readFile(join(here, '../fixtures/expected.json'), 'utf8'));
    const proofs = await Promise.all(names.map(async (name) => {
        const p = JSON.parse(await readFile(join(runDir, name, 'proof.json'), 'utf8'));
        assert.equal(p.mode, 'cpu_groth16');
        assert.equal(p.verified_locally, true);
        assert.equal(p.public_values, expected[name].public_values);
        return p;
    }));
    const selector = proofs[0].proof.slice(0, 10);
    const version = verifierVersions[selector];
    assert.ok(version, `No pinned verifier for selector ${selector}`);
    assert.ok(proofs.every(p => p.proof.startsWith(selector) && p.program_vkey === proofs[0].program_vkey));
    for (const path of ['ISP1Verifier.sol', `${version}/SP1VerifierGroth16.sol`, `${version}/Groth16Verifier.sol`]) {
        const url = `https://raw.githubusercontent.com/succinctlabs/sp1-contracts/${pinnedContracts}/contracts/src/${path}`;
        const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
        if (!response.ok) throw new Error(`Cannot retrieve pinned SP1 verifier file: ${path} HTTP ${response.status}`);
        sources[path] = { content: await response.text() };
    }
    const compiled = compile();
    // One disposable chain. The default signer is an Anvil development account.
    const port = process.env.IOTORACLE_ANVIL_PORT ?? '18545';
    const anvil = spawn(process.env.IOTORACLE_ANVIL_BIN ?? 'anvil',
        ['--host', '127.0.0.1', '--port', port, '--chain-id', '31337', '--silent'],
        { stdio: 'inherit', windowsHide: true });
    let startupError;
    anvil.once('error', error => { startupError = error; });
    const provider = new JsonRpcProvider(`http://127.0.0.1:${port}`, 31337, { staticNetwork: true, cacheTimeout: -1 });
    try {
        let accounts;
        for (let trial = 0; trial < 30; trial++) {
            if (startupError) throw startupError;
            if (anvil.exitCode !== null) throw new Error('Disposable Anvil process exited');
            try { accounts = await provider.send('eth_accounts', []); break; } catch { await sleep(200); }
        }
        assert.ok(accounts?.length, 'Anvil did not start');
        const signer = await provider.getSigner(0);
        assert.equal(await provider.getTransactionCount(await signer.getAddress()), 0);
        const deploy = async (artifact, ...args) => {
            const contract = await new ContractFactory(artifact.abi, artifact.evm.bytecode.object, signer).deploy(...args);
            await contract.waitForDeployment();
            return contract;
        };
        const verifier = await deploy(compiled[`${version}/SP1VerifierGroth16.sol`].SP1Verifier);
        assert.equal((await verifier.VERIFIER_HASH()).slice(0, 10), selector);
        const app = await deploy(compiled['IoTOracle.sol'].IoTOracle, await verifier.getAddress(), proofs[0].program_vkey);
        const variantsRejected = [];
        const accepted = [];
        const expectRevert = async (label, call) => {
            await assert.rejects(call, { code: 'CALL_EXCEPTION' });
            variantsRejected.push(label);
        };

        for (let i = 0; i < proofs.length; i++) {
            const proof = proofs[i];
            const decoded = Array.from(abi.decode(types, proof.public_values));
            const [kind, task, root, snapshot, , value, , chain, address, nonce] = decoded;
            assert.equal(address, await app.getAddress(), 'Fixture must bind the Anvil application address');
            assert.equal(chain, 31337n);
            assert.equal(value, BigInt(expected[names[i]].payload));
            const time = (await provider.getBlock('latest')).timestamp;
            await (await app.register(nonce, task, root, snapshot, time + 3600)).wait();
            for (const [label, offset, replacement] of [
                ['changed_task', 1, `0x${'aa'.repeat(32)}`],
                ['changed_root', 2, `0x${'bb'.repeat(32)}`],
                ['wrong_chain', 7, 31338n],
                ['wrong_contract', 8, accounts[1]],
                ['changed_payload', 5, value + 1n],
                ['changed_kind', 0, kind === 1n ? 2n : 1n],
            ]) {
                const altered = decoded.slice();
                altered[offset] = replacement;
                await expectRevert(`${names[i]}_${label}`, () => app.submit.staticCall(abi.encode(types, altered), proof.proof));
            }
            const lastByte = Number.parseInt(proof.proof.slice(-2), 16) ^ 1;
            const invalidBytes = `${proof.proof.slice(0, -2)}${lastByte.toString(16).padStart(2, '0')}`;
            await expectRevert(`${names[i]}_changed_proof`, () => app.submit.staticCall(proof.public_values, invalidBytes));
            const sent = await app.submit(proof.public_values, proof.proof);
            const receipt = await sent.wait();
            assert.equal(receipt.status, 1);
            assert.equal((await app.registrations(nonce)).outcome, kind);
            const result = kind === 1n ? await app.numericResults(nonce) : await app.missingSlots(nonce);
            assert.equal(result, value);
            const event = kind === 1n ? 'NumericAccepted' : 'SourceMissingAccepted';
            assert.ok(receipt.logs.some(log => app.interface.parseLog(log)?.name === event));
            accepted.push({ case: names[i], event, tx_hash: receipt.hash, block: receipt.blockNumber,
                gas_used: receipt.gasUsed.toString(), payload: value.toString() });
            await expectRevert(`${names[i]}_replayed_nonce`, () => app.submit.staticCall(proof.public_values, proof.proof));
        }

        // Cases from the revised proposal that the original loop did not exercise:
        // wrong program key, unknown nonce, expired registration, unauthorised registrar.
        const decoded = abi.decode(types, proofs[0].public_values);
        const [kind0, task0, root0, snap0, , , , , , nonce0] = decoded;
        const now0 = (await provider.getBlock('latest')).timestamp;
        const verifierAddr = await verifier.getAddress();
        const signer1 = await provider.getSigner(1);
        const app2 = await deploy(compiled['IoTOracle.sol'].IoTOracle,
            verifierAddr, proofs[0].program_vkey);

        await expectRevert('unknown_nonce', () => app2.submit.staticCall(proofs[0].public_values, proofs[0].proof));
        await expectRevert('unauthorised_registrar',
            () => app2.connect(signer1).register.staticCall(nonce0, task0, root0, snap0, now0 + 3600));

        const appArtifact = compiled['IoTOracle.sol'].IoTOracle;
        const oracleFactory = new ContractFactory(appArtifact.abi, appArtifact.evm.bytecode.object, signer);
        await expectRevert('zero_program_key_constructor',
            () => oracleFactory.deploy(verifierAddr, '0x' + '00'.repeat(32)).then(contract => contract.waitForDeployment()));
        await expectRevert('wrong_program_key',
            () => verifier['verifyProof(bytes32,bytes,bytes)'].staticCall(
                '0x' + '11'.repeat(32), proofs[0].public_values, proofs[0].proof));

        await (await app2.register(nonce0, task0, root0, snap0, now0 + 60)).wait();
        await provider.send('evm_increaseTime', [7200]);
        await provider.send('evm_mine', []);
        await expectRevert('expired_registration',
            () => app2.submit.staticCall(proofs[0].public_values, proofs[0].proof));
        assert.equal(kind0, 1n, 'expiry case is exercised on the numeric proof');

        const evidence = { mode: 'anvil_local', chain_id: 31337, app: await app.getAddress(),
            verifier: await verifier.getAddress(), verifier_version: version, contracts_commit: pinnedContracts,
            accepted, rejected: variantsRejected };
        await writeFile(join(runDir, 'anvil-results.json'), JSON.stringify(evidence, null, 2) + '\n');
        console.log(JSON.stringify(evidence, null, 2));
    } finally {
        provider.destroy();
        anvil.kill();
    }
}
