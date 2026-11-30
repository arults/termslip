import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { localSignerPermitted, resolveListen } from "../lib/bind.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function childEnv(extra = {}) {
  const env = { ...process.env };
  delete env.VERCEL;
  delete env.VERCEL_ENV;
  delete env.TERMSLIP_BIND_HOST;
  delete env.TERMSLIP_ALLOW_LOCAL_SIGNER;
  delete env.TERMSLIP_PAYER_KEY_FILE;
  env.PORT = "0";
  // Keep a mistaken prepare call off the official QA host.
  env.HSP_MCP_URL = "http://127.0.0.1:9/";
  return { ...env, ...extra, HSP_MCP_URL: "http://127.0.0.1:9/" };
}

function startServer(extra) {
  const child = spawn(process.execPath, ["server/index.mjs"], {
    cwd: root,
    env: childEnv(extra),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let settled = false;
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    output += chunk;
  });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`server did not start\n${output}`));
    }, 8000);
    const check = () => {
      if (settled) return;
      if (/Termslip http:\/\/\S+:\d+/.test(output) && /Local signer enabled:/.test(output)) {
        settled = true;
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on("data", check);
    child.on("exit", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`server exited ${code} before ready\n${output}`));
    });
    check();
  });
  return {
    child,
    ready,
    text: () => output,
    async stop() {
      if (child.exitCode !== null || child.signalCode) return;
      child.kill("SIGTERM");
      await Promise.race([
        once(child, "exit"),
        new Promise((resolve) => {
          setTimeout(() => {
            child.kill("SIGKILL");
            resolve();
          }, 2000);
        }),
      ]);
    },
  };
}

test("npm start defaults to loopback and a public bind is explicit", () => {
  const local = resolveListen({});
  assert.equal(local.host, "127.0.0.1");
  assert.equal(local.port, 7733);
  assert.equal(local.source, "default");
  assert.equal(local.loopback, true);
  assert.equal(local.publicBind, false);

  const otherPort = resolveListen({ PORT: "7734" });
  assert.equal(otherPort.port, 7734);
  assert.equal(otherPort.host, "127.0.0.1");

  const blank = resolveListen({ TERMSLIP_BIND_HOST: "   " });
  assert.equal(blank.host, "127.0.0.1");
  assert.equal(blank.source, "default");

  const loopback = resolveListen({ TERMSLIP_BIND_HOST: "localhost" });
  assert.equal(loopback.loopback, true);

  const pub = resolveListen({ TERMSLIP_BIND_HOST: "0.0.0.0" });
  assert.equal(pub.host, "0.0.0.0");
  assert.equal(pub.source, "TERMSLIP_BIND_HOST");
  assert.equal(pub.publicBind, true);
  assert.equal(pub.loopback, false);
});

test("Vercel binds publicly and a loopback override does not stick", () => {
  const vercel = resolveListen({ VERCEL: "1" });
  assert.equal(vercel.host, "0.0.0.0");
  assert.equal(vercel.source, "vercel");
  assert.equal(vercel.publicBind, true);

  const forced = resolveListen({ VERCEL: "1", TERMSLIP_BIND_HOST: "127.0.0.1" });
  assert.equal(forced.host, "0.0.0.0");
  assert.equal(forced.source, "vercel");

  const platformHost = resolveListen({ VERCEL: "1", TERMSLIP_BIND_HOST: "0.0.0.0" });
  assert.equal(platformHost.host, "0.0.0.0");
  assert.equal(platformHost.source, "TERMSLIP_BIND_HOST");
});

test("the local signer is refused on a public bind and on Vercel", () => {
  assert.equal(localSignerPermitted({}), false);
  assert.equal(localSignerPermitted({ TERMSLIP_ALLOW_LOCAL_SIGNER: "1" }), true);
  assert.equal(localSignerPermitted({ TERMSLIP_ALLOW_LOCAL_SIGNER: "true" }), false);
  assert.equal(
    localSignerPermitted({
      TERMSLIP_ALLOW_LOCAL_SIGNER: "1",
      TERMSLIP_BIND_HOST: "localhost",
    }),
    true
  );
  assert.equal(
    localSignerPermitted({
      TERMSLIP_ALLOW_LOCAL_SIGNER: "1",
      TERMSLIP_BIND_HOST: "0.0.0.0",
    }),
    false
  );
  assert.equal(
    localSignerPermitted({
      VERCEL: "1",
      TERMSLIP_ALLOW_LOCAL_SIGNER: "1",
      TERMSLIP_BIND_HOST: "127.0.0.1",
    }),
    false
  );
});

test("Hobby config rewrites to the Node server and does not enable a local signer", () => {
  const vercel = JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8"));
  assert.equal(vercel.framework, null);
  assert.equal(vercel.rewrites[0].destination, "/api");
  assert.match(vercel.functions["api/index.mjs"].includeFiles, /site\/\*\*/);
  assert.match(vercel.functions["api/index.mjs"].includeFiles, /agents\/\*\*/);
  assert.match(vercel.functions["api/index.mjs"].includeFiles, /termslip-demo\.mp4/);
  assert.equal(vercel.env, undefined);
  const raw = readFileSync(path.join(root, "vercel.json"), "utf8");
  assert.doesNotMatch(raw, /TERMSLIP_ALLOW_LOCAL_SIGNER/);
  assert.doesNotMatch(raw, /vercel\.app/);
  const entry = readFileSync(path.join(root, "api/index.mjs"), "utf8");
  assert.match(entry, /server\/index\.mjs/);
});

test("public copy names the published git remote and the blocked QA MCP", () => {
  const readme = readFileSync(path.join(root, "README.md"), "utf8");
  assert.match(readme, /https:\/\/github\.com\/arults\/termslip/);
  assert.match(readme, /6e8eff8/);
  assert.match(readme, /HTTP 403/);
  assert.match(readme, /allowlist confirmation is still missing/);
  assert.match(readme, /HSP payment is not live/);
  assert.doesNotMatch(readme, /has not been pushed/);
  assert.doesNotMatch(readme, /hsk-horizon-seoul/);
  assert.doesNotMatch(readme, /HSP payment is live/);
  const example = readFileSync(path.join(root, ".env.example"), "utf8");
  assert.match(example, /TERMSLIP_BIND_HOST/);
  assert.match(example, /ignored on a public bind/i);
  assert.match(example, /outside this repository|outside\/this\/repo/);
});

test("two browsers do not share a slip and a block still invents no transaction", async () => {
  const server = startServer();
  try {
    await server.ready;
    const match = server.text().match(/Termslip http:\/\/127\.0\.0\.1:(\d+)/);
    const base = `http://127.0.0.1:${match[1]}`;
    const first = await fetch(`${base}/api/terms`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const setCookie = first.headers.get("set-cookie") || "";
    assert.match(setCookie, /termslip=/);
    const cookie = setCookie.split(";")[0];
    const loaded = await first.json();
    assert.equal(loaded.state, "terms_loaded");
    assert.equal(loaded.honesty.onChainTx, false);
    const second = await fetch(`${base}/api/state`);
    const other = await second.json();
    assert.equal(other.state, "idle");
    assert.notEqual(second.headers.get("set-cookie"), cookie);
    const again = await fetch(`${base}/api/state`, { headers: { cookie } });
    const same = await again.json();
    assert.equal(same.state, "terms_loaded");
    assert.equal(same.order, null);
    assert.equal(same.query, null);
    assert.equal(same.honesty.onChainTx, false);
  } finally {
    await server.stop();
  }
});

test("importing the server does not open a port", async () => {
  const child = spawn(
    process.execPath,
    ["--input-type=module", "-e", "import './server/index.mjs'; await new Promise((r) => setTimeout(r, 300));"],
    { cwd: root, env: childEnv(), stdio: ["ignore", "pipe", "pipe"] }
  );
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    output += chunk;
  });
  const [code] = await once(child, "exit");
  assert.equal(code, 0, output);
  assert.doesNotMatch(output, /Termslip http:/);
});

test("a started server stays on localhost unless a public bind is requested", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "termslip-"));
  const keyFile = path.join(dir, "wallet.json");
  writeFileSync(keyFile, "{}\n");
  const local = startServer({
    TERMSLIP_ALLOW_LOCAL_SIGNER: "1",
    TERMSLIP_PAYER_KEY_FILE: keyFile,
  });
  const pub = startServer({
    TERMSLIP_BIND_HOST: "0.0.0.0",
    TERMSLIP_ALLOW_LOCAL_SIGNER: "1",
    TERMSLIP_PAYER_KEY_FILE: keyFile,
  });
  const vercel = startServer({
    VERCEL: "1",
    TERMSLIP_ALLOW_LOCAL_SIGNER: "1",
    TERMSLIP_PAYER_KEY_FILE: keyFile,
  });
  try {
    await Promise.all([local.ready, pub.ready, vercel.ready]);
    assert.match(local.text(), /Termslip http:\/\/127\.0\.0\.1:\d+/);
    assert.match(local.text(), /binds to localhost only/);
    assert.match(local.text(), /Local signer enabled: true/);
    assert.match(pub.text(), /Termslip http:\/\/0\.0\.0\.0:\d+/);
    assert.match(pub.text(), /public host/);
    assert.match(pub.text(), /Local signer enabled: false/);
    assert.match(vercel.text(), /Termslip http:\/\/0\.0\.0\.0:\d+/);
    assert.match(vercel.text(), /Local signer enabled: false/);

    const match = local.text().match(/Termslip http:\/\/127\.0\.0\.1:(\d+)/);
    const home = await fetch(`http://127.0.0.1:${match[1]}/`);
    assert.equal(home.status, 200);
    const icon = await fetch(`http://127.0.0.1:${match[1]}/favicon.ico`);
    assert.equal(icon.status, 204);
    const html = await home.text();
    assert.match(html, /HSP payment is not live/);
    assert.match(html, /HTTP 403/);
    assert.match(html, /allowlist confirmation is still missing/);
    assert.doesNotMatch(html, /HSP payment is live/);

    const stateRes = await fetch(`http://127.0.0.1:${match[1]}/api/state`);
    const state = await stateRes.json();
    assert.equal(state.localSigner, true);
    assert.equal(state.honesty.onChainTx, false);
    assert.equal(state.query, null);
    assert.equal(state.order, null);

    const pubMatch = pub.text().match(/Termslip http:\/\/0\.0\.0\.0:(\d+)/);
    const pubState = await fetch(`http://127.0.0.1:${pubMatch[1]}/api/state`).then((res) => res.json());
    assert.equal(pubState.localSigner, false);
    assert.equal(pubState.honesty.onChainTx, false);
  } finally {
    await Promise.all([local.stop(), pub.stop(), vercel.stop()]);
    rmSync(dir, { recursive: true, force: true });
  }
});
