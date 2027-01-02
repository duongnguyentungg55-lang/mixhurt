// worker/vault.ts — AES-256-GCM Zero-CLI Encrypted Secret Vault in Cloudflare D1.
//
// Resolution priority (strictly in RAM, never logs or exposes plaintext secrets):
//   1. Cloudflare Worker `env.<KEY>` (wrangler secret put / bulk)
//   2. Decrypted value from D1 `ecosystem_vault_secrets` using `env.VAULT_MASTER_KEY`

export const VAULT_ALLOWED_KEYS = [
  "MISTRAL_API_KEY",
  "ANTHROPIC_API_KEY",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_APP_SECRET",
  "WHATSAPP_PHONE_NUMBER_ID",
  "N8N_WEBHOOK_URL",
  "FURGONETKA_API_KEY",
  "EASYITEM_API_KEY",
  "EASYITEM_WEBHOOK_URL",
  "SELLASIST_API_KEY",
  "SELLASIST_WEBHOOK_URL",
  "TIKTOK_PIXEL_ID",
] as const;

export type VaultKeyName = (typeof VAULT_ALLOWED_KEYS)[number];

const VAULT_ALLOWED_SET = new Set<string>(VAULT_ALLOWED_KEYS);

export function isAllowedVaultKey(key: string): key is VaultKeyName {
  return VAULT_ALLOWED_SET.has(key);
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveAesKey(masterSecret: string): Promise<CryptoKey> {
  const raw = new TextEncoder().encode(masterSecret.trim());
  const hash = await crypto.subtle.digest("SHA-256", raw);
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

export function maskSecretHint(plaintext: string): string {
  const s = (plaintext || "").trim();
  if (!s) return "";
  if (s.startsWith("http://") || s.startsWith("https://")) {
    try {
      const u = new URL(s);
      return `${u.protocol}//${u.host}/…`;
    } catch {
      return "url…";
    }
  }
  if (s.length <= 6) return "••••••";
  return `••••${s.slice(-4)}`;
}

export async function encryptVaultValue(
  masterKey: string,
  plaintext: string,
): Promise<{ ciphertextB64: string; ivB64: string; hint: string }> {
  if (!masterKey?.trim()) {
    throw new Error("VAULT_MASTER_KEY_MISSING");
  }
  const key = await deriveAesKey(masterKey);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(plaintext);
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  return {
    ciphertextB64: bytesToB64(new Uint8Array(cipher)),
    ivB64: bytesToB64(iv),
    hint: maskSecretHint(plaintext),
  };
}

export async function decryptVaultValue(
  masterKey: string,
  ciphertextB64: string,
  ivB64: string,
): Promise<string> {
  if (!masterKey?.trim()) {
    throw new Error("VAULT_MASTER_KEY_MISSING");
  }
  const key = await deriveAesKey(masterKey);
  const iv = b64ToBytes(ivB64);
  const cipher = b64ToBytes(ciphertextB64);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
  return new TextDecoder().decode(plain);
}

export async function upsertVaultSecret(
  db: D1Database,
  masterKey: string,
  keyName: VaultKeyName,
  plaintext: string,
  updatedBy = "admin",
): Promise<{ keyName: VaultKeyName; hint: string }> {
  const { ciphertextB64, ivB64, hint } = await encryptVaultValue(masterKey, plaintext);
  await db
    .prepare(
      `INSERT INTO ecosystem_vault_secrets (key_name, ciphertext_b64, iv_b64, hint, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(key_name) DO UPDATE SET
         ciphertext_b64 = excluded.ciphertext_b64,
         iv_b64 = excluded.iv_b64,
         hint = excluded.hint,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
    )
    .bind(keyName, ciphertextB64, ivB64, hint, updatedBy.slice(0, 64), Date.now())
    .run();
  return { keyName, hint };
}

export async function deleteVaultSecret(db: D1Database, keyName: VaultKeyName): Promise<void> {
  await db.prepare("DELETE FROM ecosystem_vault_secrets WHERE key_name = ?").bind(keyName).run();
}

export interface VaultStatusEntry {
  keyName: VaultKeyName;
  source: "env" | "vault" | "missing";
  configured: boolean;
  hint: string;
  updatedAt: number | null;
}

export async function getVaultStatusList(
  db: D1Database,
  envRecord: Record<string, unknown>,
): Promise<VaultStatusEntry[]> {
  const rows = await db
    .prepare("SELECT key_name, hint, updated_at FROM ecosystem_vault_secrets LIMIT 100")
    .all<{ key_name: string; hint: string; updated_at: number }>()
    .catch(() => ({ results: [] as Array<{ key_name: string; hint: string; updated_at: number }> }));
  const map = new Map((rows.results || []).map((r) => [r.key_name, r]));

  return VAULT_ALLOWED_KEYS.map((keyName) => {
    const envVal = typeof envRecord[keyName] === "string" ? (envRecord[keyName] as string).trim() : "";
    if (envVal) {
      return {
        keyName,
        source: "env",
        configured: true,
        hint: maskSecretHint(envVal),
        updatedAt: null,
      };
    }
    const row = map.get(keyName);
    if (row) {
      return {
        keyName,
        source: "vault",
        configured: true,
        hint: row.hint || "••••",
        updatedAt: row.updated_at,
      };
    }
    return {
      keyName,
      source: "missing",
      configured: false,
      hint: "",
      updatedAt: null,
    };
  });
}

/**
 * Resolves all Vault-managed keys in RAM for a single request.
 * Worker `env` secrets always take precedence over D1 Vault entries.
 */
export async function resolveVaultIntoRecord(
  db: D1Database,
  masterKey: string | undefined,
  envRecord: Record<string, unknown>,
): Promise<Record<VaultKeyName, string | undefined>> {
  const out = {} as Record<VaultKeyName, string | undefined>;
  const needDb: VaultKeyName[] = [];

  for (const keyName of VAULT_ALLOWED_KEYS) {
    const envVal = typeof envRecord[keyName] === "string" ? (envRecord[keyName] as string).trim() : "";
    if (envVal) {
      out[keyName] = envVal;
    } else {
      out[keyName] = undefined;
      needDb.push(keyName);
    }
  }

  if (needDb.length > 0 && masterKey?.trim()) {
    try {
      const rows = await db
        .prepare("SELECT key_name, ciphertext_b64, iv_b64 FROM ecosystem_vault_secrets LIMIT 100")
        .all<{ key_name: string; ciphertext_b64: string; iv_b64: string }>();
      for (const row of rows.results || []) {
        if (!isAllowedVaultKey(row.key_name) || out[row.key_name]) continue;
        try {
          out[row.key_name] = await decryptVaultValue(masterKey, row.ciphertext_b64, row.iv_b64);
        } catch {
          // Leave undefined if master key rotated or row corrupted
        }
      }
    } catch {
      // Table missing or D1 unavailable; fail softly
    }
  }

  return out;
}
