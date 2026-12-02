import type { proto } from "@whiskeysockets/baileys";

export interface ExtractedMessage {
  msgType: string;
  text: string | null;
  quotedId: string | null;
}

/**
 * Unwraps ephemeral / viewOnce / documentWithCaption wrappers from a Baileys message.
 */
function unwrapMessage(
  msg: proto.IMessage | null | undefined,
): proto.IMessage | null {
  let current = msg ?? null;
  for (let i = 0; i < 5 && current; i++) {
    if (current.ephemeralMessage?.message) {
      current = current.ephemeralMessage.message;
    } else if (current.viewOnceMessage?.message) {
      current = current.viewOnceMessage.message;
    } else if (current.viewOnceMessageV2?.message) {
      current = current.viewOnceMessageV2.message;
    } else if (current.documentWithCaptionMessage?.message) {
      current = current.documentWithCaptionMessage.message;
    } else if (current.editedMessage?.message) {
      current = current.editedMessage.message;
    } else {
      break;
    }
  }
  return current;
}

/**
 * Extracts human-readable text, message type, and quoted message ID from a Baileys proto.IMessage.
 */
export function extractMessageContent(
  rawMessage: proto.IMessage | null | undefined,
): ExtractedMessage {
  const msg = unwrapMessage(rawMessage);
  if (!msg) {
    return { msgType: "unknown", text: null, quotedId: null };
  }

  const contextInfo =
    msg.extendedTextMessage?.contextInfo ??
    msg.imageMessage?.contextInfo ??
    msg.videoMessage?.contextInfo ??
    msg.documentMessage?.contextInfo ??
    msg.audioMessage?.contextInfo ??
    msg.stickerMessage?.contextInfo ??
    null;
  const quotedId = contextInfo?.stanzaId ?? null;

  if (msg.conversation != null) {
    return { msgType: "text", text: msg.conversation, quotedId };
  }
  if (msg.extendedTextMessage?.text != null) {
    return { msgType: "text", text: msg.extendedTextMessage.text, quotedId };
  }
  if (msg.imageMessage) {
    return {
      msgType: "image",
      text: msg.imageMessage.caption || "[Image]",
      quotedId,
    };
  }
  if (msg.videoMessage) {
    return {
      msgType: "video",
      text: msg.videoMessage.caption || "[Video]",
      quotedId,
    };
  }
  if (msg.audioMessage) {
    return {
      msgType: msg.audioMessage.ptt ? "voice_note" : "audio",
      text: msg.audioMessage.ptt ? "[Voice Note]" : "[Audio]",
      quotedId,
    };
  }
  if (msg.documentMessage) {
    const fileName = msg.documentMessage.fileName || "document";
    const caption = msg.documentMessage.caption;
    return {
      msgType: "document",
      text: caption ? `[Document: ${fileName}] ${caption}` : `[Document: ${fileName}]`,
      quotedId,
    };
  }
  if (msg.stickerMessage) {
    return { msgType: "sticker", text: "[Sticker]", quotedId };
  }
  if (msg.locationMessage) {
    const name = msg.locationMessage.name || msg.locationMessage.address;
    const coords = `${msg.locationMessage.degreesLatitude},${msg.locationMessage.degreesLongitude}`;
    return {
      msgType: "location",
      text: name ? `[Location: ${name} (${coords})]` : `[Location: ${coords}]`,
      quotedId,
    };
  }
  if (msg.contactMessage) {
    return {
      msgType: "contact",
      text: `[Contact: ${msg.contactMessage.displayName || "Unknown"}]`,
      quotedId,
    };
  }
  if (msg.reactionMessage) {
    const emoji = msg.reactionMessage.text || "(removed)";
    return {
      msgType: "reaction",
      text: `[Reaction: ${emoji}]`,
      quotedId: msg.reactionMessage.key?.id ?? quotedId,
    };
  }
  if (msg.pollCreationMessage || msg.pollCreationMessageV3) {
    const poll = msg.pollCreationMessage || msg.pollCreationMessageV3;
    const options = (poll?.options || [])
      .map((o) => o.optionName)
      .filter(Boolean)
      .join(", ");
    return {
      msgType: "poll",
      text: `[Poll: ${poll?.name || "Untitled"}]${options ? ` (${options})` : ""}`,
      quotedId,
    };
  }
  if (msg.protocolMessage) {
    return { msgType: "protocol", text: null, quotedId };
  }

  return { msgType: "other", text: null, quotedId };
}

/**
 * Normalizes Baileys messageTimestamp (number | Long | null | undefined) to Unix seconds.
 */
export function normalizeTimestamp(
  ts: number | { toNumber(): number } | Long | null | undefined,
): number {
  if (ts == null) return 0;
  if (typeof ts === "number") {
    return ts > 1e12 ? Math.floor(ts / 1000) : ts;
  }
  if (typeof ts === "object" && "toNumber" in ts && typeof ts.toNumber === "function") {
    const num = ts.toNumber();
    return num > 1e12 ? Math.floor(num / 1000) : num;
  }
  return Number(ts) || 0;
}

type Long = { low: number; high: number; unsigned: boolean; toNumber(): number };
