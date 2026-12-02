import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type Chat,
  type Contact,
  type WAMessage,
  type WASocket,
} from "@whiskeysockets/baileys";
import pino from "pino";
import { getAuthDir, hasAuthCredentials } from "./config.js";
import { extractMessageContent, normalizeTimestamp } from "./extract.js";
import {
  jidToPhone,
  type ChatRecord,
  type ContactRecord,
  type MessageRecord,
  type WhatsAppStore,
} from "./store.js";

export type ConnectionState =
  | "unauthenticated"
  | "connecting"
  | "connected"
  | "disconnected"
  | "logged_out";

export interface WhatsAppStatus {
  state: ConnectionState;
  userJid: string | null;
  userName: string | null;
  lastError: string | null;
  syncCompleted: boolean;
}

function toChatRecord(chat: Partial<Chat> & { id: string }): ChatRecord {
  const ts =
    typeof chat.conversationTimestamp === "number"
      ? chat.conversationTimestamp
      : normalizeTimestamp(chat.conversationTimestamp);
  return {
    jid: chat.id,
    name: chat.name ?? null,
    isGroup: chat.id.endsWith("@g.us"),
    unreadCount: chat.unreadCount ?? 0,
    lastMessageTs: ts,
    archived: Boolean(chat.archived),
    pinned: Boolean(chat.pinned),
  };
}

function toContactRecord(contact: Contact): ContactRecord {
  return {
    jid: contact.id,
    name: contact.name ?? null,
    notify: contact.notify ?? null,
    phone: jidToPhone(contact.id),
  };
}

function toMessageRecord(msg: WAMessage): MessageRecord | null {
  const chatJid = msg.key.remoteJid;
  const id = msg.key.id;
  if (!chatJid || !id) return null;

  const { msgType, text, quotedId } = extractMessageContent(msg.message);
  if (msgType === "protocol" && text == null) return null;

  const fromMe = Boolean(msg.key.fromMe);
  const senderJid = fromMe
    ? null
    : msg.key.participant || (chatJid.endsWith("@g.us") ? null : chatJid);

  return {
    id,
    chatJid,
    senderJid,
    senderName: msg.pushName ?? null,
    fromMe,
    timestamp: normalizeTimestamp(msg.messageTimestamp),
    msgType,
    text,
    quotedId,
  };
}

export class WhatsAppClient {
  private sock: WASocket | null = null;
  private state: ConnectionState = hasAuthCredentials()
    ? "disconnected"
    : "unauthenticated";
  private userJid: string | null = null;
  private userName: string | null = null;
  private lastError: string | null = null;
  private syncCompleted = false;
  private stopped = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;

  constructor(private readonly store: WhatsAppStore) {}

  getStatus(): WhatsAppStatus {
    return {
      state: this.state,
      userJid: this.userJid,
      userName: this.userName,
      lastError: this.lastError,
      syncCompleted: this.syncCompleted,
    };
  }

  async start(options: {
    allowQr?: boolean;
    onQr?: (qr: string) => void;
    onConnected?: () => void;
  } = {}): Promise<void> {
    if (this.stopped) return;
    if (!options.allowQr && !hasAuthCredentials()) {
      this.state = "unauthenticated";
      return;
    }

    this.state = "connecting";
    this.lastError = null;

    const { state: authState, saveCreds } = await useMultiFileAuthState(getAuthDir());
    let version: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      // Fall back to Baileys bundled version if offline or rate-limited
    }

    const sock = makeWASocket({
      auth: authState,
      version,
      logger: pino({ level: "silent" }),
      browser: Browsers.ubuntu("WhatsApp MCP"),
      printQRInTerminal: false,
      syncFullHistory: true,
      markOnlineOnConnect: false,
    });

    this.sock = sock;
    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        if (options.onQr) {
          options.onQr(qr);
        } else if (!options.allowQr) {
          this.state = "unauthenticated";
          this.lastError = "Session requires QR authentication.";
          this.stopSocketOnly();
          return;
        }
      }

      if (connection === "open") {
        this.state = "connected";
        this.reconnectAttempts = 0;
        this.lastError = null;
        this.userJid = sock.user?.id ?? null;
        this.userName = sock.user?.name ?? null;
        options.onConnected?.();
      } else if (connection === "close") {
        const statusCode = (
          lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
        )?.output?.statusCode;

        if (statusCode === DisconnectReason.loggedOut) {
          this.state = "logged_out";
          this.lastError = "Logged out from WhatsApp. Re-run auth to link again.";
          return;
        }

        this.state = "disconnected";
        this.lastError = lastDisconnect?.error?.message ?? "Connection closed";

        if (!this.stopped) {
          this.scheduleReconnect(options);
        }
      }
    });

    sock.ev.on("messaging-history.set", ({ chats, contacts, messages, isLatest }) => {
      try {
        this.store.upsertContacts(contacts.map(toContactRecord));
        this.store.upsertChats(chats.map(toChatRecord));
        const parsed = messages
          .map(toMessageRecord)
          .filter((m): m is MessageRecord => m !== null);
        this.store.upsertMessages(parsed);
        if (isLatest) {
          this.syncCompleted = true;
        }
      } catch (err) {
        console.error("[whatsapp-mcp] history sync error:", err);
      }
    });

    sock.ev.on("chats.upsert", (chats) => {
      try {
        this.store.upsertChats(chats.map(toChatRecord));
      } catch (err) {
        console.error("[whatsapp-mcp] chats.upsert error:", err);
      }
    });

    sock.ev.on("chats.update", (updates) => {
      try {
        const records: ChatRecord[] = [];
        for (const u of updates) {
          if (!u.id) continue;
          records.push(toChatRecord({ ...u, id: u.id }));
        }
        this.store.upsertChats(records);
      } catch (err) {
        console.error("[whatsapp-mcp] chats.update error:", err);
      }
    });

    sock.ev.on("contacts.upsert", (contacts) => {
      try {
        this.store.upsertContacts(contacts.map(toContactRecord));
      } catch (err) {
        console.error("[whatsapp-mcp] contacts.upsert error:", err);
      }
    });

    sock.ev.on("contacts.update", (updates) => {
      try {
        const records: ContactRecord[] = [];
        for (const u of updates) {
          if (!u.id) continue;
          records.push(toContactRecord({ id: u.id, name: u.name, notify: u.notify }));
        }
        this.store.upsertContacts(records);
      } catch (err) {
        console.error("[whatsapp-mcp] contacts.update error:", err);
      }
    });

    sock.ev.on("messages.upsert", ({ messages }) => {
      try {
        const parsed = messages
          .map(toMessageRecord)
          .filter((m): m is MessageRecord => m !== null);
        this.store.upsertMessages(parsed);
      } catch (err) {
        console.error("[whatsapp-mcp] messages.upsert error:", err);
      }
    });
  }

  private scheduleReconnect(options: {
    allowQr?: boolean;
    onQr?: (qr: string) => void;
    onConnected?: () => void;
  }): void {
    if (this.reconnectTimer || this.stopped) return;
    const delayMs = Math.min(30_000, 1500 * 2 ** this.reconnectAttempts);
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.start(options);
    }, delayMs);
  }

  private stopSocketOnly(): void {
    if (this.sock) {
      try {
        this.sock.end(undefined);
      } catch {
        // Ignore close errors
      }
      this.sock = null;
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopSocketOnly();
  }
}
