# Chatself — Production Deploy Checklist

## Before First Deploy

### 1. Cloudinary — Switch to Signed Uploads
The app currently uses an **unsigned upload preset** which lets anyone upload to your account.

Fix:
1. In Cloudinary dashboard → Settings → Upload → Upload Presets
2. Delete the unsigned preset
3. Create a **signed** preset
4. Add a backend endpoint (Cloudinary signed upload requires a server-side signature)
   - Option A: Firebase Cloud Function (free tier)
   - Option B: Cloudflare Worker (free tier)
   ```js
   // Cloud Function example
   const cloudinary = require('cloudinary').v2;
   exports.signUpload = functions.https.onCall((data, context) => {
     if (!context.auth) throw new functions.https.HttpsError('unauthenticated');
     const timestamp = Math.round(Date.now() / 1000);
     const signature = cloudinary.utils.api_sign_request(
       { timestamp, folder: `users/${context.auth.uid}` },
       process.env.CLOUDINARY_SECRET
     );
     return { signature, timestamp };
   });
   ```

### 2. Deploy Firebase Security Rules
```bash
firebase deploy --only firestore:rules
firebase deploy --only storage
```

### 3. Deploy Firestore Indexes
```bash
firebase deploy --only firestore:indexes
```

### 4. Build & Deploy
```bash
npm run build
firebase deploy --only hosting
```

---

## Environment Variables (.env)
```
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=...
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_STORAGE_BUCKET=...
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FIREBASE_APP_ID=...
VITE_CLOUDINARY_CLOUD_NAME=...
VITE_CLOUDINARY_UPLOAD_PRESET=...   ← change to signed preset
```

---

## Features Implemented (Production Build)
- [x] Inline TagModal (replaces browser prompt)
- [x] Bulk delete confirmation modal
- [x] Error Boundary (no more blank screens)
- [x] 404 Not Found page
- [x] Loading skeletons (topics + resources)
- [x] Onboarding flow (first-time users)
- [x] Theme toggle in home header
- [x] Share page topic search
- [x] Keyboard shortcuts (Ctrl+K search, Ctrl+N new topic)
- [x] Link preview fallback proxies + loading state
- [x] Image blur-up lazy loading
- [x] Audio player in bubbles
- [x] Video player in bubbles
- [x] Service Worker background reminders
- [x] Search debounce + local index cache
- [x] Duplicate detection via custom modal
- [x] Resource count badge on topic cards
- [x] Swipe-to-delete on mobile
- [x] Storage analytics by file type
- [x] Archive page skeleton + improved empty state
- [x] HTML/PDF export option
- [x] Search & Activity improved empty states
- [x] Pull-to-refresh on topic feed
- [x] Undo toast on single delete
- [x] Haptic feedback on long-press/actions
- [x] Firestore security rules
- [x] Storage security rules
- [x] Firestore composite indexes
- [x] Keyboard hint in search bar
- [x] Security headers in firebase.json

## Still TODO (post-launch)
- [ ] Cloudinary signed uploads (backend endpoint needed)
- [ ] PDF content full-text search (requires Algolia or Typesense)
- [ ] OCR text stored in Firestore for searchability
- [ ] AI assistant with built-in quota (requires paid API)
