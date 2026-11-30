import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createSession,
  loadTerms,
  confirmField,
  decline,
  preparePayment,
  rejectSignature,
  signQuote,
  finalizeMandate,
  rejectSubmit,
  submitMandate,
  queryPayment,
  failFromError,
  publicView,
} from "../lib/flow.mjs";
import { HspBlockedError } from "../lib/hsp-mcp.mjs";

const payTo = "0x0000000000000000000000000000000000000001";
const payer = "0x14314cDee16504c167907c366aeCbf2daf588E04";

const terms = {
  agent_name: "Notes Agent",
  merchant_name: "Termslip",
  description: "One research note",
  amount: { currency: "USD", value: "1.00" },
  preferred_network: "hashkey-testnet",
  preferred_coin: "USDC",
  pay_to: payTo,
};

function stubMcp({ failAt } = {}) {
  const calls = [];
  return {
    calls,
    async listTools() {
      calls.push("listTools");
      if (failAt === "listTools") {
        throw new HspBlockedError({ status: 403, detail: "Cloudflare" });
      }
      return {
        tools: [],
        names: [
          "get_chain_config",
          "create_order",
          "get_order",
          "prepare_payment",
          "finalize_payment",
          "estimate_fee",
          "submit_payment",
          "query_payment",
        ],
        missing: [],
      };
    },
    async call(name, args) {
      calls.push(name);
      if (failAt === name) {
        throw new HspBlockedError({ status: 403, detail: "blocked" });
      }
      if (name === "get_chain_config") {
        return {
          networks: [
            {
              network: "hashkey-testnet",
              chain_id: 133,
              tokens: [
                {
                  coin: "USDC",
                  address: "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6",
                  decimals: 6,
                  payment_protocol: "eip3009",
                },
              ],
            },
          ],
        };
      }
      if (name === "create_order") {
        assert.equal(args.merchant_name, "Termslip");
        assert.equal(args.pay_to, payTo);
        assert.equal(args.cart_mandate.merchant_authorization, undefined);
        return { flow_id: "flow-live-1", payment_request_id: "pay-live-1" };
      }
      if (name === "prepare_payment") {
        assert.equal(args.payer, payer);
        assert.equal(args.flow_id, "flow-live-1");
        return {
          eip712: {
            domain: { name: "USD Coin", version: "2", chainId: 133, verifyingContract: "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6" },
            types: { TransferWithAuthorization: [{ name: "from", type: "address" }] },
            primaryType: "TransferWithAuthorization",
            message: { from: payer },
          },
          cart_hash: "ab".repeat(32),
          token_total_raw: "1000000",
          quote_expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
          pay_to: payTo,
          payer,
          payment_request_id: "pay-live-1",
          payment_payload: { payload: { signature: "" } },
          payment_mandate_contents: { id: "mandate-1" },
        };
      }
      if (name === "finalize_payment") {
        assert.equal(args.signature, "0xsignature");
        assert.deepEqual(args.payment_payload, { payload: { signature: "" } });
        return { payment_mandate_json: { contents: { id: "mandate-1" }, signature: "0xsignature" } };
      }
      if (name === "submit_payment") {
        assert.deepEqual(args.payment_mandate_json, {
          contents: { id: "mandate-1" },
          signature: "0xsignature",
        });
        return { status: "payment-submitted" };
      }
      if (name === "query_payment") {
        assert.equal(args.expected_merchant_name, "Termslip");
        return {
          status: "payment-finalized",
          tx_signature: "0xnot-used-in-live-ui-unless-mcp-returns-it",
          attribution_verified: true,
          network: "hashkey-testnet",
          to_pay_address: payTo,
          payer_address: payer,
        };
      }
      throw new Error(`unexpected ${name}`);
    },
  };
}

function ready() {
  const session = createSession({ payerAddress: payer });
  loadTerms(session, terms);
  confirmField(session, "merchant_name", "Termslip");
  confirmField(session, "pay_to", payTo);
  confirmField(session, "payer", payer);
  return session;
}

test("happy path: terms, confirmations, mandate, signature, gateway, finalized result", async () => {
  const session = ready();
  const mcp = stubMcp();
  await preparePayment(session, { mcp });
  assert.equal(session.state, "awaiting_sign_approval");
  assert.equal(session.quote.token_total_raw, "1000000");
  await signQuote(session, async () => ({ signature: "0xsignature", address: payer }));
  await finalizeMandate(session, { mcp });
  await submitMandate(session, { mcp });
  await queryPayment(session, { mcp });
  const view = publicView(session);
  assert.equal(view.state, "finalized");
  assert.equal(view.query.treatAsFinalized, true);
  assert.equal(view.honesty.onChainTx, true);
  assert.equal(mcp.calls.includes("finalize_payment"), true);
});

test("signature rejected after a quote: nothing is finalized or submitted", async () => {
  const session = ready();
  const mcp = stubMcp();
  await preparePayment(session, { mcp });
  rejectSignature(session, "The payer clicked Reject.");
  const view = publicView(session);
  assert.equal(view.state, "signature_rejected");
  assert.equal(view.signed, false);
  assert.equal(view.hasPaymentMandate, false);
  assert.equal(view.failure.code, "signature_rejected");
  assert.equal(mcp.calls.includes("finalize_payment"), false);
  assert.equal(mcp.calls.includes("submit_payment"), false);
});

test("gateway / MCP block is reported honestly and invents no transaction", async () => {
  const session = ready();
  const mcp = stubMcp({ failAt: "listTools" });
  await assert.rejects(() => preparePayment(session, { mcp }), HspBlockedError);
  try {
    await preparePayment(session, { mcp });
  } catch (error) {
    failFromError(session, error);
  }
  const view = publicView(session);
  assert.equal(view.state, "gateway_blocked");
  assert.equal(view.honesty.blocked, true);
  assert.equal(view.honesty.onChainTx, false);
  assert.equal(view.query, null);
  assert.match(view.failure.detail, /not reachable/);
});

test("payer is not defaulted to pay_to", () => {
  const session = createSession();
  loadTerms(session, terms);
  confirmField(session, "merchant_name", "Termslip");
  confirmField(session, "pay_to", payTo);
  assert.equal(session.confirmed.payer, null);
  assert.equal(session.state, "confirming");
  confirmField(session, "payer", payer);
  assert.equal(session.confirmed.payer, payer);
  assert.notEqual(session.confirmed.payer.toLowerCase(), session.confirmed.payTo.toLowerCase());
});

test("declining terms is a visible failure and sends nothing", () => {
  const session = ready();
  decline(session);
  const view = publicView(session);
  assert.equal(view.state, "declined");
  assert.equal(view.honesty.submitted, false);
  assert.equal(view.honesty.onChainTx, false);
});

test("submit rejected after finalize does not call submit_payment", async () => {
  const session = ready();
  const mcp = stubMcp();
  await preparePayment(session, { mcp });
  await signQuote(session, async () => ({ signature: "0xsignature", address: payer }));
  await finalizeMandate(session, { mcp });
  rejectSubmit(session);
  assert.equal(session.state, "submit_rejected");
  assert.equal(mcp.calls.includes("submit_payment"), false);
});
