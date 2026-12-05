// Pure TypeScript Firebase configuration shared between client UI and Node/Vercel serverless functions.
// Kept free of JSX/TSX dependencies so Node ESM serverless functions can import it cleanly.

export const DEFAULT_FIREBASE_CONFIG = {
  apiKey: "AIzaSyAer9GCRz3DAAOkrhA9OiVVTcCmVBQPqhY",
  authDomain: "depend-with-mehedi.firebaseapp.com",
  projectId: "depend-with-mehedi",
  databaseURL: "https://depend-with-mehedi-default-rtdb.firebaseio.com",
  storageBucket: "depend-with-mehedi.firebasestorage.app",
  messagingSenderId: "388384301540",
  appId: "1:388384301540:web:7e710df2c267b133e8a7f1",
  measurementId: "G-FZ75S1C3XS"
};
