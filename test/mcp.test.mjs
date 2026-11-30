import { test } from "node:test";
import assert from "node:assert/strict";
import { checkHealth, HspBlockedError } from "../lib/hsp-mcp.mjs";
import { readNetwork, weiToHsk } from "../lib/rpc.mjs";

test("checkHealth treats HTTP 403 as not ok and not a payment success", async () => {
  const fetchImpl = async () => ({
    ok: false,
    status: 403,
    async text() {
      return "<html>blocked</html>";
    },
  });
  const health = await checkHealth("https://mcp-qa.hashkeymerchant.com/", { fetchImpl });
  assert.equal(health.ok, false);
  assert.equal(health.httpStatus, 403);
  assert.equal(health.ok && health.body?.status === "ok", false);
});

test("checkHealth accepts only {status:ok}", async () => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({ status: "ok" });
    },
  });
  const health = await checkHealth("https://mcp-qa.hashkeymerchant.com/", { fetchImpl });
  assert.equal(health.ok, true);
});

test("readNetwork with a mocked RPC formats 0.1 HSK and chain 133", async () => {
  const replies = {
    eth_chainId: "0x85",
    eth_getBalance: "0x16345785d8a0000",
    eth_call: "0x0",
  };
  const fetchImpl = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    return {
      async json() {
        return { result: replies[body.method] };
      },
    };
  };
  const live = await readNetwork({
    address: "0x14314cDee16504c167907c366aeCbf2daf588E04",
    tokenAddress: "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6",
    fetchImpl,
  });
  assert.equal(live.chainId, 133);
  assert.equal(live.chainIdMatches, true);
  assert.equal(live.nativeHsk, "0.1");
  assert.equal(live.nativeWei, "100000000000000000");
  assert.notEqual(live.nativeHsk, "1");
  assert.equal(live.tokenRaw, "0");
  assert.equal(weiToHsk(live.nativeWei), "0.1");
});

test("network-error health becomes HspBlockedError", async () => {
  const fetchImpl = async () => {
    throw new Error("ECONNRESET");
  };
  await assert.rejects(
    () => checkHealth("https://mcp-qa.hashkeymerchant.com/", { fetchImpl }),
    (error) => error instanceof HspBlockedError && error.code === "hsp_blocked"
  );
});
