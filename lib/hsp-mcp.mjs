export const DEFAULT_MCP_URL = "https://mcp-qa.hashkeymerchant.com/";
export const REQUIRED_TOOLS = [
  "get_chain_config",
  "create_order",
  "get_order",
  "prepare_payment",
  "finalize_payment",
  "estimate_fee",
  "submit_payment",
  "query_payment",
];

export class HspBlockedError extends Error {
  constructor({ status, detail }) {
    super(
      `HSP QA MCP is not reachable (${status || "no response"}). No payment was sent.`
    );
    this.name = "HspBlockedError";
    this.code = "hsp_blocked";
    this.status = status || null;
    this.detail = detail || null;
  }
}

export class HspToolError extends Error {
  constructor(message, extra = {}) {
    super(message);
    this.name = "HspToolError";
    this.code = extra.code || "hsp_tool_error";
    Object.assign(this, extra);
  }
}

function headers(sessionId) {
  const h = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (sessionId) h["mcp-session-id"] = sessionId;
  return h;
}

async function parseRpcResponse(response) {
  const contentType = response.headers.get("content-type") || "";
  const sessionId = response.headers.get("mcp-session-id");
  const text = await response.text();

  if (response.status === 401 || response.status === 403 || response.status === 407) {
    throw new HspBlockedError({
      status: response.status,
      detail: text.slice(0, 500),
    });
  }

  if (!response.ok) {
    throw new HspToolError(
      `HSP MCP HTTP ${response.status}. No payment success is assumed.`,
      { httpStatus: response.status, detail: text.slice(0, 500) }
    );
  }

  let payload = text;
  if (contentType.includes("text/event-stream")) {
    const datas = [];
    for (const line of text.split(/\r?\n/)) {
      if (line.startsWith("data:")) datas.push(line.slice(5).trim());
    }
    payload = datas.at(-1) || text;
  }

  let json;
  try {
    json = JSON.parse(payload);
  } catch {
    throw new HspToolError("HSP MCP returned a non-JSON body. The response is not treated as success.", {
      detail: text.slice(0, 500),
    });
  }

  if (json.error) {
    const message =
      json.error.message ||
      `HSP MCP error ${json.error.code ?? ""}`.trim();
    throw new HspToolError(message, { rpcError: json.error });
  }

  return { json, sessionId: sessionId || null };
}

export async function checkHealth(url = DEFAULT_MCP_URL, { fetchImpl } = {}) {
  const fetchFn = fetchImpl || fetch;
  const healthUrl = new URL("health", url.endsWith("/") ? url : `${url}/`).toString();
  try {
    const response = await fetchFn(healthUrl, { method: "GET" });
    const text = await response.text();
    let body = text;
    try {
      body = JSON.parse(text);
    } catch {
      // keep raw text
    }
    const ok =
      response.ok &&
      body &&
      typeof body === "object" &&
      body.status === "ok";
    return {
      ok,
      httpStatus: response.status,
      body,
      note: ok
        ? "Health check is ok. This only means the process is alive, not that tools or payments work."
        : "Health check did not return {\"status\":\"ok\"}. Tool availability is not assumed.",
    };
  } catch (error) {
    if (error instanceof HspBlockedError) throw error;
    throw new HspBlockedError({
      status: "network-error",
      detail: error.message,
    });
  }
}

export function createMcpClient({
  url = DEFAULT_MCP_URL,
  fetchImpl,
  clientInfo = { name: "termslip", version: "0.1.0" },
} = {}) {
  const fetchFn = fetchImpl || fetch;
  let sessionId = null;
  let tools = null;
  let initialized = false;

  async function rpc(method, params, id = 1) {
    let response;
    try {
      response = await fetchFn(url, {
        method: "POST",
        headers: headers(sessionId),
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
    } catch (error) {
      throw new HspBlockedError({
        status: "network-error",
        detail: error.message,
      });
    }
    const parsed = await parseRpcResponse(response);
    if (parsed.sessionId) sessionId = parsed.sessionId;
    return parsed.json.result;
  }

  return {
    url,
    get sessionId() {
      return sessionId;
    },
    get tools() {
      return tools;
    },
    async connect() {
      const result = await rpc("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo,
      });
      initialized = true;
      try {
        await fetchFn(url, {
          method: "POST",
          headers: headers(sessionId),
          body: JSON.stringify({
            jsonrpc: "2.0",
            method: "notifications/initialized",
          }),
        });
      } catch {
        // A failed initialized notification is not treated as a successful tool list.
      }
      return result;
    },
    async listTools() {
      if (!initialized) await this.connect();
      const result = await rpc("tools/list", {}, 2);
      const list = result?.tools || result || [];
      tools = Array.isArray(list) ? list : [];
      const names = tools.map((tool) => tool.name);
      const missing = REQUIRED_TOOLS.filter((name) => !names.includes(name));
      return { tools, names, missing };
    },
    async call(name, args = {}) {
      if (!initialized) await this.connect();
      const result = await rpc("tools/call", { name, arguments: args }, Date.now() % 1_000_000);
      if (result?.isError) {
        const text = Array.isArray(result.content)
          ? result.content.map((c) => c.text).filter(Boolean).join("\n")
          : "HSP tool returned isError.";
        throw new HspToolError(text || "HSP tool returned isError.", { tool: name, result });
      }
      if (Array.isArray(result?.content)) {
        const texts = result.content.map((c) => c.text).filter(Boolean);
        if (texts.length === 1) {
          try {
            return JSON.parse(texts[0]);
          } catch {
            return texts[0];
          }
        }
        if (texts.length > 1) return texts;
      }
      if (result?.structuredContent) return result.structuredContent;
      return result;
    },
  };
}
