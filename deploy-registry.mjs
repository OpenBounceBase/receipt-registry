// Deploy BouncerReceiptRegistry to Base mainnet.
//
// Usage:
//   # Estimate only — no key needed, sends nothing:
//   node contracts/deploy-registry.mjs --estimate-only
//
//   # Real deploy — operator supplies a FRESH wallet key via env:
//   PRIVATE_KEY=0x... node contracts/deploy-registry.mjs
//
// Env:
//   PRIVATE_KEY   Deployer key. Read from env only, never logged.
//                 Use a fresh wallet funded just for this deploy.
//                 NEVER reuse a wallet from another project.
//   BOUNCER_RPC_URL  RPC endpoint (default https://mainnet.base.org).
//
// The script estimates gas with eth_estimateGas before sending, refuses
// to deploy to any chain other than Base mainnet (8453) unless
// --allow-any-chain is passed, waits for the receipt, and prints the
// BOUNCER_REGISTRY_ADDRESS line to put in the server env.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient,
  createWalletClient,
  http,
  formatEther,
  formatGwei,
  serializeTransaction,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';

const here = dirname(fileURLToPath(import.meta.url));
const artifact = JSON.parse(
  readFileSync(join(here, 'BouncerReceiptRegistry.json'), 'utf8'),
);

const estimateOnly = process.argv.includes('--estimate-only');
const allowAnyChain = process.argv.includes('--allow-any-chain');
const rpcUrl = process.env.BOUNCER_RPC_URL || 'https://mainnet.base.org';

const publicClient = createPublicClient({ transport: http(rpcUrl) });

const chainId = await publicClient.getChainId();
console.log(`RPC: ${rpcUrl}`);
console.log(`Chain ID: ${chainId}`);
if (chainId !== base.id && !allowAnyChain) {
  console.error(
    `Refusing: expected Base mainnet (${base.id}). ` +
      'Pass --allow-any-chain only if you really mean another chain.',
  );
  process.exit(1);
}

// --- gas estimate ---------------------------------------------------------
// In estimate-only mode there is no wallet, so estimate from the zero
// address (clearly not anyone's wallet). eth_estimateGas for a contract
// creation does not need a funded sender when value is 0.
let account = null;
if (!estimateOnly) {
  const pk = process.env.PRIVATE_KEY;
  if (!pk) {
    console.error(
      'PRIVATE_KEY env is not set. Use --estimate-only for a keyless ' +
        'estimate, or set PRIVATE_KEY to a fresh deployer wallet.',
    );
    process.exit(1);
  }
  const normalized = pk.startsWith('0x') ? pk : `0x${pk}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(normalized)) {
    console.error('PRIVATE_KEY is not a 32-byte hex key. Aborting.');
    process.exit(1);
  }
  account = privateKeyToAccount(normalized);
  console.log(`Deployer: ${account.address}`);
}

const estimateFrom = account
  ? account.address
  : '0x0000000000000000000000000000000000000000';

let gasEstimate;
try {
  gasEstimate = await publicClient.estimateGas({
    account: estimateFrom,
    data: artifact.bytecode,
  });
} catch (err) {
  console.error(`eth_estimateGas failed: ${err.shortMessage || err.message}`);
  process.exit(1);
}

const gasPrice = await publicClient.getGasPrice();
const l2CostWei = gasEstimate * gasPrice;
console.log(`Estimated gas: ${gasEstimate.toString()} units`);
console.log(`Live gas price: ${formatGwei(gasPrice)} gwei`);
console.log(`Estimated L2 cost: ${formatEther(l2CostWei)} ETH`);

// Base also charges an L1 data fee. Ask the GasPriceOracle predeploy for
// the fee of an equivalent unsigned deploy tx; best-effort only.
try {
  const unsigned = serializeTransaction({
    chainId,
    nonce: 0,
    gas: gasEstimate,
    maxFeePerGas: gasPrice,
    maxPriorityFeePerGas: 0n,
    data: artifact.bytecode,
    type: 'eip1559',
  });
  const l1Fee = await publicClient.readContract({
    address: '0x420000000000000000000000000000000000000F',
    abi: [
      {
        type: 'function',
        name: 'getL1Fee',
        stateMutability: 'view',
        inputs: [{ name: '_data', type: 'bytes' }],
        outputs: [{ name: '', type: 'uint256' }],
      },
    ],
    functionName: 'getL1Fee',
    args: [unsigned],
  });
  console.log(`Estimated L1 data fee: ${formatEther(l1Fee)} ETH`);
  console.log(
    `Estimated total: ${formatEther(l2CostWei + l1Fee)} ETH ` +
      '(at current gas price; actual may differ)',
  );
} catch {
  console.log('(L1 data fee estimate unavailable; total will be slightly higher)');
}

if (estimateOnly) {
  console.log('Estimate-only mode: nothing was sent.');
  process.exit(0);
}

// --- deploy ---------------------------------------------------------------
const balance = await publicClient.getBalance({ address: account.address });
console.log(`Deployer balance: ${formatEther(balance)} ETH`);
if (balance < l2CostWei) {
  console.error('Balance below estimated L2 cost. Fund the fresh wallet first.');
  process.exit(1);
}

const walletClient = createWalletClient({
  account,
  chain: { ...base, id: chainId },
  transport: http(rpcUrl),
});

const hash = await walletClient.deployContract({
  abi: artifact.abi,
  bytecode: artifact.bytecode,
  gas: gasEstimate,
});
console.log(`Deploy tx: ${hash}`);
const receipt = await publicClient.waitForTransactionReceipt({ hash });
if (receipt.status !== 'success' || !receipt.contractAddress) {
  console.error('Deploy transaction failed on-chain.');
  process.exit(1);
}
console.log(`BouncerReceiptRegistry deployed: ${receipt.contractAddress}`);
console.log(`Gas used: ${receipt.gasUsed.toString()} units`);
console.log('');
console.log('Set this in the Bouncer server env:');
console.log(`BOUNCER_REGISTRY_ADDRESS=${receipt.contractAddress}`);
