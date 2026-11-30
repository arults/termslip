import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import {
  createRuntime,
  createMemoryStore,
  createCookieStore,
  createServer,
  packSessionState,
  unpackSessionState,
  sessionCookieHeaders,
  requestUrl,
} from "../server/app.mjs";
import { createSession, loadTerms } from "../lib/flow.mjs";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const sampleTerms = JSON.parse(readFileSync(path.join(root, "agents/receiving-terms.json"), "utf8"));

async function listen(store) {
  const runtime = createRuntime();
  const server = createServer({ runtime, store });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  return { server, base: `http://127.0.0.1:${port}` };
}

function cookieHeaderFromResponse(res) {
  const raw = res.headers.getSetCookie?.() || res.headers.get("set-cookie");
  const parts = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return parts
    .map((line) => line.split(";")[0])
    .filter((pair) => pair && !pair.endsWith("="))
    .join("; ");
}

async function json(url, { method = "GET", body, cookie } = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { res, data, cookie: cookieHeaderFromResponse(res) };
}

test("cookie pack/unpack round-trips a slip and splits oversized payloads", () => {
  const session = createSession({ teamName: "Termslip" });
  loadTerms(session, sampleTerms);
  const packed = packSessionState({ session, hspBlock: { status: 403 }, lastHealth: null });
  const out = unpackSessionState(packed);
  assert.equal(out.session.state, "terms_loaded");
  assert.equal(out.hspBlock.status, 403);
  const huge = packSessionState({
    session: { ...session, events: Array.from({ length: 200 }, (_, i) => ({ at: "t", message: `e${i}`.repeat(40) })) },
    hspBlock: null,
    lastHealth: null,
  });
  const headers = sessionCookieHeaders(huge, { existingHeader: "" });
  assert.ok(headers.length >= 1);
  assert.ok(headers.every((line) => line.includes("HttpOnly")));
  const joined = headers
    .filter((line) => line.startsWith("termslip_s") && !line.includes("Max-Age=0"))
    .map((line) => line.split("=")[1].split(";")[0])
    .join("");
  const again = unpackSessionState(joined);
  assert.equal(again.session.events.length, 200);
});

test("requestUrl prefers the original path when a rewrite points at /api", () => {
  const url = requestUrl({
    url: "/api",
    headers: {
      "x-forwarded-proto": "https",
      "x-forwarded-host": "termslip.vercel.app",
      "x-forwarded-uri": "/styles.css",
    },
  });
  assert.equal(url.pathname, "/styles.css");
  assert.equal(url.host, "termslip.vercel.app");
});

test("memory store still serves the local product on localhost", async () => {
  const runtime = createRuntime();
  const { server, base } = await listen(createMemoryStore(runtime));
  try {
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.match(html, /name="viewport"/);
    const { data: terms } = await json(`${base}/agent/terms`);
    assert.equal(terms.agent_name, "Notes Agent");
    const alt = await json(`${base}/api/receiving-terms`);
    assert.equal(alt.data.agent_name, "Notes Agent");
    const loaded = await json(`${base}/api/terms`, { method: "POST", body: {} });
    assert.equal(loaded.data.state, "terms_loaded");
    const state = await json(`${base}/api/state`);
    assert.equal(state.data.state, "terms_loaded");
  } finally {
    server.close();
  }
});

test("cookie store keeps the slip across a new process instance", async () => {
  const runtime = createRuntime({ publicHost: true });
  const first = await listen(createCookieStore(runtime));
  let cookie = "";
  try {
    const loaded = await json(`${first.base}/api/terms`, { method: "POST", body: {} });
    assert.equal(loaded.data.state, "terms_loaded");
    cookie = loaded.cookie;
    assert.match(cookie, /termslip_s0=/);
    const confirmed = await json(`${first.base}/api/confirm`, {
      method: "POST",
      body: { field: "merchant_name", value: "Termslip" },
      cookie,
    });
    cookie = confirmed.cookie || cookie;
    assert.equal(confirmed.data.state, "confirming");
    assert.equal(confirmed.data.confirmed.merchantName, "Termslip");
  } finally {
    first.server.close();
  }

  const second = await listen(createCookieStore(createRuntime({ publicHost: true })));
  try {
    const state = await json(`${second.base}/api/state`, { cookie });
    assert.equal(state.data.state, "confirming");
    assert.equal(state.data.confirmed.merchantName, "Termslip");
    assert.equal(state.data.localSigner, false);
  } finally {
    second.server.close();
  }
});

test("public host runtime refuses the local signer even if the env flag is set", () => {
  const previous = process.env.TERMSLIP_ALLOW_LOCAL_SIGNER;
  process.env.TERMSLIP_ALLOW_LOCAL_SIGNER = "1";
  try {
    const runtime = createRuntime({ publicHost: true });
    assert.equal(runtime.allowLocalSigner, false);
  } finally {
    if (previous === undefined) delete process.env.TERMSLIP_ALLOW_LOCAL_SIGNER;
    else process.env.TERMSLIP_ALLOW_LOCAL_SIGNER = previous;
  }
});
