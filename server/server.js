
const express = require("express");

const {
  initializeApp,
  cert,
  getApps
} = require("firebase-admin/app");

const { getAuth } = require("firebase-admin/auth");

const {
  getFirestore,
  FieldValue,
  Timestamp
} = require("firebase-admin/firestore");

const { getMessaging } = require("firebase-admin/messaging");

const app = express();

const ADMIN_UID = "esebZwtTv4T1ykFpDACYU2ut13d2";
const PORT = process.env.PORT || 10000;

// Минимальное время на один участок маршрута.
// Сейчас установлено 3,5 минуты.
const MIN_SEGMENT_DURATION_MS = 210000;

// --------------------------------------------------
// CORS
// --------------------------------------------------

app.use((req, res, next) => {
  const origin = req.headers.origin;

  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }

  res.setHeader(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type"
  );

  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, OPTIONS"
  );

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

app.use(express.json({ limit: "32kb" }));

// --------------------------------------------------
// FIREBASE
// --------------------------------------------------

function initializeFirebaseAdmin() {
  if (getApps().length) return;

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

  if (!raw) {
    throw new Error(
      "FIREBASE_SERVICE_ACCOUNT_JSON environment variable is missing."
    );
  }

  let serviceAccount;

  try {
    serviceAccount = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      "FIREBASE_SERVICE_ACCOUNT_JSON must contain valid JSON."
    );
  }

  initializeApp({
    credential: cert({
      projectId: serviceAccount.project_id,
      clientEmail: serviceAccount.client_email,
      privateKey: String(serviceAccount.private_key || "")
        .replace(/\\n/g, "\n")
    })
  });
}

initializeFirebaseAdmin();

const db = getFirestore();

// --------------------------------------------------
// AUTHORIZATION
// --------------------------------------------------

async function requireAdmin(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const match = header.match(/^Bearer\s+(.+)$/i);

    if (!match) {
      return res.status(401).json({
        error: "Необходимо войти в аккаунт."
      });
    }

    const decoded = await getAuth().verifyIdToken(match[1]);

    if (decoded.uid !== ADMIN_UID) {
      return res.status(403).json({
        error: "Недостаточно прав."
      });
    }

    req.adminUid = decoded.uid;

    next();
  } catch (error) {
    console.warn("Admin authentication failed:", error.message);

    return res.status(401).json({
      error: "Сессия недействительна. Войди снова."
    });
  }
}

async function requireUser(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const match = header.match(/^Bearer\s+(.+)$/i);

    if (!match) {
      return res.status(401).json({
        error: "Необходимо войти в аккаунт."
      });
    }

    const decoded = await getAuth().verifyIdToken(match[1]);

    req.userUid = decoded.uid;

    next();
  } catch (error) {
    return res.status(401).json({
      error: "Сессия недействительна. Войдите снова."
    });
  }
}

// --------------------------------------------------
// RANKS
// --------------------------------------------------

function getRankLevel(xp, isDirector) {
  if (isDirector) return 5;
  if (xp >= 9500) return 4;
  if (xp >= 4500) return 3;
  if (xp >= 1500) return 2;
  if (xp >= 200) return 1;

  return 0;
}

// --------------------------------------------------
// ROUTES
// --------------------------------------------------

const PRESET_ROUTES = {
  "6020": {
    requiredRank: 0,
    multiplier: 1.0,
    stations: [
      "Львовская",
      "Гривно",
      "Подольск",
      "Царицыно"
    ]
  },

  "6084": {
    requiredRank: 1,
    multiplier: 1.0,
    stations: [
      "Чехов",
      "Столбовая",
      "Львовская",
      "Гривно",
      "Подольск",
      "Царицыно"
    ]
  },

  "6082": {
    requiredRank: 2,
    multiplier: 1.0,
    stations: [
      "Чехов",
      "Столбовая",
      "Львовская",
      "Гривно",
      "Подольск",
      "Царицыно",
      "Люблино",
      "Печатники",
      "Текстильщики",
      "Москва Курская"
    ]
  },

  "7146": {
    requiredRank: 3,
    multiplier: 1.5,
    stations: [
      "Серпухов",
      "Чехов",
      "Столбовая",
      "Львовская",
      "Гривно",
      "Подольск",
      "Царицыно",
      "Люблино",
      "Печатники",
      "Текстильщики",
      "Москва Курская"
    ]
  },

  "850": {
    requiredRank: 4,
    multiplier: 2.0,
    stations: [
      "Тула-1-Курская",
      "Тарусская",
      "Серпухов",
      "Чехов",
      "Столбовая",
      "Львовская",
      "Гривно",
      "Подольск",
      "Царицыно",
      "Люблино",
      "Печатники",
      "Текстильщики",
      "Москва Курская"
    ]
  },

  "726": {
    requiredRank: 5,
    multiplier: 7.0,
    stations: [
      "Курск",
      "Тула-1-Курская",
      "Серпухов",
      "Москва Курская"
    ]
  },

  "746": {
    requiredRank: 5,
    multiplier: 8.0,
    stations: [
      "Белгород",
      "Курск",
      "Орёл",
      "Тула-1-Курская",
      "Москва Курская"
    ]
  }
};


// --------------------------------------------------
// PREFIXES
// --------------------------------------------------

const PREFIXES = {
  // Обычный магазин
  novice: {
    id: "novice",
    name: "Новичок",
    rarity: "common",
    xp: 3,
    money: 0,
    price: 5000,
    shop: "regular"
  },
  passenger: {
    id: "passenger",
    name: "Пассажир",
    rarity: "common",
    xp: 0,
    money: 3,
    price: 7000,
    shop: "regular"
  },
  controller: {
    id: "controller",
    name: "Контролёр",
    rarity: "rare",
    xp: 7,
    money: 0,
    price: 14000,
    shop: "regular"
  },
  inspector: {
    id: "inspector",
    name: "Инспектор",
    rarity: "rare",
    xp: 0,
    money: 7,
    price: 18000,
    shop: "regular"
  },
  senior_inspector: {
    id: "senior_inspector",
    name: "Старший инспектор",
    rarity: "epic",
    xp: 12,
    money: 0,
    price: 28000,
    shop: "regular"
  },
  expert: {
    id: "expert",
    name: "Эксперт",
    rarity: "epic",
    xp: 10,
    money: 10,
    price: 40000,
    shop: "regular"
  },
  general_director: {
    id: "general_director",
    name: "Генеральный директор",
    rarity: "legendary",
    xp: 25,
    money: 0,
    price: 65000,
    shop: "regular"
  },
  railway_tycoon: {
    id: "railway_tycoon",
    name: "Железнодорожный магнат",
    rarity: "legendary",
    xp: 20,
    money: 20,
    price: 85000,
    shop: "regular"
  },

  // Ежедневный магазин
  traveler: {
    id: "traveler",
    name: "Путник",
    rarity: "common",
    xp: 2,
    money: 0,
    price: 4000,
    shop: "daily"
  },
  ticket_clerk: {
    id: "ticket_clerk",
    name: "Билетёр",
    rarity: "common",
    xp: 0,
    money: 4,
    price: 8000,
    shop: "daily"
  },
  observer: {
    id: "observer",
    name: "Наблюдатель",
    rarity: "common",
    xp: 3,
    money: 3,
    price: 9000,
    shop: "daily"
  },
  dispatcher: {
    id: "dispatcher",
    name: "Диспетчер",
    rarity: "rare",
    xp: 10,
    money: 0,
    price: 26000,
    shop: "daily"
  },
  conductor: {
    id: "conductor",
    name: "Проводник",
    rarity: "rare",
    xp: 0,
    money: 10,
    price: 30000,
    shop: "daily"
  },
  railway_worker: {
    id: "railway_worker",
    name: "Железнодорожник",
    rarity: "rare",
    xp: 8,
    money: 8,
    price: 34000,
    shop: "daily"
  },
  station_master: {
    id: "station_master",
    name: "Начальник вокзала",
    rarity: "epic",
    xp: 18,
    money: 0,
    price: 50000,
    shop: "daily"
  },
  chief_dispatcher: {
    id: "chief_dispatcher",
    name: "Главный диспетчер",
    rarity: "epic",
    xp: 0,
    money: 18,
    price: 55000,
    shop: "daily"
  },
  track_engineer: {
    id: "track_engineer",
    name: "Инженер путей",
    rarity: "epic",
    xp: 15,
    money: 15,
    price: 60000,
    shop: "daily"
  },
  rail_emperor: {
    id: "rail_emperor",
    name: "Император железных дорог",
    rarity: "legendary",
    xp: 30,
    money: 0,
    price: 110000,
    shop: "daily"
  },
  railway_owner: {
    id: "railway_owner",
    name: "Хозяин магистралей",
    rarity: "legendary",
    xp: 0,
    money: 30,
    price: 130000,
    shop: "daily"
  },
  train_overlord: {
    id: "train_overlord",
    name: "Повелитель поездов",
    rarity: "legendary",
    xp: 25,
    money: 25,
    price: 140000,
    shop: "daily"
  },

  // Лимитированные — только администрация
  first_player: {
    id: "first_player",
    name: "Первый игрок",
    rarity: "legendary",
    xp: 30,
    money: 30,
    price: null,
    shop: "limited"
  },
  tester: {
    id: "tester",
    name: "Тестер",
    rarity: "legendary",
    xp: 20,
    money: 30,
    price: null,
    shop: "limited"
  },
  experienced: {
    id: "experienced",
    name: "Опытный",
    rarity: "legendary",
    xp: 35,
    money: 0,
    price: null,
    shop: "limited"
  },
  millionaire: {
    id: "millionaire",
    name: "Миллионер",
    rarity: "legendary",
    xp: 0,
    money: 50,
    price: null,
    shop: "limited"
  },
  discoverer: {
    id: "discoverer",
    name: "Первооткрыватель",
    rarity: "legendary",
    xp: 25,
    money: 25,
    price: null,
    shop: "limited"
  }
};

const DAILY_PREFIX_POOLS = {
  common: ["traveler", "ticket_clerk", "observer"],
  rare: ["dispatcher", "conductor", "railway_worker"],
  epic: ["station_master", "chief_dispatcher", "track_engineer"],
  legendary: ["rail_emperor", "railway_owner", "train_overlord"]
};

function getDailyPrefixIds() {
  const dayNumber = Math.floor(
    (Date.now() + 3 * 60 * 60 * 1000) / 86400000
  );

  return Object.entries(DAILY_PREFIX_POOLS).map(
    ([rarity, ids], index) => {
      return ids[(dayNumber + index) % ids.length];
    }
  );
}

function getPrefixBonuses(userData) {
  const owned = Array.isArray(userData.prefixes)
    ? userData.prefixes
    : [];

  let xp = 0;
  let money = 0;

  for (const id of owned) {
    const prefix = PREFIXES[id];

    if (!prefix) continue;

    xp += prefix.xp;
    money += prefix.money;
  }

  return { xp, money };
}


// --------------------------------------------------
// HEALTH
// --------------------------------------------------

app.get("/health", (req, res) => {
  res.status(200).send("ok");
});

// --------------------------------------------------
// ADMIN: USERS LIST
// --------------------------------------------------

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

        username:
          typeof data.username === "string"
            ? data.username
            : "",

        xp:
          Number.isSafeInteger(data.xp) && data.xp >= 0
            ? data.xp
            : 0,

        balance:
          Number.isSafeInteger(data.balance) && data.balance >= 0
            ? data.balance
            : 0,

        isDirector: data.isDirector === true
      };
    });

    return res.json({ users });

  } catch (error) {
    console.error("list users failed:", error);

    return res.status(500).json({
      error: "Не удалось загрузить список пользователей."
    });
  }
});

// --------------------------------------------------
// ADMIN: UPDATE USER
// --------------------------------------------------

app.post("/api/users/update", requireAdmin, async (req, res) => {
  const uid = String(req.body?.uid || "").trim();
  const username = String(req.body?.username || "").trim();

  const xp = req.body?.xp;
  const balance = req.body?.balance;
  const isDirector = req.body?.isDirector;

  if (!uid || uid.length > 128) {
    return res.status(400).json({
      error: "Некорректный UID."
    });
  }

  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
    return res.status(400).json({
      error: "Логин должен содержать 3–20 символов: латинские буквы, цифры или _."
    });
  }

  if (
    !Number.isSafeInteger(xp) ||
    xp < 0 ||
    !Number.isSafeInteger(balance) ||
    balance < 0
  ) {
    return res.status(400).json({
      error: "XP и баланс должны быть целыми неотрицательными числами."
    });
  }

  if (typeof isDirector !== "boolean") {
    return res.status(400).json({
      error: "Некорректное значение статуса директора."
    });
  }

  const userRef = db.collection("users").doc(uid);

  const newUsernameLower = username.toLowerCase();

  const newUsernameRef = db.collection("usernames")
    .doc(newUsernameLower);

  try {
    await db.runTransaction(async transaction => {
      const userSnap = await transaction.get(userRef);

      if (!userSnap.exists) {
        const error = new Error("Пользователь не найден.");
        error.status = 404;
        throw error;
      }

      const oldData = userSnap.data() || {};

      const oldUsernameLower =
        String(oldData.usernameLower || "").toLowerCase();

      let newUsernameSnap = null;
      let oldUsernameRef = null;
      let oldUsernameSnap = null;

      if (oldUsernameLower !== newUsernameLower) {
        newUsernameSnap = await transaction.get(newUsernameRef);

        if (oldUsernameLower) {
          oldUsernameRef = db.collection("usernames")
            .doc(oldUsernameLower);

          oldUsernameSnap = await transaction.get(oldUsernameRef);
        }

        if (
          newUsernameSnap.exists &&
          newUsernameSnap.data()?.uid !== uid
        ) {
          const error = new Error("Этот логин уже занят.");
          error.status = 409;
          throw error;
        }
      }

      if (
        oldUsernameLower !== newUsernameLower ||
        oldData.username !== username
      ) {
        transaction.set(newUsernameRef, {
          uid,
          username,
          createdAt:
            oldData.registeredAt || FieldValue.serverTimestamp()
        });
      }

      if (
        oldUsernameRef &&
        oldUsernameSnap?.exists &&
        oldUsernameSnap.data()?.uid === uid
      ) {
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

    return res.json({
      success: true,
      user: {
        uid,
        username,
        xp,
        balance,
        isDirector
      }
    });

  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({
        error: error.message
      });
    }

    console.error("update user failed:", error);

    return res.status(500).json({
      error: "Не удалось сохранить профиль."
    });
  }
});

// --------------------------------------------------
// ADMIN: SEND PUSH NOTIFICATION
// --------------------------------------------------

app.post("/api/notifications/send", requireAdmin, async (req, res) => {
  const title = String(req.body?.title || "").trim();
  const body = String(req.body?.body || "").trim();

  if (!title || !body) {
    return res.status(400).json({
      error: "Заполни заголовок и текст."
    });
  }

  if (title.length > 80 || body.length > 300) {
    return res.status(400).json({
      error: "Слишком длинное уведомление."
    });
  }

  try {
    const messageId = await getMessaging().send({
      topic: "cppk_all",

      notification: {
        title,
        body
      },

      android: {
        priority: "high"
      }
    });

    await db.collection("notifications").add({
      title,
      body,
      createdAt: FieldValue.serverTimestamp(),
      createdBy: req.adminUid
    });

    return res.json({
      success: true,
      pushSent: true,
      messageId
    });

  } catch (error) {
    console.error("notification send failed:", error);

    return res.status(500).json({
      error: "Не удалось отправить push или сохранить уведомление. Проверь права сервисного аккаунта и FCM."
    });
  }
});


// --------------------------------------------------
// USER: SAVE APP USAGE TIME
// --------------------------------------------------

app.post("/api/users/time", requireUser, async (req, res) => {
  const seconds = req.body?.seconds;
  const batchId = String(req.body?.batchId || "");

  if (
    !Number.isSafeInteger(seconds) ||
    seconds < 1 ||
    seconds > 120 ||
    !/^[A-Za-z0-9-]{20,50}$/.test(batchId)
  ) {
    return res.status(400).json({
      error: "Некорректные данные времени."
    });
  }

  try {
    const userRef = db.collection("users").doc(req.userUid);

    // Один пакет времени нельзя засчитать дважды,
    // даже если приложение повторит запрос.
    const claimRef = db.collection("usageTimeClaims")
      .doc(req.userUid + "_" + batchId);

    const result = await db.runTransaction(async transaction => {
      const claimSnap = await transaction.get(claimRef);
      const userSnap = await transaction.get(userRef);

      if (!userSnap.exists) {
        throw new Error("Профиль пользователя не найден.");
      }

      if (claimSnap.exists) {
        return {
          alreadySaved: true
        };
      }

      transaction.update(userRef, {
        appTimeSeconds: FieldValue.increment(seconds)
      });

      transaction.set(claimRef, {
        uid: req.userUid,
        seconds,
        createdAt: FieldValue.serverTimestamp()
      });

      return {
        alreadySaved: false
      };
    });

    return res.json({
      success: true,
      ...result
    });

  } catch (error) {
    console.error("app usage save failed:", error);

    return res.status(400).json({
      error: error.message || "Не удалось сохранить время."
    });
  }
});


// --------------------------------------------------
// USER: START SHIFT
// --------------------------------------------------

app.post("/api/shifts/start", requireUser, async (req, res) => {
  try {
    const trainNumber = String(req.body?.trainNumber || "");
    const route = PRESET_ROUTES[trainNumber];

    if (!route) {
      return res.status(400).json({
        error: "Неизвестный маршрут."
      });
    }

    const userRef = db.collection("users").doc(req.userUid);
    const userSnap = await userRef.get();

    if (!userSnap.exists) {
      return res.status(404).json({
        error: "Профиль пользователя не найден."
      });
    }

    const user = userSnap.data();

    const xp = Number.isSafeInteger(user.xp) ? user.xp : 0;

    const rank = getRankLevel(
      xp,
      user.isDirector === true
    );

    if (rank < route.requiredRank) {
      return res.status(403).json({
        error: "Вашего звания недостаточно для этого маршрута."
      });
    }

    const segments = route.stations.length - 1;

    if (!Number.isSafeInteger(segments) || segments < 1) {
      return res.status(400).json({
        error: "Некорректная длина маршрута."
      });
    }

    const shiftRef = db.collection("shifts").doc();
    const now = Timestamp.now();

    await shiftRef.set({
      uid: req.userUid,
      trainNumber,

      segments,
      multiplier: route.multiplier,

      // Первый перегон уже начат
      currentSegment: 1,

      // Все перегоны, завершённые полностью
      completedSegments: 0,

      // Время начала текущего перегона
      segmentStartedAt: now,

      // Последний перегон ещё не завершён
      allSegmentsCompleted: false,

      status: "active",
      startedAt: now
    });

    return res.json({
      success: true,
      shiftId: shiftRef.id,
      segments,
      multiplier: route.multiplier,
      currentSegment: 1
    });

  } catch (error) {
    console.error("shift start failed:", error);

    return res.status(500).json({
      error: "Не удалось начать смену."
    });
  }
});


// --------------------------------------------------
// USER: PREFIX STATE AND SHOPS
// --------------------------------------------------


app.post("/api/prefixes/state", requireUser, async (req, res) => {
  try {
    const userSnap = await db.collection("users")
      .doc(req.userUid)
      .get();

    if (!userSnap.exists) {
      return res.status(404).json({
        error: "Профиль пользователя не найден."
      });
    }

    const user = userSnap.data();

    const owned = Array.isArray(user.prefixes)
      ? user.prefixes
      : [];

    // Получаем обладателей всех лимитированных префиксов
    const limitedPrefixIds = [
      "first_player",
      "tester",
      "experienced",
      "millionaire",
      "discoverer"
    ];

    const limitedOwners = {};

    await Promise.all(
      limitedPrefixIds.map(async prefixId => {
        const ownersSnapshot = await db.collection("users")
          .where("prefixes", "array-contains", prefixId)
          .get();

        limitedOwners[prefixId] = ownersSnapshot.docs
          .map(doc => {
            const data = doc.data() || {};

            return typeof data.username === "string"
              ? data.username.trim()
              : "";
          })
          .filter(username => username.length > 0)
          .sort((a, b) => a.localeCompare(b, "ru"));
      })
    );

    const dailyIds = getDailyPrefixIds();

    return res.json({
      success: true,
      balance: Number.isSafeInteger(user.balance)
        ? user.balance
        : 0,

      prefixes: owned,
      activePrefix: user.activePrefix || null,
      bonuses: getPrefixBonuses(user),

      limitedOwners,

      regularShop: Object.values(PREFIXES)
        .filter(prefix => prefix.shop === "regular"),

      dailyShop: dailyIds.map(id => PREFIXES[id])
    });

  } catch (error) {
    console.error("prefix state failed:", error);

    return res.status(500).json({
      error: "Не удалось загрузить префиксы."
    });
  }
});


// --------------------------------------------------
// USER: BUY PREFIX
// --------------------------------------------------

app.post("/api/prefixes/buy", requireUser, async (req, res) => {
  const prefixId = String(req.body?.prefixId || "");
  const shop = String(req.body?.shop || "");

  const prefix = PREFIXES[prefixId];

  if (
    !prefix ||
    !["regular", "daily"].includes(shop) ||
    prefix.shop !== shop
  ) {
    return res.status(400).json({
      error: "Этот префикс нельзя купить в данном магазине."
    });
  }

  if (
    shop === "daily" &&
    !getDailyPrefixIds().includes(prefixId)
  ) {
    return res.status(400).json({
      error: "Этот префикс уже отсутствует в сегодняшнем магазине."
    });
  }

  try {
    const userRef = db.collection("users").doc(req.userUid);

    const result = await db.runTransaction(async transaction => {
      const userSnap = await transaction.get(userRef);

      if (!userSnap.exists) {
        throw new Error("Профиль пользователя не найден.");
      }

      const user = userSnap.data();
      const owned = Array.isArray(user.prefixes)
        ? user.prefixes
        : [];

      if (owned.includes(prefixId)) {
        throw new Error("Этот префикс уже есть у вас.");
      }

      const balance = Number.isSafeInteger(user.balance)
        ? user.balance
        : 0;

      if (balance < prefix.price) {
        throw new Error("Недостаточно монет.");
      }

      const updates = {
        balance: balance - prefix.price,
        prefixes: FieldValue.arrayUnion(prefixId)
      };

      if (!user.activePrefix) {
        updates.activePrefix = prefixId;
      }

      transaction.update(userRef, updates);

      return {
        balance: balance - prefix.price,
        prefixId,
        name: prefix.name
      };
    });

    return res.json({
      success: true,
      ...result
    });

  } catch (error) {
    console.error("prefix purchase failed:", error);

    return res.status(400).json({
      error: error.message || "Не удалось купить префикс."
    });
  }
});

// --------------------------------------------------
// USER: SELECT DISPLAYED PREFIX
// --------------------------------------------------

app.post("/api/prefixes/select", requireUser, async (req, res) => {
  const prefixId = req.body?.prefixId == null
    ? null
    : String(req.body.prefixId);

  if (prefixId !== null && !PREFIXES[prefixId]) {
    return res.status(400).json({
      error: "Неизвестный префикс."
    });
  }

  try {
    const userRef = db.collection("users").doc(req.userUid);

    await db.runTransaction(async transaction => {
      const userSnap = await transaction.get(userRef);

      if (!userSnap.exists) {
        throw new Error("Профиль пользователя не найден.");
      }

      const owned = Array.isArray(userSnap.data().prefixes)
        ? userSnap.data().prefixes
        : [];

      if (prefixId !== null && !owned.includes(prefixId)) {
        throw new Error("У вас нет этого префикса.");
      }

      transaction.update(userRef, {
        activePrefix: prefixId
      });
    });

    return res.json({
      success: true,
      activePrefix: prefixId
    });

  } catch (error) {
    return res.status(400).json({
      error: error.message || "Не удалось выбрать префикс."
    });
  }
});

// --------------------------------------------------
// ADMIN: GRANT ANY PREFIX
// --------------------------------------------------

app.post("/api/admin/prefixes/grant", requireAdmin, async (req, res) => {
  const uid = String(req.body?.uid || "").trim();
  const prefixId = String(req.body?.prefixId || "");

  if (!uid || uid.length > 128) {
    return res.status(400).json({
      error: "Некорректный UID."
    });
  }

  if (!PREFIXES[prefixId]) {
    return res.status(400).json({
      error: "Неизвестный префикс."
    });
  }

  try {
    const userRef = db.collection("users").doc(uid);

    await db.runTransaction(async transaction => {
      const userSnap = await transaction.get(userRef);

      if (!userSnap.exists) {
        throw new Error("Пользователь не найден.");
      }

      const user = userSnap.data();
      const owned = Array.isArray(user.prefixes)
        ? user.prefixes
        : [];

      if (owned.includes(prefixId)) return;

      const updates = {
        prefixes: FieldValue.arrayUnion(prefixId)
      };

      if (!user.activePrefix) {
        updates.activePrefix = prefixId;
      }

      transaction.update(userRef, updates);
    });

    return res.json({
      success: true,
      uid,
      prefixId,
      name: PREFIXES[prefixId].name
    });

  } catch (error) {
    console.error("prefix grant failed:", error);

    return res.status(400).json({
      error: error.message || "Не удалось выдать префикс."
    });
  }
});


// --------------------------------------------------
// USER: SHIFT PROGRESS
// --------------------------------------------------

app.post("/api/shifts/progress", requireUser, async (req, res) => {
  const shiftId = String(req.body?.shiftId || "");
  const segmentNumber = req.body?.segmentNumber;

  if (!/^[A-Za-z0-9]{10,40}$/.test(shiftId)) {
    return res.status(400).json({
      error: "Некорректный номер смены."
    });
  }

  if (
    !Number.isSafeInteger(segmentNumber) ||
    segmentNumber < 1
  ) {
    return res.status(400).json({
      error: "Некорректный номер перегона."
    });
  }

  try {
    const shiftRef = db.collection("shifts").doc(shiftId);

    const result = await db.runTransaction(async transaction => {
      const shiftSnap = await transaction.get(shiftRef);

      if (!shiftSnap.exists) {
        throw new Error("Смена не найдена.");
      }

      const shift = shiftSnap.data();

      if (shift.uid !== req.userUid) {
        throw new Error("Эта смена принадлежит другому пользователю.");
      }

      if (shift.status !== "active") {
        throw new Error("Смена уже не активна.");
      }

      const segments = shift.segments;
      const currentSegment = shift.currentSegment;
      const completedSegments = shift.completedSegments;

      if (
        !Number.isSafeInteger(segments) ||
        !Number.isSafeInteger(currentSegment) ||
        !Number.isSafeInteger(completedSegments) ||
        segments < 1 ||
        currentSegment < 1 ||
        currentSegment > segments ||
        completedSegments < 0 ||
        completedSegments > segments
      ) {
        throw new Error("Некорректный прогресс смены.");
      }

      // Все перегоны уже завершены.
      if (shift.allSegmentsCompleted === true) {
        return {
          currentSegment: segments,
          completedSegments: segments,
          allSegmentsCompleted: true,
          alreadyCompleted: true
        };
      }

      // Повторный запрос за уже завершённый перегон.
      if (segmentNumber <= completedSegments) {
        return {
          currentSegment,
          completedSegments,
          allSegmentsCompleted: false,
          alreadyCompleted: true
        };
      }

      // Нельзя перескакивать через перегоны.
      if (segmentNumber !== currentSegment) {
        throw new Error(
          "Номер перегона не совпадает с прогрессом смены."
        );
      }

      const segmentStartedAt =
        shift.segmentStartedAt?.toMillis();

      if (!segmentStartedAt) {
        throw new Error("Не удалось определить начало перегона.");
      }

      const elapsed = Date.now() - segmentStartedAt;

      const MIN_SEGMENT_DURATION_MS = 210000;

      if (elapsed < MIN_SEGMENT_DURATION_MS) {
        throw new Error("Перегон ещё не завершён.");
      }

      const now = Timestamp.now();

      // Завершён последний перегон.
      if (currentSegment >= segments) {
        transaction.update(shiftRef, {
          completedSegments: segments,
          allSegmentsCompleted: true,
          lastProgressAt: now
        });

        return {
          currentSegment: segments,
          completedSegments: segments,
          allSegmentsCompleted: true,
          alreadyCompleted: false
        };
      }

      // Начинаем следующий перегон.
      const nextSegment = currentSegment + 1;

      transaction.update(shiftRef, {
        completedSegments: currentSegment,
        currentSegment: nextSegment,
        segmentStartedAt: now,
        lastProgressAt: now
      });

      return {
        currentSegment: nextSegment,
        completedSegments: currentSegment,
        allSegmentsCompleted: false,
        alreadyCompleted: false
      };
    });

    return res.json({
      success: true,
      ...result
    });

  } catch (error) {
    console.error("shift progress failed:", error);

    return res.status(400).json({
      error: error.message || "Не удалось обновить прогресс смены."
    });
  }
});


// --------------------------------------------------
// USER: COMPLETE SHIFT
// --------------------------------------------------

app.post("/api/shifts/complete", requireUser, async (req, res) => {
  const shiftId = String(req.body?.shiftId || "");

  if (!/^[A-Za-z0-9]{10,40}$/.test(shiftId)) {
    return res.status(400).json({
      error: "Некорректный номер смены."
    });
  }

  try {
    const shiftRef = db.collection("shifts").doc(shiftId);
    const userRef = db.collection("users").doc(req.userUid);

    const result = await db.runTransaction(async transaction => {
      const shiftSnap = await transaction.get(shiftRef);
      const userSnap = await transaction.get(userRef);

      if (!shiftSnap.exists || !userSnap.exists) {
        throw new Error("Смена или профиль не найдены.");
      }

      const shift = shiftSnap.data();
      const user = userSnap.data() || {};

      if (shift.uid !== req.userUid) {
        throw new Error("Эта смена принадлежит другому пользователю.");
      }

      // Защита от повторного начисления.
      if (shift.status === "completed") {
        return {
          xp: shift.earnedXp,
          money: shift.earnedMoney,
          earnedSegments: shift.earnedSegments,
          fullyCompleted: shift.fullyCompleted === true,
          completedShifts: shift.completedShiftsAfter ?? null,
          alreadyCompleted: true
        };
      }

      if (shift.status !== "active") {
        throw new Error("Смена уже недействительна.");
      }

      const startedAt = shift.startedAt?.toMillis();

      if (!startedAt) {
        throw new Error("Не удалось определить время начала смены.");
      }

      const segments = shift.segments;

      if (!Number.isSafeInteger(segments) || segments < 1) {
        throw new Error("Некорректное количество перегонов.");
      }

      let earnedSegments;

      if (shift.allSegmentsCompleted === true) {
        earnedSegments = segments;
      } else {
        earnedSegments = Number.isSafeInteger(shift.currentSegment)
          ? shift.currentSegment
          : 0;
      }

      earnedSegments = Math.max(
        0,
        Math.min(earnedSegments, segments)
      );

      // Полная смена — только если завершены абсолютно все перегоны.
      const fullyCompleted =
        shift.allSegmentsCompleted === true &&
        earnedSegments === segments;

      const multiplier = Number(shift.multiplier);

      if (!Number.isFinite(multiplier) || multiplier <= 0) {
        throw new Error("Некорректный множитель награды.");
      }

      let baseXp = 0;
      let baseMoney = 0;

      for (let i = 0; i < earnedSegments; i++) {
        baseXp += 50 + Math.floor(Math.random() * 76);
        baseMoney += 1000 + Math.floor(Math.random() * 1501);
      }

      const bonuses = getPrefixBonuses(user);

      const earnedXp = Math.round(
        baseXp * multiplier * (1 + bonuses.xp / 100)
      );

      const earnedMoney = Math.round(
        baseMoney * multiplier * (1 + bonuses.money / 100)
      );

      const oldCompletedShifts =
        Number.isSafeInteger(user.completedShifts) &&
        user.completedShifts >= 0
          ? user.completedShifts
          : 0;

      const completedShiftsAfter = fullyCompleted
        ? oldCompletedShifts + 1
        : oldCompletedShifts;

      const userUpdates = {
        xp: FieldValue.increment(earnedXp),
        balance: FieldValue.increment(earnedMoney)
      };

      if (fullyCompleted) {
        userUpdates.completedShifts = FieldValue.increment(1);
      }

      transaction.update(userRef, userUpdates);

      transaction.update(shiftRef, {
        status: "completed",
        earnedXp,
        earnedMoney,
        earnedSegments,
        fullyCompleted,
        completedShiftsAfter,
        completedAt: FieldValue.serverTimestamp()
      });

      return {
        xp: earnedXp,
        money: earnedMoney,
        earnedSegments,
        fullyCompleted,
        completedShifts: completedShiftsAfter,
        alreadyCompleted: false
      };
    });

    return res.json({
      success: true,
      ...result
    });

  } catch (error) {
    console.error("shift complete failed:", error);

    return res.status(400).json({
      error: error.message || "Не удалось завершить смену."
    });
  }
});

// --------------------------------------------------
// USER: TICKET REWARDS AND FINE BONUS
// --------------------------------------------------

app.post("/api/rewards/tickets", requireUser, async (req, res) => {
  const accepted = req.body?.accepted;
  const rejected = req.body?.rejected;
  const fineAmount = req.body?.fineAmount;

  const claimId = String(req.body?.claimId || "");

  if (
    !Number.isSafeInteger(accepted) ||
    accepted < 0 ||

    !Number.isSafeInteger(rejected) ||
    rejected < 0 ||

    accepted + rejected > 50 ||

    !Number.isSafeInteger(fineAmount) ||
    fineAmount < 0 ||
    fineAmount > 100000 ||

    !/^[A-Za-z0-9-]{20,50}$/.test(claimId)
  ) {
    return res.status(400).json({
      error: "Некорректные данные награды."
    });
  }

  try {
    const userRef = db.collection("users").doc(req.userUid);

    const claimRef = db.collection("rewardClaims")
      .doc(req.userUid + "_" + claimId);

    const result = await db.runTransaction(async transaction => {
      const claimSnap = await transaction.get(claimRef);

      const userSnap = await transaction.get(userRef);

      if (!userSnap.exists) {
        throw new Error("Профиль пользователя не найден.");
      }

      if (claimSnap.exists) {
        return {
          money: claimSnap.data().money,
          alreadyClaimed: true
        };
      }

      const checks = accepted + rejected;

      const checkReward = checks * 50;

      // Полная сумма штрафа делится на два.
      const fineBonus = Math.floor(fineAmount / 2);

      const bonuses = getPrefixBonuses(userSnap.data() || {});

      const totalMoney = Math.round(
        (checkReward + fineBonus) * (1 + bonuses.money / 100)
      );

      transaction.update(userRef, {
        balance: FieldValue.increment(totalMoney)
      });

      transaction.set(claimRef, {
        uid: req.userUid,
        accepted,
        rejected,
        fineAmount,
        money: totalMoney,
        createdAt: FieldValue.serverTimestamp()
      });

      return {
        money: totalMoney,
        alreadyClaimed: false
      };
    });

    return res.json({
      success: true,
      ...result
    });

  } catch (error) {
    console.error("ticket reward failed:", error);

    return res.status(400).json({
      error: error.message || "Не удалось начислить награду."
    });
  }
});

// --------------------------------------------------
// START SERVER
// --------------------------------------------------

app.listen(PORT, "0.0.0.0", () => {
  console.log(`CPPK admin API listening on port ${PORT}`);
});
