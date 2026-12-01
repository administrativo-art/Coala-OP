import { getApp, getApps, initializeApp } from "firebase/app";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore";
import { initializeClientAppCheck } from "./firebase-app-check";
import { assertFirebaseClientConfig, firebaseClientConfig } from "./firebase-client-config";
import { clientFirestoreEmulatorPort } from './firebase-client-emulator';

assertFirebaseClientConfig();

const app = getApps().length ? getApp() : initializeApp(firebaseClientConfig);
initializeClientAppCheck(app);

export const financialDb = getFirestore(app, "coala-financeiro");

if (process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR === "true") {
  connectFirestoreEmulator(financialDb, "127.0.0.1", clientFirestoreEmulatorPort);
}
