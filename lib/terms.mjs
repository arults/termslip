const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function isEvmAddress(value) {
  return typeof value === "string" && EVM_ADDRESS.test(value);
}

export function normalizeAddress(value) {
  if (!isEvmAddress(value)) {
    throw new Error("Enter a 42-character EVM address starting with 0x.");
  }
  return value;
}

export function parseTerms(input) {
  const raw = typeof input === "string" ? JSON.parse(input) : input;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Payment terms must be a JSON object.");
  }

  const amount = raw.amount || {};
  if (amount.currency !== "USD") {
    throw new Error("Amount currency must be USD, as required by HSP.");
  }
  if (typeof amount.value !== "string" || !/^\d+(\.\d+)?$/.test(amount.value)) {
    throw new Error("Amount value must be a decimal string, for example 1.00.");
  }
  if (Number(amount.value) <= 0) {
    throw new Error("Amount must be greater than zero.");
  }

  const merchantName =
    typeof raw.merchant_name === "string" ? raw.merchant_name.trim() : "";
  if (!merchantName) {
    throw new Error("Terms must include a merchant_name (the team reporting name).");
  }

  const payTo =
    raw.pay_to == null || raw.pay_to === ""
      ? null
      : normalizeAddress(raw.pay_to);

  return {
    agentName: typeof raw.agent_name === "string" && raw.agent_name.trim()
      ? raw.agent_name.trim()
      : "Receiving agent",
    merchantName,
    description:
      typeof raw.description === "string" && raw.description.trim()
        ? raw.description.trim()
        : "Payment",
    amount: { currency: "USD", value: amount.value },
    preferredNetwork:
      typeof raw.preferred_network === "string" ? raw.preferred_network : null,
    preferredCoin: typeof raw.preferred_coin === "string" ? raw.preferred_coin : null,
    payTo,
    notes: typeof raw.notes === "string" ? raw.notes : null,
    source: "receiving-agent-terms",
  };
}

export function sameAddress(a, b) {
  if (!isEvmAddress(a) || !isEvmAddress(b)) return false;
  return a.toLowerCase() === b.toLowerCase();
}
