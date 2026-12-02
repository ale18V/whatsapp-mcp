#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ensureDataDirs, getDbPath } from "./config.js";
import { createWhatsAppMcpServer } from "./server.js";
import { WhatsAppStore } from "./store.js";
import { WhatsAppClient } from "./whatsapp.js";

async function main(): Promise<void> {
  ensureDataDirs();
  const store = new WhatsAppStore(getDbPath());
  const client = new WhatsAppClient(store);
  const server = createWhatsAppMcpServer(store, client);

  const shutdown = () => {
    client.stop();
    store.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  const transport = new StdioServerTransport();
  await server.connect(transport);

  // Start WhatsApp sync in background if credentials exist; never block MCP startup.
  void client.start({ allowQr: false }).catch((err) => {
    console.error("[whatsapp-mcp] background client error:", err);
  });
}

main().catch((err) => {
  console.error("[whatsapp-mcp] fatal error:", err);
  process.exit(1);
});
