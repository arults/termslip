# DoraHacks submission draft — do not file

Official contest: [HSK Chain Horizon Hackathon · Seoul](https://dorahacks.io/hackathon/hskchainseoul/detail)  
Close: 3 December 2026, 13:00 KST = 3 December 2026, 12:00 Asia/Hong_Kong.  
**Do not file this until official requirements are actually live, including a Telegram username and an honest demo of the working product.**

## Form copy

- **Title:** Termslip
- **Track:** Agent Payments & A2A Settlement (HSP: HashKey Settlement Platform)
- **One-line description:** A payment agent that reads another agent’s terms, creates one HSP Payment Mandate, takes a wallet signature, and settles through the official HSP Gateway.
- **Short description:**
  Termslip is a small, honest agent-to-agent payment path on HSK Chain. A receiving agent publishes payment terms. The payment agent shows those terms, asks a person to confirm the team name, the payout address, and the payer, then uses official HSP Agentic Payment to create a Payment Mandate, sign the gateway’s EIP-712 quote, and submit it for on-chain settlement. If the signature is rejected, or the official gateway cannot be reached, the app says so and does not invent a transaction.
- **Team / contact:** Arul Thiyagarajan Saravanan, arul.ts10@gmail.com
- **Backup contact (known, not sufficient alone):** Discord `arulsar`
- **Telegram username:** not available — do not invent one. This is a filing blocker.
- **Git link:** not published yet. Local repository: `/workspace/hsk-horizon-seoul`
- **Demo video:** not published yet. A local draft of the running UI (terms, confirmations, honest HSP QA 403 — no fabricated on-chain success) is at `/workspace/hsk-horizon-seoul/docs/termslip-demo.mp4`. Reshoot after a live HSP payment exists. Demo bar: https://roomonglass.vercel.app/demo.mp4
- **Public website:** not deployed yet.
- **Built on:** HSK Chain Testnet (chain ID 133) plus official HSP QA. Mainnet deploy is a later official step if selected or if a prize is claimed.

## Honesty to include with the filed build

Do not describe an on-chain HSP payment until `query_payment` returns a real status and transaction hash. As of 1 December 2026, 06:39 Asia/Hong_Kong:

- Payer `0x14314cDee16504c167907c366aeCbf2daf588E04` holds 0.1 HSK (100000000000000000 wei), not 1 HSK. Funding tx `0x37cc600999eb06ffc8ad1e0ec6fad20183575f8e53a8607207dd51d17ec82c95`.
- Official HSP QA MCP was not reachable from the build machine (HTTP 403, confirmed again during the local smoke run). No payment hash exists.
- Docs-listed hashkey-testnet USDC balance on that payer is 0.

## Why this must not be filed yet

1. Telegram username is required to file and is missing. Discord `arulsar` is not enough. Even Realities closed unfiled for this reason — do not repeat that.
2. There is no public Git link yet.
3. There is no published short visual demo yet (a local draft exists).
4. The official HSP payment has not yet been executed on-chain.
