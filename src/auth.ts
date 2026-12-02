#!/usr/bin/env node
import qrcode from "qrcode-terminal";
import { ensureDataDirs, getDataDir, getDbPath } from "./config.js";
import { WhatsAppStore } from "./store.js";
import { WhatsAppClient } from "./whatsapp.js";

async function main(): Promise<void> {
  ensureDataDirs();
  const store = new WhatsAppStore(getDbPath());
  const client = new WhatsAppClient(store);

  console.log(`WhatsApp MCP Auth & Initial Sync`);
  console.log(`Data directory: ${getDataDir()}`);
  console.log("Waiting for QR code or existing session...\n");

  let connectedOnce = false;

  const cleanup = () => {
    const stats = store.getStats();
    console.log(
      `\nSaved ${stats.chats} chats, ${stats.contacts} contacts, ${stats.messages} messages.`,
    );
    client.stop();
    store.close();
    process.exit(0);
  };

  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);

  await client.start({
    allowQr: true,
    onQr: (qr) => {
      console.log("Scan this QR code with WhatsApp -> Linked Devices -> Link a Device:\n");
      qrcode.generate(qr, { small: true });
    },
    onConnected: () => {
      if (!connectedOnce) {
        connectedOnce = true;
        console.log("\nConnected! Syncing recent chats & messages in the background...");
        console.log("Wait a few seconds for history sync, then press Ctrl+C to exit.");

        const poll = setInterval(() => {
          const status = client.getStatus();
          const stats = store.getStats();
          process.stdout.write(
            `\rSynced: ${stats.chats} chats | ${stats.contacts} contacts | ${stats.messages} messages   `,
          );
          if (status.syncCompleted) {
            clearInterval(poll);
            console.log("\nInitial history sync complete!");
            cleanup();
          }
        }, 1500);
      }
    },
  });
}

main().catch((err) => {
  console.error("Auth error:", err);
  process.exit(1);
});
