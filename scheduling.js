// scheduling.js: class schedules, exam schedules and rooms (free-room finder and room manager).
// Also defines small helpers that every other page uses: safe, field, shortTime, showStatus, buildTable,
// roomOptions and roomLabel. It is loaded right after script.js so these exist for the later scripts.

// School days offered when adding a class schedule.
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];

// ======================================================================
// Shared helpers
// ======================================================================
// Escapes text for HTML so user input is shown as text, never run as code.
function safe(value) {
    const element = document.createElement("span");
    element.textContent = value == null ? "" : value;
    return element.innerHTML;
}

// Trimmed value of the input with this id.
function field(id) {
    return document.getElementById(id).value.trim();
}

// "13:30:00" becomes "13:30".
function shortTime(value) {
    return value ? value.slice(0, 5) : "";
}

// Display form of a time: "13:30" or "13:30:00" -> "1:30 PM". Use shortTime() for comparisons, not this.
function time12(value) {
    const hm = shortTime(value);
    if (!/^\d{1,2}:\d{2}$/.test(hm)) {
        return hm;
    }
    const [h, m] = hm.split(":").map(Number);
    return (h % 12 || 12) + ":" + String(m).padStart(2, "0") + (h < 12 ? " AM" : " PM");
}

// True when two time ranges overlap (used to spot room clashes).
function overlaps(startA, endA, startB, endB) {
    return startA < endB && endA > startB;
}

// Writes a status message under a form, styled as good or bad.
function showStatus(id, text, isError) {
    const element = document.getElementById(id);
    if (!element) {
        return;
    }
    element.textContent = text;
    element.className = "status " + (isError ? "bad" : "good");
}

// Builds an HTML table from column headings and already-built <tr> rows.
function buildTable(headers, rows) {
    if (rows.length === 0) {
        return `<p class="empty">Nothing to show yet.</p>`;
    }
    return `
        <div class="table-wrap">
            <table>
                <thead><tr>${headers.map(function (h) { return `<th>${h}</th>`; }).join("")}</tr></thead>
                <tbody>${rows.join("")}</tbody>
            </table>
        </div>
    `;
}

// <option> list of rooms for a select menu.
function roomOptions(rooms) {
    return rooms.map(function (room) {
        return `<option value="${room.id}">${safe(room.name)}</option>`;
    }).join("");
}

// Room name with its building, or "To be announced" when no room is set.
function roomLabel(room) {
    if (!room) {
        return "To be announced";
    }
    return safe(room.name) + (room.building ? " (" + safe(room.building) + ")" : "");
}

// All rooms, sorted by name.
async function getRooms() {
    const { data } = await supabaseClient.from("rooms").select("*").order("name");
    return data || [];
}

// ======================================================================
// Class schedules
// ======================================================================
// Class schedule page: teachers get a form to add classes; everyone sees the timetable.
async function renderSchedules() {
    const content = document.getElementById("main-content");
    const teacher = currentRole === "teacher";

    content.innerHTML = `
        <h2>Class Schedules</h2>
        <p>${teacher ? "Add, review and remove class schedules." : "Your weekly classes and assigned rooms."}</p>
        <p style="margin-top:12px"><button type="button" class="ghost" onclick="showPage('map')">Open campus map</button></p>
        ${teacher ? `
        <form id="schedule-form" class="grid-form">
            <input type="text" id="sch-subject" placeholder="Subject" required>
            <input type="text" id="sch-section" placeholder="Section" required>
            <select id="sch-day">${DAYS.map(function (d) { return `<option>${d}</option>`; }).join("")}</select>
            <select id="sch-room" required></select>
            <label>Start <input type="time" id="sch-start" required></label>
            <label>End <input type="time" id="sch-end" required></label>
            <button type="submit">Add schedule</button>
        </form>
        <p id="schedule-status" class="status"></p>
        ` : ""}
        <div id="schedule-list"></div>
        ${teacher ? "" : `<h3 class="sub">Exam rooms</h3><div id="exam-list"></div>`}
        <h3 class="sub">Schedule changes</h3>
        <div id="schedule-changes"></div>

        <h3 class="sub">Upcoming events</h3>
        <div id="upcoming-events"></div>
    `;

    if (teacher) {
        const rooms = await getRooms();
        document.getElementById("sch-room").innerHTML =
            rooms.length ? roomOptions(rooms) : `<option value="">Add rooms first</option>`;
        document.getElementById("schedule-form").addEventListener("submit", addSchedule);
    }

    await loadSchedules();

    if (!teacher) {
        await loadExams("exam-list", false);
    }

    loadChangeList("schedule-changes", false);
    loadUpcomingEvents("upcoming-events");
}

// Adds a class to the timetable after checking the room is free at that time.
async function addSchedule(event) {
    event.preventDefault();

    const entry = {
        subject: field("sch-subject"),
        section: field("sch-section"),
        day: field("sch-day"),
        room_id: field("sch-room"),
        start_time: field("sch-start"),
        end_time: field("sch-end"),
        teacher_name: currentProfile.full_name
    };

    if (entry.end_time <= entry.start_time) {
        showStatus("schedule-status", "The end time must be after the start time.", true);
        return;
    }

    const { data: existing } = await supabaseClient
        .from("schedules")
        .select("subject, section, start_time, end_time")
        .eq("room_id", entry.room_id)
        .eq("day", entry.day);

    const clash = (existing || []).find(function (item) {
        return overlaps(entry.start_time, entry.end_time, shortTime(item.start_time), shortTime(item.end_time));
    });

    if (clash) {
        showStatus(
            "schedule-status",
            "That room is already used by " + clash.subject + " (" + clash.section + ") from " +
            time12(clash.start_time) + " to " + time12(clash.end_time) + ".",
            true
        );
        return;
    }

    const { error } = await supabaseClient.from("schedules").insert(entry);

    if (error) {
        showStatus("schedule-status", "Could not add the schedule. Please try again.", true);
        return;
    }

    document.getElementById("schedule-form").reset();
    showStatus("schedule-status", "Schedule added.", false);
    loadSchedules();
}

// Loads and draws the class timetable.
async function loadSchedules() {
    const teacher = currentRole === "teacher";
    const list = document.getElementById("schedule-list");

    const { data, error } = await supabaseClient
        .from("schedules")
        .select("*, rooms(name, building)");

    if (error) {
        list.innerHTML = `<p class="empty">Could not load schedules.</p>`;
        return;
    }

    data.sort(function (a, b) {
        return DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || a.start_time.localeCompare(b.start_time);
    });

    const rows = data.map(function (row) {
        return `
            <tr>
                <td>${row.day}</td>
                <td>${time12(row.start_time)} to ${time12(row.end_time)}</td>
                <td>${safe(row.subject)}</td>
                <td>${safe(row.section)}</td>
                <td>${safe(row.teacher_name)}</td>
                <td>${roomLabel(row.rooms)}</td>
                ${teacher ? `<td><button class="danger" data-delete="schedules" data-id="${row.id}">Remove</button></td>` : ""}
            </tr>
        `;
    });

    const headers = ["Day", "Time", "Subject", "Section", "Teacher", "Room"];
    list.innerHTML = buildTable(teacher ? headers.concat([""]) : headers, rows);
}

// ======================================================================
// Exam schedules
// ======================================================================
// Exam rooms page: teachers can add exams; everyone sees the exam list.
async function renderExams() {
    const content = document.getElementById("main-content");

    content.innerHTML = `
        <h2>Exam Rooms</h2>
        <p>Assign a room to each examination. Rooms that are already taken at that time are blocked.</p>
        <form id="exam-form" class="grid-form">
            <input type="text" id="exam-subject" placeholder="Subject" required>
            <input type="text" id="exam-section" placeholder="Section" required>
            <input type="text" id="exam-proctor" placeholder="Proctor">
            <select id="exam-room" required></select>
            <label>Date <input type="date" id="exam-date" required></label>
            <label>Start <input type="time" id="exam-start" required></label>
            <label>End <input type="time" id="exam-end" required></label>
            <button type="submit">Assign room</button>
        </form>
        <p id="exam-status" class="status"></p>
        <div id="exam-list"></div>
    `;

    const rooms = await getRooms();
    document.getElementById("exam-room").innerHTML =
        rooms.length ? roomOptions(rooms) : `<option value="">Add rooms first</option>`;
    document.getElementById("exam-form").addEventListener("submit", addExam);

    await loadExams("exam-list", true);
}

// Adds an exam after checking the room is free on that date and time.
async function addExam(event) {
    event.preventDefault();

    const entry = {
        subject: field("exam-subject"),
        section: field("exam-section"),
        proctor: field("exam-proctor"),
        room_id: field("exam-room"),
        exam_date: field("exam-date"),
        start_time: field("exam-start"),
        end_time: field("exam-end")
    };

    if (entry.end_time <= entry.start_time) {
        showStatus("exam-status", "The end time must be after the start time.", true);
        return;
    }

    const { data: rooms, error: checkError } = await supabaseClient.rpc("room_availability", {
        p_date: entry.exam_date,
        p_start: entry.start_time,
        p_end: entry.end_time
    });

    if (checkError) {
        showStatus("exam-status", "Could not check the room. Please try again.", true);
        return;
    }

    const chosen = rooms.find(function (room) {
        return room.room_id === entry.room_id;
    });

    if (chosen && !chosen.is_free) {
        showStatus("exam-status", chosen.name + " is already occupied at that time. Pick another room or time.", true);
        return;
    }

    const { error } = await supabaseClient.from("exam_assignments").insert(entry);

    if (error) {
        showStatus("exam-status", "Could not assign the room. Please try again.", true);
        return;
    }

    document.getElementById("exam-form").reset();
    showStatus("exam-status", "Room assigned.", false);
    loadExams("exam-list", true);
}

// Loads and draws exams into the given element. teacher adds remove buttons.
async function loadExams(targetId, teacher) {
    const list = document.getElementById(targetId);

    const { data, error } = await supabaseClient
        .from("exam_assignments")
        .select("*, rooms(name, building)");

    if (error) {
        list.innerHTML = `<p class="empty">Could not load exam rooms.</p>`;
        return;
    }

    data.sort(function (a, b) {
        return (a.exam_date + a.start_time).localeCompare(b.exam_date + b.start_time);
    });

    const rows = data.map(function (row) {
        return `
            <tr>
                <td>${row.exam_date}</td>
                <td>${time12(row.start_time)} to ${time12(row.end_time)}</td>
                <td>${safe(row.subject)}</td>
                <td>${safe(row.section)}</td>
                <td>${roomLabel(row.rooms)}</td>
                <td>${safe(row.proctor)}</td>
                ${teacher ? `<td><button class="danger" data-delete="exam_assignments" data-id="${row.id}">Remove</button></td>` : ""}
            </tr>
        `;
    });

    const headers = ["Date", "Time", "Subject", "Section", "Room", "Proctor"];
    list.innerHTML = buildTable(teacher ? headers.concat([""]) : headers, rows);
}

// ======================================================================
// Rooms
// ======================================================================
// Free-room finder (and, for teachers, the room manager).
async function renderRooms() {
    const content = document.getElementById("main-content");
    const teacher = currentRole === "teacher";
    const today = new Date().toLocaleDateString("en-CA");

    content.innerHTML = `
        <h2>Room Availability</h2>
        <p>${teacher
            ? "Check which rooms are free for a date and time, and manage the room list."
            : "Check which rooms are free. You can see the rooms your school has opened to students."}</p>
        <p style="margin-top:12px"><button type="button" class="ghost" onclick="showPage('map')">Open campus map</button></p>

        <form id="availability-form" class="grid-form">
            <label>Date <input type="date" id="av-date" value="${today}" required></label>
            <label>From <input type="time" id="av-start" required></label>
            <label>Until <input type="time" id="av-end" required></label>
            <button type="submit">Check rooms</button>
        </form>
        <p id="availability-status" class="status"></p>
        <div id="availability-results"></div>

        ${teacher ? `
        <h3 class="sub">Manage rooms</h3>
        <form id="room-form" class="grid-form">
            <input type="text" id="room-name" placeholder="Room name" required>
            <input type="text" id="room-building" placeholder="Building">
            <input type="number" id="room-capacity" placeholder="Capacity" min="1">
            <label class="check"><input type="checkbox" id="room-visible" checked> Visible to students</label>
            <button type="submit">Add room</button>
        </form>
        <p id="room-status" class="status"></p>
        <div id="room-list"></div>
        ` : ""}
    `;

    document.getElementById("availability-form").addEventListener("submit", checkAvailability);

    if (teacher) {
        document.getElementById("room-form").addEventListener("submit", addRoom);
        loadRoomManager();
    }
}

// Finds rooms with no class or exam in the chosen day and time range.
async function checkAvailability(event) {
    event.preventDefault();

    const start = field("av-start");
    const end = field("av-end");
    const results = document.getElementById("availability-results");

    if (end <= start) {
        showStatus("availability-status", "The end time must be after the start time.", true);
        return;
    }

    showStatus("availability-status", "Checking rooms...", false);

    const date = field("av-date");
    const day = WEEKDAYS[new Date(date + "T00:00:00").getDay()];

    const [availability, changesResult, schedulesResult] = await Promise.all([
        supabaseClient.rpc("room_availability", {
        p_date: field("av-date"),
        p_start: start,
        p_end: end
        }),
        supabaseClient
            .from("schedule_changes")
            .select("*")
            .eq("change_date", date)
            .eq("kind", "Suspension"),
        supabaseClient
            .from("schedules")
            .select("id, room_id, section")
            .eq("day", day)
    ]);

    const data = availability.data;
    const error = availability.error;
    const suspensions = changesResult.data || [];
    const schedules = schedulesResult.data || [];

    if (error) {
        showStatus("availability-status", "Could not check the rooms. Please try again.", true);
        return;
    }

    const wholeSchoolSuspension = suspensions.find(function (change) {
        return !change.schedule_id && !change.section;
    });

    data.forEach(function (room) {
        room.is_suspended = Boolean(wholeSchoolSuspension) || schedules.some(function (schedule) {
            if (schedule.room_id !== room.room_id) {
                return false;
            }
            return suspensions.some(function (change) {
                return (change.schedule_id && change.schedule_id === schedule.id)
                    || (change.section && change.section === schedule.section);
            });
        });
    });

    const freeCount = data.filter(function (room) { return room.is_free && !room.is_suspended; }).length;
    showStatus("availability-status", freeCount + " of " + data.length + " rooms are free.", false);

    if (data.length === 0) {
        results.innerHTML = `<p class="empty">No rooms to show.</p>`;
        return;
    }

    results.innerHTML = `<div class="room-grid">${data.map(function (room) {
        const details = [room.building, room.capacity ? room.capacity + " seats" : ""].filter(Boolean).join(", ");
        return `
            <div class="room-card ${room.is_suspended ? "suspended" : (room.is_free ? "free" : "busy")}">
                <strong>${safe(room.name)}</strong>
                <span>${safe(details)}</span>
                <em>${room.is_suspended ? "Suspended / unavailable" : (room.is_free ? "Free" : "Occupied")}</em>
            </div>
        `;
    }).join("")}</div>`;
}

// Teacher: adds a room.
async function addRoom(event) {
    event.preventDefault();

    const capacity = field("room-capacity");

    const { error } = await supabaseClient.from("rooms").insert({
        name: field("room-name"),
        building: field("room-building"),
        capacity: capacity ? Number(capacity) : null,
        student_visible: document.getElementById("room-visible").checked
    });

    if (error) {
        showStatus("room-status", "Could not add the room. The name may already exist.", true);
        return;
    }

    document.getElementById("room-form").reset();
    document.getElementById("room-visible").checked = true;
    showStatus("room-status", "Room added.", false);
    loadRoomManager();
}

// Teacher: lists rooms with a button to show or hide each one from students.
async function loadRoomManager() {
    const list = document.getElementById("room-list");
    const rooms = await getRooms();

    const rows = rooms.map(function (room) {
        return `
            <tr>
                <td>${safe(room.name)}</td>
                <td>${safe(room.building)}</td>
                <td>${room.capacity || ""}</td>
                <td><button class="ghost" data-toggle-room="${room.id}" data-visible="${room.student_visible}">
                    ${room.student_visible ? "Shown to students" : "Hidden from students"}
                </button></td>
                <td><button class="danger" data-delete="rooms" data-id="${room.id}">Remove</button></td>
            </tr>
        `;
    });

    list.innerHTML = buildTable(["Room", "Building", "Capacity", "Student access", ""], rows);
}

// Clicks on this page: show/hide a room for students (data-toggle-room) and remove rows (data-delete).
document.addEventListener("click", async function (event) {
    const toggle = event.target.closest("[data-toggle-room]");

    if (toggle) {
        const { error } = await supabaseClient
            .from("rooms")
            .update({ student_visible: toggle.dataset.visible !== "true" })
            .eq("id", toggle.dataset.toggleRoom);

        if (error) {
            toast("Could not update the room. Please try again.");
            return;
        }

        loadRoomManager();
        return;
    }

    const remove = event.target.closest("[data-delete]");

    if (!remove) {
        return;
    }

    if (!await askConfirm("Remove this entry?")) {
        return;
    }

    const table = remove.dataset.delete;
    const { error } = await supabaseClient.from(table).delete().eq("id", remove.dataset.id);

    if (error) {
        toast("Could not remove it. It may still be used by a schedule or exam.");
        return;
    }

    if (table === "schedules") {
        loadSchedules();
    } else if (table === "exam_assignments") {
        loadExams("exam-list", true);
    } else {
        loadRoomManager();
    }
});