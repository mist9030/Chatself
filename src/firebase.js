import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { getFirestore, enableIndexedDbPersistence } from "firebase/firestore";
import { getStorage } from "firebase/storage";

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
export const provider = new GoogleAuthProvider();
export const db = getFirestore(app);
export const storage = getStorage(app);

enableIndexedDbPersistence(db).catch((err) => {
  if (err.code === 'failed-precondition') {
    console.log('Multiple tabs open — persistence disabled');
  } else if (err.code === 'unimplemented') {
    console.log('Browser does not support persistence');
  }
});