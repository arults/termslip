import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTerms, isEvmAddress } from "../lib/terms.mjs";
import { buildCartMandate, selectTokenFromChainConfig } from "../lib/cart-mandate.mjs";

const payTo = "0x0000000000000000000000000000000000000001";

test("parses receiving-agent terms and rejects a non-USD amount", () => {
  const terms = parseTerms({
    agent_name: "Notes Agent",
    merchant_name: "Termslip",
    amount: { currency: "USD", value: "1.00" },
    pay_to: payTo,
  });
  assert.equal(terms.merchantName, "Termslip");
  assert.equal(terms.payTo, payTo);
  assert.throws(
    () => parseTerms({ merchant_name: "Termslip", amount: { currency: "HSK", value: "1" } }),
    /USD/
  );
});

test("rejects a malformed pay_to in terms", () => {
  assert.throws(
    () =>
      parseTerms({
        merchant_name: "Termslip",
        amount: { currency: "USD", value: "1.00" },
        pay_to: "not-an-address",
      }),
    /42-character/
  );
  assert.equal(isEvmAddress("0x14314cDee16504c167907c366aeCbf2daf588E04"), true);
});

test("cart mandate uses live chain config and omits merchant_authorization", () => {
  const cart = buildCartMandate({
    cartId: "cart-1",
    paymentRequestId: "pay-1",
    merchantName: "Termslip",
    payTo,
    amount: { currency: "USD", value: "1.00" },
    description: "One research note",
    chain: {
      network: "hashkey-testnet",
      chainId: 133,
      coin: "USDC",
      contractAddress: "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6",
    },
  });
  assert.equal(cart.merchant_authorization, undefined);
  assert.equal(cart.contents.payment_request.method_data[0].data.x402Version, 2);
  assert.equal(cart.contents.payment_request.method_data[0].data.chain_id, 133);
  assert.equal(cart.contents.payment_request.details.total.amount.currency, "USD");
  assert.throws(() => buildCartMandate({
    cartId: "x",
    paymentRequestId: "y",
    merchantName: "Termslip",
    payTo,
    amount: { currency: "USD", value: "1.00" },
  }), /Live HSP chain configuration/);
});

test("token selection prefers the requested HashKey testnet token when present", () => {
  const config = {
    networks: [
      {
        network: "sepolia",
        chain_id: 11155111,
        tokens: [{ coin: "USDC", address: "0x1111111111111111111111111111111111111111", decimals: 6, payment_protocol: "eip3009" }],
      },
      {
        network: "hashkey-testnet",
        chain_id: 133,
        tokens: [{ coin: "USDC", address: "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6", decimals: 6, payment_protocol: "eip3009" }],
      },
    ],
  };
  const selected = selectTokenFromChainConfig(config, { network: "hashkey-testnet", coin: "USDC" });
  assert.equal(selected.selected.network, "hashkey-testnet");
  assert.equal(selected.selected.chainId, 133);
  assert.equal(selected.neededChoice, false);
});

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { sameAddress } from "../lib/terms.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

test("sample receiving-terms.json parses, leaves pay_to empty, and stays USD", () => {
  const raw = JSON.parse(readFileSync(path.join(here, "../agents/receiving-terms.json"), "utf8"));
  const terms = parseTerms(raw);
  assert.equal(terms.amount.currency, "USD");
  assert.equal(terms.amount.value, "1.00");
  assert.equal(terms.payTo, null);
  assert.equal(terms.preferredNetwork, "hashkey-testnet");
});

test("sameAddress is case-insensitive and rejects a missing value", () => {
  const a = "0x14314cDee16504c167907c366aeCbf2daf588E04";
  assert.equal(sameAddress(a, a.toLowerCase()), true);
  assert.equal(sameAddress(a, null), false);
});

test("a docs-listed token is not used when live config does not contain the requested rail", () => {
  const docsUsdc = "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6";
  const config = {
    networks: [
      {
        network: "sepolia",
        chain_id: 11155111,
        tokens: [{ coin: "USDC", address: "0x1111111111111111111111111111111111111111", decimals: 6, payment_protocol: "eip3009" }],
      },
    ],
  };
  const selected = selectTokenFromChainConfig(config, { network: "hashkey-testnet", coin: "USDC" });
  assert.equal(selected.unmatchedPreference, true);
  assert.equal(selected.selected, null);
  assert.notEqual(selected.selected?.contractAddress, docsUsdc);
});

test("with no preference, multiple live networks require a choice instead of a silent pick", () => {
  const config = {
    networks: [
      { network: "sepolia", chain_id: 11155111, tokens: [{ coin: "USDC", address: "0x1111111111111111111111111111111111111111" }] },
      { network: "hashkey-testnet", chain_id: 133, tokens: [{ coin: "USDC", address: "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6" }] },
    ],
  };
  const selected = selectTokenFromChainConfig(config, {});
  assert.equal(selected.neededChoice, true);
  assert.equal(selected.selected, null);
});
