# Public host notes (Vercel, free)

This is for the next builder. It is not a filing and it does not confirm HSP allowlisting.

## What already existed

The product at `6e8eff8` is a Node 18+ HTTP server (`npm start` → `server/index.mjs`, default port 7733). It binds to `127.0.0.1` only and keeps the slip in process memory. That is correct for local testers. It cannot be hosted as a static site (GitHub Pages will not run the API). A long-running Vercel process is also a poor fit: functions and containers scale to zero and do not keep a reliable in-memory session across requests.

## What this branch adds

`public-vercel` is based on product commit `6e8eff8`. Do not merge or push local `main` commits after `6e8eff8` (`8ce493f`, `bb23925`, `35ee1c3`, `a03f07b`); those draft-pack commits record an egress IP and box paths.

- `server/app.mjs` holds the shared request handler.
- `server/index.mjs` is unchanged in behaviour: localhost bind, in-memory session, no transaction on start.
- `api/[...path].mjs` is a free Vercel serverless entry. It uses compressed HttpOnly cookies for the slip so a tester's terms → confirm → prepare flow survives a new function instance. The local signer stays off on this host.
- `vercel.json` copies `site/` and `docs/termslip-demo.mp4` into `public/` at build time so `/`, CSS, JS, and `/demo.mp4` can be served as static files. `/api/*` goes to the function. `/agent/terms` is rewritten to `/api/receiving-terms` (a one-segment API path; multi-segment `/api/agent/terms` 404s on this host).
- Preferred production name: `termslip` (`termslip.vercel.app`). Never use `hsk-horizon.vercel.app`.

## Honest limits

- Official HSP QA (`https://mcp-qa.hashkeymerchant.com/`) is IP-allowlisted. The official QA sheet row for Termslip lists the **build-machine** egress IP, not a Vercel function egress IP. A public deploy will usually still see an honest HTTP 403 until HSP allowlists the host that actually calls QA. Do not invent a Payment Mandate or payment hash. Do not retry the blocked MCP from the box until a sheet ✅ or HSP confirmation exists.
- No paid Vercel plan, no local signer, no private keys on the public host.
- Official `main` on https://github.com/arults/termslip should stay at the product commit until someone deliberately publishes this adapter.

## Local check

```bash
npm install
npm test
npm start
```


## Live URL

Production (free Vercel Hobby-compatible project `termslip` on team Eden, no SSO/password protection, no git auto-deploy of official `main`):

- https://termslip.vercel.app
- https://termslip-eden-0d67.vercel.app

Latest production deployment checked: `dpl_BnEikddrk5bD2HjfNAdtFaapDcW7`. Local signer is off. One public-host `prepare` on 1 December 2026, 07:46 Asia/Hong_Kong returned an honest HSP 403; no Payment Mandate and no payment hash were created. Do not change official submission text to claim otherwise.
