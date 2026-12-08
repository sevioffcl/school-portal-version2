// planner.js: the personal planner panels on the dashboard: to-do list, mini calendar with personal events,
// upcoming activities, and a cork board of notes. Everything is saved in this browser's localStorage, per user,
// so it is private and not synced between devices. Also defines safeAttr, which other pages use.


// Planner state: to-do filter, the item being edited in each panel, the calendar month and selected day,
// and school events cached for the month on screen.
let plannerTodoFilter = "all";
let plannerEditingTask = null;
let plannerEditingNote = null;
let plannerEditingEvent = null;
let plannerMonth = firstOfMonth(new Date());
let plannerSelectedDate = plannerDateString(new Date());
let plannerSchoolEvents = [];
let plannerSchoolMonth = "";


// ======================================================================
// Saving in this browser
// ======================================================================
// localStorage key for one list, made unique per signed-in user.
function plannerKey(name) {
    return name + "-" + currentUserId;
}

// Reads a saved list; returns [] when nothing is saved or the data is damaged.
function plannerLoad(name) {
    try {
        const value = JSON.parse(localStorage.getItem(plannerKey(name)));
        return Array.isArray(value) ? value : [];
    } catch (error) {
        return [];
    }
}

// Saves a list. Returns false (and tells the user) when browser storage is full or blocked.
function plannerSave(name, list) {
    try {
        localStorage.setItem(plannerKey(name), JSON.stringify(list));
        return true;
    } catch (error) {
        toast("This could not be saved. Your browser storage may be full.");
        return false;
    }
}

// ======================================================================
// Helpers
// ======================================================================
// Escapes text for use inside an HTML attribute value. Used across the app.
function safeAttr(value) {
    return safe(value).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// A unique id for a new task, event or note.
function plannerId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// The first day of the month a date falls in.
function firstOfMonth(date) {
    return new Date(date.getFullYear(), date.getMonth(), 1);
}

// A date as YYYY-MM-DD in local time.
function plannerDateString(date) {
    return date.getFullYear() + "-" +
        String(date.getMonth() + 1).padStart(2, "0") + "-" +
        String(date.getDate()).padStart(2, "0");
}

// YYYY-MM-DD as a readable date.
function plannerNiceDate(value) {
    const parts = value.split("-").map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2])
        .toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

// True only for a real calendar date in YYYY-MM-DD form (rejects e.g. 2026-02-30).
function isValidDateString(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }
    const parts = value.split("-").map(Number);
    const check = new Date(parts[0], parts[1] - 1, parts[2]);
    return check.getFullYear() === parts[0] && check.getMonth() === parts[1] - 1 && check.getDate() === parts[2];
}

// Draws all four planner panels.
function renderPlanner() {
    renderTodoPanel();
    renderCalendarPanel();
    renderActivitiesPanel();
    renderCorkPanel();
}


// ======================================================================
// To-do list
// ======================================================================
// Loads saved tasks, dropping damaged entries and filling in missing fields.
function loadTasks() {
    let changed = false;

    const tasks = plannerLoad("todo").map(function (item) {
        if (item && typeof item.name === "string" && item.id) {
            return { id: item.id, name: item.name, deadline: item.deadline || "", completed: Boolean(item.completed) };
        }
        changed = true;
        return {
            id: plannerId(),
            name: String((item && (item.name || item.text)) || ""),
            deadline: (item && item.deadline) || "",
            completed: Boolean(item && (item.completed || item.done))
        };
    }).filter(function (task) { return task.name.trim() !== ""; });

    if (changed) {
        plannerSave("todo", tasks);
    }
    return tasks;
}

// Shows the number of unfinished tasks on the dashboard tile.
function updateTaskStat() {
    const element = document.getElementById("stat-tasks");
    if (element) {
        element.textContent = String(loadTasks().filter(function (task) { return !task.completed; }).length);
    }
}

// Draws the to-do panel: add form, filters and the task list.
function renderTodoPanel() {
    const panel = document.getElementById("dashboard-todo");
    if (!panel) {
        return;
    }

    panel.innerHTML = `
        <div class="panel-head">
            <h3>To-Do List</h3>
        </div>
        <form id="todo-form" class="todo-form">
            <div class="todo-input">
                <input type="text" id="input-box" placeholder="Add a new task" aria-label="New task" maxlength="200" autocomplete="off">
                <input type="date" id="todo-deadline" aria-label="Deadline (optional)" title="Deadline (optional)">
                <button type="submit" id="add-button">Add</button>
            </div>
        </form>
        <div class="todo-summary">
            <span><strong id="todo-total">0</strong> total</span>
            <span><strong id="todo-done">0</strong> done</span>
            <span><strong id="todo-pending">0</strong> to do</span>
        </div>
        <div class="chip-filters" role="group" aria-label="Show tasks">
            ${[["all", "All"], ["active", "Active"], ["overdue", "Overdue"], ["completed", "Completed"]].map(function (f) {
                return `<button type="button" class="chip ${plannerTodoFilter === f[0] ? "active" : ""}" data-task-filter="${f[0]}" aria-pressed="${plannerTodoFilter === f[0]}">${f[1]}</button>`;
            }).join("")}
        </div>
        <ul id="todo-list" class="task-list"></ul>
        <p class="hint todo-hint">Tasks are saved on this device.</p>
    `;

    panel.querySelector("#todo-form").addEventListener("submit", function (event) {
        event.preventDefault();
        addTask();
    });

    if (!panel.dataset.ready) {
        panel.dataset.ready = "1";
        panel.addEventListener("click", onTodoClick);
        panel.addEventListener("change", function (event) {
            const toggle = event.target.closest("[data-task-toggle]");
            if (toggle) {
                setTask(toggle.dataset.taskToggle, function (task) { task.completed = toggle.checked; });
            }
        });
        panel.addEventListener("submit", function (event) {
            const form = event.target.closest("[data-task-save]");
            if (!form) {
                return;
            }
            event.preventDefault();
            const name = form.elements.name.value.trim();
            if (!name) {
                form.elements.name.focus();
                return;
            }
            plannerEditingTask = null;
            setTask(form.dataset.taskSave, function (task) {
                task.name = name;
                task.deadline = form.elements.deadline.value;
            });
        });
    }

    renderTaskList();
}

// Handles clicks in the to-do panel: filters, edit, delete, cancel, and ticking tasks done.
function onTodoClick(event) {
    const filter = event.target.closest("[data-task-filter]");
    const edit = event.target.closest("[data-task-edit]");
    const remove = event.target.closest("[data-task-delete]");
    const cancel = event.target.closest("[data-task-cancel]");

    if (filter) {
        plannerTodoFilter = filter.dataset.taskFilter;
        document.querySelectorAll("[data-task-filter]").forEach(function (button) {
            const on = button === filter;
            button.classList.toggle("active", on);
            button.setAttribute("aria-pressed", String(on));
        });
        renderTaskList();
    } else if (edit) {
        plannerEditingTask = edit.dataset.taskEdit;
        renderTaskList();
        const input = document.querySelector("[data-task-save] input[name='name']");
        if (input) {
            input.focus();
        }
    } else if (remove) {
        if (plannerEditingTask === remove.dataset.taskDelete) {
            plannerEditingTask = null;
        }
        const tasks = loadTasks().filter(function (task) { return task.id !== remove.dataset.taskDelete; });
        if (plannerSave("todo", tasks)) {
            renderTaskList();
        }
    } else if (cancel) {
        plannerEditingTask = null;
        renderTaskList();
    }
}

// Adds a task (or saves the one being edited) from the form.
function addTask() {
    const input = document.getElementById("input-box");
    const deadline = document.getElementById("todo-deadline");
    const name = input.value.trim();

    if (name === "") {
        input.focus();
        input.classList.add("shake");
        setTimeout(function () { input.classList.remove("shake"); }, 400);
        return;
    }

    const tasks = loadTasks();
    tasks.push({ id: plannerId(), name: name, deadline: deadline.value, completed: false });

    if (plannerSave("todo", tasks)) {
        input.value = "";
        deadline.value = "";
        if (plannerTodoFilter === "completed") {
            plannerTodoFilter = "all";
            renderTodoPanel();
        } else {
            renderTaskList();
        }
        document.getElementById("input-box").focus();
    }
}

// Changes one task (e.g. marks it done) and saves.
function setTask(id, change) {
    const tasks = loadTasks();
    const task = tasks.find(function (item) { return item.id === id; });
    if (!task) {
        return;
    }
    change(task);
    if (plannerSave("todo", tasks)) {
        renderTaskList();
    }
}

// Draws the tasks for the chosen filter, nearest deadline first.
function renderTaskList() {
    const list = document.getElementById("todo-list");
    if (!list) {
        return;
    }

    const today = plannerDateString(new Date());
    const tasks = loadTasks();
    const isOverdue = function (task) { return !task.completed && task.deadline && task.deadline < today; };
    const done = tasks.filter(function (task) { return task.completed; }).length;

    document.getElementById("todo-total").textContent = tasks.length;
    document.getElementById("todo-done").textContent = done;
    document.getElementById("todo-pending").textContent = tasks.length - done;
    updateTaskStat();

    const shown = tasks.filter(function (task) {
        if (plannerTodoFilter === "active") return !task.completed;
        if (plannerTodoFilter === "overdue") return isOverdue(task);
        if (plannerTodoFilter === "completed") return task.completed;
        return true;
    }).sort(function (a, b) {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        if (a.deadline !== b.deadline) {
            if (!a.deadline) return 1;
            if (!b.deadline) return -1;
            return a.deadline.localeCompare(b.deadline);
        }
        return 0;
    });

    if (shown.length === 0) {
        const empty = {
            all: "No tasks yet. Add your first task above.",
            active: "Nothing left to do. Nice work!",
            overdue: "No overdue tasks.",
            completed: "No completed tasks yet."
        };
        list.innerHTML = `<li class="empty">${empty[plannerTodoFilter]}</li>`;
        return;
    }

    list.innerHTML = shown.map(function (task) {
        if (task.id === plannerEditingTask) {
            return `
                <li class="task-item editing">
                    <form class="inline-edit" data-task-save="${task.id}">
                        <input type="text" name="name" value="${safeAttr(task.name)}" aria-label="Task" maxlength="200" required>
                        <input type="date" name="deadline" value="${safeAttr(task.deadline)}" aria-label="Deadline">
                        <button type="submit">Save</button>
                        <button type="button" class="ghost" data-task-cancel>Cancel</button>
                    </form>
                </li>
            `;
        }

        const overdue = isOverdue(task);
        return `
            <li class="task-item ${task.completed ? "done" : ""} ${overdue ? "overdue" : ""}">
                <input type="checkbox" class="task-check" data-task-toggle="${task.id}" ${task.completed ? "checked" : ""} aria-label="Mark &quot;${safeAttr(task.name)}&quot; as done">
                <div class="task-body">
                    <span class="task-name">${safe(task.name)}</span>
                    ${task.deadline ? `<span class="task-due">${overdue ? "Overdue · " : ""}Due ${plannerNiceDate(task.deadline)}</span>` : ""}
                </div>
                <div class="task-actions">
                    <button type="button" class="icon-btn" data-task-edit="${task.id}" aria-label="Edit task">Edit</button>
                    <button type="button" class="icon-btn remove" data-task-delete="${task.id}" aria-label="Delete task">×</button>
                </div>
            </li>
        `;
    }).join("");
}


// ======================================================================
// Calendar
// ======================================================================
// The user's own saved calendar events.
function loadPlannerEvents() {
    return plannerLoad("planner-events");
}

// Draws the calendar panel: mini calendar, the selected day's events and the event form.
function renderCalendarPanel() {
    const panel = document.getElementById("dashboard-calendar");
    if (!panel) {
        return;
    }

    panel.innerHTML = `
        <div class="panel-head">
            <h3>My calendar</h3>
            <button type="button" class="ghost" data-cal-today>Today</button>
        </div>
        <div class="planner-cal">
            <div>
                <div class="mini-cal" id="mini-cal"></div>
                <p class="cal-legend"><span class="dot mine"></span>My events <span class="dot school"></span>School events</p>
            </div>
            <div class="cal-side">
                <div id="cal-day"></div>
                <form id="cal-event-form" class="cal-form">
                    <h4 id="cal-form-title">Add an event</h4>
                    <input type="text" id="cal-title" placeholder="Event or meeting title" aria-label="Event title" maxlength="120" required>
                    <div class="cal-form-row">
                        <input type="date" id="cal-date" aria-label="Date" required>
                        <input type="time" id="cal-time" aria-label="Time (optional)">
                    </div>
                    <textarea id="cal-description" rows="2" placeholder="Description (optional)" aria-label="Description (optional)" maxlength="500"></textarea>
                    <div class="cal-form-row">
                        <button type="submit" id="cal-submit">Add event</button>
                        <button type="button" class="ghost" id="cal-cancel" hidden>Cancel</button>
                    </div>
                </form>
            </div>
        </div>
    `;

    document.getElementById("cal-date").value = plannerSelectedDate;

    if (!panel.dataset.ready) {
        panel.dataset.ready = "1";
        panel.addEventListener("click", function (event) {
            const day = event.target.closest("[data-cal-date]");
            const nav = event.target.closest("[data-cal-nav]");

            if (day) {
                selectPlannerDate(day.dataset.calDate);
            } else if (nav) {
                plannerMonth = new Date(plannerMonth.getFullYear(), plannerMonth.getMonth() + Number(nav.dataset.calNav), 1);
                drawMiniCalendar();
            } else if (event.target.closest("[data-cal-today]")) {
                plannerMonth = firstOfMonth(new Date());
                selectPlannerDate(plannerDateString(new Date()));
            } else if (event.target.closest("#cal-cancel")) {
                stopEditingEvent();
            }
        });
    }

    document.getElementById("cal-event-form").addEventListener("submit", function (event) {
        event.preventDefault();
        saveCalendarEvent();
    });

    drawMiniCalendar();
}

// Selects a day on the mini calendar.
function selectPlannerDate(date) {
    plannerSelectedDate = date;
    const parts = date.split("-").map(Number);
    plannerMonth = new Date(parts[0], parts[1] - 1, 1);
    if (!plannerEditingEvent) {
        const field = document.getElementById("cal-date");
        if (field) {
            field.value = date;
        }
    }
    drawMiniCalendar();
}

// Loads school events for the month on screen once, so they show beside personal events.
async function loadSchoolEventsForMonth() {
    const key = plannerDateString(plannerMonth).slice(0, 7);
    if (key === plannerSchoolMonth) {
        return;
    }

    const first = key + "-01";
    const last = plannerDateString(new Date(plannerMonth.getFullYear(), plannerMonth.getMonth() + 1, 0));
    const { data, error } = await supabaseClient
        .from("events")
        .select("id, title, event_date, start_time, kind")
        .gte("event_date", first)
        .lte("event_date", last);

    plannerSchoolMonth = key;
    plannerSchoolEvents = error ? [] : (data || []);
}

// Draws the mini calendar right away, then again once school events have loaded.
async function drawMiniCalendar() {
    const box = document.getElementById("mini-cal");
    if (!box) {
        return;
    }

    paintMiniCalendar(box);
    await loadSchoolEventsForMonth();

    const still = document.getElementById("mini-cal");
    if (still) {
        paintMiniCalendar(still);
    }
}

// Draws the month grid, marking days that have personal or school events.
function paintMiniCalendar(box) {
    const year = plannerMonth.getFullYear();
    const month = plannerMonth.getMonth();
    const monthKey = plannerDateString(plannerMonth).slice(0, 7);
    const totalDays = new Date(year, month + 1, 0).getDate();
    const startOffset = (new Date(year, month, 1).getDay() + 6) % 7;
    const today = plannerDateString(new Date());
    const mine = loadPlannerEvents();
    const school = plannerSchoolMonth === monthKey ? plannerSchoolEvents : [];

    let cells = "";
    for (let i = 0; i < startOffset; i++) {
        cells += `<span class="mini-day blank" aria-hidden="true"></span>`;
    }
    for (let day = 1; day <= totalDays; day++) {
        const date = plannerDateString(new Date(year, month, day));
        const hasMine = mine.some(function (e) { return e.date === date; });
        const hasSchool = school.some(function (e) { return e.event_date === date; });
        const classes = ["mini-day", date === today ? "today" : "", date === plannerSelectedDate ? "selected" : ""].join(" ");
        cells += `
            <button type="button" class="${classes}" data-cal-date="${date}" aria-label="${plannerNiceDate(date)}" aria-pressed="${date === plannerSelectedDate}">
                ${day}
                <span class="dots">${hasMine ? `<span class="dot mine"></span>` : ""}${hasSchool ? `<span class="dot school"></span>` : ""}</span>
            </button>
        `;
    }

    box.innerHTML = `
        <div class="mini-cal-head">
            <button type="button" class="ghost icon-btn" data-cal-nav="-1" aria-label="Previous month">‹</button>
            <strong>${plannerMonth.toLocaleDateString("en-US", { month: "long", year: "numeric" })}</strong>
            <button type="button" class="ghost icon-btn" data-cal-nav="1" aria-label="Next month">›</button>
        </div>
        <div class="mini-cal-grid">
            ${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(function (d) { return `<span class="mini-dow">${d}</span>`; }).join("")}
            ${cells}
        </div>
    `;

    renderSelectedDay();
}

// Lists personal and school events on the selected day.
function renderSelectedDay() {
    const box = document.getElementById("cal-day");
    if (!box) {
        return;
    }

    const mine = loadPlannerEvents()
        .filter(function (e) { return e.date === plannerSelectedDate; })
        .sort(function (a, b) { return (a.time || "").localeCompare(b.time || ""); });
    const school = plannerSchoolEvents.filter(function (e) { return e.event_date === plannerSelectedDate; });

    const items = mine.map(function (e) {
        return `<li class="${e.completed ? "done" : ""}"><span class="dot mine"></span><span>${e.time ? safe(time12(e.time)) + " · " : ""}${safe(e.title)}</span></li>`;
    }).concat(school.map(function (e) {
        return `<li><span class="dot school"></span><span>${e.start_time ? time12(e.start_time) + " · " : ""}${safe(e.title)} <em>${safe(e.kind)}</em></span></li>`;
    }));

    box.innerHTML = `
        <h4>${plannerNiceDate(plannerSelectedDate)}</h4>
        ${items.length ? `<ul class="day-list">${items.join("")}</ul>` : `<p class="hint">Nothing planned for this day.</p>`}
    `;
}

// Adds or updates a personal event from the form.
function saveCalendarEvent() {
    const title = document.getElementById("cal-title").value.trim();
    const date = document.getElementById("cal-date").value;
    const time = document.getElementById("cal-time").value;
    const description = document.getElementById("cal-description").value.trim();

    if (!title || !isValidDateString(date)) {
        toast("Please enter an event title and a valid date.");
        return;
    }

    const events = loadPlannerEvents();

    if (plannerEditingEvent) {
        const existing = events.find(function (e) { return e.id === plannerEditingEvent; });
        if (existing) {
            Object.assign(existing, { title: title, date: date, time: time, description: description });
        }
    } else {
        events.push({ id: plannerId(), title: title, date: date, time: time, description: description, completed: false });
    }

    if (!plannerSave("planner-events", events)) {
        return;
    }

    const wasEditing = Boolean(plannerEditingEvent);
    stopEditingEvent();
    toast(wasEditing ? "Event updated." : "Event added.", false);
    selectPlannerDate(date);
    renderActivitiesPanel();
}

// Fills the event form with an existing event to edit it.
function startEditingEvent(id) {
    const event = loadPlannerEvents().find(function (e) { return e.id === id; });
    if (!event || !document.getElementById("cal-event-form")) {
        return;
    }

    plannerEditingEvent = id;
    document.getElementById("cal-title").value = event.title;
    document.getElementById("cal-date").value = event.date;
    document.getElementById("cal-time").value = event.time || "";
    document.getElementById("cal-description").value = event.description || "";
    document.getElementById("cal-form-title").textContent = "Edit event";
    document.getElementById("cal-submit").textContent = "Save changes";
    document.getElementById("cal-cancel").hidden = false;

    const form = document.getElementById("cal-event-form");
    form.scrollIntoView({ behavior: "smooth", block: "center" });
    document.getElementById("cal-title").focus({ preventScroll: true });
}

// Leaves edit mode and clears the event form.
function stopEditingEvent() {
    plannerEditingEvent = null;
    const form = document.getElementById("cal-event-form");
    if (!form) {
        return;
    }
    form.reset();
    document.getElementById("cal-date").value = plannerSelectedDate;
    document.getElementById("cal-form-title").textContent = "Add an event";
    document.getElementById("cal-submit").textContent = "Add event";
    document.getElementById("cal-cancel").hidden = true;
}


// ======================================================================
// Activities and cork board
// ======================================================================
// Upcoming personal events with a box to mark each one done.
function renderActivitiesPanel() {
    const panel = document.getElementById("dashboard-activities");
    if (!panel) {
        return;
    }

    if (!panel.dataset.ready) {
        panel.dataset.ready = "1";
        panel.addEventListener("change", function (event) {
            const toggle = event.target.closest("[data-act-toggle]");
            if (!toggle) {
                return;
            }
            const events = loadPlannerEvents();
            const item = events.find(function (e) { return e.id === toggle.dataset.actToggle; });
            if (item) {
                item.completed = toggle.checked;
                if (plannerSave("planner-events", events)) {
                    renderActivitiesPanel();
                    renderSelectedDay();
                }
            }
        });
        panel.addEventListener("click", async function (event) {
            const edit = event.target.closest("[data-act-edit]");
            const remove = event.target.closest("[data-act-delete]");

            if (edit) {
                startEditingEvent(edit.dataset.actEdit);
            } else if (remove) {
                if (!await askConfirm("Delete this event?")) {
                    return;
                }
                if (plannerEditingEvent === remove.dataset.actDelete) {
                    stopEditingEvent();
                }
                const events = loadPlannerEvents().filter(function (e) { return e.id !== remove.dataset.actDelete; });
                if (plannerSave("planner-events", events)) {
                    renderActivitiesPanel();
                    drawMiniCalendar();
                }
            }
        });
    }

    const today = plannerDateString(new Date());
    const events = loadPlannerEvents().sort(function (a, b) {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        return (a.time || "").localeCompare(b.time || "");
    });

    const list = events.length
        ? `<ul class="activity-list">${events.map(function (e) {
            const overdue = !e.completed && e.date < today;
            return `
                <li class="activity ${e.completed ? "done" : ""} ${overdue ? "overdue" : ""}">
                    <input type="checkbox" class="task-check" data-act-toggle="${e.id}" ${e.completed ? "checked" : ""} aria-label="Mark &quot;${safeAttr(e.title)}&quot; as done">
                    <div class="task-body">
                        <span class="task-name">${safe(e.title)}</span>
                        <span class="task-due">${plannerNiceDate(e.date)}${e.time ? " · " + safe(time12(e.time)) : ""}${overdue ? " · Overdue" : ""}</span>
                        ${e.description ? `<span class="activity-note">${safe(e.description)}</span>` : ""}
                    </div>
                    <div class="task-actions">
                        <button type="button" class="icon-btn" data-act-edit="${e.id}" aria-label="Edit event">Edit</button>
                        <button type="button" class="icon-btn remove" data-act-delete="${e.id}" aria-label="Delete event">×</button>
                    </div>
                </li>
            `;
        }).join("")}</ul>`
        : `<p class="empty">No activities yet. Add an event to your calendar.</p>`;

    panel.innerHTML = `
        <div class="panel-head">
            <h3>Upcoming activities</h3>
        </div>
        <p class="hint">Your meetings, events and deadlines.</p>
        ${list}
    `;
}


// Draws the cork board panel with its add-note form.
function renderCorkPanel() {
    const panel = document.getElementById("dashboard-cork");
    if (!panel) {
        return;
    }

    panel.innerHTML = `
        <div class="panel-head">
            <h3>Cork board</h3>
        </div>
        <p class="hint">Pin important notes and reminders.</p>
        <form id="cork-form" class="cork-form">
            <input type="text" id="cork-title" placeholder="Note title" aria-label="Note title" maxlength="80" required>
            <textarea id="cork-content" rows="2" placeholder="Write your note or reminder..." aria-label="Note" maxlength="600" required></textarea>
            <button type="submit">Pin note</button>
        </form>
        <div id="cork-notes" class="cork-board"></div>
    `;

    panel.querySelector("#cork-form").addEventListener("submit", function (event) {
        event.preventDefault();
        const title = document.getElementById("cork-title").value.trim();
        const content = document.getElementById("cork-content").value.trim();
        if (!title || !content) {
            toast("Please enter a note title and message.");
            return;
        }
        const notes = plannerLoad("cork");
        notes.push({ id: plannerId(), title: title, content: content });
        if (plannerSave("cork", notes)) {
            event.target.reset();
            renderCorkNotes();
        }
    });

    if (!panel.dataset.ready) {
        panel.dataset.ready = "1";
        panel.addEventListener("click", async function (event) {
            const edit = event.target.closest("[data-note-edit]");
            const remove = event.target.closest("[data-note-delete]");
            const cancel = event.target.closest("[data-note-cancel]");

            if (edit) {
                plannerEditingNote = edit.dataset.noteEdit;
                renderCorkNotes();
            } else if (remove) {
                if (!await askConfirm("Delete this note?")) {
                    return;
                }
                const notes = plannerLoad("cork").filter(function (n) { return n.id !== remove.dataset.noteDelete; });
                if (plannerSave("cork", notes)) {
                    renderCorkNotes();
                }
            } else if (cancel) {
                plannerEditingNote = null;
                renderCorkNotes();
            }
        });

        panel.addEventListener("submit", function (event) {
            const form = event.target.closest("[data-note-save]");
            if (!form) {
                return;
            }
            event.preventDefault();
            const title = form.elements.title.value.trim();
            const content = form.elements.content.value.trim();
            if (!title || !content) {
                return;
            }
            const notes = plannerLoad("cork");
            const note = notes.find(function (n) { return n.id === form.dataset.noteSave; });
            if (note) {
                note.title = title;
                note.content = content;
            }
            plannerEditingNote = null;
            if (plannerSave("cork", notes)) {
                renderCorkNotes();
            }
        });
    }

    renderCorkNotes();
}

// Draws the saved notes on the cork board.
function renderCorkNotes() {
    const box = document.getElementById("cork-notes");
    if (!box) {
        return;
    }

    const notes = plannerLoad("cork");

    if (notes.length === 0) {
        box.innerHTML = `<p class="cork-empty">No notes yet. Pin your first reminder.</p>`;
        return;
    }

    box.innerHTML = notes.map(function (note, index) {
        if (note.id === plannerEditingNote) {
            return `
                <form class="cork-note tone-${index % 4} editing" data-note-save="${note.id}">
                    <input type="text" name="title" value="${safeAttr(note.title)}" aria-label="Note title" maxlength="80" required>
                    <textarea name="content" rows="4" aria-label="Note" maxlength="600" required>${safe(note.content)}</textarea>
                    <div class="cork-actions">
                        <button type="submit">Save</button>
                        <button type="button" class="ghost" data-note-cancel>Cancel</button>
                    </div>
                </form>
            `;
        }
        return `
            <article class="cork-note tone-${index % 4}">
                <h4>${safe(note.title)}</h4>
                <p>${safe(note.content)}</p>
                <div class="cork-actions">
                    <button type="button" class="icon-btn" data-note-edit="${note.id}">Edit</button>
                    <button type="button" class="icon-btn remove" data-note-delete="${note.id}" aria-label="Delete note">×</button>
                </div>
            </article>
        `;
    }).join("");
}
