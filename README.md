# Termslip

Read a receiving agent’s payment terms, confirm the team name, `pay_to`, and the payer separately, then decline or try one official HSP Payment Mandate.

HSP payment is not live. The official QA MCP (`https://mcp-qa.hashkeymerchant.com/`) was last observed returning HTTP 403, and allowlist confirmation is still missing. If that MCP is blocked, Termslip fails honestly. It does not invent a payment hash, a testnet or mainnet transaction, a faucet claim, or a contract address.

This is the first slice of an entry for the official [HSK Chain Horizon Hackathon · Seoul](https://dorahacks.io/hackathon/hskchainseoul/detail), on the Agent Payments & A2A Settlement track. It is not a full AI trading bot. It has not been filed on DoraHacks.

The public git repository is [https://github.com/arults/termslip](https://github.com/arults/termslip). Official main already includes `6e8eff8` (“Harden Termslip for phone and desktop testers.”).

## How to run

Need Node.js 18 or later.

```bash
git clone https://github.com/arults/termslip.git
cd termslip
npm install
npm test
npm start
```

`npm start` binds to `127.0.0.1` only, on port 7733 unless `PORT` is set. It does not broadcast a transaction on start. Open [http://127.0.0.1:7733](http://127.0.0.1:7733).

If port 7733 is already in use:

```bash
PORT=7734 npm start
```

Then open `http://127.0.0.1:7734`.

To listen on a public interface, set the bind host. Do that only on a machine you intend to expose:

```bash
TERMSLIP_BIND_HOST=0.0.0.0 npm start
```

On Vercel the platform sets `VERCEL`. The same server then uses `0.0.0.0` when the process is started directly, and the local signer stays off. A loopback value of `TERMSLIP_BIND_HOST` is not used on Vercel.

Optional environment values are listed in `.env.example`. They are not loaded automatically; export them in the shell if you need them. A local demo signer can be enabled only for a loopback bind, with `TERMSLIP_ALLOW_LOCAL_SIGNER=1` and `TERMSLIP_PAYER_KEY_FILE` pointing at a key file **outside this repository**. The server ignores that flag on any public bind and whenever `VERCEL` is set. Do not copy a private key into the repo, the UI, or this README. Do not enable the local signer on a public deployment.

If a browser wallet is available, Approve and sign uses `eth_signTypedData_v4` on the EIP-712 data returned by official `prepare_payment`. The app signs only that data, and only after an explicit click.

## Public host

`vercel.json` is the Hobby configuration for the existing Node server. It selects no framework preset and rewrites every request to `api/index.mjs`, which re-exports `server/index.mjs`. `npm start` is still the local command. The function bundle includes `site/`, `agents/`, and `docs/termslip-demo.mp4` so the page, terms, and demo file are available at runtime.

If the project is created on Vercel Hobby, name it `termslip`. This repository does not record a live site URL, because no deployment has been created.

Each browser gets its own slip, stored in the server process. One visitor does not see another visitor’s confirmations. On Vercel, that slip lasts only as long as the function instance does; a new instance starts a fresh slip.

## What a tester does

1. Load the sample receiving agent’s terms (1.00 USD, team name Termslip, requested rail hashkey-testnet / USDC).
2. Confirm the team reporting name, the receiving agent’s payout address, and the payer address, each with its own button. The sample leaves `pay_to` empty on purpose. Enter a payout address you control, or a throwaway test address. A default payer address may appear; it is not confirmed until you click Confirm payer. The payer is never copied from `pay_to`.
3. Decline the terms, or click Create Payment Mandate to try official HSP QA.
4. See a visible result. Today that is an honest HSP connection failure. The official QA MCP was last observed returning HTTP 403, and allowlist confirmation is still missing. If a quote ever appears, you can reject the signature or approve it. The app does not invent a transaction hash.

Reset clears the slip. It does not automatically retry HSP. After a 403, use Try HSP again only when you deliberately want one more check.

To run the same checks without clicking the UI:

```bash
npm test
npm run smoke
```

`npm run smoke` starts a temporary localhost server, reads the official testnet RPC, walks terms → confirm → one HSP prepare, and expects an honest block with no payment hash. It is one HSP attempt, not a retry loop. Do not run it just to poke a blocked MCP again.

A short draft video of the running UI is at `docs/termslip-demo.mp4` (also served at `/demo.mp4` while the app is running). It shows terms, confirmations, and the official HSP QA 403. It does not show a fabricated on-chain payment success.

The UI has been checked at a phone width (375×667) and a desktop width (1280×800). Screenshots of idle, terms, confirmed, and the honest blocked/403 states are in `docs/demo-frames/`.

## What is live

- This app: terms, confirmations, the Payment Mandate path, and failure cases. Local `npm start` is loopback-only. A public bind is used only when `TERMSLIP_BIND_HOST` asks for one, or when the process is running on Vercel.
- Official HSK Chain Testnet RPC (`https://testnet.hsk.xyz`, chain ID 133).
- A funded payer address on that testnet, with **0.1 HSK** (100000000000000000 wei), not 1 HSK. Funding transaction (official faucet for native testnet HSK, not an HSP payment; first verified on the official RPC on 30 November 2026, 10:44 Asia/Hong_Kong, and still 0.1 HSK when re-checked on 1 December 2026, 06:31 Asia/Hong_Kong): [0x37cc600999eb06ffc8ad1e0ec6fad20183575f8e53a8607207dd51d17ec82c95](https://testnet-explorer.hsk.xyz/tx/0x37cc600999eb06ffc8ad1e0ec6fad20183575f8e53a8607207dd51d17ec82c95), success, block 36408586.

The sample terms’ requested rail is only a request. The Payment Agent uses network, token, decimals, and protocol from a **live** HSP `get_chain_config` response before it creates an order. A token address listed in merchant docs is not used as a fallback.

## What is not live yet

- A Gateway-verified on-chain HSP payment. Official HSP QA MCP (`https://mcp-qa.hashkeymerchant.com/`) requires an IP allowlist. It was last observed returning HTTP 403, and allowlist confirmation is still missing. No Payment Mandate was submitted, and no payment transaction hash exists.
- Test USDC at the contract listed in official HashKey Merchant onboarding docs for `hashkey-testnet` (`0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6`). A live `balanceOf` read returned 0. That contract is from the docs, not from a live `get_chain_config` result.
- A deployed public website. Git is already published at https://github.com/arults/termslip (main includes `6e8eff8`). No live site URL is recorded here.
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

The tests cover term parsing, cart-mandate construction, live-config versus a docs-listed token, the happy path with a fake MCP (not a live payment), signature rejection, expired quotes, a missing `finalize_payment` tool, `payment-safe` not treated as finalized, unrecognized status not treated as success, an HSP gateway block that invents no transaction, localhost-by-default versus an explicit public bind, and the local signer staying off on a public bind and on Vercel. They do not call the official QA MCP, and they do not require a live MCP success.

## Name

Termslip was checked on 30 November 2026 against the public npm registry and a GitHub repository-name search. No existing project with that name was found. It is not an official HashKey product name.

## License

MIT
