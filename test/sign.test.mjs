import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { assertSignableEip712, loadKeyFile, signEip712WithPrivateKey } from "../lib/sign.mjs";

const eip712 = {
  domain: { name: "USD Coin", version: "2", chainId: 133, verifyingContract: "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6" },
  types: {
    TransferWithAuthorization: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
    ],
  },
  primaryType: "TransferWithAuthorization",
  message: {
    from: "0x14314cDee16504c167907c366aeCbf2daf588E04",
    to: "0x0000000000000000000000000000000000000001",
    value: 1n,
  },
};

test("assertSignableEip712 rejects a missing or incomplete quote", () => {
  assert.throws(() => assertSignableEip712(null), /No EIP-712/);
  assert.throws(() => assertSignableEip712({ domain: {}, types: {} }), /must include/);
});

test("loadKeyFile reads a fixture and never requires the live secrets path", () => {
  const fixtureKey = generatePrivateKey();
  const account = privateKeyToAccount(fixtureKey);
  const fsImpl = {
    readFileSync() {
      return JSON.stringify({ address: account.address, private_key: fixtureKey });
    },
  };
  const loaded = loadKeyFile("/not/the/real/secrets/wallet.json", fsImpl);
  assert.equal(loaded.address, account.address);
  assert.equal(loaded.privateKey, fixtureKey);
  assert.equal(loadKeyFile("", fsImpl), null);
});

test("a throwaway key can sign complete EIP-712 data", async () => {
  const fixtureKey = generatePrivateKey();
  const account = privateKeyToAccount(fixtureKey);
  const signed = await signEip712WithPrivateKey(fixtureKey, eip712);
  assert.equal(signed.address, account.address);
  assert.match(signed.signature, /^0x[0-9a-fA-F]+$/);
});
