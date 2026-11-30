import { parseTerms, isEvmAddress, sameAddress, normalizeAddress } from "./terms.mjs";
import { buildCartMandate, selectTokenFromChainConfig } from "./cart-mandate.mjs";
import { describePaymentStatus, pendingConfirmation } from "./status.mjs";
import { HspBlockedError } from "./hsp-mcp.mjs";
import { assertSignableEip712 } from "./sign.mjs";

function newId(prefix) {
  const rand = Math.random().toString(16).slice(2, 10);
  return `${prefix}-${Date.now()}-${rand}`;
}

export const PATH = [
  "terms",
  "confirm",
  "mandate",
  "sign",
  "gateway",
  "result",
];

export function createSession(defaults = {}) {
  return {
    state: "idle",
    failure: null,
    terms: null,
    confirmed: {
      merchantName: null,
      payTo: null,
      payer: null,
    },
    defaults: {
      merchantName: defaults.teamName || defaults.merchantName || null,
      payer: defaults.payerAddress || null,
      payTo: defaults.payTo || null,
    },
    chainConfig: null,
    selectedChain: null,
    order: null,
    quote: null,
    signature: null,
    paymentMandateJson: null,
    query: null,
    queryView: null,
    events: [],
    startedAt: Date.now(),
    pollingStartedAt: null,
    schemaWarning: null,
  };
}

function note(session, message, extra = {}) {
  session.events.push({ at: new Date().toISOString(), message, ...extra });
}

export function loadTerms(session, raw) {
  const terms = parseTerms(raw);
  session.terms = terms;
  session.state = "terms_loaded";
  session.failure = null;
  session.confirmed = { merchantName: null, payTo: null, payer: null };
  session.chainConfig = null;
  session.selectedChain = null;
  session.order = null;
  session.quote = null;
  session.signature = null;
  session.paymentMandateJson = null;
  session.query = null;
  session.queryView = null;
  note(session, `Loaded terms from ${terms.agentName}.`);
  return session;
}

export function confirmField(session, field, value) {
  if (!session.terms) throw new Error("Load payment terms first.");
  if (field === "merchant_name") {
    const name = String(value || "").trim();
    if (!name) throw new Error("Confirm the exact team reporting name.");
    session.confirmed.merchantName = name;
    note(session, `Confirmed merchant_name: ${name}`);
  } else if (field === "pay_to") {
    session.confirmed.payTo = normalizeAddress(value);
    note(session, `Confirmed pay_to: ${session.confirmed.payTo}`);
  } else if (field === "payer") {
    const payer = normalizeAddress(value);
    if (
      session.confirmed.payTo &&
      sameAddress(payer, session.confirmed.payTo)
    ) {
      // Allowed only when both were confirmed separately; do not silently default.
      note(session, "Payer and pay_to are the same address. Both were confirmed separately.");
    }
    session.confirmed.payer = payer;
    note(session, `Confirmed payer: ${payer}`);
  } else {
    throw new Error(`Unknown confirmation field: ${field}`);
  }
  if (
    session.confirmed.merchantName &&
    session.confirmed.payTo &&
    session.confirmed.payer
  ) {
    session.state = "confirmed";
  } else {
    session.state = "confirming";
  }
  return session;
}

export function decline(session, reason = "The payment was declined. Nothing was sent.") {
  session.state = "declined";
  session.failure = {
    code: "declined",
    headline: "Payment declined",
    detail: reason,
  };
  note(session, session.failure.headline);
  return session;
}

function requireConfirmed(session) {
  const { merchantName, payTo, payer } = session.confirmed;
  if (!merchantName || !payTo || !payer) {
    throw new Error("Confirm merchant_name, pay_to, and payer one at a time before continuing.");
  }
  if (!isEvmAddress(payTo) || !isEvmAddress(payer)) {
    throw new Error("Confirmed addresses are invalid.");
  }
}

export async function preparePayment(session, { mcp, preference } = {}) {
  requireConfirmed(session);
  session.failure = null;
  session.state = "connecting";
  note(session, "Connecting to official HSP QA MCP.");

  const listed = await mcp.listTools();
  if (listed.missing?.length) {
    throw new Error(
      `Required HSP tool missing: ${listed.missing.join(", ")}. The flow will not continue without finalize_payment and the other official tools.`
    );
  }

  session.state = "reading_chain";
  const chainConfig = await mcp.call("get_chain_config", {});
  session.chainConfig = chainConfig;
  const pref = preference || {
    network: session.terms.preferredNetwork,
    coin: session.terms.preferredCoin,
  };
  const selection = selectTokenFromChainConfig(chainConfig, pref);
  if (selection.unmatchedPreference) {
    throw new Error(
      "Live get_chain_config did not include the requested network and token. Choose from the live list. A docs-listed token is not used as a fallback."
    );
  }
  if (selection.neededChoice || !selection.selected) {
    throw new Error("Live get_chain_config returned more than one option, or none that can be used. Choose a network and token from the live list.");
  }
  session.selectedChain = selection.selected;
  note(
    session,
    `Live chain config selected ${selection.selected.network} ${selection.selected.coin}.`
  );

  const cartId = newId("cart");
  const paymentRequestId = newId("payreq");
  const cartMandate = buildCartMandate({
    cartId,
    paymentRequestId,
    merchantName: session.confirmed.merchantName,
    payTo: session.confirmed.payTo,
    amount: session.terms.amount,
    description: session.terms.description,
    chain: selection.selected,
  });

  session.state = "creating_order";
  const order = await mcp.call("create_order", {
    merchant_name: session.confirmed.merchantName,
    pay_to: session.confirmed.payTo,
    cart_mandate: cartMandate,
  });
  session.order = {
    cartId,
    paymentRequestId: order.payment_request_id || paymentRequestId,
    flowId: order.flow_id,
    paymentUrl: order.payment_url || null,
    raw: order,
    cartMandate,
  };
  if (!session.order.flowId) {
    throw new Error("create_order did not return a flow_id. A payment was not prepared.");
  }
  note(session, `Order created. flow_id=${session.order.flowId}`);

  session.state = "preparing";
  const protocol = selection.selected.paymentProtocol || selection.selected.payment_protocol;
  const prepareArgs = {
    flow_id: session.order.flowId,
    payer: session.confirmed.payer,
  };
  if (protocol) prepareArgs.protocol = protocol;
  const quote = await mcp.call("prepare_payment", prepareArgs);
  if (!quote || !quote.eip712) {
    throw new Error("prepare_payment did not return eip712 data. Nothing was signed.");
  }
  assertSignableEip712(quote.eip712);
  session.quote = quote;
  session.state = "awaiting_sign_approval";
  note(session, "Quote locked. Waiting for explicit approval before signing.");
  return session;
}

export function rejectSignature(session, reason) {
  if (session.state !== "awaiting_sign_approval" && session.state !== "quote_ready") {
    // Still record a rejection if a quote exists, otherwise treat as decline.
    if (!session.quote) return decline(session, reason || "Signature rejected. Nothing was sent.");
  }
  session.state = "signature_rejected";
  session.failure = {
    code: "signature_rejected",
    headline: "Signature rejected",
    detail: reason || "The payer rejected the quote. The Payment Mandate was not signed or submitted.",
  };
  session.signature = null;
  note(session, session.failure.headline);
  return session;
}

export async function signQuote(session, signer) {
  if (session.state !== "awaiting_sign_approval") {
    throw new Error("A quote must be approved before signing.");
  }
  if (!session.quote?.eip712) {
    throw new Error("No prepare_payment quote is available to sign.");
  }
  if (session.quote.quote_expires_at) {
    const expiry = Date.parse(session.quote.quote_expires_at);
    if (Number.isFinite(expiry) && Date.now() > expiry) {
      throw new Error("The quote has expired. Call prepare_payment again. The old signature must not be used.");
    }
  }
  session.state = "signing";
  const result = await signer(session.quote.eip712);
  if (!result?.signature || typeof result.signature !== "string" || !result.signature.startsWith("0x")) {
    throw new Error("Signer did not return a 0x-prefixed signature.");
  }
  session.signature = {
    value: result.signature,
    address: result.address || session.confirmed.payer,
  };
  session.state = "signed";
  note(session, "Wallet signature created. Waiting to finalize and for submit approval.");
  return session;
}

export function acceptBrowserSignature(session, signature, address) {
  if (session.state !== "awaiting_sign_approval") {
    throw new Error("A quote must be waiting for approval before a signature can be accepted.");
  }
  if (!signature || !String(signature).startsWith("0x")) {
    throw new Error("Signature must be a 0x-prefixed hex string.");
  }
  session.signature = { value: signature, address: address || session.confirmed.payer };
  session.state = "signed";
  note(session, "Browser wallet signature accepted. Waiting to finalize.");
  return session;
}

export async function finalizeMandate(session, { mcp }) {
  if (session.state !== "signed") {
    throw new Error("Sign the quote before calling finalize_payment.");
  }
  session.state = "finalizing";
  const finalized = await mcp.call("finalize_payment", {
    signature: session.signature.value,
    payment_payload: session.quote.payment_payload,
    payment_mandate_contents: session.quote.payment_mandate_contents,
    cart_hash: session.quote.cart_hash,
  });
  const mandate = finalized?.payment_mandate_json ?? finalized;
  if (!mandate) {
    throw new Error("finalize_payment did not return payment_mandate_json.");
  }
  session.paymentMandateJson = mandate;
  session.state = "awaiting_submit_approval";
  note(session, "Payment Mandate finalized. Waiting for explicit approval before submit_payment.");
  return session;
}

export function rejectSubmit(session, reason) {
  session.state = "submit_rejected";
  session.failure = {
    code: "submit_rejected",
    headline: "Submission rejected",
    detail: reason || "The payer declined to submit the Payment Mandate. Nothing was sent to the Gateway.",
  };
  note(session, session.failure.headline);
  return session;
}

export async function submitMandate(session, { mcp }) {
  if (session.state !== "awaiting_submit_approval") {
    throw new Error("The finalized Payment Mandate must be approved before submit_payment.");
  }
  session.state = "submitting";
  const submitted = await mcp.call("submit_payment", {
    payment_mandate_json: session.paymentMandateJson,
  });
  session.submit = submitted;
  session.state = "submitted";
  session.pollingStartedAt = Date.now();
  note(session, "submit_payment returned. This is not final confirmation.");
  return session;
}

export async function queryPayment(session, { mcp }) {
  if (!session.order?.flowId && !session.order?.paymentRequestId) {
    throw new Error("No flow_id or payment_request_id is available to query.");
  }
  const result = await mcp.call("query_payment", {
    flow_id: session.order.flowId,
    payment_request_id: session.order.paymentRequestId,
    expected_merchant_name: session.confirmed.merchantName,
  });
  session.query = result;
  session.queryView = describePaymentStatus(result);
  if (session.queryView.stopPolling) {
    session.state = session.queryView.kind === "finalized"
      ? "finalized"
      : session.queryView.kind === "failed"
        ? "payment_failed"
        : "payment_safe";
  } else if (
    session.pollingStartedAt &&
    Date.now() - session.pollingStartedAt > 10 * 60 * 1000
  ) {
    session.queryView = pendingConfirmation(
      session.order.flowId,
      session.order.paymentRequestId
    );
    session.state = "pending_confirmation";
  } else {
    session.state = "querying";
  }
  note(session, `query_payment: ${session.queryView.headline}`);
  return session;
}

export function failFromError(session, error) {
  if (error instanceof HspBlockedError || error.code === "hsp_blocked") {
    session.state = "gateway_blocked";
    session.failure = {
      code: "hsp_blocked",
      headline: "HSP Gateway / MCP is not reachable",
      detail: error.message,
      httpStatus: error.status || null,
    };
  } else {
    session.state = "error";
    session.failure = {
      code: error.code || "error",
      headline: "The payment path stopped",
      detail: error.message,
    };
  }
  note(session, session.failure.headline, { detail: session.failure.detail });
  return session;
}

export function publicView(session) {
  const quote = session.quote
    ? {
        token_total_raw: session.quote.token_total_raw ?? null,
        quote_expires_at: session.quote.quote_expires_at ?? null,
        pay_to: session.quote.pay_to ?? session.confirmed.payTo,
        payer: session.quote.payer ?? session.confirmed.payer,
        payment_request_id: session.quote.payment_request_id ?? session.order?.paymentRequestId ?? null,
        eip712: session.quote.eip712
          ? {
              primaryType: session.quote.eip712.primaryType,
              domain: session.quote.eip712.domain,
              types: session.quote.eip712.types,
              message: session.quote.eip712.message,
            }
          : null,
      }
    : null;

  return {
    state: session.state,
    failure: session.failure,
    terms: session.terms,
    confirmed: session.confirmed,
    defaults: session.defaults,
    selectedChain: session.selectedChain
      ? {
          network: session.selectedChain.network,
          chainId: session.selectedChain.chainId,
          coin: session.selectedChain.coin,
          contractAddress: session.selectedChain.contractAddress,
          decimals: session.selectedChain.decimals ?? null,
          paymentProtocol: session.selectedChain.paymentProtocol ?? null,
        }
      : null,
    order: session.order
      ? {
          flowId: session.order.flowId || null,
          paymentRequestId: session.order.paymentRequestId || null,
          paymentUrl: session.order.paymentUrl || null,
        }
      : null,
    quote,
    signed: Boolean(session.signature?.value),
    hasPaymentMandate: session.paymentMandateJson != null,
    query: session.queryView,
    rawQueryStatus:
      session.query?.status ||
      session.query?.payment?.status ||
      null,
    events: session.events,
    honesty: honesty(session),
  };
}

function honesty(session) {
  const onChain = Boolean(session.queryView?.txHash);
  return {
    hspLive: Boolean(session.chainConfig),
    quoteLive: Boolean(session.quote),
    signed: Boolean(session.signature?.value),
    submitted: Boolean(session.submit) || session.state === "submitted" || session.state === "querying",
    onChainTx: onChain,
    finalized: session.queryView?.treatAsFinalized === true,
    blocked: session.state === "gateway_blocked",
    note: onChain
      ? "A transaction hash was returned by query_payment. Confirm it on the explorer."
      : "No on-chain transaction hash has been returned. This screen does not invent one.",
  };
}
