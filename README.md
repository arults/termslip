# Termslip

Read another agent’s payment terms, sign one Payment Mandate, and settle through the official HSP Gateway on HSK Chain.

This is the first slice of an entry for the official [HSK Chain Horizon Hackathon · Seoul](https://dorahacks.io/hackathon/hskchainseoul/detail), on the Agent Payments & A2A Settlement track. It is not a full AI trading bot. It has not been filed on DoraHacks.

## How to run on this machine

Need Node.js 18 or later. The app binds to localhost only and does not broadcast a transaction on start.

```bash
cd /workspace/hsk-horizon-seoul
npm install
npm test
npm start
```

Open [http://127.0.0.1:7733](http://127.0.0.1:7733).

If port 7733 is already in use, start on another port:

```bash
PORT=7734 npm start
```

Then open `http://127.0.0.1:7734`.

Optional environment values are listed in `.env.example`. They are not loaded automatically; export them in the shell if you need them. A local demo signer can be enabled with `TERMSLIP_ALLOW_LOCAL_SIGNER=1` and `TERMSLIP_PAYER_KEY_FILE` pointing at a key file **outside this repository**. Do not copy a private key into the repo, the UI, or this README.

If a browser wallet is available, Approve and sign uses `eth_signTypedData_v4` on the EIP-712 data returned by official `prepare_payment`. The app signs only that data, and only after an explicit click.

## What a tester does

1. Load the sample receiving agent’s terms (1.00 USD, team name Termslip, requested rail hashkey-testnet / USDC).
2. Confirm the team reporting name, the receiving agent’s payout address, and the payer address, each with its own button. The sample leaves `pay_to` empty on purpose. Enter a payout address you control, or a throwaway test address. A default payer address may appear; it is not confirmed until you click Confirm payer. The payer is never copied from `pay_to`.
3. Decline the terms, or click Create Payment Mandate to try official HSP QA.
4. See a visible result. Today that is usually an honest HSP connection failure (HTTP 403). If a quote ever appears, you can reject the signature or approve it. The app does not invent a transaction hash.

Reset clears the slip. It does not automatically retry HSP. After a 403, use Try HSP again only when you deliberately want one more check.

To run the same checks without clicking the UI:

```bash
npm test
npm run smoke
```

`npm run smoke` starts a temporary localhost server, reads the official testnet RPC, walks terms → confirm → one HSP prepare, and expects an honest block with no payment hash. It is one HSP attempt, not a retry loop.

A short draft video of the running UI is at `docs/termslip-demo.mp4` (also served locally at `/demo.mp4` while the app is running). It shows live terms, confirmations, and the official HSP QA 403. It does not show a fabricated on-chain payment success.

The local UI has been checked at a phone width (375×667) and a desktop width (1280×800). Screenshots of idle, terms, confirmed, and the honest blocked/403 states are in `docs/demo-frames/`.

## What is live

- This local app: terms, confirmations, the Payment Mandate path, and failure cases.
- A free public preview of the same product at [https://termslip.vercel.app](https://termslip.vercel.app) (alias [https://termslip-eden-0d67.vercel.app](https://termslip-eden-0d67.vercel.app)). This is the real app, not a static shell. It was checked on 1 December 2026, 07:48 Asia/Hong_Kong, at a phone width (375×667) and a desktop width (1280×800).
- Official HSK Chain Testnet RPC (`https://testnet.hsk.xyz`, chain ID 133).
- A funded payer address on that testnet, with **0.1 HSK** (100000000000000000 wei), not 1 HSK. Funding transaction (official faucet, first verified on the official RPC on 30 November 2026, 10:44 Asia/Hong_Kong, and still 0.1 HSK when re-checked on 1 December 2026, 06:31 Asia/Hong_Kong): [0x37cc600999eb06ffc8ad1e0ec6fad20183575f8e53a8607207dd51d17ec82c95](https://testnet-explorer.hsk.xyz/tx/0x37cc600999eb06ffc8ad1e0ec6fad20183575f8e53a8607207dd51d17ec82c95), success, block 36408586.

The sample terms’ requested rail is only a request. The Payment Agent uses network, token, decimals, and protocol from a **live** HSP `get_chain_config` response before it creates an order. A token address listed in merchant docs is not used as a fallback.

## What is not live yet

- A Gateway-verified on-chain HSP payment. Official HSP QA MCP (`https://mcp-qa.hashkeymerchant.com/`) requires an IP allowlist. From this machine and from the public Vercel host it has returned HTTP 403. No Payment Mandate was submitted, and no payment transaction hash exists. The official QA sheet row for Termslip lists the build-machine egress IP; that is not confirmation, and it does not cover Vercel function egress.
- Test USDC at the contract listed in official HashKey Merchant onboarding docs for `hashkey-testnet` (`0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6`). A live `balanceOf` read returned 0. That contract is from the docs, not from a live `get_chain_config` result.
- Official GitHub `main` at [https://github.com/arults/termslip](https://github.com/arults/termslip) is product commit `6e8eff8`. The public-host adapter lives on local branch `public-vercel` and is what is deployed; do not push later `main` draft-pack commits that record an egress IP.
- A DoraHacks filing. Official close is 3 December 2026, 12:00 Asia/Hong_Kong. Telegram is still missing; Discord `arulsar` is only a backup.
- HSK Chain mainnet. Official rules require a mainnet deploy later if the project is selected to demo or to claim a prize.

## Official path this app follows

Documented in the official [HSP Agentic Payment Setup and Execution Guide](https://dorahacks.io/hackathon/hskchainseoul/agentic-payment-guide) (revision 2026-10-30) and [HashKey Merchant docs](https://hashkey-merchant.github.io/en/index.html):

Receiving-agent terms → confirm `merchant_name`, `pay_to`, and payer separately → `get_chain_config` → `create_order` → `prepare_payment` → explicit approval → sign the returned EIP-712 data → `finalize_payment` → explicit approval → `submit_payment` → `query_payment`.

`payment-safe` is shown as on-chain but not finalized. Only `payment-finalized` is treated as final. If HSP is blocked, the UI says so and does not invent a success.

## Tests

```bash
npm test
```

The tests cover term parsing, cart-mandate construction, live-config versus a docs-listed token, the happy path with a fake MCP (not a live payment), signature rejection, expired quotes, a missing `finalize_payment` tool, `payment-safe` not treated as finalized, unrecognized status not treated as success, and an HSP gateway block that invents no transaction. They do not require a live MCP success.

## Name

Termslip was checked on 30 November 2026 against the public npm registry and a GitHub repository-name search. No existing project with that name was found. It is not an official HashKey product name.

## License

MIT
