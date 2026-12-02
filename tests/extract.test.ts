import assert from "node:assert/strict";
import test from "node:test";
import { extractMessageContent, normalizeTimestamp } from "../src/extract.js";

test("extractMessageContent handles plain text and extendedText with quote", () => {
  assert.deepEqual(extractMessageContent({ conversation: "hello world" }), {
    msgType: "text",
    text: "hello world",
    quotedId: null,
  });

  assert.deepEqual(
    extractMessageContent({
      extendedTextMessage: {
        text: "replying to you",
        contextInfo: { stanzaId: "MSG-123" },
      },
    }),
    {
      msgType: "text",
      text: "replying to you",
      quotedId: "MSG-123",
    },
  );
});

test("extractMessageContent unwraps ephemeral and viewOnce messages", () => {
  assert.deepEqual(
    extractMessageContent({
      ephemeralMessage: {
        message: {
          viewOnceMessage: {
            message: {
              imageMessage: { caption: "secret pic" },
            },
          },
        },
      },
    }),
    {
      msgType: "image",
      text: "secret pic",
      quotedId: null,
    },
  );
});

test("extractMessageContent handles media, reactions, polls, and protocol", () => {
  assert.equal(
    extractMessageContent({ audioMessage: { ptt: true } }).msgType,
    "voice_note",
  );
  assert.deepEqual(
    extractMessageContent({
      documentMessage: { fileName: "report.pdf", caption: "Q4" },
    }),
    {
      msgType: "document",
      text: "[Document: report.pdf] Q4",
      quotedId: null,
    },
  );
  assert.deepEqual(
    extractMessageContent({
      reactionMessage: { text: "👍", key: { id: "TARGET-1" } },
    }),
    {
      msgType: "reaction",
      text: "[Reaction: 👍]",
      quotedId: "TARGET-1",
    },
  );
  assert.deepEqual(extractMessageContent({ protocolMessage: {} }), {
    msgType: "protocol",
    text: null,
    quotedId: null,
  });
});

test("normalizeTimestamp handles seconds, milliseconds, and Long-like objects", () => {
  assert.equal(normalizeTimestamp(1700000000), 1700000000);
  assert.equal(normalizeTimestamp(1700000000123), 1700000000);
  assert.equal(
    normalizeTimestamp({
      low: 1700000000,
      high: 0,
      unsigned: false,
      toNumber: () => 1700000000,
    }),
    1700000000,
  );
  assert.equal(normalizeTimestamp(null), 0);
});
