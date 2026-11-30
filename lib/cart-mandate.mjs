import { isEvmAddress } from "./terms.mjs";

const X402 = "https://www.x402.org/";

function requiredString(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${label} is required.`);
  }
  return value;
}

/**
 * Build a one-time cart mandate for official HSP create_order.
 * Network and token fields must come from a live get_chain_config result,
 * not from memory or docs alone. merchant_authorization is omitted on purpose:
 * the official HSP Agentic Payment guide says not to provide it.
 */
export function buildCartMandate({
  cartId,
  paymentRequestId,
  merchantName,
  payTo,
  amount,
  description,
  cartExpiry,
  chain,
}) {
  if (!chain || typeof chain !== "object") {
    throw new Error("Live HSP chain configuration is required before creating an order.");
  }
  const network = requiredString(chain.network, "chain.network");
  const coin = requiredString(chain.coin, "chain.coin");
  const contractAddress = requiredString(
    chain.contractAddress || chain.contract_address || chain.address,
    "chain.contract address"
  );
  if (!isEvmAddress(contractAddress)) {
    throw new Error("Chain config contract address is not a valid EVM address.");
  }
  if (!isEvmAddress(payTo)) {
    throw new Error("A confirmed pay_to address is required.");
  }
  const chainId = Number(chain.chainId ?? chain.chain_id);
  if (!Number.isInteger(chainId) || chainId <= 0) {
    throw new Error("Chain config must include a numeric chain_id.");
  }
  if (amount?.currency !== "USD" || typeof amount.value !== "string") {
    throw new Error("Cart amount must be USD with a string value.");
  }

  const expiry =
    cartExpiry ||
    new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

  return {
    contents: {
      id: requiredString(cartId, "cart id"),
      user_cart_confirmation_required: true,
      cart_expiry: expiry,
      merchant_name: requiredString(merchantName, "merchant_name"),
      payment_request: {
        method_data: [
          {
            supported_methods: X402,
            data: {
              x402Version: 2,
              network,
              chain_id: chainId,
              contract_address: contractAddress,
              pay_to: payTo,
              coin,
            },
          },
        ],
        details: {
          id: requiredString(paymentRequestId, "payment_request_id"),
          display_items: [
            {
              label: description || "Payment",
              amount: { currency: "USD", value: amount.value },
            },
          ],
          total: {
            label: "Total",
            amount: { currency: "USD", value: amount.value },
          },
        },
      },
    },
  };
}

export function selectTokenFromChainConfig(chainConfig, preference = {}) {
  if (!chainConfig) {
    throw new Error("No live get_chain_config result is available.");
  }
  const networks = Array.isArray(chainConfig.networks)
    ? chainConfig.networks
    : Array.isArray(chainConfig)
      ? chainConfig
      : chainConfig.network
        ? [chainConfig]
        : [];
  if (networks.length === 0 && chainConfig.tokens) {
    networks.push(chainConfig);
  }
  if (networks.length === 0) {
    throw new Error("Live chain config did not include any networks or tokens.");
  }

  const preferredNetwork = preference.network || "hashkey-testnet";
  const preferredCoin = preference.coin || "USDC";

  const matches = [];
  for (const net of networks) {
    const tokens = Array.isArray(net.tokens) ? net.tokens : [];
    const networkName = net.network || net.name || net.id;
    const chainId = net.chain_id ?? net.chainId;
    for (const token of tokens.length ? tokens : [net]) {
      matches.push({
        network: networkName,
        chainId,
        coin: token.coin || token.symbol || token.name,
        contractAddress: token.address || token.contract_address || token.contractAddress,
        decimals: token.decimals,
        paymentProtocol: token.payment_protocol || token.paymentProtocol,
        raw: { network: net, token },
      });
    }
  }

  const preferred = matches.filter(
    (item) =>
      item.network === preferredNetwork &&
      String(item.coin).toUpperCase() === String(preferredCoin).toUpperCase()
  );
  const hsk = matches.filter((item) =>
    String(item.network).toLowerCase().includes("hashkey")
  );

  return {
    all: matches,
    selected: preferred[0] || hsk[0] || matches[0] || null,
    neededChoice: preferred.length !== 1 && matches.length > 1 && !preferred[0],
  };
}
