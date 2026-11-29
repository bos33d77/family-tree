// طبقة الاتصال بـ Firebase — كل استدعاءات قاعدة البيانات والدخول تمر من هنا
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithRedirect,
  getRedirectResult, RecaptchaVerifier, signInWithPhoneNumber, signOut,
  createUserWithEmailAndPassword, signInWithEmailAndPassword, sendPasswordResetEmail, updateProfile
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection,
  query, where, onSnapshot, getDoc, setDoc, updateDoc, deleteDoc, writeBatch,
  arrayUnion as aU, arrayRemove as aR, Timestamp, deleteField as dF
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

let auth, db, rv;

export function init(cfg) {
  const app = initializeApp(cfg);
  auth = getAuth(app);
  auth.languageCode = 'ar';
  try {
    // يحفظ نسخة على الجهاز ليعمل التطبيق بدون إنترنت
    db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  } catch (e) {
    db = initializeFirestore(app, {});
  }
  getRedirectResult(auth).catch(() => {});
}

export const onUser = cb => onAuthStateChanged(auth, cb);

export async function google() {
  const p = new GoogleAuthProvider();
  try { await signInWithPopup(auth, p); }
  catch (e) {
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(e.code)) await signInWithRedirect(auth, p);
    else throw e;
  }
}
export async function phoneStart(number, buttonId) {
  try {
    if (!rv) rv = new RecaptchaVerifier(auth, buttonId, { size: 'invisible' });
    return await signInWithPhoneNumber(auth, number, rv);
  } catch (e) { try { rv.clear(); } catch (x) {} rv = null; throw e; }
}
export async function emailSignUp(name, email, pass) {
  const c = await createUserWithEmailAndPassword(auth, email, pass);
  await updateProfile(c.user, { displayName: name });
  return auth.currentUser;
}
export const emailSignIn = (email, pass) => signInWithEmailAndPassword(auth, email, pass);
export const resetPassword = email => sendPasswordResetEmail(auth, email);
export async function setName(name) { await updateProfile(auth.currentUser, { displayName: name }); return auth.currentUser; }
export const phoneConfirm = (confirmation, code) => confirmation.confirm(code);
export const logout = () => signOut(auth);

const d = p => doc(db, p);
const snap = s => (s.exists() ? { id: s.id, ...s.data() } : null);

export function watchDoc(path, cb, err) { return onSnapshot(d(path), s => cb(snap(s)), err); }
export function watchCol(path, cb, err, filters = []) {
  let q = collection(db, path);
  if (filters.length) q = query(q, ...filters.map(f => where(...f)));
  return onSnapshot(q, s => cb(s.docs.map(x => ({ id: x.id, ...x.data() }))), err);
}
export async function get(path) { try { return snap(await getDoc(d(path))); } catch (e) { return null; } }
export const set = (path, data, merge) => setDoc(d(path), data, merge ? { merge: true } : {});
export const update = (path, data) => updateDoc(d(path), data);
export const del = path => deleteDoc(d(path));
export async function batch(ops) {
  for (let i = 0; i < ops.length; i += 450) {
    const b = writeBatch(db);
    for (const o of ops.slice(i, i + 450)) {
      if (o.t === 'set') b.set(d(o.path), o.data, o.merge ? { merge: true } : {});
      else if (o.t === 'update') b.update(d(o.path), o.data);
      else b.delete(d(o.path));
    }
    await b.commit();
  }
}
export const arrayUnion = v => aU(v);
export const arrayRemove = v => aR(v);
export const deleteField = () => dF();
export const ts = date => Timestamp.fromDate(date);
export const newId = () => doc(collection(db, '_')).id;
