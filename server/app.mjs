import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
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
export const ROOT = path.join(__dirname, "..");
const SITE = path.join(ROOT, "site");
const TERMS_FILE = path.join(ROOT, "agents", "receiving-terms.json");

// Official merchant onboarding docs (2026-10 page): hashkey-testnet USDC.
// Displayed only as a docs reference until live get_chain_config confirms it.
const DOCS_TESTNET_USDC = "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6";
const FUNDING_TX =
  "0x37cc600999eb06ffc8ad1e0ec6fad20183575f8e53a8607207dd51d17ec82c95";

const COOKIE_PREFIX = "termslip_s";
const COOKIE_MAX_CHUNKS = 8;
const COOKIE_CHUNK_SIZE = 3500;

export function createRuntime(options = {}) {
  const publicHost = Boolean(options.publicHost) || process.env.VERCEL === "1";
  return {
    publicHost,
    teamName: process.env.TERMSLIP_TEAM_NAME || "Termslip",
    payerAddress:
      process.env.TERMSLIP_PAYER_ADDRESS ||
      "0x14314cDee16504c167907c366aeCbf2daf588E04",
    payTo: process.env.TERMSLIP_PAY_TO || null,
    mcpUrl: process.env.HSP_MCP_URL || DEFAULT_MCP_URL,
    rpcUrl: process.env.HSK_TESTNET_RPC || HSK_TESTNET_RPC,
    keyFile: process.env.TERMSLIP_PAYER_KEY_FILE || "",
    allowLocalSigner:
      !publicHost && process.env.TERMSLIP_ALLOW_LOCAL_SIGNER === "1",
  };
}

function freshState(runtime) {
  return {
    session: createSession({
      teamName: runtime.teamName,
      payerAddress: runtime.payerAddress,
      payTo: runtime.payTo,
    }),
    hspBlock: null,
    lastHealth: null,
  };
}

export function createMemoryStore(runtime) {
  const state = freshState(runtime);
  return {
    kind: "memory",
    load() {
      return state;
    },
    cookieHeaders() {
      return [];
    },
  };
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

export function packSessionState(state) {
  return zlib
    .deflateSync(Buffer.from(JSON.stringify(state), "utf8"), { level: 9 })
    .toString("base64url");
}

export function unpackSessionState(packed) {
  const json = zlib.inflateSync(Buffer.from(packed, "base64url")).toString("utf8");
  return JSON.parse(json);
}

function readPackedFromCookies(cookieHeader) {
  const cookies = parseCookies(cookieHeader);
  const parts = [];
  for (let i = 0; i < COOKIE_MAX_CHUNKS; i += 1) {
    const value = cookies[`${COOKIE_PREFIX}${i}`];
    if (!value) break;
    parts.push(value);
  }
  if (!parts.length) return null;
  return parts.join("");
}

export function sessionCookieHeaders(packed, { secure = false, existingHeader = "" } = {}) {
  const cookies = parseCookies(existingHeader);
  const chunks = packed
    ? packed.match(new RegExp(`.{1,${COOKIE_CHUNK_SIZE}}`, "g")) || []
    : [];
  if (chunks.length > COOKIE_MAX_CHUNKS) {
    throw new Error("Session is too large to store in cookies.");
  }
  const attrs = [
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    secure ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
  const headers = [];
  for (let i = 0; i < COOKIE_MAX_CHUNKS; i += 1) {
    const name = `${COOKIE_PREFIX}${i}`;
    if (i < chunks.length) {
      headers.push(`${name}=${chunks[i]}; ${attrs}`);
    } else if (cookies[name] || i === 0 && !packed) {
      headers.push(`${name}=; ${attrs}; Max-Age=0`);
    }
  }
  return headers;
}

export function createCookieStore(runtime) {
  let current = freshState(runtime);
  let dirty = true;
  return {
    kind: "cookie",
    load(req) {
      const packed = readPackedFromCookies(req?.headers?.cookie);
      if (packed) {
        try {
          const parsed = unpackSessionState(packed);
          if (parsed && parsed.session && parsed.session.state) {
            current = {
              session: parsed.session,
              hspBlock: parsed.hspBlock || null,
              lastHealth: parsed.lastHealth || null,
            };
            dirty = false;
            return current;
          }
        } catch {
          // Start a fresh slip if a cookie is truncated or unreadable.
        }
      }
      current = freshState(runtime);
      dirty = true;
      return current;
    },
    cookieHeaders(req, { secure = false } = {}) {
      const packed = packSessionState({
        session: current.session,
        hspBlock: current.hspBlock,
        lastHealth: current.lastHealth,
      });
      return sessionCookieHeaders(packed, {
        secure,
        existingHeader: req?.headers?.cookie || "",
      });
    },
    get dirty() {
      return dirty;
    },
  };
}

export function requestUrl(req, fallbackOrigin = "http://127.0.0.1") {
  const proto = req.headers?.["x-forwarded-proto"] || "http";
  const host = req.headers?.["x-forwarded-host"] || req.headers?.host || "127.0.0.1";
  const forwarded =
    req.headers?.["x-forwarded-uri"] ||
    req.headers?.["x-vercel-original-path"] ||
    req.headers?.["x-invoke-path"];
  const raw = req.url || "/";
  const rawPath = raw.startsWith("http") ? new URL(raw).pathname + new URL(raw).search : raw;
  // When a rewrite sends every path to /api, prefer the original public path.
  const looksRewritten =
    rawPath === "/api" ||
    rawPath.startsWith("/api?") ||
    rawPath === "/api/index" ||
    rawPath.startsWith("/api/index?") ||
    rawPath === "/api/gateway" ||
    rawPath.startsWith("/api/gateway?");
  const pathAndQuery = looksRewritten && forwarded ? forwarded : rawPath;
  try {
    return new URL(pathAndQuery, `${proto}://${host}`);
  } catch {
    return new URL(rawPath, fallbackOrigin);
  }
}

function defaultTerms() {
  return JSON.parse(fs.readFileSync(TERMS_FILE, "utf8"));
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

function isSecureRequest(req, runtime) {
  if (runtime.publicHost) return true;
  const proto = String(req.headers?.["x-forwarded-proto"] || "");
  return proto.split(",")[0].trim() === "https";
}

function send(res, status, headers, body, extraHeaders = []) {
  const setCookie = extraHeaders;
  const merged = { ...headers };
  if (setCookie.length) {
    // writeHead accepts Set-Cookie as an array.
    merged["Set-Cookie"] = setCookie;
  }
  res.writeHead(status, merged);
  if (body !== undefined && body !== null && body !== false) res.end(body);
}

function json(res, status, body, extraHeaders = []) {
  send(
    res,
    status,
    {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
    JSON.stringify(body, null, 2),
    extraHeaders,
  );
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body != null && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
      return resolve(req.body);
    }
    if (Buffer.isBuffer(req.body)) {
      const raw = req.body.toString("utf8");
      if (!raw) return resolve({});
      try {
        return resolve(JSON.parse(raw));
      } catch (error) {
        return reject(error);
      }
    }
    if (typeof req.body === "string") {
      if (!req.body) return resolve({});
      try {
        return resolve(JSON.parse(req.body));
      } catch (error) {
        return reject(error);
      }
    }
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

function serveStatic(req, res, extraHeaders = []) {
  let urlPath = decodeURIComponent(requestUrl(req).pathname);
  if (urlPath === "/") urlPath = "/index.html";
  const file = path.normalize(path.join(SITE, urlPath));
  const siteRoot = SITE.endsWith(path.sep) ? SITE : SITE + path.sep;
  if (file !== SITE && !file.startsWith(siteRoot)) {
    send(res, 403, { "content-type": "text/plain; charset=utf-8" }, "Forbidden", extraHeaders);
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    send(res, 404, { "content-type": "text/plain; charset=utf-8" }, "Not found", extraHeaders);
    return;
  }
  res.writeHead(200, {
    "content-type": mime(file),
    ...(extraHeaders.length ? { "Set-Cookie": extraHeaders } : {}),
  });
  fs.createReadStream(file).pipe(res);
}

async function networkSnapshot(runtime, hspBlock, lastHealth) {
  const live = await readNetwork({
    rpcUrl: runtime.rpcUrl,
    address: runtime.payerAddress,
    tokenAddress: DOCS_TESTNET_USDC,
  });
  return {
    rpcUrl: runtime.rpcUrl,
    chainId: live.chainId,
    expectedChainId: HSK_TESTNET_CHAIN_ID,
    chainIdMatches: live.chainIdMatches,
    payer: runtime.payerAddress,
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
      mcpUrl: runtime.mcpUrl,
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

function localSignerAvailable(runtime) {
  return Boolean(runtime.allowLocalSigner && runtime.keyFile && fs.existsSync(runtime.keyFile));
}

function cookieList(req, runtime, store) {
  return store.cookieHeaders(req, { secure: isSecureRequest(req, runtime) }) || [];
}

export async function handleRequest(req, res, ctx) {
  const runtime = ctx.runtime;
  const store = ctx.store;
  const state = store.load(req);
  let { session, hspBlock, lastHealth } = state;
  const cookies = () => cookieList(req, runtime, store);

  try {
    const url = requestUrl(req);

    const termsPath = url.pathname === "/agent/terms" || url.pathname === "/api/receiving-terms" || url.pathname === "/api/agent/terms";
    if (req.method === "GET" && termsPath) {
      return json(res, 200, defaultTerms(), cookies());
    }
    if (req.method === "GET" && url.pathname === "/api/state") {
      return json(res, 200, {
        ...publicView(session),
        localSigner: localSignerAvailable(runtime),
        mcpUrl: runtime.mcpUrl,
        hspBlock,
      }, cookies());
    }
    if (req.method === "GET" && url.pathname === "/api/network") {
      return json(res, 200, await networkSnapshot(runtime, hspBlock, lastHealth), cookies());
    }
    if (req.method === "POST" && url.pathname === "/api/reset") {
      const fresh = freshState(runtime);
      state.session = fresh.session;
      state.hspBlock = fresh.hspBlock;
      state.lastHealth = fresh.lastHealth;
      session = state.session;
      hspBlock = state.hspBlock;
      lastHealth = state.lastHealth;
      return json(res, 200, publicView(session), cookies());
    }
    if (req.method === "POST" && url.pathname === "/api/terms") {
      const body = await readBody(req);
      loadTerms(session, body.terms || defaultTerms());
      return json(res, 200, publicView(session), cookies());
    }
    if (req.method === "POST" && url.pathname === "/api/confirm") {
      const body = await readBody(req);
      confirmField(session, body.field, body.value);
      return json(res, 200, publicView(session), cookies());
    }
    if (req.method === "POST" && url.pathname === "/api/decline") {
      const body = await readBody(req);
      decline(session, body.reason);
      return json(res, 200, publicView(session), cookies());
    }
    if (req.method === "POST" && url.pathname === "/api/prepare") {
      if (hspBlock && url.searchParams.get("retry") !== "1") {
        failFromError(session, new HspBlockedError({
          status: hspBlock.status,
          detail: hspBlock.detail,
        }));
        return json(res, 200, publicView(session), cookies());
      }
      const mcp = createMcpClient({ url: runtime.mcpUrl });
      try {
        lastHealth = await checkHealth(runtime.mcpUrl);
        state.lastHealth = lastHealth;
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
        state.hspBlock = null;
      } catch (error) {
        if (error instanceof HspBlockedError || error.code === "hsp_blocked") {
          hspBlock = { status: error.status, detail: error.detail, at: new Date().toISOString() };
          state.hspBlock = hspBlock;
        }
        failFromError(session, error);
      }
      return json(res, 200, publicView(session), cookies());
    }
    if (req.method === "POST" && url.pathname === "/api/sign") {
      const body = await readBody(req);
      if (body.decision === "reject") {
        rejectSignature(session, body.reason);
        return json(res, 200, publicView(session), cookies());
      }
      if (body.signature) {
        acceptBrowserSignature(session, body.signature, body.address);
        const mcp = createMcpClient({ url: runtime.mcpUrl });
        try {
          await finalizeMandate(session, { mcp });
        } catch (error) {
          failFromError(session, error);
        }
        return json(res, 200, publicView(session), cookies());
      }
      if (!localSignerAvailable(runtime)) {
        return json(res, 400, {
          error: "No local signer is enabled. Sign in the browser wallet, or set TERMSLIP_ALLOW_LOCAL_SIGNER=1 with a key file for a localhost demo.",
          ...publicView(session),
        }, cookies());
      }
      const loaded = loadKeyFile(runtime.keyFile, fs);
      if (loaded.address && loaded.address.toLowerCase() !== session.confirmed.payer.toLowerCase()) {
        return json(res, 400, {
          error: "The local key file address does not match the confirmed payer.",
          ...publicView(session),
        }, cookies());
      }
      try {
        await signQuote(session, (eip712) => signEip712WithPrivateKey(loaded.privateKey, eip712));
        const mcp = createMcpClient({ url: runtime.mcpUrl });
        await finalizeMandate(session, { mcp });
      } catch (error) {
        failFromError(session, error);
      }
      return json(res, 200, publicView(session), cookies());
    }
    if (req.method === "POST" && url.pathname === "/api/submit") {
      const body = await readBody(req);
      if (body.decision === "reject") {
        rejectSubmit(session, body.reason);
        return json(res, 200, publicView(session), cookies());
      }
      const mcp = createMcpClient({ url: runtime.mcpUrl });
      try {
        await submitMandate(session, { mcp });
      } catch (error) {
        failFromError(session, error);
      }
      return json(res, 200, publicView(session), cookies());
    }
    if (req.method === "POST" && url.pathname === "/api/query") {
      const mcp = createMcpClient({ url: runtime.mcpUrl });
      try {
        await queryPayment(session, { mcp });
      } catch (error) {
        failFromError(session, error);
      }
      return json(res, 200, publicView(session), cookies());
    }

    if (req.method === "GET" && url.pathname === "/demo.mp4") {
      const demo = path.join(ROOT, "docs", "termslip-demo.mp4");
      if (!fs.existsSync(demo)) {
        send(res, 404, { "content-type": "text/plain; charset=utf-8" }, "Not found", cookies());
        return;
      }
      const stat = fs.statSync(demo);
      const range = req.headers.range;
      const match = range && /^bytes=(\d+)-(\d*)$/.exec(range);
      const cookieHeaders = cookies();
      if (match) {
        const start = Number(match[1]);
        const end = match[2] ? Number(match[2]) : stat.size - 1;
        if (start >= stat.size || end >= stat.size || start > end) {
          send(res, 416, { "content-range": `bytes */${stat.size}` }, null, cookieHeaders);
          res.end();
          return;
        }
        res.writeHead(206, {
          "content-type": "video/mp4",
          "content-length": end - start + 1,
          "content-range": `bytes ${start}-${end}/${stat.size}`,
          "accept-ranges": "bytes",
          ...(cookieHeaders.length ? { "Set-Cookie": cookieHeaders } : {}),
        });
        fs.createReadStream(demo, { start, end }).pipe(res);
        return;
      }
      res.writeHead(200, {
        "content-type": "video/mp4",
        "content-length": stat.size,
        "accept-ranges": "bytes",
        ...(cookieHeaders.length ? { "Set-Cookie": cookieHeaders } : {}),
      });
      fs.createReadStream(demo).pipe(res);
      return;
    }
    if (req.method === "GET") return serveStatic(req, res, cookies());
    json(res, 404, { error: "Not found" }, cookies());
  } catch (error) {
    json(res, 400, { error: error.message, ...(session ? publicView(session) : {}) }, cookies());
  }
}

export function createServer(options = {}) {
  const runtime = options.runtime || createRuntime(options);
  const store = options.store || createMemoryStore(runtime);
  return http.createServer(async (req, res) => {
    await handleRequest(req, res, { runtime, store });
  });
}
