const POLLING = new Set([
  "payment-submitted",
  "payment-verified",
  "payment-processing",
  "payment-included",
  "payment-timeout",
]);

const TERMINAL = new Set([
  "payment-safe",
  "payment-finalized",
  "payment-failed",
]);

/**
 * Map an official HSP query_payment status to what the UI may say.
 * Never presents payment-safe as finalized. Never invents a hash or success.
 */
export function describePaymentStatus(query) {
  if (!query || typeof query !== "object") {
    return {
      kind: "unavailable",
      headline: "Payment status unavailable",
      detail: "No query_payment result has been returned. Nothing is assumed.",
      stopPolling: false,
      treatAsFinalized: false,
      txHash: null,
      attributionVerified: null,
    };
  }

  const status = query.status || query.payment_status || query.payment?.status || null;
  const reason =
    query.status_reason ||
    query.payment?.status_reason ||
    query.message ||
    null;
  const txHash =
    query.tx_signature ||
    query.payment?.tx_signature ||
    query.transaction_hash ||
    null;
  const attribution =
    typeof query.attribution_verified === "boolean"
      ? query.attribution_verified
      : typeof query.payment?.attribution_verified === "boolean"
        ? query.payment.attribution_verified
        : null;

  if (!status) {
    return {
      kind: "unavailable",
      headline: "Payment status unavailable",
      detail: "The query did not include a status. The status is not inferred.",
      stopPolling: false,
      treatAsFinalized: false,
      txHash: txHash || null,
      attributionVerified: attribution,
    };
  }

  if (status === "payment-safe") {
    return {
      kind: "safe",
      headline: "On-chain, not yet finalized",
      detail:
        "The transaction is on-chain and has received half of the required block confirmations. It is not yet finalized.",
      stopPolling: true,
      treatAsFinalized: false,
      txHash: txHash || null,
      attributionVerified: attribution,
      status,
      reason,
    };
  }

  if (status === "payment-finalized") {
    return {
      kind: "finalized",
      headline: "Payment has reached final confirmation",
      detail: "This is the irreversible state in the documented HSP flow.",
      stopPolling: true,
      treatAsFinalized: true,
      txHash: txHash || null,
      attributionVerified: attribution,
      status,
      reason,
    };
  }

  if (status === "payment-failed") {
    return {
      kind: "failed",
      headline: "Payment failed",
      detail: reason || "HSP reported payment-failed.",
      stopPolling: true,
      treatAsFinalized: false,
      txHash: txHash || null,
      attributionVerified: attribution,
      status,
      reason,
    };
  }

  if (POLLING.has(status)) {
    return {
      kind: "polling",
      headline: "Payment is still in progress",
      detail: `Current official status: ${status}. This is not final confirmation.`,
      stopPolling: false,
      treatAsFinalized: false,
      txHash: txHash || null,
      attributionVerified: attribution,
      status,
      reason,
    };
  }

  return {
    kind: "unrecognized",
    headline: "Unrecognized payment status",
    detail: `HSP returned status ${status}. Success is not inferred.`,
    stopPolling: false,
    treatAsFinalized: false,
    txHash: txHash || null,
    attributionVerified: attribution,
    status,
    reason,
  };
}

export function pendingConfirmation(flowId, paymentRequestId) {
  return {
    kind: "pending",
    headline: "Pending confirmation",
    detail:
      "Ten minutes passed without payment-safe, payment-finalized, or payment-failed. The same payment can still be queried. A replacement order was not created.",
    stopPolling: false,
    treatAsFinalized: false,
    txHash: null,
    flowId: flowId || null,
    paymentRequestId: paymentRequestId || null,
  };
}

export { POLLING, TERMINAL };
