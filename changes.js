// changes.js: schedule changes (suspensions, room changes, time changes) and today's adjusted timetable.

// The kinds of change a teacher can post.
const CHANGE_KINDS = ["Suspension", "Room change", "Time change"];

// Classes shown in the change form for the chosen date.
let changeSchedules = [];

// Finds the change that applies to a scheduled class: a suspension wins, otherwise the newest room or time change.
function activeChange(row, changes) {
    const latest = changes.slice().sort(function (a, b) {
        return b.created_at.localeCompare(a.created_at);
    });

    const suspension = latest.find(function (c) {
        return c.kind === "Suspension" && (c.schedule_id === row.id || (!c.schedule_id && (!c.section || c.section === row.section)));
    });

    const edit = latest.find(function (c) {
        return c.schedule_id === row.id && c.kind !== "Suspension";
    });

    return {
        suspension: suspension || null,
        edit: edit || null,
        start: edit && edit.new_start ? edit.new_start : row.start_time,
        end: edit && edit.new_end ? edit.new_end : row.end_time,
        room: edit && edit.rooms ? edit.rooms : row.rooms
    };
}

// Draws today's classes into an element with any changes applied (also used by the dashboard).
async function loadTodaySchedule(targetId) {
    const box = document.getElementById(targetId);

    if (!box) {
        return;
    }

    const teacher = currentRole === "teacher";
    const today = new Date().toLocaleDateString("en-CA");
    const day = WEEKDAYS[new Date().getDay()];

    const results = await Promise.all([
        supabaseClient.from("schedules").select("*, rooms(name, building)").eq("day", day),
        supabaseClient.from("schedule_changes").select("*, rooms(name, building)").eq("change_date", today)
    ]);

    if (results[0].error) {
        box.innerHTML = `<p class="empty">Could not load today's classes.</p>`;
        return;
    }

    const changes = results[1].data || [];

    const banners = changes
        .filter(function (c) { return c.kind === "Suspension" && !c.schedule_id && !c.section; })
        .map(function (c) {
            return `<div class="notice-bar">Classes are suspended today${c.reason ? ": " + safe(c.reason) : "."}</div>`;
        }).join("");

    if (results[0].data.length === 0) {
        box.innerHTML = banners + `<p class="empty">No classes today.</p>`;
        return;
    }

    const items = results[0].data.map(function (row) {
        return { row: row, state: activeChange(row, changes) };
    });

    items.sort(function (a, b) {
        return a.state.start.localeCompare(b.state.start);
    });

    const rows = items.map(function (item) {
        const row = item.row;
        const state = item.state;
        const time = shortTime(state.start) + " to " + shortTime(state.end);
        const note = state.suspension
            ? `<span class="badge rejected">Suspended</span>${state.suspension.reason ? ` <span class="hint">${safe(state.suspension.reason)}</span>` : ""}`
            : (state.edit ? `<span class="badge new">Changed</span>` : "");
        const cls = state.suspension ? "strike" : "";

        return `
            <tr${state.suspension ? ` class="suspended"` : ""}>
                <td><span class="${cls}">${time}</span></td>
                <td><span class="${cls}">${safe(row.subject)}</span> ${note}</td>
                ${teacher ? `<td>${safe(row.section)}</td>` : ""}
                <td><span class="${cls}">${roomLabel(state.room)}</span></td>
            </tr>
        `;
    });

    const headers = teacher ? ["Time", "Subject", "Section", "Room"] : ["Time", "Subject", "Room"];
    box.innerHTML = banners + buildTable(headers, rows);
}

// Draws the Schedule changes page: the form for teachers and the list of changes.
async function renderChanges() {
    const content = document.getElementById("main-content");
    const teacher = currentRole === "teacher";
    const today = new Date().toLocaleDateString("en-CA");

    content.innerHTML = `
        <h2>Schedule Changes</h2>
        <p>${teacher
            ? "Suspend classes or move a class to another room or time. Rooms are freed or blocked automatically in the room checker and the campus map."
            : "Class suspensions and changes announced by your school."}</p>

        ${teacher ? `
        <form id="change-form" class="grid-form">
            <label>Date <input type="date" id="chg-date" value="${today}" required></label>
            <select id="chg-kind">${CHANGE_KINDS.map(function (k) { return `<option>${k}</option>`; }).join("")}</select>
            <select id="chg-target"></select>
            <select id="chg-room" style="display:none"></select>
            <label id="chg-start-wrap" style="display:none">New start <input type="time" id="chg-start"></label>
            <label id="chg-end-wrap" style="display:none">New end <input type="time" id="chg-end"></label>
            <select id="chg-event"></select>
            <input type="text" id="chg-reason" placeholder="Valid Reason">
            <button type="submit">Announce change</button>
        </form>
        <p id="change-status" class="status"></p>
        ` : ""}

        <div id="change-list"></div>
    `;

    if (teacher) {
        const rooms = await getRooms();
        document.getElementById("chg-room").innerHTML = roomOptions(rooms);
        document.getElementById("chg-date").addEventListener("change", refreshChangeForm);
        document.getElementById("chg-kind").addEventListener("change", refreshChangeForm);
        document.getElementById("change-form").addEventListener("submit", addChange);
        await refreshChangeForm();
    }

    loadChangeList("change-list", teacher);
}

// Refreshes the change form's class list for the chosen date and kind of change.
async function refreshChangeForm() {
    const date = field("chg-date");
    const kind = field("chg-kind");
    const day = WEEKDAYS[new Date(date + "T00:00:00").getDay()];

    const { data } = await supabaseClient
        .from("schedules")
        .select("id, subject, section, start_time, end_time")
        .eq("day", day)
        .order("start_time");

    changeSchedules = data || [];

    let options = "";

    if (kind === "Suspension") {
        options += `<option value="all">Whole school</option>`;

        const sections = changeSchedules.map(function (s) { return s.section; }).filter(function (value, index, list) {
            return list.indexOf(value) === index;
        });

        sections.forEach(function (section) {
            options += `<option value="section:${safe(section)}">All of ${safe(section)}</option>`;
        });
    }

    options += changeSchedules.map(function (s) {
        return `<option value="class:${s.id}">${safe(s.subject)} (${safe(s.section)}) ${shortTime(s.start_time)}</option>`;
    }).join("");

    document.getElementById("chg-target").innerHTML = options || `<option value="">No classes on that day</option>`;
    document.getElementById("chg-room").style.display = kind === "Room change" ? "" : "none";
    document.getElementById("chg-start-wrap").style.display = kind === "Time change" ? "" : "none";
    document.getElementById("chg-end-wrap").style.display = kind === "Time change" ? "" : "none";

    const { data: events } = await supabaseClient.from("events").select("id, title").eq("event_date", date);

    document.getElementById("chg-event").innerHTML =
        `<option value="">No linked event</option>` +
        (events || []).map(function (e) { return `<option value="${e.id}">${safe(e.title)}</option>`; }).join("");
}

// Saves a schedule change from the form.
async function addChange(event) {
    event.preventDefault();

    const kind = field("chg-kind");
    const target = field("chg-target");

    if (!target) {
        showStatus("change-status", "There is nothing to change on that day.", true);
        return;
    }

    const entry = {
        change_date: field("chg-date"),
        kind: kind,
        section: null,
        schedule_id: null,
        new_room_id: null,
        new_start: null,
        new_end: null,
        reason: field("chg-reason"),
        event_id: field("chg-event") || null,
        created_by: currentUserId,
        author_name: currentProfile.full_name
    };

    if (target.indexOf("section:") === 0) {
        entry.section = target.slice(8);
    } else if (target.indexOf("class:") === 0) {
        entry.schedule_id = target.slice(6);
    }

    if (kind === "Room change") {
        entry.new_room_id = field("chg-room");
        const scheduled = changeSchedules.find(function (s) { return s.id === entry.schedule_id; });

        const { data: rooms, error: checkError } = await supabaseClient.rpc("room_availability", {
            p_date: entry.change_date,
            p_start: shortTime(scheduled.start_time),
            p_end: shortTime(scheduled.end_time)
        });

        if (checkError) {
            showStatus("change-status", "Could not check the room. Please try again.", true);
            return;
        }

        const chosen = rooms.find(function (room) { return room.room_id === entry.new_room_id; });

        if (!chosen || !chosen.is_free) {
            showStatus("change-status", "That room is occupied at the class time. Pick another room.", true);
            return;
        }
    }

    if (kind === "Time change") {
        entry.new_start = field("chg-start");
        entry.new_end = field("chg-end");

        if (!entry.new_start || !entry.new_end || entry.new_end <= entry.new_start) {
            showStatus("change-status", "Set a new start time and an end time after it.", true);
            return;
        }
    }

    const { error } = await supabaseClient.from("schedule_changes").insert(entry);

    if (error) {
        showStatus("change-status", "Could not save the change. Please try again.", true);
        return;
    }

    document.getElementById("change-form").reset();
    showStatus("change-status", "Change announced.", false);
    await refreshChangeForm();
    loadChangeList("change-list", true);
}

// Loads and draws the list of schedule changes. teacher adds remove buttons.
async function loadChangeList(targetId, teacher) {
    const box = document.getElementById(targetId);

    if (!box) {
        return;
    }

    const today = new Date().toLocaleDateString("en-CA");

    const { data, error } = await supabaseClient
        .from("schedule_changes")
        .select("*, schedules(subject, section), rooms(name, building), events(title)")
        .gte("change_date", today)
        .order("change_date", { ascending: true })
        .order("created_at", { ascending: false });

    if (error) {
        box.innerHTML = `<p class="empty">Could not load schedule changes.</p>`;
        return;
    }

    if (data.length === 0) {
        box.innerHTML = `<p class="empty">No upcoming schedule changes.</p>`;
        return;
    }

    const rows = data.map(function (row) {
        const who = row.schedules
            ? safe(row.schedules.subject) + " (" + safe(row.schedules.section) + ")"
            : (row.section ? "All of " + safe(row.section) : "Whole school");

        let detail = "No class";
        if (row.kind === "Room change") {
            detail = "Moved to " + roomLabel(row.rooms);
        } else if (row.kind === "Time change") {
            detail = "New time " + shortTime(row.new_start) + " to " + shortTime(row.new_end);
        }

        return `
            <tr>
                <td>${row.change_date}</td>
                <td><span class="badge ${row.kind === "Suspension" ? "rejected" : "new"}">${row.kind}</span></td>
                <td>${who}</td>
                <td>${detail}</td>
                <td>${safe(row.reason)}</td>
                <td>${row.events ? safe(row.events.title) : ""}</td>
                ${teacher ? `<td><button class="danger" data-chg-del="${row.id}">Remove</button></td>` : ""}
            </tr>
        `;
    });

    const headers = ["Date", "Type", "Applies to", "Details", "Reason", "Event"];
    box.innerHTML = buildTable(teacher ? headers.concat([""]) : headers, rows);
}

// Remove a change (data-chg-del).
document.addEventListener("click", async function (event) {
    const remove = event.target.closest("[data-chg-del]");

    if (!remove) {
        return;
    }

    if (!await askConfirm("Remove this change? The class goes back to its normal schedule.")) {
        return;
    }

    const { error } = await supabaseClient.from("schedule_changes").delete().eq("id", remove.dataset.chgDel);

    if (error) {
        toast("Could not remove the change. Please try again.");
        return;
    }

    loadChangeList("change-list", true);
});