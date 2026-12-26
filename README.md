# BouncerReceiptRegistry

On-chain timestamp anchor for Bouncer verification receipts on Base.
Part of [Bouncer](https://openbounce.xyz), the verified launch door:
no receipt, no launch.

**Status: not deployed yet.** The contract is written, compiled and
tested locally; deployment is pending a fresh deployer wallet. Until it
is live, Bouncer receipts are L1 (reproducible off-chain). L2 will mean
the receipt hash is anchored here. This README will carry the deployed
address once it exists — trust no other address claiming to be it.

**What it proves:** a receipt with this exact hash, source hash, and
pass/fail verdict existed at the anchor time and was not altered after.
**What it does not prove:** that any token is safe, audited, or endorsed.
An anchor is a timestamped claim, not a safety guarantee.

The contract is permissionless (anyone anchors their own receipt), one
anchor per `receiptHash` forever, and has no owner, no pause, no
withdraw, and no upgrade path. It holds no funds.

## Interface

- `anchor(bytes32 receiptHash, bytes32 sourceHash, bool passed, string uri)`
  — anchor once, forever. A second anchor of the same `receiptHash`
  reverts with `AlreadyAnchored`.
- `event ReceiptAnchored(bytes32 indexed receiptHash, bytes32 sourceHash, bool passed, address indexed anchorer, uint64 anchoredAt, string uri)`
- `getReceipt(receiptHash)`, `isAnchored(receiptHash)`,
  `totalAnchored()`, `receiptHashAt(index)` — read paths.

## Files

- `BouncerReceiptRegistry.sol` — source (Solidity ^0.8.24, no dependencies)
- `BouncerReceiptRegistry.json` — compiled artifact (ABI + bytecode,
  solc 0.8.28, optimizer 200 runs, cancun)
- `test-registry.mjs` — local EVM test, 35 checks, no network
- `deploy-registry.mjs` — deploy script (estimate-only + real deploy)

## Check the deploy cost first (no key needed)

```sh
npm install
node deploy-registry.mjs --estimate-only
```

Prints the `eth_estimateGas` result from Base mainnet RPC, the live gas
price, the L1 data fee, and the total in ETH. Sends nothing. At the time
of writing the estimate is roughly 0.000003 ETH.

## Deploy

> **Use a brand-new wallet created only for this deploy.** The deployer
> address is public forever. Fund it with only slightly more ETH than
> the estimate, deploy, then leave it.

```sh
PRIVATE_KEY=0x<fresh-wallet-key> node deploy-registry.mjs
```

- `PRIVATE_KEY` is read from the environment only and never logged.
  Never commit it, paste it into chat, or keep it in shell history.
- `BOUNCER_RPC_URL` overrides the RPC (default `https://mainnet.base.org`).
- The script estimates gas before sending, refuses non-Base chains
  unless `--allow-any-chain` is passed, waits for the receipt, and
  prints the registry address.

## Run the local test

```sh
npm install
npm install --no-save @ethereumjs/vm solc@0.8.28
BOUNCER_TEST_DEPS="$PWD/node_modules" node test-registry.mjs
```

## Recompile

Any solc 0.8.28 standard-JSON compile with optimizer enabled (200 runs)
and `evmVersion: cancun` reproduces the committed artifact. Keep the
artifact and source in sync if either changes.

## License

Apache-2.0, see `LICENSE`. Bouncer is an independent project, not
affiliated with Anthropic or OpenRattle.
