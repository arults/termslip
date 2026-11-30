import { createRuntime, createCookieStore, handleRequest } from "../server/app.mjs";

const runtime = createRuntime({ publicHost: true });

export default async function handler(req, res) {
  const store = createCookieStore(runtime);
  await handleRequest(req, res, { runtime, store });
}
