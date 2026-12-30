
const express = require("express");
const Database = require("better-sqlite3");
const dotenv = require("dotenv");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const webpush = require("web-push");

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

const ADMIN_CODE = process.env.ADMIN_CODE;
const VISITOR_CODE = process.env.VISITOR_CODE;

if (
  !ADMIN_CODE ||
  !VISITOR_CODE ||
  !process.env.SESSION_SECRET ||
  !process.env.VAPID_PUBLIC_KEY ||
  !process.env.VAPID_PRIVATE_KEY
) {
  throw new Error("Missing required environment variables.");
}

// PUSH NOTIFICATION CONFIGURATION
webpush.setVapidDetails(
  process.env.VAPID_SUBJECT || "mailto:admin@example.com",
  process.env.VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY
);

console.log(
  "VAPID public key loaded:",
  process.env.VAPID_PUBLIC_KEY.length
);

// DATABASE DIRECTORY
const dataDir = path.join(__dirname, "data");

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
  console.log("Database directory created.");
}

// DATABASE CONNECTION
const db = new Database(
  path.join(dataDir, "pingme.db")
);

db.pragma("journal_mode = WAL");

// MIDDLEWARE
app.use(helmet());
app.use(express.json({ limit: "10kb" }));
app.use(express.urlencoded({ extended: false }));

app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100
}));

// DATABASE TABLES
db.exec(`
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    endpoint TEXT NOT NULL UNIQUE,
    subscription TEXT NOT NULL
  );
`);

// SESSIONS
const sessions = new Map();

function createSession(role) {
  const token = crypto.randomBytes(32).toString("hex");

  sessions.set(token, {
    role,
    expires: Date.now() + 24 * 60 * 60 * 1000
  });

  return token;
}

function authenticate(req, res, next) {
  const token = req.headers.authorization?.replace("Bearer ", "");
  const session = sessions.get(token);

  if (!session || session.expires < Date.now()) {
    if (token) sessions.delete(token);

    return res.status(401).json({
      error: "Please log in again."
    });
  }

  req.role = session.role;
  next();
}

// LOGIN
app.post("/api/login", (req, res) => {
  const { code } = req.body;

  if (typeof code !== "string") {
    return res.status(400).json({
      error: "Enter an access code."
    });
  }

  const role =
    code === ADMIN_CODE ? "admin" :
    code === VISITOR_CODE ? "visitor" :
    null;

  if (!role) {
    return res.status(401).json({
      error: "Incorrect access code."
    });
  }

  const token = createSession(role);

  res.json({
    success: true,
    role,
    token
  });
});

// SAVE ADMIN PUSH SUBSCRIPTION
app.post("/api/push/subscribe", authenticate, (req, res) => {
  if (req.role !== "admin") {
    return res.status(403).json({
      error: "Admin only."
    });
  }

  const subscription = req.body.subscription;

  if (
    !subscription ||
    typeof subscription.endpoint !== "string" ||
    !subscription.keys ||
    typeof subscription.keys.p256dh !== "string" ||
    typeof subscription.keys.auth !== "string"
  ) {
    return res.status(400).json({
      error: "Invalid push subscription."
    });
  }

  db.prepare(`
    INSERT INTO push_subscriptions (endpoint, subscription)
    VALUES (?, ?)
    ON CONFLICT(endpoint)
    DO UPDATE SET subscription = excluded.subscription
  `).run(
    subscription.endpoint,
    JSON.stringify(subscription)
  );

  res.json({ success: true });
});

// SEND PUSH NOTIFICATIONS
async function sendPushNotification(message) {
  const subscriptions = db.prepare(
    "SELECT id, subscription FROM push_subscriptions"
  ).all();

  const payload = JSON.stringify({
    title: "New PingMe message",
    body: `${message.name}: ${message.message.slice(0, 120)}`,
    url: "/"
  });

  for (const item of subscriptions) {
    try {
      await webpush.sendNotification(
        JSON.parse(item.subscription),
        payload
      );
    } catch (error) {
      console.error("PUSH ERROR:", {
        statusCode: error.statusCode,
        message: error.message,
        body: error.body
      });

      if (
        error.statusCode === 404 ||
        error.statusCode === 410
      ) {
        db.prepare(
          "DELETE FROM push_subscriptions WHERE id = ?"
        ).run(item.id);
      }
    }
  }
}

// SEND MESSAGE
app.post("/api/messages", authenticate, async (req, res) => {
  const { name, message } = req.body;

  if (req.role !== "visitor") {
    return res.status(403).json({
      error: "Visitors only."
    });
  }

  if (
    typeof name !== "string" ||
    typeof message !== "string" ||
    !name.trim() ||
    !message.trim() ||
    name.length > 60 ||
    message.length > 2000
  ) {
    return res.status(400).json({
      error: "Check your name and message."
    });
  }

  const cleanMessage = {
    name: name.trim(),
    message: message.trim()
  };

  const result = db.prepare(`
    INSERT INTO messages (name, message)
    VALUES (?, ?)
  `).run(
    cleanMessage.name,
    cleanMessage.message
  );

  res.json({
    success: true,
    id: result.lastInsertRowid
  });

  sendPushNotification(cleanMessage).catch(console.error);
});

// ADMIN INBOX
app.get("/api/messages", authenticate, (req, res) => {
  if (req.role !== "admin") {
    return res.status(403).json({
      error: "Admin only."
    });
  }

  const messages = db.prepare(`
    SELECT id, name, message, created_at
    FROM messages
    ORDER BY id DESC
  `).all();

  res.json(messages);
});

// DELETE MESSAGE
app.delete("/api/messages/:id", authenticate, (req, res) => {
  if (req.role !== "admin") {
    return res.status(403).json({
      error: "Admin only."
    });
  }

  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({
      error: "Invalid message ID."
    });
  }

  const result = db.prepare(
    "DELETE FROM messages WHERE id = ?"
  ).run(id);

  res.json({
    success: result.changes > 0
  });
});

// LOGOUT
app.post("/api/logout", authenticate, (req, res) => {
  const token = req.headers.authorization.replace("Bearer ", "");

  sessions.delete(token);

  res.json({ success: true });
});

// STATIC WEBSITE
app.use(express.static(path.join(__dirname, "public")));

app.get("/", (req, res) => {
  res.sendFile(
    path.join(__dirname, "public", "index.html")
  );
});

// NOT FOUND
app.use((req, res) => {
  res.status(404).json({
    error: "Not found."
  });
});

// START SERVER
app.listen(PORT, "0.0.0.0", () => {
  console.log(`PINGME running on port ${PORT}`);
});
