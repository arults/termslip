const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

/**
 * Local `npm start` stays on loopback.
 * A public bind is used only when TERMSLIP_BIND_HOST asks for one,
 * or when Vercel is running this process (it must not stay on loopback).
 */
export function resolveListen(env = {}) {
  const port = Number(env.PORT || 7733);
  const requested = String(env.TERMSLIP_BIND_HOST || "").trim();
  const onVercel = Boolean(env.VERCEL);
  let host;
  let source;
  if (onVercel && (!requested || LOOPBACK.has(requested))) {
    host = "0.0.0.0";
    source = "vercel";
  } else if (requested) {
    host = requested;
    source = "TERMSLIP_BIND_HOST";
  } else {
    host = "127.0.0.1";
    source = "default";
  }
  const loopback = LOOPBACK.has(host);
  return {
    host,
    port,
    source,
    loopback,
    publicBind: !loopback,
  };
}

/**
 * The local key-file signer is a localhost demo only.
 * It stays off for any public bind and on every Vercel process,
 * even if TERMSLIP_ALLOW_LOCAL_SIGNER=1 is set in the environment.
 */
export function localSignerPermitted(env = {}, listen = resolveListen(env)) {
  if (env.VERCEL) return false;
  if (!listen.loopback) return false;
  return env.TERMSLIP_ALLOW_LOCAL_SIGNER === "1";
}
