# TaskDay — Daily To-Do Web App

A clean, modern to-do website where each user has their own account and can plan tasks per day. Powered by a **Node.js + Express + SQLite** backend with a vanilla HTML/CSS/JavaScript frontend.

The SQLite layer uses Node's built-in [`node:sqlite`](https://nodejs.org/api/sqlite.html) module — **no native compile, no `node-gyp`, no version-mismatch headaches**. Just install Node and go.

## Features

- **Register / Login** — proper accounts stored in SQLite, passwords hashed with bcrypt
- **Per-day task lists** — pick any date and add tasks for that specific day
- **Tick to complete** — check off tasks as you finish them
- **Edit & delete** — double-click any task to rename it, hover to reveal delete
- **Day navigation** — date picker, arrow buttons, or "Today" shortcut
- **Progress ring** — see how much of your day you've completed at a glance
- **Real persistence** — tasks live in a SQLite database file (`taskday.db`), not your browser
- **Session cookies** — secure, HTTP-only cookies; sessions last 30 days
- **Responsive** — works on desktop and mobile

## Quick start

You'll need [Node.js](https://nodejs.org/) **22.5 or later** installed.

```bash
# 1. Install dependencies
npm install

# 2. Start the server
npm start
```

Then open <http://localhost:3000> in your browser.

For development with auto-reload on file changes:

```bash
npm run dev
```

> The `start` and `dev` scripts pass `--experimental-sqlite` to enable Node's
> built-in SQLite module on Node 22.5–23.x. On Node 24+ the module is stable
> and the flag is a no-op (you may see an "ExperimentalWarning" on 22.x — it's
> harmless).

## Project structure

```
.
├── server.js        # Express server: API + static file hosting + SQLite
├── app.js           # Frontend SPA logic, calls the API via fetch()
├── index.html       # SPA shell + view templates (login / register / app)
├── styles.css       # Dark-themed responsive styling
├── package.json     # Node dependencies
├── taskday.db       # SQLite database (created automatically on first run)
└── README.md
```

## API reference

All endpoints return JSON. Auth uses an HTTP-only cookie set on `register` / `login`.

| Method | Path                  | Auth | Body / Query                   | Response |
|--------|-----------------------|------|--------------------------------|----------|
| POST   | `/api/register`       | —    | `{ username, password }`       | `{ username }` |
| POST   | `/api/login`          | —    | `{ username, password }`       | `{ username }` |
| POST   | `/api/logout`         | —    | —                              | `204` |
| GET    | `/api/me`             | —    | —                              | `{ username }` or `401` |
| GET    | `/api/tasks?date=YYYY-MM-DD` | yes | —                       | `Task[]` |
| POST   | `/api/tasks`          | yes  | `{ date, title }`              | `Task` |
| PATCH  | `/api/tasks/:id`      | yes  | `{ title? , done? }`           | `Task` |
| DELETE | `/api/tasks/:id`      | yes  | —                              | `204` |

A `Task` looks like:

```json
{
    "id": 1,
    "date": "2026-04-29",
    "title": "Buy groceries",
    "done": false,
    "createdAt": "2026-04-29T01:23:45.678Z"
}
```

## Database schema

SQLite, three tables:

```sql
users     (id, username UNIQUE, password_hash, created_at)
sessions  (token PK, user_id FK, created_at, expires_at)
tasks     (id, user_id FK, date, title, done, created_at)
```

The DB file lives at `./taskday.db` by default. Override with `DB_PATH=...` and the port with `PORT=...`.

## Configuration

Set these environment variables before starting the server:

| Variable  | Default              | What it does           |
|-----------|----------------------|------------------------|
| `PORT`    | `3000`               | HTTP port              |
| `DB_PATH` | `./taskday.db`       | SQLite database file   |

## Security notes

- Passwords are hashed with **bcrypt** (cost 12). Plain-text passwords are never stored.
- Sessions are random 32-byte tokens stored in the DB and delivered via an `httpOnly`, `sameSite=lax` cookie. They expire after 30 days.
- For production behind HTTPS, flip the `secure: true` flag in `setSessionCookie` (in `server.js`).
- This is still a learning project. For real-world use you'd also want CSRF protection on state-changing endpoints (or use header-based auth), rate-limiting on `/api/login` and `/api/register`, and proper logging.

## Reset the database

Just delete `taskday.db` (and any `taskday.db-wal` / `taskday.db-shm` siblings) and restart the server. Tables are recreated on startup.
