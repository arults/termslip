import { createRuntime, createMemoryStore, createServer } from "./app.mjs";

const PORT = Number(process.env.PORT || 7733);
const runtime = createRuntime();
const store = createMemoryStore(runtime);
const server = createServer({ runtime, store });

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`Port ${PORT} is already in use on 127.0.0.1. Try: PORT=7734 npm start`);
    process.exit(1);
  }
  throw error;
});

server.listen(PORT, "127.0.0.1", () => {
  const bound = server.address();
  const port = typeof bound === "object" && bound ? bound.port : PORT;
  console.log(`Termslip http://127.0.0.1:${port}`);
  console.log("This server binds to localhost only and does not broadcast a transaction on start.");
  console.log(`Default payer (public): ${runtime.payerAddress}`);
  console.log(`Local signer enabled: ${Boolean(runtime.allowLocalSigner && runtime.keyFile)}`);
});
