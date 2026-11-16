import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class SecretVault {
  private readonly key: Buffer;

  constructor(dataDir: string, overrideSecret?: string) {
    if (overrideSecret && overrideSecret.trim().length > 0) {
      this.key = crypto.scryptSync(overrideSecret.trim(), "roxy-vault-salt-v1", 32);
      return;
    }

    fs.mkdirSync(dataDir, { recursive: true });
    const keyFile = path.join(dataDir, "master.key");

    if (fs.existsSync(keyFile)) {
      const hex = fs.readFileSync(keyFile, "utf8").trim();
      this.key = Buffer.from(hex, "hex");
      if (this.key.length !== 32) {
        throw new Error(`Invalid master key length in ${keyFile}`);
      }
    } else {
      this.key = crypto.randomBytes(32);
      fs.writeFileSync(keyFile, this.key.toString("hex"), { mode: 0o600 });
    }
  }

  encrypt(payload: unknown): string {
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv(ALGORITHM, this.key, iv);
    const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, encrypted]).toString("base64");
  }

  decrypt<T>(encoded: string): T {
    const raw = Buffer.from(encoded, "base64");
    const iv = raw.subarray(0, IV_BYTES);
    const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const ciphertext = raw.subarray(IV_BYTES + TAG_BYTES);
    const decipher = crypto.createDecipheriv(ALGORITHM, this.key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(decrypted.toString("utf8")) as T;
  }
}

export function maskSecretValue(value: string | undefined | null): string {
  if (!value) return "";
  if (value.length <= 6) return "••••••••";
  return `••••••••${value.slice(-4)}`;
}
