const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

initializeApp();

const ADMIN_UID = "esebZwtTv4T1ykFpDACYU2ut13d2";
const REGION = "europe-west1";
const db = getFirestore();

function requireAdmin(request) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Необходимо войти в аккаунт.");
  }
  if (request.auth.uid !== ADMIN_UID) {
    throw new HttpsError("permission-denied", "Недостаточно прав.");
  }
}

function validateInteger(value, fieldName) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new HttpsError(
      "invalid-argument",
      fieldName + " должно быть целым неотрицательным числом."
    );
  }
}

exports.sendBroadcastNotification = onCall(
  { region: REGION },
  async (request) => {
    requireAdmin(request);

    const title = String(request.data?.title || "").trim();
    const body = String(request.data?.body || "").trim();

    if (!title || !body) {
      throw new HttpsError("invalid-argument", "Заполни заголовок и текст.");
    }
    if (title.length > 80 || body.length > 300) {
      throw new HttpsError("invalid-argument", "Слишком длинное уведомление.");
    }

    try {
      const messageId = await getMessaging().send({
        topic: "cppk_all",
        notification: { title, body },
        android: { priority: "high" }
      });
      return { success: true, messageId };
    } catch (error) {
      console.error("FCM error:", error);
      throw new HttpsError("internal", "Не удалось отправить уведомление.");
    }
  }
);

// Возвращает список профилей только администратору.
exports.listAdminUsers = onCall(
  { region: REGION },
  async (request) => {
    requireAdmin(request);

    try {
      const snapshot = await db.collection("users")
        .orderBy("usernameLower")
        .limit(200)
        .get();

      const users = snapshot.docs.map(doc => {
        const data = doc.data();
        return {
          uid: doc.id,
          username: typeof data.username === "string" ? data.username : "",
          xp: Number.isSafeInteger(data.xp) ? data.xp : 0,
          balance: Number.isSafeInteger(data.balance) ? data.balance : 0,
          isDirector: data.isDirector === true
        };
      });

      return { users };
    } catch (error) {
      console.error("listAdminUsers error:", error);
      throw new HttpsError("internal", "Не удалось загрузить список пользователей.");
    }
  }
);

// Изменяет профиль через Admin SDK; клиент не получает прямого доступа к записи.
exports.updateAdminUserProfile = onCall(
  { region: REGION },
  async (request) => {
    requireAdmin(request);

    const uid = String(request.data?.uid || "").trim();
    const username = String(request.data?.username || "").trim();
    const xp = request.data?.xp;
    const balance = request.data?.balance;
    const isDirector = request.data?.isDirector;

    if (!uid || uid.length > 128) {
      throw new HttpsError("invalid-argument", "Некорректный UID.");
    }
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
      throw new HttpsError(
        "invalid-argument",
        "Логин должен содержать 3–20 символов: латинские буквы, цифры или _."
      );
    }
    validateInteger(xp, "XP");
    validateInteger(balance, "Баланс");
    if (typeof isDirector !== "boolean") {
      throw new HttpsError("invalid-argument", "Некорректное значение статуса директора.");
    }

    const userRef = db.collection("users").doc(uid);
    const newUsernameLower = username.toLowerCase();
    const newUsernameRef = db.collection("usernames").doc(newUsernameLower);

    try {
      await db.runTransaction(async (transaction) => {
        const userSnap = await transaction.get(userRef);
        if (!userSnap.exists) {
          throw new HttpsError("not-found", "Пользователь не найден.");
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
            throw new HttpsError("already-exists", "Этот логин уже занят.");
          }
        }

        // Все чтения транзакции выполняются до первой записи.
        if (oldUsernameLower !== newUsernameLower || oldData.username !== username) {
          transaction.set(newUsernameRef, {
            uid,
            username,
            createdAt: oldData.registeredAt || new Date()
          });
        }

        if (oldUsernameRef && oldUsernameSnap?.exists &&
            oldUsernameSnap.data()?.uid === uid) {
          transaction.delete(oldUsernameRef);
        }

        transaction.update(userRef, {
          username,
          usernameLower: newUsernameLower,
          xp,
          balance,
          isDirector
        });
      });

      return {
        success: true,
        user: { uid, username, xp, balance, isDirector }
      };
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      console.error("updateAdminUserProfile error:", error);
      throw new HttpsError("internal", "Не удалось сохранить профиль.");
    }
  }
);
