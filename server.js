
const express = require("express");
const Database = require("better-sqlite3");
const path = require("path");
const crypto = require("crypto");
const fs = require("fs");

const app = express();

// Render port
const PORT = process.env.PORT || 3000;

// Access codes (configure these in Render)
const VISITOR_CODE = process.env.VISITOR_CODE || "VISITOR123";
const ADMIN_CODE = process.env.ADMIN_CODE || "ADMIN123";

// Database location
const DB_PATH = process.env.DB_PATH ||
    path.join(__dirname, "data", "pingme.db");

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);

db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
`);

app.use(express.json({ limit: "10kb" }));
app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "index.html"));
});

const sessions = new Map();

function authenticate(req, res, next) {
    const token = req.headers.authorization;

    if (!token || !sessions.has(token)) {
        return res.status(401).json({ error: "Please log in." });
    }

    req.role = sessions.get(token);
    next();
}

// Login
app.post("/api/login", (req, res) => {
    const { code } = req.body;

    if (typeof code !== "string") {
        return res.status(400).json({ error: "Enter an access code." });
    }

    let role;

    if (code === VISITOR_CODE) role = "visitor";
    else if (code === ADMIN_CODE) role = "admin";
    else return res.status(401).json({ error: "Incorrect access code." });

    const token = crypto.randomBytes(32).toString("hex");
    sessions.set(token, role);

    res.json({ token, role });
});

// Send message
app.post("/api/messages", authenticate, (req, res) => {
    const { name, message } = req.body;

    if (req.role !== "visitor") {
        return res.status(403).json({ error: "Visitors only." });
    }

    if (
        typeof name !== "string" ||
        typeof message !== "string" ||
        !name.trim() ||
        !message.trim() ||
        name.length > 40 ||
        message.length > 1000
    ) {
        return res.status(400).json({
            error: "Check your message details."
        });
    }

    const result = db.prepare(
        "INSERT INTO messages (name, message) VALUES (?, ?)"
    ).run(name.trim(), message.trim());

    res.json({ success: true, id: result.lastInsertRowid });
});

// Admin message list
app.get("/api/messages", authenticate, (req, res) => {
    if (req.role !== "admin") {
        return res.status(403).json({ error: "Admin access required." });
    }

    const messages = db.prepare(
        "SELECT * FROM messages ORDER BY id DESC"
    ).all();

    res.json(messages);
});

// Delete message
app.delete("/api/messages/:id", authenticate, (req, res) => {
    if (req.role !== "admin") {
        return res.status(403).json({ error: "Admin access required." });
    }

    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: "Invalid message ID." });
    }

    const result = db.prepare(
        "DELETE FROM messages WHERE id = ?"
    ).run(id);

    res.json({ success: result.changes > 0 });
});

// Logout
app.post("/api/logout", authenticate, (req, res) => {
    sessions.delete(req.headers.authorization);
    res.json({ success: true });
});

// Start server
app.listen(PORT, "0.0.0.0", () => {
    console.log(`PingMe running on port ${PORT}`);
});
