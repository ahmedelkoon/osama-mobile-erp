export interface EncryptedBackupEnvelope {
  kind: string;
  schemaVersion: number;
  encrypted: true;
  exportedAt: string;
  shopName: string;
  kdf: { name: string; hash: string; iterations: number; salt: string };
  cipher: { name: string; iv: string };
  ciphertext: string;
}
export function isEncryptedBackup(value: unknown): value is EncryptedBackupEnvelope;
export function encryptBackupJson(
  payload: Record<string, unknown>,
  password: string
): Promise<EncryptedBackupEnvelope>;
export function decryptBackupJson(
  envelope: unknown,
  password: string
): Promise<Record<string, unknown>>;
