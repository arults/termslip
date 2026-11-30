import { test } from "node:test";
import assert from "node:assert/strict";
import { describePaymentStatus, pendingConfirmation } from "../lib/status.mjs";
import { weiToHsk } from "../lib/rpc.mjs";

test("payment-safe is not presented as finalized", () => {
  const view = describePaymentStatus({
    status: "payment-safe",
    tx_signature: "0xabc",
    attribution_verified: true,
  });
  assert.equal(view.kind, "safe");
  assert.equal(view.treatAsFinalized, false);
  assert.equal(view.stopPolling, true);
  assert.match(view.detail, /not yet finalized/i);
  assert.equal(view.txHash, "0xabc");
});

test("payment-finalized is the only finalized state", () => {
  const view = describePaymentStatus({ status: "payment-finalized", payment: { tx_signature: "0xdef" } });
  assert.equal(view.treatAsFinalized, true);
  assert.equal(view.kind, "finalized");
});

test("missing or unrecognized status is not treated as success", () => {
  const missing = describePaymentStatus({});
  assert.equal(missing.kind, "unavailable");
  assert.equal(missing.treatAsFinalized, false);
  const weird = describePaymentStatus({ status: "payment-maybe" });
  assert.equal(weird.kind, "unrecognized");
  assert.equal(weird.treatAsFinalized, false);
});

test("pending confirmation keeps identifiers and does not invent a hash", () => {
  const view = pendingConfirmation("flow-1", "pay-1");
  assert.equal(view.txHash, null);
  assert.equal(view.flowId, "flow-1");
  assert.equal(view.treatAsFinalized, false);
});

test("0.1 HSK formats exactly from wei, not as 1 HSK", () => {
  assert.equal(weiToHsk("100000000000000000"), "0.1");
  assert.equal(weiToHsk("0x16345785d8a0000"), "0.1");
  assert.notEqual(weiToHsk("100000000000000000"), "1");
  assert.equal(weiToHsk(0), "0");
  assert.equal(weiToHsk("1000000000000000000"), "1");
});
