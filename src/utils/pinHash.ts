// Cryptographic 4-digit Quick PIN hashing using Web Crypto PBKDF2-HMAC-SHA256.
// Plain PINs are never persisted in Firestore or localStorage.

const ARABIC_DIGITS: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

export function normalizePinDigits(raw: string): string {
  return String(raw || '')
    .split('')
    .map((ch) => ARABIC_DIGITS[ch] ?? ch)
    .join('')
    .replace(/\D/g, '')
    .slice(0, 4);
}

export function isValidFourDigitPin(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
  const out = new Uint8Array(new ArrayBuffer(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

export function isWebCryptoAvailable(): boolean {
  return typeof crypto !== 'undefined' && typeof crypto.subtle !== 'undefined';
}

async function derivePinHashHex(pin: string, saltHex: string): Promise<string> {
  if (!isWebCryptoAvailable()) {
    throw new Error('ميزة تشفير الـ PIN تتطلب فتح النظام عبر رابط آمن (HTTPS أو localhost).');
  }
  const enc = new TextEncoder();
  const saltBytes = hexToBytes(saltHex);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(`erp-quick-pin-v1:${pin}`),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derived));
}

export async function hashQuickPin(rawPin: string): Promise<{ pinHash: string; pinSalt: string }> {
  const pin = normalizePinDigits(rawPin);
  if (!isValidFourDigitPin(pin)) {
    throw new Error('رمز الـ PIN يجب أن يتكون من 4 أرقام إنجليزية بالضبط.');
  }
  if (!isWebCryptoAvailable()) {
    throw new Error('ميزة تشفير الـ PIN تتطلب فتح النظام عبر رابط آمن (HTTPS).');
  }
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const pinSalt = bytesToHex(saltBytes);
  const pinHash = await derivePinHashHex(pin, pinSalt);
  return { pinHash, pinSalt };
}

export async function verifyQuickPin(
  rawPin: string,
  expectedHash?: string,
  saltHex?: string
): Promise<boolean> {
  const pin = normalizePinDigits(rawPin);
  if (!isValidFourDigitPin(pin) || !expectedHash || !saltHex) return false;
  try {
    const computed = await derivePinHashHex(pin, saltHex);
    if (computed.length !== expectedHash.length) return false;
    let diff = 0;
    for (let i = 0; i < computed.length; i++) {
      diff |= computed.charCodeAt(i) ^ expectedHash.charCodeAt(i);
    }
    return diff === 0;
  } catch {
    return false;
  }
}
