// events.js: the event calendar. Teachers, and students they give access to, can add events.

// Kinds of event, month names and weekday codes (WEEKDAYS is also used by other pages).
const EVENT_KINDS = ["Event", "Club Day", "Holiday"];
const MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// The month on screen, and whether this user may add events.
let calYear = 0;
let calMonth = 0;
let canManageEvents = false;

// Two-digit number, e.g. 7 becomes "07".
function pad(number) {
    return String(number).padStart(2, "0");
}

// CSS class for an event kind (sets its colour).
function kindClass(kind) {
    if (kind === "Club Day") {
        return "club";
    }
    return kind === "Holiday" ? "holiday" : "";
}

// Time text for an event, or "All day".
function eventTime(item) {
    if (!item.start_time) {
        return "All day";
    }
    return shortTime(item.start_time) + (item.end_time ? " to " + shortTime(item.end_time) : "");
}

// Draws the calendar page: month grid, event list, and the add-event and access forms when allowed.
async function renderCalendar() {
    const content = document.getElementById("main-content");
    const teacher = currentRole === "teacher";
    const now = new Date();

    calYear = now.getFullYear();
    calMonth = now.getMonth();
    canManageEvents = teacher;

    if (!teacher) {
        const { data } = await supabaseClient
            .from("event_managers")
            .select("user_id")
            .eq("user_id", currentUserId)
            .maybeSingle();
        canManageEvents = Boolean(data);
    }

    content.innerHTML = `
        <h2>Event Calendar</h2>
        <p>${canManageEvents
            ? "Add events, club days and holidays. Booking a room blocks it in the room checker."
            : "See upcoming school events, club days and holidays."}</p>

        <div class="cal-head">
            <button type="button" class="ghost" id="cal-prev">Previous</button>
            <h3 id="cal-title"></h3>
            <button type="button" class="ghost" id="cal-next">Next</button>
        </div>
        <div id="cal-grid"></div>
        <div class="legend">
            <span><span class="cal-chip">Event</span></span>
            <span><span class="cal-chip club">Club Day</span></span>
            <span><span class="cal-chip holiday">Holiday</span></span>
        </div>

        ${canManageEvents ? `
        <h3 class="sub">Add an event</h3>
        <form id="event-form" class="grid-form">
            <input type="text" id="ev-title" placeholder="Title or club name" required>
            <select id="ev-kind">${EVENT_KINDS.map(function (k) { return `<option>${k}</option>`; }).join("")}</select>
            <label>Date <input type="date" id="ev-date" required></label>
            <label>Start <input type="time" id="ev-start"></label>
            <label>End <input type="time" id="ev-end"></label>
            <select id="ev-room"></select>
            <textarea id="ev-details" placeholder="Details"></textarea>
            <button type="submit">Add event</button>
        </form>
        <p id="event-status" class="status"></p>
        ` : ""}

        <h3 class="sub">This month</h3>
        <div class="grid-form" style="max-width:260px;margin:0 0 4px">
            <select id="ev-filter">
                <option value="">All types</option>
                ${EVENT_KINDS.map(function (k) { return `<option>${k}</option>`; }).join("")}
            </select>
        </div>
        <div id="event-list"></div>

        ${teacher ? `
        <h3 class="sub">Delegated access</h3>
        <p class="hint">Give a student, such as a class officer, permission to add events. They can only remove events they added.</p>
        <form id="delegate-form" class="grid-form">
            <input type="email" id="delegate-email" placeholder="Account email" required>
            <button type="submit">Grant access</button>
        </form>
        <p id="delegate-status" class="status"></p>
        <div id="delegate-list"></div>
        ` : ""}
    `;

    document.getElementById("cal-prev").addEventListener("click", function () { moveMonth(-1); });
    document.getElementById("cal-next").addEventListener("click", function () { moveMonth(1); });
    document.getElementById("ev-filter").addEventListener("change", loadMonthEvents);

    if (canManageEvents) {
        const rooms = await getRooms();
        document.getElementById("ev-room").innerHTML =
            `<option value="">No room needed</option>` + roomOptions(rooms);
        document.getElementById("event-form").addEventListener("submit", addEvent);
    }

    if (teacher) {
        document.getElementById("delegate-form").addEventListener("submit", grantAccess);
        loadDelegates();
    }

    loadMonthEvents();
}

// Goes to the previous (-1) or next (+1) month.
function moveMonth(step) {
    calMonth += step;

    if (calMonth < 0) {
        calMonth = 11;
        calYear -= 1;
    } else if (calMonth > 11) {
        calMonth = 0;
        calYear += 1;
    }

    loadMonthEvents();
}

// Loads the events of the month on screen and draws them.
async function loadMonthEvents() {
    const lastDay = new Date(calYear, calMonth + 1, 0).getDate();
    const first = calYear + "-" + pad(calMonth + 1) + "-01";
    const last = calYear + "-" + pad(calMonth + 1) + "-" + pad(lastDay);

    document.getElementById("cal-title").textContent = MONTH_NAMES[calMonth] + " " + calYear;

    const { data, error } = await supabaseClient
        .from("events")
        .select("*, rooms(name, building)")
        .gte("event_date", first)
        .lte("event_date", last)
        .order("event_date", { ascending: true })
        .order("start_time", { ascending: true });

    if (error) {
        document.getElementById("event-list").innerHTML = `<p class="empty">Could not load events.</p>`;
        return;
    }

    drawGrid(data, lastDay);
    drawEventList(data);
}

// Draws the month grid, with each day's events as small coloured chips and today highlighted.
function drawGrid(events, lastDay) {
    const offset = new Date(calYear, calMonth, 1).getDay();
    const today = new Date().toLocaleDateString("en-CA");
    let cells = WEEKDAYS.map(function (d) { return `<div class="cal-dow">${d}</div>`; }).join("");

    for (let i = 0; i < offset; i++) {
        cells += `<div class="cal-cell blank"></div>`;
    }

    for (let day = 1; day <= lastDay; day++) {
        const date = calYear + "-" + pad(calMonth + 1) + "-" + pad(day);
        const chips = events
            .filter(function (e) { return e.event_date === date; })
            .map(function (e) {
                return `<span class="cal-chip ${kindClass(e.kind)}" title="${safe(e.title)}">${safe(e.title)}</span>`;
            }).join("");

        cells += `<div class="cal-cell${date === today ? " today" : ""}"><span class="cal-day">${day}</span>${chips}</div>`;
    }

    document.getElementById("cal-grid").innerHTML = `<div class="cal-grid">${cells}</div>`;
}

// Lists the month's events under the grid.
function drawEventList(events) {
    const filter = document.getElementById("ev-filter").value;
    const shown = filter ? events.filter(function (e) { return e.kind === filter; }) : events;

    const rows = shown.map(function (row) {
        const canRemove = currentRole === "teacher" || row.created_by === currentUserId;
        return `
            <tr>
                <td>${row.event_date}</td>
                <td>${eventTime(row)}</td>
                <td>${safe(row.title)}</td>
                <td>${row.kind}</td>
                <td>${row.rooms ? roomLabel(row.rooms) : ""}</td>
                <td>${safe(row.details)}</td>
                ${canManageEvents ? `<td>${canRemove ? `<button class="danger" data-evdel="${row.id}">Remove</button>` : ""}</td>` : ""}
            </tr>
        `;
    });

    const headers = ["Date", "Time", "Title", "Type", "Room", "Details"];
    document.getElementById("event-list").innerHTML =
        buildTable(canManageEvents ? headers.concat([""]) : headers, rows);
}

// Adds an event from the form.
async function addEvent(event) {
    event.preventDefault();

    const entry = {
        title: field("ev-title"),
        kind: field("ev-kind"),
        event_date: field("ev-date"),
        start_time: field("ev-start") || null,
        end_time: field("ev-end") || null,
        room_id: field("ev-room") || null,
        details: field("ev-details"),
        created_by: currentUserId
    };

    if (entry.start_time && entry.end_time && entry.end_time <= entry.start_time) {
        showStatus("event-status", "The end time must be after the start time.", true);
        return;
    }

    if (entry.room_id) {
        if (!entry.start_time || !entry.end_time) {
            showStatus("event-status", "Set a start and end time to book a room.", true);
            return;
        }

        const { data: rooms, error: checkError } = await supabaseClient.rpc("room_availability", {
            p_date: entry.event_date,
            p_start: entry.start_time,
            p_end: entry.end_time
        });

        if (checkError) {
            showStatus("event-status", "Could not check the room. Please try again.", true);
            return;
        }

        const chosen = rooms.find(function (room) {
            return room.room_id === entry.room_id;
        });

        if (!chosen) {
            showStatus("event-status", "That room is not open for booking.", true);
            return;
        }

        if (!chosen.is_free) {
            showStatus("event-status", chosen.name + " is already occupied at that time.", true);
            return;
        }
    }

    const { error } = await supabaseClient.from("events").insert(entry);

    if (error) {
        showStatus("event-status", "Could not add the event. Please try again.", true);
        return;
    }

    document.getElementById("event-form").reset();
    showStatus("event-status", "Event added.", false);
    loadMonthEvents();
}

// Teacher: lets a student add events (grant_event_access database function).
async function grantAccess(event) {
    event.preventDefault();

    const { data, error } = await supabaseClient.rpc("grant_event_access", {
        p_email: field("delegate-email")
    });

    if (error) {
        showStatus("delegate-status", error.message, true);
        return;
    }

    document.getElementById("delegate-form").reset();
    showStatus("delegate-status", data + " can now add events.", false);
    loadDelegates();
}

// Teacher: lists students who may add events.
async function loadDelegates() {
    const list = document.getElementById("delegate-list");
    const { data, error } = await supabaseClient.rpc("event_manager_list");

    if (error) {
        list.innerHTML = `<p class="empty">Could not load the list.</p>`;
        return;
    }

    const rows = data.map(function (row) {
        return `
            <tr>
                <td>${safe(row.full_name)}</td>
                <td>${safe(row.role)}</td>
                <td><button class="danger" data-evrevoke="${row.user_id}">Remove access</button></td>
            </tr>
        `;
    });

    list.innerHTML = buildTable(["Name", "Role", ""], rows);
}

// Draws the next few events into an element (used by the dashboard).
async function loadUpcomingEvents(targetId) {
    const box = document.getElementById(targetId);
    const today = new Date().toLocaleDateString("en-CA");

    const { data, error } = await supabaseClient
        .from("events")
        .select("*, rooms(name, building)")
        .gte("event_date", today)
        .order("event_date", { ascending: true })
        .order("start_time", { ascending: true })
        .limit(8);

    if (error) {
        box.innerHTML = `<p class="empty">Could not load events.</p>`;
        return;
    }

    const rows = data.map(function (row) {
        return `
            <tr>
                <td>${row.event_date}</td>
                <td>${eventTime(row)}</td>
                <td>${safe(row.title)}</td>
                <td>${row.kind}</td>
                <td>${row.rooms ? roomLabel(row.rooms) : ""}</td>
            </tr>
        `;
    });

    box.innerHTML = buildTable(["Date", "Time", "Event", "Type", "Room"], rows);
}

// Remove an event (data-evdel) or take back a student's access (data-evrevoke).
document.addEventListener("click", async function (event) {
    const remove = event.target.closest("[data-evdel]");

    if (remove) {
        if (!await askConfirm("Remove this event?")) {
            return;
        }

        const { error } = await supabaseClient.from("events").delete().eq("id", remove.dataset.evdel);

        if (error) {
            toast("Could not remove the event. Please try again.");
            return;
        }

        loadMonthEvents();
        return;
    }

    const revoke = event.target.closest("[data-evrevoke]");

    if (revoke) {
        if (!await askConfirm("Remove this person's access to add events?")) {
            return;
        }

        const { error } = await supabaseClient
            .from("event_managers")
            .delete()
            .eq("user_id", revoke.dataset.evrevoke);

        if (error) {
            toast("Could not remove access. Please try again.");
            return;
        }

        loadDelegates();
    }
});