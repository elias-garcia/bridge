# Bridge

A minimal ERC-20 token bridge between **Base Sepolia** and **Linea Sepolia**, built as a take-home challenge under tight time constraints.

Users deposit tokens on one chain and receive them on the other. The bridge follows a **Lock & Mint** pattern inspired by the [xERC20 standard (ERC-7281)](https://ethereum-magicians.org/t/erc-7281-sovereign-bridged-tokens/14979): canonical tokens are escrowed on the source chain, and wrapped representations are minted on the destination. The bridge is bidirectional — when bridging back, wrapped tokens are burned and the originals are released.

<img src=".github/readme/bridge.png" alt="The bridge form: 480 ARKV from Base Sepolia to Linea Sepolia, with the wallet's balance on each chain.">

## Architecture

```
User (UI)
  │
  │ deposit()
  ▼
Bridge (Source)
  │
  │ Deposited event
  ▼
Indexer (Ponder)
  │
  │ Pending deposits (GraphQL)
  ▼
Relayer
  │
  │ EIP-712 signed claim()
  ▼
Bridge (Dest) ──▶ mint/release tokens to recipient
```

| Component | Tech | Description |
|-----------|------|-------------|
| **Contracts** | Solidity, Foundry | Symmetric bridge contract, ERC-20 token + wrapped token |
| **Indexer** | [Ponder](https://ponder.sh) | Indexes `Deposited` and `Claimed` events from both chains, exposes a GraphQL API |
| **Relayer** | Node.js, TypeScript, viem | Polls the indexer for pending deposits, signs EIP-712 attestations, submits `claim()` transactions |
| **UI** | React, TypeScript, viem, Chakra UI | Bridge form with approve + deposit in one flow, transaction history with auto-refresh |

## Chains and deployed contracts

| Contract | Base Sepolia | Linea Sepolia |
|----------|-------------|---------------|
| Bridge | `0x8B345b1261D017c020C11C5E50B3c66865c4aF97` | `0x8B345b1261D017c020C11C5E50B3c66865c4aF97` |
| Token | `0xA668a7997b0F000D2D4765C233413Fac05c3307e` (ARKV) | `0xA668a7997b0F000D2D4765C233413Fac05c3307e` (wARKV, the wrapped token) |

**Why these chains?** Both are L2 testnets with reliable public RPCs and fast finality. They are different enough (OP Stack vs zkEVM) to prove the bridge works across heterogeneous L2s.

## Running locally

Contracts are already deployed on both testnets — the addresses are hardcoded in the UI and available in `.env.example` files. You only need to run the indexer, relayer, and UI.

The deployed bridges only accept claims signed by their attestor, whose key isn't in the repo. Without it you can deposit and follow the transfer in the UI, but nothing will claim it. To run the full flow, deploy your own contracts or use the [local setup](#running-everything-locally).

### Prerequisites

- Node.js >= 22
- Foundry (`forge`, `cast`, `anvil`) — only needed for the tests and the local setup
- An RPC URL for each chain (public endpoints work fine)

### 1. Indexer

```bash
cd indexer
cp .env.example .env   # the defaults point at the deployed contracts
npm install
npm run dev             # development with hot reload
npm start               # production mode
```

### 2. Relayer

```bash
cd relayer
cp .env.example .env   # set the attestor private key
npm install
npm start
```

### 3. UI

```bash
cd ui
cp .env.example .env   # defaults should work if indexer runs on :42069
npm install
npm run dev                        # development (http://localhost:5173)
npm run build && npm run preview   # production build + serve
```

### Running everything locally

You can also run the whole system on two local [Anvil](https://getfoundry.sh/anvil/overview) chains with the testnets' chain IDs, no testnet ETH needed:

```bash
anvil --chain-id 84532 --port 8545 --block-time 2   # "Base Sepolia"
anvil --chain-id 59141 --port 8546 --block-time 2   # "Linea Sepolia"

# Anvil has no Multicall3, which wagmi uses to read balances: copy it from Base Sepolia
MULTICALL=0xcA11bde05977b3631167028862bE2a173976CA11
CODE=$(cast code $MULTICALL --rpc-url https://sepolia.base.org)
cast rpc anvil_setCode $MULTICALL $CODE --rpc-url http://localhost:8545
cast rpc anvil_setCode $MULTICALL $CODE --rpc-url http://localhost:8546
```

Then deploy with the scripts in `contracts/script` (Anvil's first account as admin and deployer, its second as the attestor), run `Configure.s.sol` on both chains, and point the indexer, the relayer and the UI at `http://localhost:8545` and `http://localhost:8546`. The same deployer gives the same addresses on both chains, so set them in `ui/src/constants.ts`. The test token has an open `mint`, so you can fund any account with `cast send`.

### Running tests

```bash
cd contracts
forge test
```

## How it works

<img src=".github/readme/history.png" alt="The History tab right after a deposit: a Bridge submitted confirmation, and a list of transfers in both directions, the new one first and pending while the relayer claims it, and the rest completed.">

1. **Deposit**: User approves the bridge and calls `deposit(token, amount, recipient)`. Tokens are locked (canonical) or burned (wrapped) and a `Deposited` event is emitted.
2. **Index**: Ponder picks up the event and stores it.
3. **Relay**: The relayer polls for unclaimed deposits, signs an EIP-712 `BridgeMessage`, and submits `claim()` on the destination.
4. **Claim**: The destination bridge verifies the attestor signature and replay protection (`keccak256(srcChainId, dstChainId, srcToken, recipient, amount, nonce)`), then releases or mints tokens.

### Token modes

The same contract is deployed on both chains, configured differently per token:

- **Base Sepolia (LOCK)**: canonical ARKV is escrowed on deposit, released on claim.
- **Linea Sepolia (MINT)**: `WrappedToken` is burned on deposit, minted on claim. The bridge holds the `MINTER_ROLE`.

## Tradeoffs and possible improvements

Given the time constraints, several deliberate cuts were made. Below is what was cut, why, and what would come next with more time.

### Security

The bridge relies on a **single trusted attestor** (the relayer's private key). If compromised, an attacker can mint unlimited wrapped tokens. There are no rate limits or deposit caps. The only safeguards are that a pauser can pause the bridge and the admin can replace the attestor.

With more time:

- **Multi-sig attestation**: require N-of-M attestor signatures before a claim is accepted.
- **Optimistic verification**: introduce a challenge period before claim finalization.
- **Rate limiting**: per-token and per-time-window caps on the bridge contract (as in xERC20).
- **Real-time monitoring**: use a service like [Hypernative](https://hypernative.io) to enforce the core invariant (total locked on source = total minted on destination) and alert on anomalous patterns.

### Smart contracts

- **EIP-2612 Permit** is partially built (both tokens extend `ERC20Permit`) but not wired into the bridge. A `depositWithPermit()` would allow approve + deposit in a single user transaction.
- Foundry tests cover deposit, claim (both modes), and key reverts (replay, bad signature, wrong chain, unsupported token). Missing: fuzz testing and invariant testing (e.g., "total locked = total minted").

### Relayer

The relayer is deliberately kept simple — a stateless polling loop with no persistence:

- **No finality wait**: the relayer claims as soon as the deposit appears in the indexer, without waiting for a confirmation threshold. If a deposit were reorged out after claiming, the destination would have unbacked minted tokens.
- **No claim status tracking**: relies on the on-chain `processed` mapping and the indexer's `claims` table instead of its own state. Simpler, but may re-attempt in-flight claims after a restart.
- **No retry logic**: failed claims are retried on the next poll cycle with no backoff or dead-letter queue.
- **No nonce management**: uses viem's defaults. Under high throughput, sequential submissions could bottleneck.

### Infrastructure

- The indexer uses **PGlite** (an embedded database) instead of PostgreSQL. It isn't meant for production and can't be shared with the relayer. With a shared Postgres, the relayer could write claim tx hashes to the DB so the UI can link to block explorers.

### UI and UX

- **No error feedback**: wallet rejections and reverts are only logged to the console.
- **No optimistic updates**: history polls every 5s rather than immediately showing the pending deposit.
- **No pagination**: history capped at 20 deposits.
- **No block explorer links**: requires relayer tx tracking (see Infrastructure above).
- **Hardcoded token list**: supported tokens are defined as constants. With more time, the UI could read `TokenConfigured` events from the indexer to dynamically populate the token selector whenever a new token pair is configured on-chain.

### Dev tooling and process

- No code formatting (Prettier), Docker Compose, CI/CD (GitHub Actions), or git branching — all committed directly to `main`.

## License

[MIT](LICENSE)
