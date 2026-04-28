/*
 * TaskDay backend
 * Express + SQLite (better-sqlite3) with cookie-based session auth.
 */

const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');

// node:sqlite is built into Node.js (stable since v24, available since v22.5
// behind --experimental-sqlite). Using it removes the native compile dance.
let DatabaseSync;
try {
    ({ DatabaseSync } = require('node:sqlite'));
} catch (err) {
    console.error(
        'This app requires Node.js 22.5+ (with --experimental-sqlite) or 24+ (stable).\n' +
        'Your Node version: ' + process.version + '\n' +
        'Install the latest LTS from https://nodejs.org and try again.'
    );
    process.exit(1);
}

const PORT = Number(process.env.PORT) || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'taskday.db');
const SESSION_COOKIE = 'taskday_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// ---------- Database ----------
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
    CREATE TABLE IF NOT EXISTS users (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        username      TEXT    UNIQUE NOT NULL COLLATE NOCASE,
        password_hash TEXT    NOT NULL,
        created_at    TEXT    NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
        token       TEXT PRIMARY KEY,
        user_id     INTEGER NOT NULL,
        created_at  TEXT NOT NULL,
        expires_at  TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tasks (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id     INTEGER NOT NULL,
        date        TEXT    NOT NULL,
        title       TEXT    NOT NULL,
        done        INTEGER NOT NULL DEFAULT 0,
        created_at  TEXT    NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_user_date ON tasks(user_id, date);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
`);

// Prepared statements
const stmts = {
    insertUser: db.prepare(
        'INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)'
    ),
    findUserByUsername: db.prepare(
        'SELECT id, username, password_hash FROM users WHERE username = ? COLLATE NOCASE'
    ),
    findUserById: db.prepare('SELECT id, username FROM users WHERE id = ?'),

    insertSession: db.prepare(
        'INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
    ),
    findSession: db.prepare(
        `SELECT s.token, s.user_id, s.expires_at, u.username
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token = ?`
    ),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token = ?'),
    purgeExpiredSessions: db.prepare("DELETE FROM sessions WHERE expires_at < datetime('now')"),

    listTasks: db.prepare(
        'SELECT id, date, title, done, created_at FROM tasks WHERE user_id = ? AND date = ? ORDER BY id ASC'
    ),
    insertTask: db.prepare(
        'INSERT INTO tasks (user_id, date, title, done, created_at) VALUES (?, ?, ?, 0, ?)'
    ),
    findTask: db.prepare(
        'SELECT id, date, title, done, created_at FROM tasks WHERE id = ? AND user_id = ?'
    ),
    updateTaskTitle: db.prepare('UPDATE tasks SET title = ? WHERE id = ? AND user_id = ?'),
    updateTaskDone: db.prepare('UPDATE tasks SET done = ? WHERE id = ? AND user_id = ?'),
    deleteTask: db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?'),
};

stmts.purgeExpiredSessions.run();

// ---------- Helpers ----------
function rowToTask(row) {
    return {
        id: row.id,
        date: row.date,
        title: row.title,
        done: !!row.done,
        createdAt: row.created_at,
    };
}

function isValidUsername(name) {
    return typeof name === 'string' && /^[a-zA-Z0-9_-]{3,32}$/.test(name);
}
function isValidPassword(pw) {
    return typeof pw === 'string' && pw.length >= 6 && pw.length <= 200;
}
function isValidIsoDate(s) {
    return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function createSession(userId) {
    const token = crypto.randomBytes(32).toString('hex');
    const now = new Date();
    const expires = new Date(now.getTime() + SESSION_TTL_MS);
    stmts.insertSession.run(token, userId, now.toISOString(), expires.toISOString());
    return { token, expires };
}

// ---------- App ----------
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));
app.use(cookieParser());

// Auth middleware
function authRequired(req, res, next) {
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) return res.status(401).json({ error: 'Not authenticated' });
    const session = stmts.findSession.get(token);
    if (!session) return res.status(401).json({ error: 'Invalid session' });
    if (new Date(session.expires_at) < new Date()) {
        stmts.deleteSession.run(token);
        return res.status(401).json({ error: 'Session expired' });
    }
    req.user = { id: session.user_id, username: session.username };
    req.sessionToken = token;
    next();
}

function setSessionCookie(res, token, expires) {
    res.cookie(SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: false, // set true behind HTTPS
        expires,
        path: '/',
    });
}

// ---------- Auth routes ----------
app.post('/api/register', async (req, res) => {
    const { username, password } = req.body || {};
    if (!isValidUsername(username)) {
        return res.status(400).json({ error: 'Username must be 3-32 chars: letters, numbers, _ or -' });
    }
    if (!isValidPassword(password)) {
        return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    const normalized = username.toLowerCase();
    const existing = stmts.findUserByUsername.get(normalized);
    if (existing) return res.status(409).json({ error: 'Username is already taken' });

    try {
        const hash = await bcrypt.hash(password, 12);
        const result = stmts.insertUser.run(normalized, hash, new Date().toISOString());
        const userId = Number(result.lastInsertRowid);
        const { token, expires } = createSession(userId);
        setSessionCookie(res, token, expires);
        return res.status(201).json({ username: normalized });
    } catch (err) {
        console.error('register error:', err);
        return res.status(500).json({ error: 'Could not create account' });
    }
});

app.post('/api/login', async (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ error: 'Missing username or password' });
    }
    const user = stmts.findUserByUsername.get(username.trim().toLowerCase());
    if (!user) return res.status(401).json({ error: 'Invalid username or password' });

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: 'Invalid username or password' });

    const { token, expires } = createSession(user.id);
    setSessionCookie(res, token, expires);
    return res.json({ username: user.username });
});

app.post('/api/logout', (req, res) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (token) stmts.deleteSession.run(token);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.status(204).end();
});

app.get('/api/me', (req, res) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) return res.status(401).json({ error: 'Not authenticated' });
    const session = stmts.findSession.get(token);
    if (!session || new Date(session.expires_at) < new Date()) {
        return res.status(401).json({ error: 'Not authenticated' });
    }
    res.json({ username: session.username });
});

// ---------- Task routes ----------
app.get('/api/tasks', authRequired, (req, res) => {
    const date = req.query.date;
    if (!isValidIsoDate(date)) return res.status(400).json({ error: 'Invalid or missing ?date=YYYY-MM-DD' });
    const rows = stmts.listTasks.all(req.user.id, date);
    res.json(rows.map(rowToTask));
});

app.post('/api/tasks', authRequired, (req, res) => {
    const { date, title } = req.body || {};
    if (!isValidIsoDate(date)) return res.status(400).json({ error: 'Invalid date' });
    const trimmed = typeof title === 'string' ? title.trim() : '';
    if (!trimmed) return res.status(400).json({ error: 'Title is required' });
    if (trimmed.length > 200) return res.status(400).json({ error: 'Title too long' });

    const now = new Date().toISOString();
    const result = stmts.insertTask.run(req.user.id, date, trimmed, now);
    const row = stmts.findTask.get(Number(result.lastInsertRowid), req.user.id);
    res.status(201).json(rowToTask(row));
});

app.patch('/api/tasks/:id', authRequired, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });

    const existing = stmts.findTask.get(id, req.user.id);
    if (!existing) return res.status(404).json({ error: 'Task not found' });

    const { title, done } = req.body || {};

    if (typeof title === 'string') {
        const trimmed = title.trim();
        if (!trimmed) return res.status(400).json({ error: 'Title cannot be empty' });
        if (trimmed.length > 200) return res.status(400).json({ error: 'Title too long' });
        stmts.updateTaskTitle.run(trimmed, id, req.user.id);
    }
    if (typeof done === 'boolean') {
        stmts.updateTaskDone.run(done ? 1 : 0, id, req.user.id);
    }

    const updated = stmts.findTask.get(id, req.user.id);
    res.json(rowToTask(updated));
});

app.delete('/api/tasks/:id', authRequired, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });
    const result = stmts.deleteTask.run(id, req.user.id);
    if (Number(result.changes) === 0) return res.status(404).json({ error: 'Task not found' });
    res.status(204).end();
});

// ---------- Static files ----------
app.use(express.static(__dirname, { index: 'index.html' }));

// ---------- Error fallback ----------
app.use((err, req, res, _next) => {
    const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
    if (status >= 500) console.error(err);
    const message = err?.expose && err.message ? err.message : (status >= 500 ? 'Server error' : 'Bad request');
    res.status(status).json({ error: message });
});

app.listen(PORT, () => {
    console.log(`TaskDay running on http://localhost:${PORT}`);
    console.log(`Database: ${DB_PATH}`);
});
