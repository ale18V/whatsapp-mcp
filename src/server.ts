import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getDataDir } from "./config.js";
import type { WhatsAppStore } from "./store.js";
import type { WhatsAppClient } from "./whatsapp.js";

function formatTs(ts: number | null | undefined): string | null {
  if (!ts) return null;
  return new Date(ts * 1000).toISOString();
}

function jsonText(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

export function createWhatsAppMcpServer(
  store: WhatsAppStore,
  client: WhatsAppClient,
): McpServer {
  const server = new McpServer({
    name: "whatsapp",
    version: "0.1.0",
  });

  server.tool(
    "check_status",
    "Check WhatsApp connection state, linked account info, and local message database stats. Read-only server.",
    {},
    async () => {
      const status = client.getStatus();
      const stats = store.getStats();
      const needsAuth =
        status.state === "unauthenticated" || status.state === "logged_out";

      return jsonText({
        connection: status,
        database: {
          ...stats,
          latestMessageIso: formatTs(stats.latestMessageTs),
          dataDir: getDataDir(),
        },
        readOnly: true,
        ...(needsAuth
          ? {
              actionRequired:
                "Run `npm run auth` in the whatsapp-mcp project directory (or `whatsapp-mcp-auth`) in a terminal and scan the QR code with WhatsApp -> Linked Devices.",
            }
          : {}),
      });
    },
  );

  server.tool(
    "list_chats",
    "List recent WhatsApp chats (DMs and groups) ordered by pinned status and latest message timestamp.",
    {
      limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .default(20)
        .describe("Maximum number of chats to return (1-100, default 20)."),
      include_archived: z
        .boolean()
        .default(false)
        .describe("Include archived chats (default false)."),
      only_unread: z
        .boolean()
        .default(false)
        .describe("Only return chats with unread messages (default false)."),
    },
    async ({ limit, include_archived, only_unread }) => {
      const chats = store.listChats({
        limit,
        includeArchived: include_archived,
        onlyUnread: only_unread,
      });

      return jsonText({
        count: chats.length,
        chats: chats.map((c) => ({
          ...c,
          lastMessageIso: formatTs(c.lastMessageTs),
        })),
      });
    },
  );

  server.tool(
    "search_chats",
    "Search WhatsApp chats and contacts by name, phone number, or JID.",
    {
      query: z.string().min(1).describe("Search text (name, phone, or JID)."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .default(20)
        .describe("Maximum number of matching chats to return (1-50, default 20)."),
    },
    async ({ query, limit }) => {
      const chats = store.searchChats(query, limit);
      return jsonText({
        query,
        count: chats.length,
        chats: chats.map((c) => ({
          ...c,
          lastMessageIso: formatTs(c.lastMessageTs),
        })),
      });
    },
  );

  server.tool(
    "read_messages",
    "Read messages from a specific WhatsApp chat in chronological order.",
    {
      chat_jid: z
        .string()
        .min(1)
        .describe("Chat JID (e.g. 15550001111@s.whatsapp.net or 120363...@g.us)."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .default(30)
        .describe("Number of messages to return (1-100, default 30)."),
      before_timestamp: z
        .number()
        .int()
        .optional()
        .describe("Optional Unix timestamp (seconds) to paginate older messages."),
    },
    async ({ chat_jid, limit, before_timestamp }) => {
      const messages = store.readMessages({
        chatJid: chat_jid,
        limit,
        beforeTs: before_timestamp,
      });

      return jsonText({
        chatJid: chat_jid,
        count: messages.length,
        messages: messages.map((m) => ({
          ...m,
          timestampIso: formatTs(m.timestamp),
        })),
      });
    },
  );

  server.tool(
    "search_messages",
    "Search WhatsApp message text across all chats or within a specific chat.",
    {
      query: z.string().min(1).describe("Case-insensitive text to search for."),
      chat_jid: z
        .string()
        .optional()
        .describe("Optional chat JID to restrict search to one chat."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .default(25)
        .describe("Maximum number of matching messages (1-100, default 25)."),
    },
    async ({ query, chat_jid, limit }) => {
      const messages = store.searchMessages({
        query,
        chatJid: chat_jid,
        limit,
      });

      return jsonText({
        query,
        chatJid: chat_jid ?? null,
        count: messages.length,
        messages: messages.map((m) => ({
          ...m,
          timestampIso: formatTs(m.timestamp),
        })),
      });
    },
  );

  return server;
}
