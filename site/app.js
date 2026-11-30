const $ = (id) => document.getElementById(id);

const HSP_NOT_LIVE = "HSP payment is not live. The official QA MCP was last observed returning HTTP 403, and allowlist confirmation is still missing.";

const STEP_FOR_STATE = {
  idle: "terms",
  terms_loaded: "confirm",
  confirming: "confirm",
  confirmed: "mandate",
  connecting: "mandate",
  reading_chain: "mandate",
  creating_order: "mandate",
  preparing: "mandate",
  awaiting_sign_approval: "sign",
  signing: "sign",
  signed: "sign",
  signature_rejected: "sign",
  declined: "confirm",
  finalizing: "sign",
  awaiting_submit_approval: "gateway",
  submit_rejected: "gateway",
  submitting: "gateway",
  submitted: "gateway",
  querying: "result",
  payment_safe: "result",
  finalized: "result",
  payment_failed: "result",
  pending_confirmation: "result",
  gateway_blocked: "gateway",
  error: "gateway",
};

async function api(path, method = "GET", body) {
  const res = await fetch(path, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!res.ok && json.error) throw new Error(json.error);
  return json;
}

function short(addr) {
  if (!addr) return "—";
  return addr.slice(0, 6) + "…" + addr.slice(-4);
}

function setPath(state, failure) {
  const current = STEP_FOR_STATE[state] || "terms";
  const order = ["terms", "confirm", "mandate", "sign", "gateway", "result"];
  const idx = order.indexOf(current);
  document.querySelectorAll(".path li").forEach((li) => {
    const step = li.getAttribute("data-step");
    li.classList.remove("on", "done", "fail");
    const i = order.indexOf(step);
    if (step === current) li.classList.add(failure && (step === current) ? "fail" : "on");
    else if (i < idx) li.classList.add("done");
    if (failure && (state === "signature_rejected" || state === "declined") && step === "sign") {
      if (state === "signature_rejected") li.classList.add("fail");
    }
    if (failure && (state === "gateway_blocked" || state === "submit_rejected") && step === "gateway") {
      li.classList.add("fail");
    }
  });
}

function renderTerms(view) {
  const card = $("terms-card");
  if (!view.terms) {
    card.innerHTML = `<p class="muted">Load the sample receiving agent to start.</p>`;
    return;
  }
  card.innerHTML = `
    <p class="amount">${view.terms.amount.value} ${view.terms.amount.currency}</p>
    <dl>
      <dt>From</dt><dd>${view.terms.agentName}</dd>
      <dt>For</dt><dd>${view.terms.description}</dd>
      <dt>Team name</dt><dd>${view.terms.merchantName}</dd>
      <dt>Requested rail</dt><dd>${view.terms.preferredNetwork || "—"} / ${view.terms.preferredCoin || "—"} <span class="muted">(request only, not live chain config)</span></dd>
      <dt>pay_to</dt><dd class="mono">${view.confirmed.payTo || view.terms.payTo || "Not set — confirm a payout address"}</dd>
      <dt>payer</dt><dd class="mono">${view.confirmed.payer || "Not confirmed yet"}</dd>
    </dl>
  `;
}

function renderQuote(view) {
  const box = $("quote");
  if (!view.quote) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  box.hidden = false;
  box.innerHTML = `
    <p><span class="stamp warn">Quote</span></p>
    <dl>
      <dt>token_total_raw</dt><dd class="mono">${view.quote.token_total_raw ?? "unavailable"}</dd>
      <dt>Expires</dt><dd>${view.quote.quote_expires_at ?? "unavailable"}</dd>
      <dt>pay_to</dt><dd class="mono">${view.quote.pay_to ?? "unavailable"}</dd>
      <dt>payer</dt><dd class="mono">${view.quote.payer ?? "unavailable"}</dd>
      <dt>EIP-712 type</dt><dd class="mono">${view.quote.eip712?.primaryType ?? "unavailable"}</dd>
    </dl>
    <p class="hint">token_total_raw is the raw authorization amount. It is not labeled as funds received.</p>
  `;
}

function renderResult(view) {
  const box = $("result");
  const fail = view.failure;
  const query = view.query;
  if (!fail && !query) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  box.hidden = false;
  if (fail) {
    box.innerHTML = `
      <p><span class="stamp stop">${fail.headline}</span></p>
      <p>${fail.detail}</p>
      <p class="hint">No on-chain payment was invented for this result.</p>
    `;
    return;
  }
  const cls = query.treatAsFinalized ? "live" : query.kind === "failed" ? "stop" : "warn";
  box.innerHTML = `
    <p><span class="stamp ${cls}">${query.headline}</span></p>
    <p>${query.detail}</p>
    <dl>
      <dt>Official status</dt><dd class="mono">${query.status || "unavailable"}</dd>
      <dt>Team attribution</dt><dd>${query.attributionVerified == null ? "unavailable" : query.attributionVerified}</dd>
      <dt>Transaction hash</dt><dd class="mono">${query.txHash || "unavailable (empty before broadcast)"}</dd>
      <dt>flow_id</dt><dd class="mono">${view.order?.flowId || "unavailable"}</dd>
      <dt>payment_request_id</dt><dd class="mono">${view.order?.paymentRequestId || "unavailable"}</dd>
    </dl>
  `;
}

function renderLog(view) {
  const log = $("log");
  if (!view.events?.length) {
    log.hidden = true;
    return;
  }
  log.hidden = false;
  log.innerHTML = `<h2>What happened</h2><ul>${view.events.map((e) => `<li>${e.message}</li>`).join("")}</ul>`;
}

function renderButtons(view) {
  const s = view.state;
  $("btn-load").hidden = s !== "idle";
  $("confirm-form").hidden = !["terms_loaded", "confirming"].includes(s);
  $("btn-decline").hidden = !["terms_loaded", "confirming", "confirmed"].includes(s);
  document.querySelectorAll("[data-confirm]").forEach((btn) => {
    const field = btn.getAttribute("data-confirm");
    const map = { merchant_name: "merchantName", pay_to: "payTo", payer: "payer" };
    const done = Boolean(view.confirmed[map[field]]);
    btn.classList.toggle("confirmed", done);
    btn.textContent = done
      ? (field === "merchant_name" ? "Name confirmed" : field === "pay_to" ? "pay_to confirmed" : "Payer confirmed")
      : (field === "merchant_name" ? "Confirm name" : field === "pay_to" ? "Confirm pay_to" : "Confirm payer");
    const label = btn.previousElementSibling;
    if (label && label.tagName === "LABEL") label.classList.toggle("done", done);
  });
  $("btn-prepare").hidden = s !== "confirmed";
  $("btn-retry").hidden = s !== "gateway_blocked";
  $("btn-reject-sign").hidden = s !== "awaiting_sign_approval";
  $("btn-sign").hidden = s !== "awaiting_sign_approval";
  $("btn-reject-submit").hidden = s !== "awaiting_submit_approval";
  $("btn-submit").hidden = s !== "awaiting_submit_approval";
  $("btn-query").hidden = !["submitted", "querying", "pending_confirmation"].includes(s);
}

function fillConfirm(view) {
  if (!view.terms) return;
  if (!$("merchant_name").value) {
    $("merchant_name").value = view.confirmed.merchantName || view.defaults.merchantName || view.terms.merchantName || "";
  }
  if (!$("pay_to").value) {
    $("pay_to").value = view.confirmed.payTo || view.defaults.payTo || view.terms.payTo || "";
  }
  if (!$("payer").value) {
    $("payer").value = view.confirmed.payer || view.defaults.payer || "";
  }
}

function renderHonestyFromView(view) {
  const honesty = $("honesty");
  if (view.state === "gateway_blocked" || view.honesty?.blocked) {
    const detail = view.failure?.detail || "HSP QA MCP is not reachable. No Payment Mandate has been submitted.";
    honesty.className = "honesty stop";
    honesty.textContent = detail.includes("HTTP 403") ? detail : `${detail} ${HSP_NOT_LIVE}`;
    return;
  }
  if (view.failure && ["declined", "signature_rejected", "submit_rejected", "payment_failed"].includes(view.state)) {
    honesty.className = "honesty warn";
    honesty.textContent = view.failure.detail || view.failure.headline;
  }
}

function revealNext(view) {
  const s = view.state;
  let el = null;
  let block = "center";
  if (s === "terms_loaded") {
    el = $("slip");
    block = "start";
  } else if (s === "confirmed") {
    el = $("btn-prepare");
  } else if ([
    "gateway_blocked",
    "declined",
    "signature_rejected",
    "submit_rejected",
    "finalized",
    "payment_failed",
    "payment_safe",
    "error",
  ].includes(s)) {
    el = $("result") && !$("result").hidden ? $("result") : $("slip");
  }
  if (!el || typeof el.scrollIntoView !== "function") return;
  requestAnimationFrame(() => {
    el.scrollIntoView({ block, inline: "nearest", behavior: "smooth" });
  });
}

function render(view) {
  $("slip-state").textContent = view.state.replaceAll("_", " ");
  setPath(view.state, view.failure);
  renderTerms(view);
  fillConfirm(view);
  renderQuote(view);
  renderResult(view);
  renderButtons(view);
  renderLog(view);
  renderHonestyFromView(view);
  revealNext(view);
}

async function renderNetwork() {
  const net = await api("/api/network");
  const ok = net.chainIdMatches;
  const blocked = Boolean(net.hsp.blocked);
  const honesty = $("honesty");
  if (blocked) {
    honesty.className = "honesty stop";
    honesty.textContent = `HSK Chain Testnet is reachable (chain ${net.chainId}). Payer ${short(net.payer)} holds ${net.nativeHsk} HSK. ${HSP_NOT_LIVE} No Payment Mandate has been submitted.`;
  } else if (ok) {
    honesty.className = "honesty warn";
    honesty.textContent = `Official testnet RPC is reachable: chain ID ${net.chainId}. Payer ${short(net.payer)} holds ${net.nativeHsk} HSK (not 1 HSK). ${HSP_NOT_LIVE} No payment hash is shown unless the official gateway returns one.`;
  } else {
    honesty.className = "honesty warn";
    honesty.textContent = `Unexpected chain ID ${net.chainId} from ${net.rpcUrl}. ${HSP_NOT_LIVE}`;
  }
  $("network").innerHTML = `
    <h2>Live network read</h2>
    <dl>
      <dt>RPC</dt><dd class="mono">${net.rpcUrl}</dd>
      <dt>Chain ID</dt><dd>${net.chainId} ${ok ? "(matches 133)" : ""}</dd>
      <dt>Payer</dt><dd class="mono">${net.payer}</dd>
      <dt>Native balance</dt><dd>${net.nativeHsk} HSK <span class="muted">(${net.nativeWei} wei)</span></dd>
      <dt>Funding tx</dt><dd class="mono"><a href="${net.funding.explorer}" target="_blank" rel="noreferrer">${net.funding.tx}</a><br /><span class="muted">${net.funding.note}</span></dd>
      <dt>Docs USDC</dt><dd class="mono">${net.docsUsdc.address}<br /><span class="muted">balance ${net.docsUsdc.rawBalance} raw. ${net.docsUsdc.source}</span></dd>
      <dt>HSP MCP</dt><dd>${net.hsp.mcpUrl}<br /><span class="muted">${net.hsp.note}</span></dd>
    </dl>
  `;
}

async function refresh() {
  const view = await api("/api/state");
  render(view);
  return view;
}

function bind() {
  $("btn-load").addEventListener("click", async () => {
    render(await api("/api/terms", "POST", {}));
  });
  $("btn-reset").addEventListener("click", async () => {
    ["merchant_name", "pay_to", "payer"].forEach((id) => { $(id).value = ""; });
    render(await api("/api/reset", "POST", {}));
    await renderNetwork();
  });
  $("btn-decline").addEventListener("click", async () => {
    render(await api("/api/decline", "POST", { reason: "The payer declined these terms. Nothing was sent." }));
  });
  document.querySelectorAll("[data-confirm]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const field = btn.getAttribute("data-confirm");
      render(await api("/api/confirm", "POST", { field, value: $(field).value }));
    });
  });
  $("btn-prepare").addEventListener("click", async () => {
    $("btn-prepare").disabled = true;
    try {
      render(await api("/api/prepare", "POST", {}));
      await renderNetwork();
    } finally {
      $("btn-prepare").disabled = false;
    }
  });
  $("btn-retry").addEventListener("click", async () => {
    render(await api("/api/prepare?retry=1", "POST", {}));
    await renderNetwork();
  });
  $("btn-reject-sign").addEventListener("click", async () => {
    render(await api("/api/sign", "POST", { decision: "reject", reason: "The payer rejected the signature. Nothing was sent." }));
  });
  $("btn-sign").addEventListener("click", async () => {
    const view = await api("/api/state");
    if (window.ethereum && view.quote?.eip712) {
      const from = view.confirmed.payer;
      const eip712 = view.quote.eip712;
      const signature = await window.ethereum.request({
        method: "eth_signTypedData_v4",
        params: [from, JSON.stringify({
          types: eip712.types,
          domain: eip712.domain,
          primaryType: eip712.primaryType,
          message: eip712.message,
        })],
      });
      render(await api("/api/sign", "POST", { decision: "approve", signature, address: from }));
      return;
    }
    render(await api("/api/sign", "POST", { decision: "approve" }));
  });
  $("btn-reject-submit").addEventListener("click", async () => {
    render(await api("/api/submit", "POST", { decision: "reject" }));
  });
  $("btn-submit").addEventListener("click", async () => {
    render(await api("/api/submit", "POST", { decision: "approve" }));
  });
  $("btn-query").addEventListener("click", async () => {
    render(await api("/api/query", "POST", {}));
  });
}

bind();
refresh().then(renderNetwork).catch((error) => {
  $("honesty").className = "honesty stop";
  $("honesty").textContent = error.message;
});
