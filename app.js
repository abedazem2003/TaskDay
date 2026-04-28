/* TaskDay frontend — talks to the Node + SQLite backend over JSON.
 * Auth state is held server-side via an HTTP-only session cookie.
 */

(() => {
    'use strict';

    // ---------- API client ----------
    const api = {
        async request(method, url, body) {
            const opts = {
                method,
                credentials: 'same-origin',
                headers: {},
            };
            if (body !== undefined) {
                opts.headers['Content-Type'] = 'application/json';
                opts.body = JSON.stringify(body);
            }
            const res = await fetch(url, opts);
            if (res.status === 204) return null;

            let data = null;
            const ct = res.headers.get('content-type') || '';
            if (ct.includes('application/json')) {
                data = await res.json().catch(() => null);
            }

            if (!res.ok) {
                const msg = (data && data.error) || `Request failed (${res.status})`;
                const err = new Error(msg);
                err.status = res.status;
                throw err;
            }
            return data;
        },
        me()                          { return this.request('GET',    '/api/me'); },
        register(username, password)  { return this.request('POST',   '/api/register', { username, password }); },
        login(username, password)     { return this.request('POST',   '/api/login',    { username, password }); },
        logout()                      { return this.request('POST',   '/api/logout'); },
        listTasks(date)               { return this.request('GET',    `/api/tasks?date=${encodeURIComponent(date)}`); },
        createTask(date, title)       { return this.request('POST',   '/api/tasks', { date, title }); },
        updateTask(id, patch)         { return this.request('PATCH',  `/api/tasks/${id}`, patch); },
        deleteTask(id)                { return this.request('DELETE', `/api/tasks/${id}`); },
    };

    // ---------- Date helpers ----------
    function isoDate(date) {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }
    function todayIso() { return isoDate(new Date()); }
    function parseIso(iso) {
        const [y, m, d] = iso.split('-').map(Number);
        return new Date(y, m - 1, d);
    }
    function formatWeekday(date) {
        return date.toLocaleDateString(undefined, { weekday: 'long' });
    }
    function formatFullDate(date) {
        const today = new Date();
        const isToday = isoDate(date) === isoDate(today);
        const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
        const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);

        if (isToday) return `Today, ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
        if (isoDate(date) === isoDate(tomorrow)) return `Tomorrow, ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
        if (isoDate(date) === isoDate(yesterday)) return `Yesterday, ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
        return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    }

    // ---------- Router ----------
    const root = document.getElementById('app');
    const appState = { username: null, currentDate: todayIso(), tasks: [] };

    function render(viewId) {
        const tpl = document.getElementById(viewId);
        root.replaceChildren(tpl.content.cloneNode(true));
    }

    function navigate(view) {
        if (view === 'login') { render('tpl-login'); bindLogin(); }
        else if (view === 'register') { render('tpl-register'); bindRegister(); }
        else if (view === 'app') { render('tpl-app'); bindApp(); }
    }

    document.addEventListener('click', (e) => {
        const link = e.target.closest('[data-nav]');
        if (link) {
            e.preventDefault();
            navigate(link.dataset.nav);
        }
    });

    // ---------- Auth views ----------
    function setSubmitting(form, submitting) {
        const btn = form.querySelector('button[type="submit"]');
        if (!btn) return;
        btn.disabled = submitting;
        btn.style.opacity = submitting ? '0.7' : '';
    }

    function bindLogin() {
        const form = document.getElementById('login-form');
        const errorEl = form.querySelector('[data-error]');

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            errorEl.textContent = '';
            const username = form.username.value.trim();
            const password = form.password.value;

            if (!username || !password) {
                errorEl.textContent = 'Please enter your username and password.';
                return;
            }

            setSubmitting(form, true);
            try {
                const data = await api.login(username, password);
                appState.username = data.username;
                appState.currentDate = todayIso();
                navigate('app');
            } catch (err) {
                errorEl.textContent = err.message;
            } finally {
                setSubmitting(form, false);
            }
        });
    }

    function bindRegister() {
        const form = document.getElementById('register-form');
        const errorEl = form.querySelector('[data-error]');

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            errorEl.textContent = '';
            const username = form.username.value.trim();
            const password = form.password.value;
            const confirm = form.confirm.value;

            if (username.length < 3) {
                errorEl.textContent = 'Username must be at least 3 characters.';
                return;
            }
            if (!/^[a-zA-Z0-9_-]+$/.test(username)) {
                errorEl.textContent = 'Username can only contain letters, numbers, _ and -.';
                return;
            }
            if (password.length < 6) {
                errorEl.textContent = 'Password must be at least 6 characters.';
                return;
            }
            if (password !== confirm) {
                errorEl.textContent = 'Passwords do not match.';
                return;
            }

            setSubmitting(form, true);
            try {
                const data = await api.register(username, password);
                appState.username = data.username;
                appState.currentDate = todayIso();
                navigate('app');
            } catch (err) {
                errorEl.textContent = err.message;
            } finally {
                setSubmitting(form, false);
            }
        });
    }

    // ---------- Main app ----------
    function bindApp() {
        document.querySelector('[data-username]').textContent = appState.username;

        document.getElementById('logout-btn').addEventListener('click', async () => {
            try { await api.logout(); } catch (_) { /* ignore */ }
            appState.username = null;
            appState.tasks = [];
            navigate('login');
        });

        const dateInput = document.getElementById('task-date');
        dateInput.value = appState.currentDate;
        dateInput.addEventListener('change', () => {
            if (dateInput.value) {
                appState.currentDate = dateInput.value;
                refreshDay();
            }
        });

        document.getElementById('today-btn').addEventListener('click', () => {
            appState.currentDate = todayIso();
            dateInput.value = appState.currentDate;
            refreshDay();
        });

        document.querySelectorAll('[data-day-shift]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const shift = Number(btn.dataset.dayShift);
                const d = parseIso(appState.currentDate);
                d.setDate(d.getDate() + shift);
                appState.currentDate = isoDate(d);
                dateInput.value = appState.currentDate;
                refreshDay();
            });
        });

        const addForm = document.getElementById('add-task-form');
        addForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const input = addForm.title;
            const title = input.value.trim();
            if (!title) return;

            const submitBtn = addForm.querySelector('button[type="submit"]');
            submitBtn.disabled = true;
            try {
                const created = await api.createTask(appState.currentDate, title);
                appState.tasks.push(created);
                input.value = '';
                renderTasks();
                input.focus();
            } catch (err) {
                if (err.status === 401) return handleAuthLost();
                alert(err.message);
            } finally {
                submitBtn.disabled = false;
            }
        });

        refreshDay();
    }

    function handleAuthLost() {
        appState.username = null;
        appState.tasks = [];
        navigate('login');
    }

    async function refreshDay() {
        const date = parseIso(appState.currentDate);
        const wEl = document.querySelector('[data-weekday]');
        const fEl = document.querySelector('[data-fulldate]');
        if (wEl) wEl.textContent = formatWeekday(date);
        if (fEl) fEl.textContent = formatFullDate(date);

        try {
            appState.tasks = await api.listTasks(appState.currentDate);
        } catch (err) {
            if (err.status === 401) return handleAuthLost();
            console.error(err);
            appState.tasks = [];
        }
        renderTasks();
    }

    async function toggleTask(id) {
        const t = appState.tasks.find((x) => x.id === id);
        if (!t) return;
        const next = !t.done;
        t.done = next;
        renderTasks();
        try {
            const updated = await api.updateTask(id, { done: next });
            Object.assign(t, updated);
        } catch (err) {
            t.done = !next;
            renderTasks();
            if (err.status === 401) return handleAuthLost();
            alert(err.message);
        }
    }

    async function deleteTaskById(id) {
        const idx = appState.tasks.findIndex((x) => x.id === id);
        if (idx < 0) return;
        const [removed] = appState.tasks.splice(idx, 1);
        renderTasks();
        try {
            await api.deleteTask(id);
        } catch (err) {
            appState.tasks.splice(idx, 0, removed);
            renderTasks();
            if (err.status === 401) return handleAuthLost();
            alert(err.message);
        }
    }

    async function editTask(id, newTitle) {
        const trimmed = newTitle.trim();
        const t = appState.tasks.find((x) => x.id === id);
        if (!t) return;
        if (!trimmed) { return deleteTaskById(id); }
        if (trimmed === t.title) return;
        const previous = t.title;
        t.title = trimmed;
        renderTasks();
        try {
            const updated = await api.updateTask(id, { title: trimmed });
            Object.assign(t, updated);
        } catch (err) {
            t.title = previous;
            renderTasks();
            if (err.status === 401) return handleAuthLost();
            alert(err.message);
        }
    }

    function renderTasks() {
        const list = document.getElementById('task-list');
        const empty = document.getElementById('empty-state');
        if (!list || !empty) return;

        list.innerHTML = '';
        if (appState.tasks.length === 0) {
            empty.classList.remove('hidden');
        } else {
            empty.classList.add('hidden');
            for (const t of appState.tasks) list.appendChild(renderTaskItem(t));
        }
        updateProgress(appState.tasks);
    }

    function renderTaskItem(task) {
        const li = document.createElement('li');
        li.className = 'task-item' + (task.done ? ' done' : '');
        li.dataset.id = String(task.id);

        const check = document.createElement('button');
        check.className = 'task-check';
        check.type = 'button';
        check.setAttribute('aria-label', task.done ? 'Mark as not done' : 'Mark as done');
        check.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';
        check.addEventListener('click', () => toggleTask(task.id));

        const text = document.createElement('div');
        text.className = 'task-text';
        text.textContent = task.title;
        text.title = 'Double-click to edit';
        text.addEventListener('dblclick', () => {
            text.contentEditable = 'true';
            text.focus();
            const range = document.createRange();
            range.selectNodeContents(text);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
        });
        text.addEventListener('blur', () => {
            if (text.contentEditable === 'true') {
                text.contentEditable = 'false';
                editTask(task.id, text.textContent);
            }
        });
        text.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); text.blur(); }
            if (e.key === 'Escape') {
                text.textContent = task.title;
                text.contentEditable = 'false';
                text.blur();
            }
        });

        const del = document.createElement('button');
        del.className = 'task-delete';
        del.type = 'button';
        del.setAttribute('aria-label', 'Delete task');
        del.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-2 14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path></svg>';
        del.addEventListener('click', () => deleteTaskById(task.id));

        li.append(check, text, del);
        return li;
    }

    function updateProgress(tasks) {
        const total = tasks.length;
        const done = tasks.filter((t) => t.done).length;
        const pct = total === 0 ? 0 : Math.round((done / total) * 100);

        const ring = document.querySelector('[data-ring]');
        const ringText = document.querySelector('[data-ring-text]');
        const title = document.querySelector('[data-progress-title]');
        const subtitle = document.querySelector('[data-progress-subtitle]');
        if (!ring) return;

        const circumference = 2 * Math.PI * 26;
        ring.style.strokeDasharray = String(circumference);
        ring.style.strokeDashoffset = String(circumference * (1 - pct / 100));
        ringText.textContent = `${pct}%`;

        if (total === 0) {
            title.textContent = 'Your day';
            subtitle.textContent = 'No tasks yet — add one below.';
        } else if (done === total) {
            title.textContent = 'All done!';
            subtitle.textContent = `${done} of ${total} tasks complete. Nice work.`;
        } else {
            title.textContent = `${done} of ${total} done`;
            subtitle.textContent = `${total - done} task${total - done === 1 ? '' : 's'} left for this day.`;
        }
    }

    // ---------- Boot ----------
    async function boot() {
        try {
            const data = await api.me();
            appState.username = data.username;
            appState.currentDate = todayIso();
            navigate('app');
        } catch (err) {
            navigate('login');
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
