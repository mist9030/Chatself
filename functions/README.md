# Real background push notifications — one-time setup

Reminders now send a REAL push notification even if the ChatSelf app/tab is
fully closed (not just backgrounded). This needs a few one-time manual steps
on your Firebase project — code is already done, you just need to switch on
the plumbing.

## 1. Upgrade to the Blaze (pay-as-you-go) plan

Cloud Functions require Blaze, even for tiny personal-scale usage.
Firebase Console → your project → bottom-left "Upgrade" → Blaze.

**Cost reality check:** this function runs once a minute and does a couple
of tiny Firestore reads, only sending a push when a reminder is actually
due. For one person's usage this stays well inside the free monthly quota
(2M function invocations, 50K reads/day) — realistically **₹0 / month**,
but Blaze does require a card on file, and you're responsible for watching
usage if that ever changes.

## 2. Generate a Web Push (VAPID) key

Firebase Console → Project Settings (⚙️) → Cloud Messaging tab →
"Web configuration" → **Generate key pair**.

Copy the key it gives you, and paste it into `.env.local`:
```
VITE_FIREBASE_VAPID_KEY=<paste the key here>
```

## 3. Deploy the Cloud Function

```
cd functions
npm install
cd ..
firebase deploy --only functions
```

First deploy will likely print a link asking you to create a Firestore
index (for the `reminders` collectionGroup query) — click it, wait ~1-2 min
for the index to build, then re-run the deploy command. (The index is also
already declared in `firestore.indexes.json`, so `firebase deploy --only
firestore:indexes` will create it too, if you'd rather do that first.)

## 4. Rebuild & redeploy the app

```
npm run build
firebase deploy --only hosting
```

## 5. Test it

- Open the app, set a reminder ~2 minutes out, then allow the notification
  permission prompt when it appears.
- **Fully close the app / browser tab.**
- Within ~1 minute of the due time, you should get a real system
  notification — tapping it opens the app straight to that reminder's
  topic/resource.

## How it works

- `functions/index.js` — a Cloud Scheduler job (`onSchedule`, every 1 min)
  scans all users' reminders for anything due, sends a push via Firebase
  Cloud Messaging to every device token the user has registered, then
  marks it `pushSent` so it won't fire twice.
- `src/lib/push.js` — asks for notification permission and saves this
  device's FCM token to `users/{uid}/fcmTokens/{token}` in Firestore.
  Registration happens automatically the first time you set a reminder.
- `src/sw.js` — the service worker shows the system notification when a
  push arrives while the app is closed/backgrounded.
- The **in-app alarm + "did you complete this?" modal** (ReminderEngine)
  still handles the case where the app is open — that part hasn't changed.

## If you ever want to stop paying for Blaze

`firebase deploy --only functions:sendDueReminders --force` won't undo
this — instead just delete the function from the Firebase Console
(Functions tab) and downgrade back to Spark. The in-app alarm keeps
working either way; only the "closed app" case needs Blaze.
