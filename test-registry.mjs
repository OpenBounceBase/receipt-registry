// Local EVM test for BouncerReceiptRegistry. No network, no real chain.
//
// Deps: `viem` comes from the app's node_modules (this file lives inside
// bouncer-app). The EVM itself (@ethereumjs/vm + friends) is NOT an app
// dependency; point BOUNCER_TEST_DEPS at a node_modules folder that has it:
//
//   mkdir -p /tmp/bouncer-contracts && cd /tmp/bouncer-contracts
//   npm init -y && npm install solc@0.8.28 @ethereumjs/vm
//   cd ~/workspace/bouncer-app
//   BOUNCER_TEST_DEPS=/tmp/bouncer-contracts/node_modules \
//     node contracts/test-registry.mjs
//
// (BOUNCER_TEST_DEPS defaults to /tmp/bouncer-contracts/node_modules.)

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  encodeFunctionData,
  decodeFunctionResult,
  decodeEventLog,
  keccak256,
  toBytes,
  hexToBytes,
  bytesToHex,
} from 'viem';

const here = dirname(fileURLToPath(import.meta.url));
const artifact = JSON.parse(
  readFileSync(join(here, 'BouncerReceiptRegistry.json'), 'utf8'),
);
const abi = artifact.abi;

const depsDir =
  process.env.BOUNCER_TEST_DEPS || '/tmp/bouncer-contracts/node_modules';
const req = createRequire(join(depsDir, 'noop.js'));
async function importDep(name) {
  return import(pathToFileURL(req.resolve(name)).href);
}
const { createVM } = await importDep('@ethereumjs/vm');
const { createAddressFromString } = await importDep('@ethereumjs/util');
const { createBlock } = await importDep('@ethereumjs/block');

const vm = await createVM();
const caller = createAddressFromString(
  '0x1111111111111111111111111111111111111111',
);
const otherCaller = createAddressFromString(
  '0x2222222222222222222222222222222222222222',
);
const BLOCK_TS = 1766700000n; // fixed timestamp so anchoredAt is checkable
const block = createBlock({ header: { timestamp: BLOCK_TS, gasLimit: 30_000_000n } });

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`  PASS ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name} ${detail}`);
  }
}

async function call({ to, data, from = caller }) {
  const res = await vm.evm.runCall({
    caller: from,
    to,
    data: hexToBytes(data),
    gasLimit: 3_000_000n,
    block,
  });
  return res;
}

async function view(fn, args) {
  const res = await call({
    to: registry,
    data: encodeFunctionData({ abi, functionName: fn, args }),
  });
  if (res.execResult.exceptionError) {
    throw new Error(`${fn} reverted: ${res.execResult.exceptionError.error}`);
  }
  return decodeFunctionResult({
    abi,
    functionName: fn,
    data: bytesToHex(res.execResult.returnValue),
  });
}

// --- deploy ---------------------------------------------------------------
console.log('deploy');
const deployRes = await call({ data: artifact.bytecode });
check('deploy no revert', !deployRes.execResult.exceptionError,
  deployRes.execResult.exceptionError?.error || '');
const registry = deployRes.createdAddress;
check('contract address created', !!registry, '');
console.log('  registry (local EVM only):', registry.toString());
console.log('  deploy gas used (local EVM):', deployRes.execResult.executionGasUsed.toString());

// --- empty state ----------------------------------------------------------
console.log('empty state');
check('totalAnchored() == 0', (await view('totalAnchored', [])) === 0n);
const unknown = keccak256(toBytes('never-anchored'));
check('isAnchored(unknown) == false', (await view('isAnchored', [unknown])) === false);
const unknownReceipt = await view('getReceipt', [unknown]);
check('getReceipt(unknown).exists == false', unknownReceipt[0] === false);
check('getReceipt(unknown) fields zeroed',
  unknownReceipt[3] === '0x0000000000000000000000000000000000000000' &&
  unknownReceipt[5] === '');

// --- anchor ---------------------------------------------------------------
console.log('anchor');
const receiptHash = keccak256(toBytes('bouncer-receipt-#1'));
const sourceHash = keccak256(toBytes('token-source-#1'));
const uri = 'https://example.invalid/receipts/1';
const anchorRes = await call({
  to: registry,
  data: encodeFunctionData({
    abi, functionName: 'anchor', args: [receiptHash, sourceHash, true, uri],
  }),
});
check('anchor no revert', !anchorRes.execResult.exceptionError,
  anchorRes.execResult.exceptionError?.error || '');
console.log('  anchor gas used (local EVM):', anchorRes.execResult.executionGasUsed.toString());

const logs = anchorRes.execResult.logs || [];
check('exactly one log emitted', logs.length === 1, `got ${logs.length}`);
if (logs.length === 1) {
  const [logAddr, topics, data] = logs[0];
  const decoded = decodeEventLog({
    abi,
    topics: topics.map((t) => bytesToHex(t)),
    data: bytesToHex(data),
  });
  check('event is ReceiptAnchored', decoded.eventName === 'ReceiptAnchored');
  check('event receiptHash matches', decoded.args.receiptHash === receiptHash);
  check('event sourceHash matches', decoded.args.sourceHash === sourceHash);
  check('event passed == true', decoded.args.passed === true);
  check('event creator == caller',
    decoded.args.creator.toLowerCase() === caller.toString().toLowerCase());
  check('event uri matches', decoded.args.uri === uri);
  check('event emitted by registry',
    bytesToHex(logAddr).toLowerCase() === registry.toString().toLowerCase());
}

// --- reads after anchor ---------------------------------------------------
console.log('reads after anchor');
check('isAnchored(receiptHash) == true', (await view('isAnchored', [receiptHash])) === true);
check('totalAnchored() == 1', (await view('totalAnchored', [])) === 1n);
check('receiptHashAt(0) == receiptHash', (await view('receiptHashAt', [0n])) === receiptHash);
const r = await view('getReceipt', [receiptHash]);
check('getReceipt.exists == true', r[0] === true);
check('getReceipt.sourceHash matches', r[1] === sourceHash);
check('getReceipt.passed == true', r[2] === true);
check('getReceipt.creator == caller', r[3].toLowerCase() === caller.toString().toLowerCase());
check('getReceipt.anchoredAt == block timestamp', r[4] === BLOCK_TS, `got ${r[4]}`);
check('getReceipt.uri matches', r[5] === uri);

// --- duplicate anchor reverts (even from another caller, flipped verdict) -
console.log('duplicate anchor');
const dupRes = await call({
  to: registry,
  from: otherCaller,
  data: encodeFunctionData({
    abi, functionName: 'anchor',
    args: [receiptHash, sourceHash, false, 'https://example.invalid/fake'],
  }),
});
check('re-anchor same receiptHash reverts', !!dupRes.execResult.exceptionError);
const rAfter = await view('getReceipt', [receiptHash]);
check('original verdict unchanged after dup attempt', rAfter[2] === true);
check('original creator unchanged after dup attempt',
  rAfter[3].toLowerCase() === caller.toString().toLowerCase());
check('totalAnchored still 1', (await view('totalAnchored', [])) === 1n);

// --- second receipt, fail verdict, empty uri ------------------------------
console.log('second anchor (fail verdict)');
const receiptHash2 = keccak256(toBytes('bouncer-receipt-#2'));
const sourceHash2 = keccak256(toBytes('token-source-#2'));
const anchor2 = await call({
  to: registry,
  from: otherCaller,
  data: encodeFunctionData({
    abi, functionName: 'anchor', args: [receiptHash2, sourceHash2, false, ''],
  }),
});
check('second anchor no revert', !anchor2.execResult.exceptionError);
check('totalAnchored() == 2', (await view('totalAnchored', [])) === 2n);
check('receiptHashAt(1) == receiptHash2', (await view('receiptHashAt', [1n])) === receiptHash2);
const r2 = await view('getReceipt', [receiptHash2]);
check('getReceipt2.passed == false', r2[2] === false);
check('getReceipt2.creator == otherCaller',
  r2[3].toLowerCase() === otherCaller.toString().toLowerCase());
check('getReceipt2.uri empty', r2[5] === '');

// --- out-of-bounds enumeration reverts ------------------------------------
console.log('enumeration bounds');
const oob = await call({
  to: registry,
  data: encodeFunctionData({ abi, functionName: 'receiptHashAt', args: [2n] }),
});
check('receiptHashAt(2) reverts when total == 2', !!oob.execResult.exceptionError);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
