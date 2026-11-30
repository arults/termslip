import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createMcpClient, checkHealth, HspBlockedError, DEFAULT_MCP_URL } from "../lib/hsp-mcp.mjs";
import { readNetwork, HSK_TESTNET_RPC, HSK_TESTNET_CHAIN_ID } from "../lib/rpc.mjs";
import { loadKeyFile, signEip712WithPrivateKey } from "../lib/sign.mjs";
import {
  createSession,
  loadTerms,
  confirmField,
  decline,
  preparePayment,
  rejectSignature,
  signQuote,
  acceptBrowserSignature,
  finalizeMandate,
  rejectSubmit,
  submitMandate,
  queryPayment,
  failFromError,
  publicView,
} from "../lib/flow.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const SITE = path.join(ROOT, "site");
const TERMS_FILE = path.join(ROOT, "agents", "receiving-terms.json");

const PORT = Number(process.env.PORT || 7733);
const PAYER_ADDRESS =
  process.env.TERMSLIP_PAYER_ADDRESS ||
  "0x14314cDee16504c167907c366aeCbf2daf588E04";
const TEAM_NAME = process.env.TERMSLIP_TEAM_NAME || "Termslip";
const MCP_URL = process.env.HSP_MCP_URL || DEFAULT_MCP_URL;
const RPC_URL = process.env.HSK_TESTNET_RPC || HSK_TESTNET_RPC;
const KEY_FILE = process.env.TERMSLIP_PAYER_KEY_FILE || "";
const ALLOW_LOCAL_SIGNER = process.env.TERMSLIP_ALLOW_LOCAL_SIGNER === "1";

// Official merchant onboarding docs (2026-10 page): hashkey-testnet USDC.
// Displayed only as a docs reference until live get_chain_config confirms it.
const DOCS_TESTNET_USDC = "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6";
const FUNDING_TX =
  "0x37cc600999eb06ffc8ad1e0ec6fad20183575f8e53a8607207dd51d17ec82c95";

let session = createSession({
  teamName: TEAM_NAME,
  payerAddress: PAYER_ADDRESS,
  payTo: process.env.TERMSLIP_PAY_TO || null,
});

let hspBlock = null;
let lastHealth = null;

function defaultTerms() {
  return JSON.parse(fs.readFileSync(TERMS_FILE, "utf8"));
}

function json(res, status, body) {
  const data = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function mime(file) {
  if (file.endsWith(".html")) return "text/html; charset=utf-8";
  if (file.endsWith(".css")) return "text/css; charset=utf-8";
  if (file.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (file.endsWith(".json")) return "application/json; charset=utf-8";
  if (file.endsWith(".svg")) return "image/svg+xml";
  if (file.endsWith(".mp4")) return "video/mp4";
  return "application/octet-stream";
}

function serveStatic(req, res) {
  let urlPath = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
  if (urlPath === "/") urlPath = "/index.html";
  const file = path.normalize(path.join(SITE, urlPath));
  const siteRoot = SITE.endsWith(path.sep) ? SITE : SITE + path.sep;
  if (file !== SITE && !file.startsWith(siteRoot)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404).end("Not found");
    return;
  }
  res.writeHead(200, { "content-type": mime(file) });
  fs.createReadStream(file).pipe(res);
}

async function networkSnapshot() {
  const live = await readNetwork({
    rpcUrl: RPC_URL,
    address: PAYER_ADDRESS,
    tokenAddress: DOCS_TESTNET_USDC,
  });
  return {
    rpcUrl: RPC_URL,
    chainId: live.chainId,
    expectedChainId: HSK_TESTNET_CHAIN_ID,
    chainIdMatches: live.chainIdMatches,
    payer: PAYER_ADDRESS,
    nativeWei: live.nativeWei,
    nativeHsk: live.nativeHsk,
    funding: {
      tx: FUNDING_TX,
      amountHsk: "0.1",
      amountWei: "100000000000000000",
      from: "0x126A6Bacb3F64D3C949bFE045eFE7250e3aa95B5",
      block: 36408586,
      explorer: `https://testnet-explorer.hsk.xyz/tx/${FUNDING_TX}`,
      note: "Official faucet claim verified on the official HSK testnet RPC. Balance is 0.1 HSK, not 1 HSK.",
    },
    docsUsdc: {
      address: DOCS_TESTNET_USDC,
      source: "Official HashKey Merchant onboarding docs for hashkey-testnet, not a live get_chain_config result.",
      rawBalance: live.tokenRaw,
      isZero: live.tokenRaw === "0",
    },
    hsp: {
      mcpUrl: MCP_URL,
      blocked: hspBlock,
      lastHealth,
      note: hspBlock
        ? "HSP QA MCP was not reachable from this machine. A Payment Mandate has not been submitted. This is not retried automatically."
        : "Live get_chain_config has not been confirmed until you try the official MCP path.",
    },
    honesty: [
      "Native HSK balance is a live official RPC read.",
      "The funding transaction hash is the verified official faucet claim for this address.",
      "No HSP on-chain payment hash exists unless query_payment returns one.",
      "The USDC contract above is from official merchant docs. The Payment Agent will use only a live get_chain_config token when HSP is reachable.",
    ],
  };
}

function localSignerAvailable() {
  return Boolean(ALLOW_LOCAL_SIGNER && KEY_FILE && fs.existsSync(KEY_FILE));
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

    if (req.method === "GET" && url.pathname === "/agent/terms") {
      return json(res, 200, defaultTerms());
    }
    if (req.method === "GET" && url.pathname === "/api/state") {
      return json(res, 200, {
        ...publicView(session),
        localSigner: localSignerAvailable(),
        mcpUrl: MCP_URL,
        hspBlock,
      });
    }
    if (req.method === "GET" && url.pathname === "/api/network") {
      return json(res, 200, await networkSnapshot());
    }
    if (req.method === "POST" && url.pathname === "/api/reset") {
      session = createSession({
        teamName: TEAM_NAME,
        payerAddress: PAYER_ADDRESS,
        payTo: process.env.TERMSLIP_PAY_TO || null,
      });
      return json(res, 200, publicView(session));
    }
    if (req.method === "POST" && url.pathname === "/api/terms") {
      const body = await readBody(req);
      loadTerms(session, body.terms || defaultTerms());
      return json(res, 200, publicView(session));
    }
    if (req.method === "POST" && url.pathname === "/api/confirm") {
      const body = await readBody(req);
      confirmField(session, body.field, body.value);
      return json(res, 200, publicView(session));
    }
    if (req.method === "POST" && url.pathname === "/api/decline") {
      const body = await readBody(req);
      decline(session, body.reason);
      return json(res, 200, publicView(session));
    }
    if (req.method === "POST" && url.pathname === "/api/prepare") {
      if (hspBlock && url.searchParams.get("retry") !== "1") {
        failFromError(session, new HspBlockedError({
          status: hspBlock.status,
          detail: hspBlock.detail,
        }));
        return json(res, 200, publicView(session));
      }
      const mcp = createMcpClient({ url: MCP_URL });
      try {
        lastHealth = await checkHealth(MCP_URL);
        if (!lastHealth.ok) {
          throw new HspBlockedError({
            status: lastHealth.httpStatus,
            detail: typeof lastHealth.body === "string"
              ? lastHealth.body.slice(0, 400)
              : JSON.stringify(lastHealth.body).slice(0, 400),
          });
        }
        await preparePayment(session, { mcp });
        hspBlock = null;
      } catch (error) {
        if (error instanceof HspBlockedError || error.code === "hsp_blocked") {
          hspBlock = { status: error.status, detail: error.detail, at: new Date().toISOString() };
        }
        failFromError(session, error);
      }
      return json(res, 200, publicView(session));
    }
    if (req.method === "POST" && url.pathname === "/api/sign") {
      const body = await readBody(req);
      if (body.decision === "reject") {
        rejectSignature(session, body.reason);
        return json(res, 200, publicView(session));
      }
      if (body.signature) {
        acceptBrowserSignature(session, body.signature, body.address);
        const mcp = createMcpClient({ url: MCP_URL });
        try {
          await finalizeMandate(session, { mcp });
        } catch (error) {
          failFromError(session, error);
        }
        return json(res, 200, publicView(session));
      }
      if (!localSignerAvailable()) {
        return json(res, 400, {
          error: "No local signer is enabled. Sign in the browser wallet, or set TERMSLIP_ALLOW_LOCAL_SIGNER=1 with a key file for a localhost demo.",
          ...publicView(session),
        });
      }
      const loaded = loadKeyFile(KEY_FILE, fs);
      if (loaded.address && loaded.address.toLowerCase() !== session.confirmed.payer.toLowerCase()) {
        return json(res, 400, {
          error: "The local key file address does not match the confirmed payer.",
          ...publicView(session),
        });
      }
      try {
        await signQuote(session, (eip712) => signEip712WithPrivateKey(loaded.privateKey, eip712));
        const mcp = createMcpClient({ url: MCP_URL });
        await finalizeMandate(session, { mcp });
      } catch (error) {
        failFromError(session, error);
      }
      return json(res, 200, publicView(session));
    }
    if (req.method === "POST" && url.pathname === "/api/submit") {
      const body = await readBody(req);
      if (body.decision === "reject") {
        rejectSubmit(session, body.reason);
        return json(res, 200, publicView(session));
      }
      const mcp = createMcpClient({ url: MCP_URL });
      try {
        await submitMandate(session, { mcp });
      } catch (error) {
        failFromError(session, error);
      }
      return json(res, 200, publicView(session));
    }
    if (req.method === "POST" && url.pathname === "/api/query") {
      const mcp = createMcpClient({ url: MCP_URL });
      try {
        await queryPayment(session, { mcp });
      } catch (error) {
        failFromError(session, error);
      }
      return json(res, 200, publicView(session));
    }

    if (req.method === "GET" && url.pathname === "/demo.mp4") {
      const demo = path.join(ROOT, "docs", "termslip-demo.mp4");
      if (!fs.existsSync(demo)) {
        res.writeHead(404).end("Not found");
        return;
      }
      const stat = fs.statSync(demo);
      const range = req.headers.range;
      const match = range && /^bytes=(\d+)-(\d*)$/.exec(range);
      if (match) {
        const start = Number(match[1]);
        const end = match[2] ? Number(match[2]) : stat.size - 1;
        if (start >= stat.size || end >= stat.size || start > end) {
          res.writeHead(416, { "content-range": `bytes */${stat.size}` }).end();
          return;
        }
        res.writeHead(206, {
          "content-type": "video/mp4",
          "content-length": end - start + 1,
          "content-range": `bytes ${start}-${end}/${stat.size}`,
          "accept-ranges": "bytes",
        });
        fs.createReadStream(demo, { start, end }).pipe(res);
        return;
      }
      res.writeHead(200, {
        "content-type": "video/mp4",
        "content-length": stat.size,
        "accept-ranges": "bytes",
      });
      fs.createReadStream(demo).pipe(res);
      return;
    }
    if (req.method === "GET") return serveStatic(req, res);
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  } catch (error) {
    json(res, 400, { error: error.message, ...(session ? publicView(session) : {}) });
  }
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`Port ${PORT} is already in use on 127.0.0.1. Try: PORT=7734 npm start`);
    process.exit(1);
  }
  throw error;
});

server.listen(PORT, "127.0.0.1", () => {
  const bound = server.address();
  const port = typeof bound === "object" && bound ? bound.port : PORT;
  console.log(`Termslip http://127.0.0.1:${port}`);
  console.log("This server binds to localhost only and does not broadcast a transaction on start.");
  console.log(`Default payer (public): ${PAYER_ADDRESS}`);
  console.log(`Local signer enabled: ${localSignerAvailable()}`);
});
