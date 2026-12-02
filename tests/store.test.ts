import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WhatsAppStore } from "../src/store.js";

function withTempStore(fn: (store: WhatsAppStore) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "whatsapp-mcp-test-"));
  const store = new WhatsAppStore(path.join(dir, "test.db"));
  try {
    fn(store);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("WhatsAppStore upserts and queries chats, contacts, and messages", () => {
  withTempStore((store) => {
    store.upsertContacts([
      {
        jid: "15550001111@s.whatsapp.net",
        name: "Alice",
        notify: "Alice W",
        phone: "+15550001111",
      },
    ]);

    store.upsertChats([
      {
        jid: "15550001111@s.whatsapp.net",
        name: null,
        isGroup: false,
        unreadCount: 2,
        lastMessageTs: 1000,
        archived: false,
        pinned: false,
      },
      {
        jid: "120363000000@g.us",
        name: "EPFL Team",
        isGroup: true,
        unreadCount: 0,
        lastMessageTs: 900,
        archived: false,
        pinned: true,
      },
      {
        jid: "15550002222@s.whatsapp.net",
        name: "Old Archived",
        isGroup: false,
        unreadCount: 0,
        lastMessageTs: 500,
        archived: true,
        pinned: false,
      },
    ]);

    store.upsertMessages([
      {
        id: "m1",
        chatJid: "15550001111@s.whatsapp.net",
        senderJid: "15550001111@s.whatsapp.net",
        senderName: "Alice W",
        fromMe: false,
        timestamp: 1000,
        msgType: "text",
        text: "Hey, lunch at 12?",
        quotedId: null,
      },
      {
        id: "m2",
        chatJid: "15550001111@s.whatsapp.net",
        senderJid: null,
        senderName: null,
        fromMe: true,
        timestamp: 1010,
        msgType: "text",
        text: "Sounds good!",
        quotedId: "m1",
      },
      {
        id: "m3",
        chatJid: "120363000000@g.us",
        senderJid: "15550001111@s.whatsapp.net",
        senderName: "Alice W",
        fromMe: false,
        timestamp: 950,
        msgType: "text",
        text: "Meeting notes uploaded",
        quotedId: null,
      },
    ]);

    // Pinned group comes first, archived excluded by default
    const chats = store.listChats();
    assert.equal(chats.length, 2);
    assert.equal(chats[0].jid, "120363000000@g.us");
    assert.equal(chats[0].name, "EPFL Team");
    assert.equal(chats[1].name, "Alice");
    assert.equal(chats[1].lastMessageText, "Sounds good!");

    // Unread filter
    const unread = store.listChats({ onlyUnread: true });
    assert.equal(unread.length, 1);
    assert.equal(unread[0].jid, "15550001111@s.whatsapp.net");

    // Search chats by phone or name
    assert.equal(store.searchChats("15550001").length, 1);
    assert.equal(store.searchChats("epfl").length, 1);

    // Read messages in chronological order + pagination
    const msgs = store.readMessages({ chatJid: "15550001111@s.whatsapp.net" });
    assert.equal(msgs.length, 2);
    assert.equal(msgs[0].id, "m1");
    assert.equal(msgs[0].senderName, "Alice");
    assert.equal(msgs[1].id, "m2");

    const older = store.readMessages({
      chatJid: "15550001111@s.whatsapp.net",
      beforeTs: 1010,
    });
    assert.equal(older.length, 1);
    assert.equal(older[0].id, "m1");

    // Search messages
    const hits = store.searchMessages({ query: "lunch" });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].id, "m1");

    const stats = store.getStats();
    assert.equal(stats.chats, 3);
    assert.equal(stats.contacts, 1);
    assert.equal(stats.messages, 3);
    assert.equal(stats.latestMessageTs, 1010);
  });
});
