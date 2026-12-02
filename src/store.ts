import { DatabaseSync } from "node:sqlite";

export interface ChatRecord {
  jid: string;
  name: string | null;
  isGroup: boolean;
  unreadCount: number;
  lastMessageTs: number;
  archived: boolean;
  pinned: boolean;
}

export interface ContactRecord {
  jid: string;
  name: string | null;
  notify: string | null;
  phone: string | null;
}

export interface MessageRecord {
  id: string;
  chatJid: string;
  senderJid: string | null;
  senderName: string | null;
  fromMe: boolean;
  timestamp: number;
  msgType: string;
  text: string | null;
  quotedId: string | null;
}

export interface ChatSummary {
  jid: string;
  name: string;
  isGroup: boolean;
  unreadCount: number;
  lastMessageTs: number;
  archived: boolean;
  pinned: boolean;
  lastMessageText: string | null;
}

export interface StoreStats {
  chats: number;
  contacts: number;
  messages: number;
  latestMessageTs: number | null;
}

export function jidToPhone(jid: string): string | null {
  const match = jid.match(/^(\d+)@s\.whatsapp\.net$/);
  return match ? `+${match[1]}` : null;
}

export class WhatsAppStore {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS chats (
        jid TEXT PRIMARY KEY,
        name TEXT,
        is_group INTEGER NOT NULL DEFAULT 0,
        unread_count INTEGER NOT NULL DEFAULT 0,
        last_message_ts INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        pinned INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS contacts (
        jid TEXT PRIMARY KEY,
        name TEXT,
        notify TEXT,
        phone TEXT
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT NOT NULL,
        chat_jid TEXT NOT NULL,
        sender_jid TEXT,
        sender_name TEXT,
        from_me INTEGER NOT NULL DEFAULT 0,
        timestamp INTEGER NOT NULL,
        msg_type TEXT NOT NULL,
        text TEXT,
        quoted_id TEXT,
        PRIMARY KEY (chat_jid, id)
      );

      CREATE INDEX IF NOT EXISTS idx_messages_chat_ts
        ON messages (chat_jid, timestamp DESC);

      CREATE INDEX IF NOT EXISTS idx_messages_ts
        ON messages (timestamp DESC);
    `);
  }

  close(): void {
    this.db.close();
  }

  upsertChats(chats: ChatRecord[]): void {
    if (chats.length === 0) return;
    const stmt = this.db.prepare(`
      INSERT INTO chats (jid, name, is_group, unread_count, last_message_ts, archived, pinned)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(jid) DO UPDATE SET
        name = COALESCE(NULLIF(excluded.name, ''), chats.name),
        is_group = excluded.is_group,
        unread_count = excluded.unread_count,
        last_message_ts = MAX(chats.last_message_ts, excluded.last_message_ts),
        archived = excluded.archived,
        pinned = excluded.pinned
    `);

    this.db.exec("BEGIN");
    try {
      for (const c of chats) {
        stmt.run(
          c.jid,
          c.name,
          c.isGroup ? 1 : 0,
          c.unreadCount,
          c.lastMessageTs,
          c.archived ? 1 : 0,
          c.pinned ? 1 : 0,
        );
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  upsertContacts(contacts: ContactRecord[]): void {
    if (contacts.length === 0) return;
    const stmt = this.db.prepare(`
      INSERT INTO contacts (jid, name, notify, phone)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(jid) DO UPDATE SET
        name = COALESCE(NULLIF(excluded.name, ''), contacts.name),
        notify = COALESCE(NULLIF(excluded.notify, ''), contacts.notify),
        phone = COALESCE(NULLIF(excluded.phone, ''), contacts.phone)
    `);

    this.db.exec("BEGIN");
    try {
      for (const c of contacts) {
        stmt.run(c.jid, c.name, c.notify, c.phone ?? jidToPhone(c.jid));
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  upsertMessages(messages: MessageRecord[]): void {
    if (messages.length === 0) return;
    const ensureChat = this.db.prepare(`
      INSERT INTO chats (jid, is_group, last_message_ts)
      VALUES (?, ?, ?)
      ON CONFLICT(jid) DO UPDATE SET
        last_message_ts = MAX(chats.last_message_ts, excluded.last_message_ts)
    `);
    const stmt = this.db.prepare(`
      INSERT INTO messages (id, chat_jid, sender_jid, sender_name, from_me, timestamp, msg_type, text, quoted_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(chat_jid, id) DO UPDATE SET
        sender_name = COALESCE(NULLIF(excluded.sender_name, ''), messages.sender_name),
        text = COALESCE(excluded.text, messages.text),
        msg_type = excluded.msg_type
    `);

    this.db.exec("BEGIN");
    try {
      for (const m of messages) {
        ensureChat.run(m.chatJid, m.chatJid.endsWith("@g.us") ? 1 : 0, m.timestamp);
        stmt.run(
          m.id,
          m.chatJid,
          m.senderJid,
          m.senderName,
          m.fromMe ? 1 : 0,
          m.timestamp,
          m.msgType,
          m.text,
          m.quotedId,
        );
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  listChats(options: {
    limit?: number;
    includeArchived?: boolean;
    onlyUnread?: boolean;
  } = {}): ChatSummary[] {
    const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
    const where: string[] = ["c.jid != 'status@broadcast'"];
    if (!options.includeArchived) {
      where.push("c.archived = 0");
    }
    if (options.onlyUnread) {
      where.push("c.unread_count > 0");
    }

    const sql = `
      SELECT
        c.jid,
        COALESCE(
          NULLIF(c.name, ''),
          NULLIF(ct.name, ''),
          NULLIF(ct.notify, ''),
          ct.phone,
          c.jid
        ) AS display_name,
        c.is_group,
        c.unread_count,
        c.last_message_ts,
        c.archived,
        c.pinned,
        (
          SELECT m.text
          FROM messages m
          WHERE m.chat_jid = c.jid AND m.text IS NOT NULL
          ORDER BY m.timestamp DESC
          LIMIT 1
        ) AS last_message_text
      FROM chats c
      LEFT JOIN contacts ct ON ct.jid = c.jid
      WHERE ${where.join(" AND ")}
      ORDER BY c.pinned DESC, c.last_message_ts DESC
      LIMIT ?
    `;

    const rows = this.db.prepare(sql).all(limit) as Array<{
      jid: string;
      display_name: string;
      is_group: number;
      unread_count: number;
      last_message_ts: number;
      archived: number;
      pinned: number;
      last_message_text: string | null;
    }>;

    return rows.map((r) => ({
      jid: r.jid,
      name: r.display_name,
      isGroup: r.is_group === 1,
      unreadCount: r.unread_count,
      lastMessageTs: r.last_message_ts,
      archived: r.archived === 1,
      pinned: r.pinned === 1,
      lastMessageText: r.last_message_text,
    }));
  }

  searchChats(query: string, limit = 20): ChatSummary[] {
    const clamped = Math.max(1, Math.min(limit, 50));
    const pattern = `%${query.trim()}%`;
    const sql = `
      SELECT
        c.jid,
        COALESCE(
          NULLIF(c.name, ''),
          NULLIF(ct.name, ''),
          NULLIF(ct.notify, ''),
          ct.phone,
          c.jid
        ) AS display_name,
        c.is_group,
        c.unread_count,
        c.last_message_ts,
        c.archived,
        c.pinned,
        (
          SELECT m.text
          FROM messages m
          WHERE m.chat_jid = c.jid AND m.text IS NOT NULL
          ORDER BY m.timestamp DESC
          LIMIT 1
        ) AS last_message_text
      FROM chats c
      LEFT JOIN contacts ct ON ct.jid = c.jid
      WHERE c.jid != 'status@broadcast'
        AND (
          c.name LIKE ? COLLATE NOCASE
          OR ct.name LIKE ? COLLATE NOCASE
          OR ct.notify LIKE ? COLLATE NOCASE
          OR ct.phone LIKE ? COLLATE NOCASE
          OR c.jid LIKE ? COLLATE NOCASE
        )
      ORDER BY c.last_message_ts DESC
      LIMIT ?
    `;

    const rows = this.db
      .prepare(sql)
      .all(pattern, pattern, pattern, pattern, pattern, clamped) as Array<{
      jid: string;
      display_name: string;
      is_group: number;
      unread_count: number;
      last_message_ts: number;
      archived: number;
      pinned: number;
      last_message_text: string | null;
    }>;

    return rows.map((r) => ({
      jid: r.jid,
      name: r.display_name,
      isGroup: r.is_group === 1,
      unreadCount: r.unread_count,
      lastMessageTs: r.last_message_ts,
      archived: r.archived === 1,
      pinned: r.pinned === 1,
      lastMessageText: r.last_message_text,
    }));
  }

  readMessages(options: {
    chatJid: string;
    limit?: number;
    beforeTs?: number;
  }): MessageRecord[] {
    const limit = Math.max(1, Math.min(options.limit ?? 30, 100));
    const params: Array<string | number> = [options.chatJid];
    let beforeClause = "";
    if (options.beforeTs != null) {
      beforeClause = "AND m.timestamp < ?";
      params.push(options.beforeTs);
    }
    params.push(limit);

    const sql = `
      SELECT
        m.id,
        m.chat_jid,
        m.sender_jid,
        COALESCE(
          NULLIF(ct.name, ''),
          NULLIF(ct.notify, ''),
          NULLIF(m.sender_name, ''),
          ct.phone,
          m.sender_jid
        ) AS resolved_sender_name,
        m.from_me,
        m.timestamp,
        m.msg_type,
        m.text,
        m.quoted_id
      FROM messages m
      LEFT JOIN contacts ct ON ct.jid = m.sender_jid
      WHERE m.chat_jid = ?
        ${beforeClause}
      ORDER BY m.timestamp DESC
      LIMIT ?
    `;

    const rows = this.db.prepare(sql).all(...params) as Array<{
      id: string;
      chat_jid: string;
      sender_jid: string | null;
      resolved_sender_name: string | null;
      from_me: number;
      timestamp: number;
      msg_type: string;
      text: string | null;
      quoted_id: string | null;
    }>;

    return rows
      .map((r) => ({
        id: r.id,
        chatJid: r.chat_jid,
        senderJid: r.sender_jid,
        senderName: r.resolved_sender_name,
        fromMe: r.from_me === 1,
        timestamp: r.timestamp,
        msgType: r.msg_type,
        text: r.text,
        quotedId: r.quoted_id,
      }))
      .reverse();
  }

  searchMessages(options: {
    query: string;
    chatJid?: string;
    limit?: number;
  }): MessageRecord[] {
    const limit = Math.max(1, Math.min(options.limit ?? 25, 100));
    const pattern = `%${options.query.trim()}%`;
    const params: Array<string | number> = [pattern];
    let chatClause = "";
    if (options.chatJid) {
      chatClause = "AND m.chat_jid = ?";
      params.push(options.chatJid);
    }
    params.push(limit);

    const sql = `
      SELECT
        m.id,
        m.chat_jid,
        m.sender_jid,
        COALESCE(
          NULLIF(ct.name, ''),
          NULLIF(ct.notify, ''),
          NULLIF(m.sender_name, ''),
          ct.phone,
          m.sender_jid
        ) AS resolved_sender_name,
        m.from_me,
        m.timestamp,
        m.msg_type,
        m.text,
        m.quoted_id
      FROM messages m
      LEFT JOIN contacts ct ON ct.jid = m.sender_jid
      WHERE m.text LIKE ? COLLATE NOCASE
        ${chatClause}
      ORDER BY m.timestamp DESC
      LIMIT ?
    `;

    const rows = this.db.prepare(sql).all(...params) as Array<{
      id: string;
      chat_jid: string;
      sender_jid: string | null;
      resolved_sender_name: string | null;
      from_me: number;
      timestamp: number;
      msg_type: string;
      text: string | null;
      quoted_id: string | null;
    }>;

    return rows.map((r) => ({
      id: r.id,
      chatJid: r.chat_jid,
      senderJid: r.sender_jid,
      senderName: r.resolved_sender_name,
      fromMe: r.from_me === 1,
      timestamp: r.timestamp,
      msgType: r.msg_type,
      text: r.text,
      quotedId: r.quoted_id,
    }));
  }

  getStats(): StoreStats {
    const chatCount = (
      this.db.prepare("SELECT COUNT(*) AS cnt FROM chats WHERE jid != 'status@broadcast'").get() as {
        cnt: number;
      }
    ).cnt;
    const contactCount = (
      this.db.prepare("SELECT COUNT(*) AS cnt FROM contacts").get() as {
        cnt: number;
      }
    ).cnt;
    const msgRow = this.db
      .prepare("SELECT COUNT(*) AS cnt, MAX(timestamp) AS max_ts FROM messages")
      .get() as { cnt: number; max_ts: number | null };

    return {
      chats: chatCount,
      contacts: contactCount,
      messages: msgRow.cnt,
      latestMessageTs: msgRow.max_ts,
    };
  }
}
