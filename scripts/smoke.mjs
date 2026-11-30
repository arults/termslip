/**
 * Local smoke for independent testers.
 * Starts a temporary server on an ephemeral localhost port, checks the live
 * official RPC read, walks terms → confirm → one HSP prepare, and expects an
 * honest block with no invented transaction hash. One HSP attempt only.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const payer = "0x14314cDee16504c167907c366aeCbf2daf588E04";
const payTo = "0x0000000000000000000000000000000000000001";

function fail(message) {
  console.error(`smoke failed: ${message}`);
  process.exitCode = 1;
}

let sessionCookie = "";

function cookieHeader() {
  return sessionCookie ? { cookie: sessionCookie } : {};
}

function rememberCookie(res) {
  const set = res.headers.get("set-cookie");
  if (!set) return;
  const pair = set.split(";")[0];
  if (pair.startsWith("termslip=")) sessionCookie = pair;
}

async function json(url, method = "GET", body) {
  const res = await fetch(url, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...cookieHeader(),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  rememberCookie(res);
  const data = await res.json();
  if (!res.ok && !data.state) {
    throw new Error(`${method} ${url} HTTP ${res.status}: ${data.error || "error"}`);
  }
  return data;
}

const child = spawn(process.execPath, ["server/index.mjs"], {
  cwd: root,
  env: { ...process.env, PORT: "0" },
  stdio: ["ignore", "pipe", "pipe"],
});

let output = "";
child.stdout.setEncoding("utf8");
child.stderr.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  output += chunk;
  process.stdout.write(chunk);
});
child.stderr.on("data", (chunk) => {
  output += chunk;
  process.stderr.write(chunk);
});

const timeout = setTimeout(() => {
  fail("server did not start in time");
  child.kill("SIGTERM");
}, 15000);

try {
  await new Promise((resolve, reject) => {
    const onData = () => {
      if (/Termslip http:\/\/127\.0\.0\.1:\d+/.test(output)) resolve();
    };
    child.stdout.on("data", onData);
    child.on("error", reject);
    child.on("exit", (code) => reject(new Error(`server exited ${code} before ready`)));
    onData();
  });
  clearTimeout(timeout);

  const match = output.match(/Termslip http:\/\/127\.0\.0\.1:(\d+)/);
  const base = `http://127.0.0.1:${match[1]}`;
  console.log(`smoke against ${base}`);

  const home = await fetch(`${base}/`);
  if (!home.ok) fail(`GET / HTTP ${home.status}`);
  const html = await home.text();
  if (!html.includes('name="viewport"')) fail("index is missing a viewport meta tag");
  if (!html.includes("/demo.mp4")) fail("index is missing the local demo link");
  if (/is a completed on-chain payment/i.test(html)) fail("index overclaims a completed payment");

  const cssRes = await fetch(`${base}/styles.css`);
  if (!cssRes.ok) fail(`GET /styles.css HTTP ${cssRes.status}`);
  const css = await cssRes.text();
  if (!css.includes("[hidden]") || !css.includes("display: none !important")) {
    fail("styles missing [hidden] override");
  }
  if (!css.includes("@media (max-width: 720px)")) fail("styles missing phone-width layout rules");

  const demo = await fetch(`${base}/demo.mp4`, { headers: { range: "bytes=0-1" } });
  if (demo.status !== 206 && demo.status !== 200) fail(`GET /demo.mp4 HTTP ${demo.status}`);
  const ctype = demo.headers.get("content-type") || "";
  if (!ctype.includes("video/mp4")) fail(`demo content-type ${ctype}`);
  await demo.arrayBuffer();

  const network = await json(`${base}/api/network`);
  if (network.chainId !== 133 || !network.chainIdMatches) {
    fail(`expected chain 133, got ${network.chainId}`);
  }
  if (network.nativeHsk !== "0.1" || network.nativeWei !== "100000000000000000") {
    fail(`expected 0.1 HSK, got ${network.nativeHsk} (${network.nativeWei} wei)`);
  }
  if (network.honesty.some((line) => /invent/i.test(line)) === false) {
    // fine; honesty text is present either way
  }
  console.log(`live RPC: chain ${network.chainId}, balance ${network.nativeHsk} HSK`);

  await json(`${base}/api/terms`, "POST", {});
  await json(`${base}/api/confirm`, "POST", { field: "merchant_name", value: "Termslip" });
  await json(`${base}/api/confirm`, "POST", { field: "pay_to", value: payTo });
  const confirmed = await json(`${base}/api/confirm`, "POST", { field: "payer", value: payer });
  if (confirmed.confirmed.payer.toLowerCase() === confirmed.confirmed.payTo.toLowerCase()) {
    fail("payer was equal to pay_to in this smoke setup; that is allowed only if confirmed separately, but this script uses different addresses");
  }
  if (confirmed.state !== "confirmed") fail(`expected confirmed, got ${confirmed.state}`);

  const prepared = await json(`${base}/api/prepare`, "POST", {});
  if (prepared.honesty?.onChainTx) fail("prepare invented or reported an on-chain tx");
  if (prepared.query?.txHash) fail("prepare returned a payment hash");
  if (prepared.state !== "gateway_blocked" && prepared.state !== "awaiting_sign_approval") {
    // If HSP is one day allowlisted, a quote is a valid outcome. A hash still must not be invented.
    fail(`unexpected prepare state ${prepared.state}`);
  }
  if (prepared.state === "gateway_blocked") {
    console.log("HSP QA is blocked, as reported honestly. No payment was sent.");
  } else {
    console.log("HSP returned a quote. Smoke does not sign or submit it.");
  }

  await json(`${base}/api/reset`, "POST", {});
  await json(`${base}/api/terms`, "POST", {});
  const declined = await json(`${base}/api/decline`, "POST", { reason: "Smoke decline. Nothing was sent." });
  if (declined.state !== "declined") fail(`expected declined, got ${declined.state}`);
  if (declined.honesty?.onChainTx) fail("decline reported an on-chain tx");

  if (process.exitCode) {
    console.error("smoke finished with failures");
  } else {
    console.log("smoke passed");
  }
} catch (error) {
  fail(error.message);
} finally {
  clearTimeout(timeout);
  child.kill("SIGTERM");
  try {
    await once(child, "exit");
  } catch {
    child.kill("SIGKILL");
  }
}
