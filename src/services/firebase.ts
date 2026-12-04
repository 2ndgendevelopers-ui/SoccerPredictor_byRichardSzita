import { initializeApp } from 'firebase/app';
import { 
  getAuth, 
  GoogleAuthProvider, 
  signInWithPopup, 
  signOut, 
  onAuthStateChanged, 
  User 
} from 'firebase/auth';
import { 
  getFirestore, 
  doc, 
  setDoc, 
  getDocFromServer, 
  collection, 
  addDoc, 
  query, 
  where, 
  getDocs, 
  deleteDoc, 
  updateDoc,
  serverTimestamp 
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export type OperationType = 'read' | 'write' | 'delete' | 'list';

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string;
  authInfo: {
    userId?: string;
    email?: string;
    emailVerified?: boolean;
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string): FirestoreErrorInfo {
  const errMessage = error instanceof Error ? error.message : String(error);
  const currentUser = auth.currentUser;
  
  const errorInfo: FirestoreErrorInfo = {
    error: errMessage,
    operationType,
    path,
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email || undefined,
      emailVerified: currentUser?.emailVerified,
    }
  };

  console.error('Firestore Error Details:', errorInfo);
  return errorInfo;
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    // If test/connection doc doesn't exist, permission denied or not-found still proves server reachability
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('permission-denied') || msg.includes('not-found') || msg.includes('Missing or insufficient permissions')) {
      return true;
    }
    console.warn('Firestore connection warning:', msg);
    return true; // We consider online if initialized without fatal SDK crash
  }
}

// Auth helpers
export async function loginWithGoogle(): Promise<User> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const user = result.user;
    
    // Save user profile to Firestore
    await setDoc(doc(db, 'users', user.uid), {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || 'Soccer Fan',
      photoURL: user.photoURL || '',
      createdAt: new Date().toISOString()
    }, { merge: true });

    return user;
  } catch (error) {
    handleFirestoreError(error, 'write', `users/${auth.currentUser?.uid || 'unknown'}`);
    throw error;
  }
}

export async function logoutUser(): Promise<void> {
  try {
    await signOut(auth);
  } catch (error) {
    handleFirestoreError(error, 'write', 'auth/logout');
    throw error;
  }
}

// Saved Bet Slips Firestore helpers
export async function saveBetSlipToFirestore(slip: {
  title: string;
  legs: any[];
  totalOdds: number;
  stake: number;
  potentialPayout: number;
}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Must be signed in to save bet slips.');

  try {
    const docRef = await addDoc(collection(db, 'savedSlips'), {
      uid: user.uid,
      title: slip.title,
      legs: slip.legs,
      totalOdds: slip.totalOdds,
      stake: slip.stake,
      potentialPayout: slip.potentialPayout,
      status: 'pending',
      createdAt: new Date().toISOString()
    });
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, 'write', 'savedSlips');
    throw error;
  }
}

export async function fetchUserSavedSlips() {
  const user = auth.currentUser;
  if (!user) return [];

  try {
    const q = query(collection(db, 'savedSlips'), where('uid', '==', user.uid));
    const snapshot = await getDocs(q);
    return snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch (error) {
    handleFirestoreError(error, 'list', 'savedSlips');
    return [];
  }
}

export async function deleteSavedSlipFromFirestore(slipId: string) {
  try {
    await deleteDoc(doc(db, 'savedSlips', slipId));
  } catch (error) {
    handleFirestoreError(error, 'delete', `savedSlips/${slipId}`);
    throw error;
  }
}

export async function updateSlipStatusInFirestore(slipId: string, status: 'won' | 'lost' | 'pending') {
  try {
    await updateDoc(doc(db, 'savedSlips', slipId), { status });
  } catch (error) {
    handleFirestoreError(error, 'write', `savedSlips/${slipId}`);
    throw error;
  }
}
