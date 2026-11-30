import { privateKeyToAccount } from "viem/accounts";

export function assertSignableEip712(eip712) {
  if (!eip712 || typeof eip712 !== "object") {
    throw new Error("No EIP-712 data from prepare_payment is available to sign.");
  }
  const { domain, types, primaryType, message } = eip712;
  if (!domain || !types || !primaryType || !message) {
    throw new Error("prepare_payment eip712 must include domain, types, primaryType, and message.");
  }
  return { domain, types, primaryType, message };
}

export async function signEip712WithPrivateKey(privateKey, eip712) {
  const typed = assertSignableEip712(eip712);
  if (!privateKey || typeof privateKey !== "string") {
    throw new Error("No local signer key is configured.");
  }
  const account = privateKeyToAccount(privateKey);
  const signature = await account.signTypedData(typed);
  return { address: account.address, signature };
}

export function loadKeyFile(filePath, fsImpl, jsonImpl = JSON) {
  if (!filePath) return null;
  const raw = fsImpl.readFileSync(filePath, "utf8");
  const parsed = jsonImpl.parse(raw);
  const key = parsed.private_key || parsed.privateKey || parsed;
  const address = parsed.address || null;
  if (typeof key !== "string") {
    throw new Error("The key file did not contain a private_key string.");
  }
  return { address, privateKey: key };
}
