# Termslip happy-path plan

Written 30 November 2026 for the official HSK Chain Horizon Seoul payment track. Implemented in this repository.

## How a tester runs this locally

```bash
git clone https://github.com/arults/termslip.git
cd termslip
npm install
npm test
npm start
```

Open http://127.0.0.1:7733. If that port is busy: `PORT=7734 npm start`. `npm start` binds to localhost only. A public bind is `TERMSLIP_BIND_HOST=0.0.0.0`, or the `0.0.0.0` bind Vercel uses. Do not enable `TERMSLIP_ALLOW_LOCAL_SIGNER` on a public deployment; the server ignores it there.

Then load the sample terms, confirm team name, `pay_to`, and payer with separate buttons, and either decline or try Create Payment Mandate. Expect an honest HSP failure. The official QA MCP was last observed returning HTTP 403, and allowlist confirmation is still missing. Reset clears the slip; it does not automatically retry HSP.

`npm run smoke` repeats that check against a temporary localhost server, including a live official RPC read of the 0.1 HSK payer balance, with one HSP attempt only.

The local UI has been checked at 375×667 (phone) and 1280×800 (desktop). After terms load, confirmation, or a blocked result, the app scrolls the next action or the result into view. Screenshots are in `docs/demo-frames/`. The short recorded run at `docs/termslip-demo.mp4` is also served at `/demo.mp4` while the app is running. It is not a completed on-chain payment.

## Official sequence

The official Seoul [HSP Agentic Payment guide](https://dorahacks.io/hackathon/hskchainseoul/agentic-payment-guide) (revision 2026-10-30) is the authority for tool names and confirmations.

1. A receiving agent publishes payment terms (amount in USD, team reporting name, requested rail, payout address when known).
2. The Payment Agent reads those terms and shows them clearly.
3. A person confirms, one at a time: `merchant_name`, `pay_to`, then the payer address. The payer is not defaulted from `pay_to`.
4. Connect to official HSP QA MCP at `https://mcp-qa.hashkeymerchant.com/` (Streamable HTTP) after IP allowlisting is confirmed.
5. Call `get_chain_config`. Use the live network, chain id, token contract, decimals, and protocol. Do not pick these from memory or from merchant docs if they are not in the live response.
6. Call `create_order` with the confirmed name and `pay_to`, and a cart mandate whose `amount.currency` is `USD`. Do not send `merchant_authorization`.
7. Call `prepare_payment` with the `flow_id`, confirmed payer, and live protocol. Show `pay_to`, payer, and `token_total_raw`. Wait for an explicit approval.
8. Sign only the returned EIP-712 data. Then `finalize_payment` with the signature and the unchanged `payment_payload`, `payment_mandate_contents`, and `cart_hash`.
9. Show recipient, payer, and `token_total_raw` again. After approval, pass `payment_mandate_json` unchanged to `submit_payment`.
10. Poll `query_payment` every 15 seconds. Report the official status. Do not treat `payment-safe` as finalized. Do not invent a hash.

## Failure cases in this slice

- The person declines the terms or rejects the signature or the submit step. Nothing is sent.
- Official HSP QA MCP is unreachable. It was last observed returning HTTP 403, and allowlist confirmation is still missing. The UI reports the block and invents no payment.
- Live `get_chain_config` does not include the requested network and token. The app stops; it does not fall back to a docs-listed contract.

## On-chain readiness

A payer address is funded with 0.1 HSK on official testnet, which is enough for normal gas at the last observed gas price. A live HSP payment still needs:

- HSP Operations to allowlist the machine’s public egress IP.
- The exact test token from a live `get_chain_config` (the official-docs hashkey-testnet USDC balance on this payer is 0).
- Manual token approvals if the live protocol is Permit2. This app will not send those preparation transactions.

Until those are in place, there is no honest HSP payment transaction to broadcast. This app does not deploy an unrelated contract just to create a hash.
