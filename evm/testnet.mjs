import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AbiCoder, Contract, ContractFactory, JsonRpcProvider, Wallet } from 'ethers';
import solc from 'solc';

const here = dirname(fileURLToPath(import.meta.url));
const abi = AbiCoder.defaultAbiCoder();
const types = ['uint8', 'bytes32', 'bytes32', 'uint64', 'uint16', 'int64', 'uint16', 'uint64', 'address', 'uint64'];
const pinnedContracts = 'd3629729c3216eb51bd4859d027a8eb729399fa4';
const verifierVersion = 'v6.1.0';
const expectedSelector = '0x4388a21c';

async function compileContracts() {
    const sources = { 'IoTOracle.sol': { content: await readFile(join(here, 'IoTOracle.sol'), 'utf8') } };
    for (const path of ['ISP1Verifier.sol', `${verifierVersion}/SP1VerifierGroth16.sol`, `${verifierVersion}/Groth16Verifier.sol`]) {
        const url = `https://raw.githubusercontent.com/succinctlabs/sp1-contracts/${pinnedContracts}/contracts/src/${path}`;
        const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
        if (!response.ok) throw new Error(`Cannot retrieve pinned SP1 verifier file: ${path} HTTP ${response.status}`);
        sources[path] = { content: await response.text() };
    }
    const output = JSON.parse(solc.compile(JSON.stringify({
        language: 'Solidity',
        sources,
        settings: { optimizer: { enabled: true, runs: 200 }, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } }
    })));
    const errors = output.errors?.filter(({ severity }) => severity === 'error') ?? [];
    if (errors.length) throw new Error(errors.map(({ formattedMessage }) => formattedMessage).join('\n'));
    return output.contracts;
}

const cmd = process.argv[2];
const rpcUrl = process.env.IOTORACLE_RPC_URL ?? 'https://sepolia.base.org';
const privateKey = process.env.IOTORACLE_PRIVATE_KEY;
if (!privateKey) throw new Error('IOTORACLE_PRIVATE_KEY env var is required');

const provider = new JsonRpcProvider(rpcUrl);
const network = await provider.getNetwork();
const chainId = Number(network.chainId);
const wallet = new Wallet(privateKey, provider);

if (cmd === 'deploy') {
    const programVKey = process.argv[3];
    const outDir = resolve(process.argv[4] ?? join(here, '../evidence/runs/base-sepolia'));
    assert.ok(programVKey && programVKey.startsWith('0x') && programVKey.length === 66, 'Valid 32-byte programVKey required');
    await mkdir(outDir, { recursive: true });

    const compiled = await compileContracts();
    const verifierArt = compiled[`${verifierVersion}/SP1VerifierGroth16.sol`].SP1Verifier;
    const oracleArt = compiled['IoTOracle.sol'].IoTOracle;

    console.log(`Deploying to chainId=${chainId} from ${wallet.address}...`);
    const verifierFactory = new ContractFactory(verifierArt.abi, verifierArt.evm.bytecode.object, wallet);
    const verifier = await verifierFactory.deploy();
    const verifierDeployTx = verifier.deploymentTransaction();
    const verifierReceipt = await verifierDeployTx.wait();
    const verifierAddr = await verifier.getAddress();
    const actualHash = await verifier.VERIFIER_HASH();
    assert.equal(actualHash.slice(0, 10), expectedSelector);
    console.log(`SP1Verifier deployed at ${verifierAddr} (tx ${verifierReceipt.hash})`);

    const oracleFactory = new ContractFactory(oracleArt.abi, oracleArt.evm.bytecode.object, wallet);
    const oracle = await oracleFactory.deploy(verifierAddr, programVKey);
    const oracleDeployTx = oracle.deploymentTransaction();
    const oracleReceipt = await oracleDeployTx.wait();
    const oracleAddr = await oracle.getAddress();
    console.log(`IoTOracle deployed at ${oracleAddr} (tx ${oracleReceipt.hash})`);

    const deployInfo = {
        mode: 'public_testnet',
        network: chainId === 84532 ? 'base-sepolia' : `chain-${chainId}`,
        chain_id: chainId,
        rpc_url: rpcUrl,
        deployer: wallet.address,
        verifier: verifierAddr,
        verifier_deploy_tx: verifierReceipt.hash,
        verifier_deploy_block: verifierReceipt.blockNumber,
        verifier_deploy_gas: verifierReceipt.gasUsed.toString(),
        verifier_version: verifierVersion,
        verifier_selector: actualHash.slice(0, 10),
        contracts_commit: pinnedContracts,
        app: oracleAddr,
        app_deploy_tx: oracleReceipt.hash,
        app_deploy_block: oracleReceipt.blockNumber,
        app_deploy_gas: oracleReceipt.gasUsed.toString(),
        program_vkey: programVKey,
    };
    await writeFile(join(outDir, 'deploy.json'), JSON.stringify(deployInfo, null, 2) + '\n');
    console.log(JSON.stringify(deployInfo, null, 2));
} else if (cmd === 'submit') {
    const runDir = resolve(process.argv[3] ?? join(here, '../evidence/runs/base-sepolia'));
    const deployInfo = JSON.parse(await readFile(join(runDir, 'deploy.json'), 'utf8'));
    const expected = JSON.parse(await readFile(join(runDir, 'fixtures/expected.json'), 'utf8'));
    const compiled = await compileContracts();
    const oracleAbi = compiled['IoTOracle.sol'].IoTOracle.abi;
    const oracle = new Contract(deployInfo.app, oracleAbi, wallet);

    const names = ['numeric', 'source_missing'];
    const accepted = [];
    for (const name of names) {
        const p = JSON.parse(await readFile(join(runDir, name, 'proof.json'), 'utf8'));
        assert.equal(p.mode, 'cpu_groth16');
        assert.equal(p.verified_locally, true);
        assert.equal(p.program_vkey, deployInfo.program_vkey);
        assert.equal(p.public_values, expected[name].public_values);
        const decoded = Array.from(abi.decode(types, p.public_values));
        const [kind, task, root, snapshot, , value, , chain, addr, nonce] = decoded;
        assert.equal(Number(chain), chainId);
        assert.equal(addr.toLowerCase(), deployInfo.app.toLowerCase());

        const latestBlock = await provider.getBlock('latest');
        const deadline = BigInt(latestBlock.timestamp) + 7200n;
        console.log(`[${name}] registering nonce=${nonce} deadline=${deadline}...`);
        const regTx = await oracle.register(nonce, task, root, snapshot, deadline);
        const regReceipt = await regTx.wait();
        assert.equal(regReceipt.status, 1);
        console.log(`[${name}] registered in tx ${regReceipt.hash} (gas ${regReceipt.gasUsed})`);

        console.log(`[${name}] submitting proof...`);
        const subTx = await oracle.submit(p.public_values, p.proof);
        const subReceipt = await subTx.wait();
        assert.equal(subReceipt.status, 1);

        const regState = await oracle.registrations(nonce);
        assert.equal(regState.outcome, kind);
        const onchainResult = kind === 1n ? await oracle.numericResults(nonce) : await oracle.missingSlots(nonce);
        assert.equal(onchainResult, value);
        const eventName = kind === 1n ? 'NumericAccepted' : 'SourceMissingAccepted';
        assert.ok(subReceipt.logs.some(log => {
            try { return oracle.interface.parseLog(log)?.name === eventName; } catch { return false; }
        }));

        accepted.push({
            case: name,
            event: eventName,
            nonce: nonce.toString(),
            register_tx: regReceipt.hash,
            register_block: regReceipt.blockNumber,
            register_gas: regReceipt.gasUsed.toString(),
            submit_tx: subReceipt.hash,
            submit_block: subReceipt.blockNumber,
            submit_gas: subReceipt.gasUsed.toString(),
            payload: value.toString(),
            onchain_readback: onchainResult.toString(),
        });
    }

    // Read-only negative checks against the live testnet contract (staticCall, zero gas)
    const numericProof = JSON.parse(await readFile(join(runDir, 'numeric', 'proof.json'), 'utf8'));
    const decoded0 = Array.from(abi.decode(types, numericProof.public_values));
    const negativeStaticChecks = [];
    for (const [label, offset, replacement] of [
        ['replayed_nonce', null, null],
        ['changed_task', 1, `0x${'aa'.repeat(32)}`],
        ['changed_root', 2, `0x${'bb'.repeat(32)}`],
        ['wrong_chain', 7, 1n],
        ['changed_payload', 5, decoded0[5] + 1n],
    ]) {
        const altered = decoded0.slice();
        if (offset !== null) altered[offset] = replacement;
        const pv = offset !== null ? abi.encode(types, altered) : numericProof.public_values;
        await assert.rejects(() => oracle.submit.staticCall(pv, numericProof.proof));
        negativeStaticChecks.push(label);
    }

    const result = {
        ...deployInfo,
        explorer_base: chainId === 84532 ? 'https://sepolia.basescan.org' : null,
        accepted,
        negative_static_checks_rejected: negativeStaticChecks,
        deployer_balance_after_wei: (await provider.getBalance(wallet.address)).toString(),
    };
    await writeFile(join(runDir, 'testnet-results.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result, null, 2));
} else {
    throw new Error('Usage: node testnet.mjs deploy <programVKey> [outDir] | submit [runDir]');
}
