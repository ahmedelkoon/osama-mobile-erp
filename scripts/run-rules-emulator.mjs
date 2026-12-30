import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Reproducible Firestore Emulator runner for clean clones (no hidden local files required).
 * - Resolves local `firebase` CLI if installed, otherwise uses `npx --yes firebase-tools@13.35.1` (Java 21 compatible).
 * - Resolves `@firebase/rules-unit-testing` from node_modules or RULES_UNIT_TESTING_MODULE env var.
 */
const cwd = process.cwd();
const hasLocalFirebase = fs.existsSync(path.join(cwd, 'node_modules', '.bin', 'firebase'));
const bin = process.env.FIREBASE_BIN || (hasLocalFirebase ? path.join(cwd, 'node_modules', '.bin', 'firebase') : 'npx');
const prefixArgs = process.env.FIREBASE_BIN || hasLocalFirebase ? [] : ['--yes', 'firebase-tools@13.35.1'];

const res = spawnSync(
  bin,
  [
    ...prefixArgs,
    'emulators:exec',
    '--only',
    'firestore',
    '--project',
    'osama-rules-test',
    'node --test tests/firestore-rules-emulator.test.mjs',
  ],
  {
    cwd,
    stdio: 'inherit',
    env: process.env,
  }
);
process.exit(res.status ?? 1);
