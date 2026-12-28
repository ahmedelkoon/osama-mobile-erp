import { initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  GoogleAuthProvider,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

// Secondary Firebase Auth instance so the owner can provision staff username/password
// accounts without disrupting their own active login session.
const secondaryApp = initializeApp(firebaseConfig, 'staff-provisioning');
export const secondaryAuth = getAuth(secondaryApp);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: { providerId?: string | null; email?: string | null }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const u = auth.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid,
      email: u?.email,
      emailVerified: u?.emailVerified,
      isAnonymous: u?.isAnonymous,
      tenantId: u?.tenantId,
      providerInfo:
        u?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function normalizeLocalhost(): boolean {
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return true;
  }
  return false;
}

export function isEmbeddedFrame(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function normalizeUsername(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[^a-z0-9._@-]/g, '');
}

export function usernameToEmail(usernameOrEmail: string): string {
  const clean = normalizeUsername(usernameOrEmail);
  if (!clean) return '';
  if (clean.includes('@')) return clean;
  return `${clean}@osama-erp.local`;
}

export interface SignInResult {
  user: User | null;
  needsExternalBrowser: boolean;
  errorMessage?: string;
}

export async function signInWithGooglePopup(): Promise<SignInResult> {
  if (normalizeLocalhost()) {
    return { user: null, needsExternalBrowser: false };
  }
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const cred = await signInWithPopup(auth, provider);
    return { user: cred.user, needsExternalBrowser: false };
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    const popupIssues = [
      'auth/popup-blocked',
      'auth/popup-closed-by-user',
      'auth/cancelled-popup-request',
      'auth/unauthorized-domain',
    ];
    return {
      user: null,
      needsExternalBrowser: isEmbeddedFrame() || popupIssues.includes(code),
      errorMessage:
        code === 'auth/unauthorized-domain'
          ? 'النطاق قيد التفعيل؛ انتظر دقيقة وأعد المحاولة أو افتح الرابط في نافذة مستقلة.'
          : 'تعذّر فتح نافذة تسجيل الدخول. يرجى فتح الرابط في المتصفح مباشرة لتسجيل الدخول.',
    };
  }
}

export async function signInWithUsernamePassword(
  usernameOrEmail: string,
  password: string
): Promise<SignInResult> {
  const email = usernameToEmail(usernameOrEmail);
  if (!email || !password) {
    return {
      user: null,
      needsExternalBrowser: false,
      errorMessage: 'يرجى إدخال اسم المستخدم وكلمة المرور.',
    };
  }
  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    return { user: cred.user, needsExternalBrowser: false };
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    let errorMessage = 'اسم المستخدم أو كلمة المرور غير صحيحة.';
    if (code === 'auth/too-many-requests') {
      errorMessage = 'تم تجاوز عدد المحاولات المسموح به، يرجى الانتظار قليلاً ثم إعادة المحاولة.';
    } else if (code === 'auth/user-disabled') {
      errorMessage = 'تم إيقاف هذا الحساب من قِبل الإدارة.';
    } else if (code === 'auth/network-request-failed') {
      errorMessage = 'تعذّر الاتصال بالإنترنت. يرجى التحقق من الشبكة.';
    }
    return { user: null, needsExternalBrowser: false, errorMessage };
  }
}

export async function provisionStaffAuthUser(
  usernameOrEmail: string,
  password: string
): Promise<{ uid: string; email: string; username: string; rollback: () => Promise<void> }> {
  const clean = normalizeUsername(usernameOrEmail);
  if (!clean || clean.length < 3) {
    throw new Error('اسم المستخدم يجب أن يكون 3 أحرف إنجليزية أو أرقام على الأقل.');
  }
  if (clean.includes('@')) {
    throw new Error('أدخل اسم مستخدم مختصر بدون علامة @ (مثال: ahmed أو cashier1).');
  }
  if (clean.length > 40) {
    throw new Error('اسم المستخدم طويل جداً (الحد الأقصى 40 حرفاً).');
  }
  if (!password || password.length < 6) {
    throw new Error('كلمة المرور يجب أن تكون 6 أحرف أو أرقام على الأقل.');
  }
  const email = usernameToEmail(clean);
  if (email.length > 120) {
    throw new Error('اسم المستخدم طويل جداً.');
  }
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    const createdUser = cred.user;
    const uid = createdUser.uid;
    const rollback = async () => {
      try {
        await createdUser.delete();
      } catch {
        // ignore cleanup errors
      } finally {
        await signOut(secondaryAuth).catch(() => {});
      }
    };
    return { uid, email, username: clean, rollback };
  } catch (err: unknown) {
    await signOut(secondaryAuth).catch(() => {});
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'auth/email-already-in-use') {
      throw new Error('اسم المستخدم هذا مسجل بالفعل. اختر اسماً آخر.');
    }
    if (code === 'auth/weak-password') {
      throw new Error('كلمة المرور ضعيفة جداً (الحد الأدنى 6 أحرف).');
    }
    if (code === 'auth/invalid-email') {
      throw new Error('صيغة اسم المستخدم غير صالحة. استخدم حروفاً إنجليزية وأرقاماً فقط.');
    }
    throw new Error('تعذّر إنشاء حساب الدخول. حاول مرة أخرى.');
  }
}

export async function finalizeStaffProvisioning(): Promise<void> {
  await signOut(secondaryAuth).catch(() => {});
}

export function currentUserHasPasswordProvider(): boolean {
  const u = auth.currentUser;
  if (!u || !u.email) return false;
  return u.providerData.some((p) => p.providerId === 'password');
}

export async function verifyCurrentUserPassword(
  password: string
): Promise<{ ok: boolean; errorMessage?: string }> {
  const u = auth.currentUser;
  if (!u || !u.email) {
    return { ok: false, errorMessage: 'لا توجد جلسة نشطة للتحقق منها.' };
  }
  if (!password) {
    return { ok: false, errorMessage: 'يرجى إدخال كلمة المرور.' };
  }
  try {
    const cred = EmailAuthProvider.credential(u.email, password);
    await reauthenticateWithCredential(u, cred);
    return { ok: true };
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'auth/too-many-requests') {
      return { ok: false, errorMessage: 'محاولات كثيرة جداً؛ يرجى الانتظار قليلاً ثم المحاولة.' };
    }
    if (code === 'auth/network-request-failed') {
      return { ok: false, errorMessage: 'تعذّر الاتصال بالإنترنت للتحقق من كلمة المرور.' };
    }
    return { ok: false, errorMessage: 'كلمة المرور غير صحيحة.' };
  }
}

export async function logoutUser(): Promise<void> {
  await signOut(auth);
}
