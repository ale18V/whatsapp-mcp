import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function getDataDir(): string {
  return (
    process.env.WHATSAPP_MCP_DATA_DIR ||
    path.join(os.homedir(), ".local", "share", "whatsapp-mcp")
  );
}

export function getAuthDir(): string {
  return path.join(getDataDir(), "auth");
}

export function getDbPath(): string {
  return path.join(getDataDir(), "whatsapp.db");
}

export function ensureDataDirs(): void {
  fs.mkdirSync(getDataDir(), { recursive: true, mode: 0o700 });
  fs.mkdirSync(getAuthDir(), { recursive: true, mode: 0o700 });
}

export function hasAuthCredentials(): boolean {
  const credsPath = path.join(getAuthDir(), "creds.json");
  return fs.existsSync(credsPath);
}
