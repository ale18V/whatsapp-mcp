# whatsapp-mcp

Read-only MCP server for a personal WhatsApp account using `@whiskeysockets/baileys` and Node's built-in `node:sqlite`.

Messages **cannot** be sent, edited, or deleted by this server.

## Tools

- `check_status`: Connection state, linked account JID/name, and local SQLite DB stats.
- `list_chats`: List recent chats (DMs & groups) ordered by pinned status and latest message timestamp.
- `search_chats`: Search chats and contacts by name, phone number, or JID.
- `read_messages`: Read messages from a chat in chronological order (supports `before_timestamp` pagination).
- `search_messages`: Search message text across all chats or within a specific chat.

## Setup & Authentication

1. Build the project:
   ```bash
   npm run build
   ```
2. Link your personal WhatsApp account once via QR code:
   ```bash
   npm run auth
   ```
   Scan the QR code in **WhatsApp -> Linked Devices -> Link a Device**. Wait for the initial sync to finish (or press `Ctrl+C` once synced).

Credentials and the local message cache are stored in `~/.local/share/whatsapp-mcp/` (override with `WHATSAPP_MCP_DATA_DIR`).
