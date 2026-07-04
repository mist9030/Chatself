const { onSchedule } = require("firebase-functions/v2/scheduler");
const { setGlobalOptions } = require("firebase-functions/v2");
const admin = require("firebase-admin");

admin.initializeApp();
setGlobalOptions({ maxInstances: 2 });

/**
 * Runs every minute. Finds reminders across ALL users that are due
 * (dueAt <= now, status == "pending", not yet pushed) and sends a real
 * FCM push notification to every device the user has registered.
 * This works even if the ChatSelf app/tab is fully closed.
 */
exports.sendDueReminders = onSchedule("every 1 minutes", async () => {
  const db = admin.firestore();
  const nowIso = new Date().toISOString();

  const snap = await db.collectionGroup("reminders")
    .where("status", "==", "pending")
    .where("dueAt", "<=", nowIso)
    .get();

  if (snap.empty) return null;

  for (const docSnap of snap.docs) {
    const reminder = docSnap.data();
    if (reminder.pushSent) continue; // already pushed for this due time
    const uid = docSnap.ref.parent.parent.id; // users/{uid}/reminders/{id}

    // Mark pushSent immediately to avoid double-sends if this run overlaps the next
    await docSnap.ref.update({ pushSent: true }).catch(() => {});

    const tokensSnap = await db.collection("users").doc(uid).collection("fcmTokens").get();
    const tokens = tokensSnap.docs.map(t => t.id);
    if (tokens.length === 0) continue;

    const url = reminder.topicId
      ? `/topic/${reminder.topicId}/${encodeURIComponent(reminder.topicName || "Topic")}/${encodeURIComponent(reminder.topicEmoji || "📚")}/${encodeURIComponent(reminder.topicBg || "#E1F5EE")}${reminder.resourceId ? `?scroll=${reminder.resourceId}` : ""}`
      : "/reminders";

    const message = {
      notification: {
        title: "⏰ Chatself Reminder",
        body: reminder.text || "You have a reminder",
      },
      data: {
        id: docSnap.id,
        url,
      },
      tokens,
    };

    try {
      const res = await admin.messaging().sendEachForMulticast(message);
      // Clean up dead/expired tokens so future sends don't waste time on them
      await Promise.all(res.responses.map((r, i) => {
        if (!r.success && ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"].includes(r.error?.code)) {
          return db.collection("users").doc(uid).collection("fcmTokens").doc(tokens[i]).delete().catch(() => {});
        }
        return null;
      }));
    } catch (e) {
      console.error("Push send failed for", uid, e);
    }
  }
  return null;
});
