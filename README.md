# Termslip

Read another agent’s payment terms, sign one Payment Mandate, and settle through the official HSP Gateway on HSK Chain.

This is the first slice of an entry for the official [HSK Chain Horizon Hackathon · Seoul](https://dorahacks.io/hackathon/hskchainseoul/detail), on the Agent Payments & A2A Settlement track. It is not a full AI trading bot.

## What a stranger can do now

1. Start the app locally (steps below).
2. Load the sample receiving agent’s terms (amount, team name, requested rail).
3. Confirm the team reporting name, the receiving agent’s payout address, and the payer address, one at a time.
4. Decline the terms, or try to create a Payment Mandate through official HSP QA.
5. See a visible result: a declined or rejected signature, an honest HSP connection failure, or — when HSP is reachable and a quote exists — the official payment status. The app does not invent a transaction hash.

The sample terms ask for **1.00 USD** on HashKey Chain Testnet USDC. That is only the receiving agent’s request. The Payment Agent uses network, token, decimals, and protocol from a **live** HSP `get_chain_config` response before it creates an order.

## What is live

- This local app: terms, confirmations, the Payment Mandate path, and failure cases.
- Official HSK Chain Testnet RPC (`https://testnet.hsk.xyz`, chain ID 133).
- A funded payer address on that testnet, with **0.1 HSK** (100000000000000000 wei), not 1 HSK. Funding transaction (official faucet, verified on the official RPC): [0x37cc600999eb06ffc8ad1e0ec6fad20183575f8e53a8607207dd51d17ec82c95](https://testnet-explorer.hsk.xyz/tx/0x37cc600999eb06ffc8ad1e0ec6fad20183575f8e53a8607207dd51d17ec82c95), success, block 36408586.

## What is not live yet

- A Gateway-verified on-chain HSP payment. Official HSP QA MCP (`https://mcp-qa.hashkeymerchant.com/`) requires an IP allowlist. From the development machine used on 30 November 2026 it was not reachable (HTTP 403). No Payment Mandate was submitted, and no payment transaction hash exists.
- Test USDC at the contract listed in official HashKey Merchant onboarding docs for `hashkey-testnet` (`0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6`). A live `balanceOf` read returned 0. That contract is from the docs, not from a live `get_chain_config` result.
- A short draft demo of the **running local UI** is at `docs/termslip-demo.mp4`. It shows live terms, confirmations, and the official HSP QA MCP 403. It does not show a fabricated on-chain payment success.
- A public website or published Git remote. This repository is ready to publish; it has not been pushed.
- HSK Chain mainnet. Official rules require a mainnet deploy later if the project is selected to demo or to claim a prize.

## How to run

Need Node.js 18 or later.

```bash
cd hsk-horizon-seoul
npm install
npm test
npm start
```

Open [http://127.0.0.1:7733](http://127.0.0.1:7733).

The server binds to localhost and does not broadcast a transaction on start.

Optional environment values are listed in `.env.example`. A local demo signer can be enabled with `TERMSLIP_ALLOW_LOCAL_SIGNER=1` and `TERMSLIP_PAYER_KEY_FILE` pointing at a key file **outside this repository**. Do not put a private key in the repo, the UI, or the README.

If a browser wallet is available, Approve and sign uses `eth_signTypedData_v4` on the EIP-712 data returned by official `prepare_payment`. The app signs only that data, and only after an explicit click.

## Official path this app follows

Documented in the official [HSP Agentic Payment Setup and Execution Guide](https://dorahacks.io/hackathon/hskchainseoul/agentic-payment-guide) (revision 2026-10-30) and [HashKey Merchant docs](https://hashkey-merchant.github.io/en/index.html):

Receiving-agent terms → confirm `merchant_name`, `pay_to`, and payer separately → `get_chain_config` → `create_order` → `prepare_payment` → explicit approval → sign the returned EIP-712 data → `finalize_payment` → explicit approval → `submit_payment` → `query_payment`.

`payment-safe` is shown as on-chain but not finalized. Only `payment-finalized` is treated as final. If HSP is blocked, the UI says so and does not invent a success.

## Tests

```bash
npm test
```

The tests cover term parsing, cart-mandate construction, the happy path with a fake MCP (not a live payment), signature rejection, and an HSP gateway block that invents no transaction.

## Name

Termslip was checked on 30 November 2026 against the public npm registry and a GitHub repository-name search. No existing project with that name was found. It is not an official HashKey product name.

## License

MIT
