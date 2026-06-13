import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, browserLocalPersistence, setPersistence } from "firebase/auth";
import { initializeFirestore, persistentLocalCache } from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyAhzm6D-oWFqiCzA2Z-n_-ZqolnLGaDC2o",
  authDomain: "chatself-dfd67.firebaseapp.com",
  projectId: "chatself-dfd67",
  storageBucket: "chatself-dfd67.firebasestorage.app",
  messagingSenderId: "209735947793",
  appId: "1:209735947793:web:ad2019df3fdeac740843b0"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
setPersistence(auth, browserLocalPersistence).catch(console.error);
export const provider = new GoogleAuthProvider();
provider.addScope("email"); provider.addScope("profile");
provider.setCustomParameters({ prompt: "select_account" });
export const db = initializeFirestore(app, { localCache: persistentLocalCache() });
