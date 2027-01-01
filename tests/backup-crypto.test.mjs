import test from 'node:test';
import assert from 'node:assert/strict';
import { decryptBackupJson, encryptBackupJson, isEncryptedBackup } from '../src/utils/backupCrypto.js';

const payload = {
  schemaVersion: 2,
  exportedAt: '2027-01-01T00:00:00.000Z',
  shopName: 'Osama',
  products: [{ id: 'p1', name: 'شاشة', cost: 123 }],
  customers: [{ id: 'c1', balance: 50 }],
};

test('encrypted backup round-trips and hides sensitive fields', async () => {
  const envelope = await encryptBackupJson(payload, 'owner-password-1');
  assert.equal(isEncryptedBackup(envelope), true);
  const serialized = JSON.stringify(envelope);
  assert.equal(serialized.includes('شاشة'), false);
  assert.equal(serialized.includes('123'), false);
  assert.deepEqual(await decryptBackupJson(envelope, 'owner-password-1'), payload);
});

test('wrong password and short password are rejected', async () => {
  const envelope = await encryptBackupJson(payload, 'owner-password-1');
  await assert.rejects(() => decryptBackupJson(envelope, 'wrong-password'), /غير صحيحة/);
  await assert.rejects(() => encryptBackupJson(payload, 'short'), /8 أحرف/);
});

test('tampered ciphertext is rejected', async () => {
  const envelope = await encryptBackupJson(payload, 'owner-password-1');
  const bytes = Buffer.from(envelope.ciphertext, 'base64');
  bytes[0] ^= 0xff;
  envelope.ciphertext = bytes.toString('base64');
  await assert.rejects(() => decryptBackupJson(envelope, 'owner-password-1'), /غير صحيحة|تالف/);
});
