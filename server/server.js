const express = require("express");
const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

const app = express();
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: "32kb" }));

const ADMIN_UID = "esebZwtTv4T1ykFpDACYU2ut13d2";
const PORT = process.env.PORT || 10000;

function initializeFirebaseAdmin() {
  if (getApps().length) return;

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON environment variable is missing.");
  }

  let serviceAccount;
  try {
    serviceAccount = JSON.parse(raw);
  } catch (error) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON must contain valid service-account JSON.");
  }

  initializeApp({
    credential: cert({
      projectId: serviceAccount.project_id,
      clientEmail: serviceAccount.client_email,
      privateKey: String(serviceAccount.private_key || "").replace(/\\n/g, "\n")
    })
  });
}

initializeFirebaseAdmin();
const db = getFirestore();

async function requireAdmin(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) return res.status(401).json({ error: "Необходимо войти в аккаунт." });

    const decoded = await getAuth().verifyIdToken(match[1]);
    if (decoded.uid !== ADMIN_UID) {
      return res.status(403).json({ error: "Недостаточно прав." });
    }

    req.adminUid = decoded.uid;
    next();
  } catch (error) {
    console.warn("Authentication failed:", error.message);
    return res.status(401).json({ error: "Сессия недействительна. Войди снова." });
  }
}

app.get("/health", (req, res) => res.status(200).send("ok"));

app.post("/api/users/list", requireAdmin, async (req, res) => {
  try {
    const snapshot = await db.collection("users")
      .orderBy("usernameLower")
      .limit(200)
      .get();

    const users = snapshot.docs.map(doc => {
      const data = doc.data() || {};
      return {
        uid: doc.id,
        username: typeof data.username === "string" ? data.username : "",
        xp: Number.isSafeInteger(data.xp) && data.xp >= 0 ? data.xp : 0,
        balance: Number.isSafeInteger(data.balance) && data.balance >= 0 ? data.balance : 0,
        isDirector: data.isDirector === true
      };
    });

    return res.json({ users });
  } catch (error) {
    console.error("list users failed:", error);
    return res.status(500).json({ error: "Не удалось загрузить список пользователей." });
  }
});

app.post("/api/users/update", requireAdmin, async (req, res) => {
  const uid = String(req.body?.uid || "").trim();
  const username = String(req.body?.username || "").trim();
  const xp = req.body?.xp;
  const balance = req.body?.balance;
  const isDirector = req.body?.isDirector;

  if (!uid || uid.length > 128) {
    return res.status(400).json({ error: "Некорректный UID." });
  }
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
    return res.status(400).json({ error: "Логин должен содержать 3–20 символов: латинские буквы, цифры или _." });
  }
  if (!Number.isSafeInteger(xp) || xp < 0 || !Number.isSafeInteger(balance) || balance < 0) {
    return res.status(400).json({ error: "XP и баланс должны быть целыми неотрицательными числами." });
  }
  if (typeof isDirector !== "boolean") {
    return res.status(400).json({ error: "Некорректное значение статуса директора." });
  }

  const userRef = db.collection("users").doc(uid);
  const newUsernameLower = username.toLowerCase();
  const newUsernameRef = db.collection("usernames").doc(newUsernameLower);

  try {
    await db.runTransaction(async transaction => {
      const userSnap = await transaction.get(userRef);
      if (!userSnap.exists) {
        const error = new Error("Пользователь не найден.");
        error.status = 404;
        throw error;
      }

      const oldData = userSnap.data() || {};
      const oldUsernameLower = String(oldData.usernameLower || "").toLowerCase();
      let newUsernameSnap = null;
      let oldUsernameRef = null;
      let oldUsernameSnap = null;

      if (oldUsernameLower !== newUsernameLower) {
        newUsernameSnap = await transaction.get(newUsernameRef);
        if (oldUsernameLower) {
          oldUsernameRef = db.collection("usernames").doc(oldUsernameLower);
          oldUsernameSnap = await transaction.get(oldUsernameRef);
        }
        if (newUsernameSnap.exists && newUsernameSnap.data()?.uid !== uid) {
          const error = new Error("Этот логин уже занят.");
          error.status = 409;
          throw error;
        }
      }

      if (oldUsernameLower !== newUsernameLower || oldData.username !== username) {
        transaction.set(newUsernameRef, {
          uid,
          username,
          createdAt: oldData.registeredAt || FieldValue.serverTimestamp()
        });
      }

      if (oldUsernameRef && oldUsernameSnap?.exists && oldUsernameSnap.data()?.uid === uid) {
        transaction.delete(oldUsernameRef);
      }

      transaction.update(userRef, { username, usernameLower: newUsernameLower, xp, balance, isDirector });
    });

    return res.json({ success: true, user: { uid, username, xp, balance, isDirector } });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error("update user failed:", error);
    return res.status(500).json({ error: "Не удалось сохранить профиль." });
  }
});

app.post("/api/notifications/send", requireAdmin, async (req, res) => {
  const title = String(req.body?.title || "").trim();
  const body = String(req.body?.body || "").trim();
  if (!title || !body) return res.status(400).json({ error: "Заполни заголовок и текст." });
  if (title.length > 80 || body.length > 300) {
    return res.status(400).json({ error: "Слишком длинное уведомление." });
  }

  try {
    const messageId = await getMessaging().send({
      topic: "cppk_all",
      notification: { title, body },
      android: { priority: "high" }
    });

    await db.collection("notifications").add({
      title,
      body,
      createdAt: FieldValue.serverTimestamp(),
      createdBy: req.adminUid
    });

    return res.json({ success: true, pushSent: true, messageId });
  } catch (error) {
    console.error("notification send failed:", error);
    return res.status(500).json({
      error: "Не удалось отправить push или сохранить уведомление. Проверь права сервисного аккаунта и FCM."
    });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`CPPK admin API listening on port ${PORT}`);
});
