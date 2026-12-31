import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Reproducible Firestore Emulator runner for clean clones.
 * - Uses local `node_modules/.bin/firebase` (pinned `firebase-tools@13.35.1`, Java 21 compatible).
 * - Falls back to FIREBASE_BIN env var if set; refuses unpinned network `npx` when missing.
 * - Captures output and fails explicitly if Firestore ever logs `1000 expressions`.
 */
const cwd = process.cwd();
const localFirebase = path.join(cwd, 'node_modules', '.bin', 'firebase');
const hasLocalFirebase = fs.existsSync(localFirebase);
const bin = process.env.FIREBASE_BIN || (hasLocalFirebase ? localFirebase : '');

if (!bin) {
  console.error(
    'firebase CLI not found in node_modules/.bin/firebase. Run `npm ci` (with Java 21+) or set FIREBASE_BIN.'
  );
  process.exit(1);
}

const res = spawnSync(
  bin,
  [
    'emulators:exec',
    '--only',
    'firestore',
    '--project',
    'osama-rules-test',
    'node --test tests/firestore-rules-emulator.test.mjs',
  ],
  {
    cwd,
    encoding: 'utf8',
    env: process.env,
    maxBuffer: 10 * 1024 * 1024,
  }
);

if (res.stdout) process.stdout.write(res.stdout);
if (res.stderr) process.stderr.write(res.stderr);

const combined = `${res.stdout || ''}\n${res.stderr || ''}`;
if (/1000\s+expressions/i.test(combined)) {
  console.error('[RULES_EMULATOR_FAIL] Detected Firestore "1000 expressions" error in emulator output!');
  process.exit(1);
}
process.exit(res.status ?? 1);

