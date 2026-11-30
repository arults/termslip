export const HSK_TESTNET_RPC = "https://testnet.hsk.xyz";
export const HSK_TESTNET_CHAIN_ID = 133;

/** Format wei as HSK without using Number() on values above 2^53-1. */
export function weiToHsk(wei) {
  const negative = BigInt(wei) < 0n;
  const abs = (negative ? -BigInt(wei) : BigInt(wei)).toString();
  const padded = abs.padStart(19, "0");
  const whole = padded.slice(0, -18).replace(/^0+(?=\d)/, "") || "0";
  const frac = padded.slice(-18).replace(/0+$/, "");
  const sign = negative ? "-" : "";
  return frac ? `${sign}${whole}.${frac}` : `${sign}${whole}`;
}


export async function rpcCall(method, params = [], { rpcUrl = HSK_TESTNET_RPC, fetchImpl } = {}) {
  const fetchFn = fetchImpl || fetch;
  const response = await fetchFn(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await response.json();
  if (json.error) {
    throw new Error(json.error.message || "RPC error");
  }
  return json.result;
}

export async function readNetwork({
  rpcUrl = HSK_TESTNET_RPC,
  address,
  tokenAddress,
  fetchImpl,
} = {}) {
  const chainIdHex = await rpcCall("eth_chainId", [], { rpcUrl, fetchImpl });
  const chainId = Number.parseInt(chainIdHex, 16);
  let nativeWei = null;
  let nativeHsk = null;
  if (address) {
    const weiHex = await rpcCall("eth_getBalance", [address, "latest"], { rpcUrl, fetchImpl });
    nativeWei = BigInt(weiHex).toString();
    nativeHsk = weiToHsk(weiHex);
  }
  let tokenRaw = null;
  if (address && tokenAddress) {
    const data =
      "0x70a08231" + address.slice(2).toLowerCase().padStart(64, "0");
    const result = await rpcCall(
      "eth_call",
      [{ to: tokenAddress, data }, "latest"],
      { rpcUrl, fetchImpl }
    );
    tokenRaw = BigInt(result).toString();
  }
  return {
    rpcUrl,
    chainId,
    chainIdHex,
    expectedChainId: HSK_TESTNET_CHAIN_ID,
    chainIdMatches: chainId === HSK_TESTNET_CHAIN_ID,
    address: address || null,
    nativeWei,
    nativeHsk,
    tokenAddress: tokenAddress || null,
    tokenRaw,
  };
}
