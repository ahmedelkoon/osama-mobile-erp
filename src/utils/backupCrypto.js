// Encrypted manual backup envelope (spec part 2, layer 3).
// AES-GCM-256 with a key derived from the owner's export password via
// PBKDF2-SHA256. The password is never stored or sent anywhere; losing it
// makes the file unrecoverable by design.
const ENVELOPE_KIND = 'osama-erp-encrypted-backup';
const PBKDF2_ITERATIONS = 310000;

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(text) {
  const binary = atob(String(text || ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function deriveKey(password, salt, iterations) {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(password)),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function isEncryptedBackup(value) {
  return Boolean(
    value &&
      typeof value === 'object' &&
      value.kind === ENVELOPE_KIND &&
      value.encrypted === true &&
      typeof value.ciphertext === 'string'
  );
}

export async function encryptBackupJson(payload, password) {
  if (!password || String(password).length < 8) {
    throw new Error('كلمة مرور النسخة المشفرة يجب ألا تقل عن 8 أحرف');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, PBKDF2_ITERATIONS);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return {
    kind: ENVELOPE_KIND,
    schemaVersion: 3,
    encrypted: true,
    exportedAt: typeof payload?.exportedAt === 'string' ? payload.exportedAt : new Date().toISOString(),
    shopName: typeof payload?.shopName === 'string' ? payload.shopName : '',
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: PBKDF2_ITERATIONS, salt: bytesToBase64(salt) },
    cipher: { name: 'AES-GCM', iv: bytesToBase64(iv) },
    ciphertext: bytesToBase64(new Uint8Array(cipher)),
  };
}

export async function decryptBackupJson(envelope, password) {
  if (!isEncryptedBackup(envelope)) throw new Error('الملف ليس نسخة احتياطية مشفرة صالحة');
  if (!password) throw new Error('أدخل كلمة مرور النسخة المشفرة');
  const iterations = Number(envelope.kdf?.iterations) || PBKDF2_ITERATIONS;
  if (iterations < 100000 || iterations > 2000000) throw new Error('معلمات تشفير غير مقبولة في الملف');
  const key = await deriveKey(password, base64ToBytes(envelope.kdf?.salt), iterations);
  let plain;
  try {
    plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(envelope.cipher?.iv) },
      key,
      base64ToBytes(envelope.ciphertext)
    );
  } catch {
    throw new Error('كلمة المرور غير صحيحة أو ملف النسخة تالف');
  }
  const parsed = JSON.parse(new TextDecoder().decode(plain));
  if (!parsed || typeof parsed !== 'object') throw new Error('محتوى النسخة المشفرة غير صالح');
  return parsed;
}
