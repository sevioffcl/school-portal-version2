/*
 * classes.js: the Classes page of the school portal.
 *
 * Teachers create classes and subjects, post tasks and announcements, take attendance,
 * enter scores and choose class officers. Students join one class with a code, see its
 * tasks and updates, and mark tasks as done.
 *
 * Shared helpers used here but defined in other files: supabaseClient, currentUserId,
 * currentRole, currentProfile, currentPage, toast, askConfirm (script.js);
 * field, safe, shortTime, showStatus, roomLabel (scheduling.js); safeAttr (planner.js).
 *
 * Sections in this file:
 *   1. Settings and page state
 *   2. Small helpers (dates, labels, badges, loading and empty states)
 *   3. Class list page (classes, subjects, schedule)
 *   4. Class workspace (overview, assignments, subjects, attendance, officers, teachers)
 *   5. Subject workspace (one subject across several classes)
 *   6. Announcements
 *   7. Click handling for the whole page
 */

// ======================================================================
// 1. Settings and page state
// ======================================================================
// Attendance choices, in the order they appear on the attendance sheet.
const ATTENDANCE_STATUS = ["Present", "Late", "Absent", "Excused"];
// Number of colour themes for class cards (ctone-0 to ctone-4 in style.css).
const CLASS_TONES = 5;
// Short month names for the date blocks on tasks.
const CLASS_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// [stored value, label]; values match what the earlier version saved in assignments.task_type.
const TASK_TYPES = [["Assignment", "Assignment"], ["Activity", "Activity"], ["Quiz", "Practice quiz"], ["Exam", "Exam reviewer"], ["Performance Task", "Performance task"]];
// Suggested officer titles. Teachers can still type any title.
const OFFICER_TITLES = ["President", "Vice President", "Secretary", "Treasurer", "Auditor", "Public Information Officer", "Sergeant-at-Arms"];

// Class list page: the classes this user can see, and how the list is searched, filtered and sorted.
let classCache = [];
// Student only: their class_members row per class id (officer status and permissions).
let classMemberships = {};
let classQuery = "";
let classFilter = "all";
let classSort = "newest";

// Class workspace: the open class, what this user may do in it, and the visible section.
let openClass = null;
let classAccess = null;
let classSection = "overview";
// Tasks of the open class (null until loaded) and this student's scores by task id.
let classTasks = null;
let classScores = {};
// Search, due-date filter and subject filter on the Assignments section.
let classTaskFilter = "all";
let classTaskQuery = "";
let classTaskSubject = "all";
// Subjects linked to the open class.
let classSubjects = [];
let classDone = null;        // student: Set of assignment ids they marked done; null = could not load
let classDoneCounts = null;  // teacher: { assignment_id: students done }; null = could not load
// Teacher: number of students in the open class, used for completion percentages.
let classStudentCount = 0;
// Announcements currently on screen, kept so one can be edited in place.
let classAnnRows = [];

// Subjects: the teacher's own subjects, the open subject workspace, and its visible section.
let mySubjects = [];
let openSubject = null;
let subjectSection = "overview";

// ======================================================================
// 2. Small helpers
// ======================================================================
// Makes a random 6-character class code. Leaves out look-alike characters (0/O, 1/I) so codes are easy to read aloud.
function makeCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    return Array.from(bytes).map(function (b) {
        return chars[b % chars.length];
    }).join("");
}


// Returns an SVG icon from the sprite in index.html, e.g. classIcon("trash").
function classIcon(name) {
    return `<svg class="ico" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

// Picks a stable colour theme for a class or subject from its id, so it always gets the same colour.
function classTone(id) {
    let hash = 0;
    for (const ch of String(id)) {
        hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    }
    return "ctone-" + (hash % CLASS_TONES);
}

// Two-letter initials for avatars: first letters of the first two words, or the first two letters of one word.
function classInitials(name) {
    const words = String(name || "?").trim().split(/\s+/).filter(Boolean);
    const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] || "?").slice(0, 2);
    return letters.toUpperCase();
}

// "1 task", "3 tasks", "2 classes": a number with its word, plural when needed.
function classPlural(count, word) {
    return count + " " + word + (count === 1 ? "" : /s$/.test(word) ? "es" : "s");
}

// Today's date as YYYY-MM-DD in the user's own time zone.
function classTodayString() {
    return new Date().toLocaleDateString("en-CA");
}

// Whole days from today until a YYYY-MM-DD date (negative when the date has passed).
function classDaysUntil(dateString) {
    const due = new Date(dateString + "T00:00:00");
    const today = new Date(classTodayString() + "T00:00:00");
    return Math.round((due - today) / 86400000);
}

// Describes a due date: a key for styling and filters, a label such as "Due tomorrow", a badge colour and the days left.
function classDue(dateString) {
    if (!dateString) {
        return { key: "none", label: "No due date", badge: "", days: null };
    }

    const days = classDaysUntil(dateString);

    if (days < 0) {
        return { key: "overdue", label: "Overdue by " + classPlural(-days, "day"), badge: "rejected", days: days };
    }
    if (days === 0) {
        return { key: "soon", label: "Due today", badge: "pending", days: days };
    }
    if (days === 1) {
        return { key: "soon", label: "Due tomorrow", badge: "pending", days: days };
    }
    if (days <= 7) {
        return { key: "soon", label: "Due in " + days + " days", badge: "pending", days: days };
    }
    return { key: "later", label: "Due " + classNiceDate(dateString), badge: "in-review", days: days };
}

// Display name for a stored task type, e.g. "Quiz" becomes "Practice quiz".
function taskTypeLabel(value) {
    const type = TASK_TYPES.find(function (t) { return t[0] === value; });
    return type ? type[1] : value || "Assignment";
}

// The <option> list for the task type menu.
function taskTypeOptions() {
    return TASK_TYPES.map(function (t) {
        return `<option value="${safeAttr(t[0])}">${safe(t[1])}</option>`;
    }).join("");
}

// The due badge text, with the due time when one is set.
function taskDueText(task, due) {
    return due.label + (task.due_date && task.due_time ? " at " + time12(String(task.due_time)) : "");
}

// Formats YYYY-MM-DD as a readable date, e.g. "Dec 4, 2026".
function classNiceDate(dateString) {
    return new Date(dateString + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

// The small month/day block shown on the left of a task.
function classDateBlock(dateString) {
    if (!dateString) {
        return `<div class="ctask-date" aria-hidden="true"><span>No</span><b>–</b></div>`;
    }
    const parts = dateString.split("-");
    return `<div class="ctask-date" aria-hidden="true"><span>${CLASS_MONTHS[Number(parts[1]) - 1]}</span><b>${Number(parts[2])}</b></div>`;
}

// This user's role in a class: owner or co (teachers), officer or member (students).
function classRoleOf(item) {
    if (currentRole === "teacher") {
        return item.owner_id === currentUserId ? "owner" : "co";
    }
    const member = classMemberships[item.id];
    return member && member.is_officer ? "officer" : "member";
}

// Readable role name; officers show their own title when they have one.
function classRoleLabel(item) {
    const role = classRoleOf(item);
    if (role === "owner") {
        return "Owner";
    }
    if (role === "co") {
        return "Co-teacher";
    }
    if (role === "officer") {
        const member = classMemberships[item.id];
        return member && member.officer_title ? member.officer_title : "Class officer";
    }
    return "Member";
}

// The role as a coloured badge.
function classRoleBadge(item) {
    const styles = { owner: "approved", co: "in-review", officer: "pending", member: "" };
    return `<span class="badge ${styles[classRoleOf(item)]}">${safe(classRoleLabel(item))}</span>`;
}

// A centred message box for empty and error states, with an optional button.
function classState(kind, icon, title, text, action) {
    return `
        <div class="class-state ${kind}">
            ${classIcon(icon)}
            <strong>${title}</strong>
            <p>${text}</p>
            ${action || ""}
        </div>
    `;
}

// Grey placeholder shapes shown while data loads: "cards" for the class grid, "rows" for lists.
function classSkeleton(kind, count) {
    const items = [];
    for (let i = 0; i < count; i++) {
        items.push(kind === "cards"
            ? `<div class="class-card is-skeleton"><span class="sk sk-band"></span><span class="sk sk-line w70"></span><span class="sk sk-line w40"></span></div>`
            : `<span class="sk sk-row"></span>`);
    }
    return kind === "cards"
        ? `<div class="class-grid" aria-hidden="true">${items.join("")}</div>`
        : `<div class="sk-rows" aria-hidden="true">${items.join("")}</div>`;
}

// A stacked progress bar with a legend. Each part is { key, label, value }; key picks the colour (.k-* in style.css).
function classBar(label, parts) {
    const total = parts.reduce(function (sum, part) { return sum + part.value; }, 0);

    if (!total) {
        return "";
    }

    const summary = parts.map(function (part) { return part.label + " " + part.value; }).join(", ");

    return `
        <div class="seg-bar" role="img" aria-label="${safeAttr(label + ": " + summary)}">
            ${parts.filter(function (part) { return part.value; }).map(function (part) {
                return `<span class="k-${part.key}" style="flex:${part.value}"></span>`;
            }).join("")}
        </div>
        <ul class="seg-legend">
            ${parts.map(function (part) {
                return `<li><i class="seg-dot k-${part.key}"></i>${part.label}<b>${part.value}</b></li>`;
            }).join("")}
        </ul>
    `;
}

// Copies a class code to the clipboard, or shows the code when copying is not possible.
function copyClassCode(code) {
    if (!navigator.clipboard) {
        toast("Copy is not available here. The class code is " + code + ".");
        return;
    }
    navigator.clipboard.writeText(code).then(function () {
        toast("Class code " + code + " copied.", false);
    }, function () {
        toast("Could not copy. The class code is " + code + ".");
    });
}

// Checkboxes for picking classes; read them back with pickedClasses(name).
function classPicks(name, classes, checked) {
    if (!classes.length) {
        return `<p class="hint">No classes to choose from yet.</p>`;
    }
    return classes.map(function (item) {
        return `<label class="check"><input type="checkbox" name="${name}" value="${safeAttr(item.id)}"${checked ? " checked" : ""}> ${safe(item.name)}</label>`;
    }).join("");
}

function pickedClasses(name) {
    return Array.from(document.querySelectorAll('input[name="' + name + '"]:checked')).map(function (input) {
        return input.value;
    });
}

// Fills a section picker with the teacher's sections, ticking `checkedIds`. Returns false when they could not load.
async function fillSectionPicks(boxId, name, checkedIds) {
    const sections = await getPostableClasses();
    const box = document.getElementById(boxId);
    if (!box) {
        return false;
    }
    box.setAttribute("aria-busy", "false");
    if (!sections.length) {
        box.innerHTML = `<p class="hint">Could not load your sections. This will post to this class only.</p>`;
        return false;
    }
    box.innerHTML = classPicks(name, sections, false);
    box.querySelectorAll("input").forEach(function (input) {
        // defaultChecked too, so form.reset() goes back to these ticks.
        input.checked = input.defaultChecked = checkedIds.indexOf(input.value) !== -1;
    });
    return true;
}

// Class ids of every copy of a post (rows sharing post_group), as far as this user may see.
async function postSections(table, group) {
    const { data, error } = await supabaseClient.from(table).select("class_id").eq("post_group", group);
    return error ? null : data.map(function (row) { return row.class_id; });
}

// Creates a post in the ticked sections, or makes an existing post's copies match them:
// updates every copy, adds copies for new sections, removes copies for unticked ones (after asking).
// Returns an error message, "" on success, or null when the user cancelled.
// shortcut: three requests, not one transaction; a failure part-way leaves some sections updated — move into an RPC if that matters.
async function savePostToSections(table, values, pickedIds, group, existingIds) {
    const added = pickedIds.filter(function (id) { return existingIds.indexOf(id) === -1; });
    const removed = existingIds.filter(function (id) { return pickedIds.indexOf(id) === -1; });

    if (removed.length && !await askConfirm("Remove this from " + classPlural(removed.length, "section") + "? " +
        (table === "assignments" ? "Their scores and completions go too." : "Students there will no longer see it."))) {
        return null;
    }

    // Remove first: a changed subject must not be checked against sections that are going away.
    if (removed.length) {
        const { error } = await supabaseClient.from(table).delete().eq("post_group", group).in("class_id", removed);
        if (error) {
            return "Could not remove it from the unticked sections. Please try again.";
        }
    }

    if (existingIds.length > removed.length) {
        const { data, error } = await supabaseClient.from(table).update(values).eq("post_group", group).select("id");
        if (error || !data.length) {
            return "Could not save the changes. Please try again.";
        }
    }

    if (added.length) {
        const { error } = await supabaseClient.from(table).insert(added.map(function (classId) {
            return Object.assign({}, values, { class_id: classId, post_group: group, created_by: currentUserId });
        }));
        if (error) {
            return "Could not post to the new sections. Please try again.";
        }
    }

    return "";
}

// Name of a subject linked to the open class, or "" when it is not one of them.
function subjectName(id) {
    const subject = classSubjects.find(function (s) { return s.id === id; });
    return subject ? subject.name : "";
}

// Name of a class from the loaded class list, or "Class" when it is not there.
function className(id) {
    const item = classCache.find(function (c) { return c.id === id; });
    return item ? item.name : "Class";
}

// Disables a button and shows a busy label (e.g. "Saving...") during a request, then restores it.
function setBusy(button, busy, busyText) {
    if (!button) {
        return;
    }
    if (busy) {
        button.dataset.label = button.innerHTML;
        button.disabled = true;
        button.textContent = busyText;
    } else {
        button.disabled = false;
        if (button.dataset.label) {
            button.innerHTML = button.dataset.label;
        }
    }
}


// ======================================================================
// 3. Class list page
// ======================================================================
// Draws the Classes page: summary tiles, the class list with search and filters, the teacher's subjects,
// and today's and this week's schedule. Also clears any open class or subject workspace.
async function renderClasses() {
    const content = document.getElementById("main-content");
    const teacher = currentRole === "teacher";

    openClass = null;
    openSubject = null;
    classAccess = null;
    classTasks = null;
    classQuery = "";
    classFilter = "all";

    const today = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
    const filters = teacher
        ? [["all", "All"], ["owner", "My classes"], ["co", "Co-teaching"]]
        : [["all", "All"], ["officer", "Officer roles"]];

    content.innerHTML = `
        <section class="hero">
            <div class="hero-copy">
                <span class="pill-tag">${safe(today)}</span>
                <h2 class="hero-title">${teacher ? "Class Management" : "My Classes"}</h2>
                <p>${teacher
                    ? "Create classes, share the class code, and manage tasks, attendance and class officers."
                    : "Join a class with the code from your teacher, then open it to see tasks and updates."}</p>
            </div>
            ${heroArtSvg()}
        </section>

        <div class="stat-grid">
            <button type="button" class="stat-tile tone-green" data-class-jump>
                <svg class="ico"><use href="#i-book"/></svg>
                <strong id="class-stat-count">–</strong>
                <span>${teacher ? "Classes" : "Classes joined"}</span>
            </button>
            <button type="button" class="stat-tile tone-blue" data-goto="schedules">
                <svg class="ico"><use href="#i-clock"/></svg>
                <strong id="class-stat-today">–</strong>
                <span>Classes today</span>
            </button>
            <button type="button" class="stat-tile tone-sun" data-goto="schedules">
                <svg class="ico"><use href="#i-check"/></svg>
                <strong id="class-stat-left">–</strong>
                <span>Still to go today</span>
            </button>
            <button type="button" class="stat-tile tone-red" data-goto="schedules">
                <svg class="ico"><use href="#i-calendar"/></svg>
                <strong id="class-stat-week">–</strong>
                <span>Classes this week</span>
            </button>
        </div>

        <div class="quick-row">
            <button type="button" class="quick" data-goto="schedules"><svg class="ico"><use href="#i-clock"/></svg>Full schedule</button>
            <button type="button" class="quick" data-goto="changes"><svg class="ico"><use href="#i-swap"/></svg>Schedule changes</button>
            <button type="button" class="quick" data-goto="exams"><svg class="ico"><use href="#i-exam"/></svg>Exam rooms</button>
            <button type="button" class="quick" data-goto="rooms"><svg class="ico"><use href="#i-door"/></svg>Find a free room</button>
            <button type="button" class="quick" data-goto="map"><svg class="ico"><use href="#i-map"/></svg>Campus map</button>
        </div>

        <div class="dash-grid">
            <div class="dash-col">
                <section class="panel class-page-panel" id="class-panel">
                    <div class="panel-head">
                        <h3>${teacher ? "Your classes" : "Joined classes"}</h3>
                        <button type="button" id="class-form-toggle" aria-expanded="false" aria-controls="class-form-box">
                            ${classIcon("plus")}${teacher ? "New class" : "Join a class"}
                        </button>
                    </div>

                    <div id="class-form-box" class="class-form-box" hidden>
                        ${teacher ? `
                        <form id="class-create-form" class="grid-form">
                            <input type="text" id="class-name" placeholder="Class name" maxlength="80" required>
                            <button type="submit">Create class</button>
                        </form>
                        <p class="hint">A class code is made for you. Share it so students can join. Add subjects inside the class or under Your subjects.</p>
                        ` : `
                        <form id="class-join-form" class="grid-form">
                            <input type="text" id="join-code" placeholder="Class code" maxlength="10" autocomplete="off" required>
                            <button type="submit">Join class</button>
                        </form>
                        <p class="hint">Ask your teacher for the 6-character class code.</p>
                        `}
                        <p id="class-status" class="status" role="status"></p>
                    </div>

                    <div class="class-toolbar">
                        <label class="search-field">
                            ${classIcon("search")}
                            <input type="search" id="class-search" placeholder="Search by name, subject${teacher ? " or code" : ""}" aria-label="Search classes" autocomplete="off">
                        </label>
                        <select id="class-sort" aria-label="Sort classes">
                            <option value="newest">Newest first</option>
                            <option value="name">Name A to Z</option>
                            <option value="subject">Subject</option>
                        </select>
                    </div>
                    <div class="chip-filters" role="group" aria-label="Filter classes">
                        ${filters.map(function (f) {
                            return `<button type="button" class="chip${f[0] === "all" ? " active" : ""}" data-class-filter="${f[0]}" aria-pressed="${f[0] === "all"}">${f[1]}</button>`;
                        }).join("")}
                    </div>
                    <p class="hint class-count" id="class-count" aria-live="polite"></p>
                    <div id="class-grid" aria-busy="true">${classSkeleton("cards", 3)}</div>
                </section>

                ${teacher ? `
                <section class="panel class-page-panel" id="subject-panel">
                    <div class="panel-head">
                        <h3>Your subjects</h3>
                        <button type="button" id="subject-form-toggle" aria-expanded="false" aria-controls="subject-form-box">${classIcon("plus")}New subject</button>
                    </div>
                    <div id="subject-form-box" class="class-form-box" hidden>
                        <form id="subject-create-form" class="grid-form">
                            <input type="text" id="subject-name" placeholder="Subject name, e.g. Mathematics" aria-label="Subject name" maxlength="80" required>
                            <fieldset class="check-list">
                                <legend>Classes that take this subject (optional)</legend>
                                <div id="subject-class-picks"></div>
                            </fieldset>
                            <button type="submit">Create subject</button>
                        </form>
                        <p id="subject-status" class="status" role="status"></p>
                    </div>
                    <div id="subject-grid" aria-busy="true">${classSkeleton("rows", 2)}</div>
                </section>` : ""}

                <section class="panel class-week-panel">
                    <div class="panel-head"><h3>Weekly schedule</h3></div>
                    <div id="week-classes">${classSkeleton("rows", 3)}</div>
                </section>
            </div>

            <div class="dash-col">
                <section class="panel">
                    <div class="panel-head">
                        <h3>Right now</h3>
                        <button type="button" class="ghost" data-goto="schedules">${teacher ? "Manage" : "Full schedule"}</button>
                    </div>
                    <div class="schedule-now">
                        <div class="schedule-highlight">
                            <span class="crumb">Current class</span>
                            <div id="current-class"><p class="hint">Checking your schedule...</p></div>
                        </div>
                        <div class="schedule-highlight next">
                            <span class="crumb">Next class</span>
                            <div id="next-class"><p class="hint">Checking your schedule...</p></div>
                        </div>
                    </div>
                </section>

                <section class="panel">
                    <div class="panel-head"><h3>Today's classes</h3></div>
                    <div id="today-classes">${classSkeleton("rows", 2)}</div>
                </section>
            </div>
        </div>
    `;

    document.getElementById("class-form-toggle").addEventListener("click", function () {
        toggleClassForm();
    });

    if (teacher) {
        document.getElementById("class-create-form").addEventListener("submit", createClass);
        document.getElementById("subject-create-form").addEventListener("submit", createSubject);
        document.getElementById("subject-form-toggle").addEventListener("click", function () {
            const box = document.getElementById("subject-form-box");
            box.hidden = !box.hidden;
            this.setAttribute("aria-expanded", String(!box.hidden));
            if (!box.hidden) {
                document.getElementById("subject-name").focus();
            }
        });
    } else {
        document.getElementById("class-join-form").addEventListener("submit", joinWithCode);
    }

    document.getElementById("class-search").addEventListener("input", function (event) {
        classQuery = event.target.value;
        drawClassGrid();
    });

    const sort = document.getElementById("class-sort");
    sort.value = classSort;
    sort.addEventListener("change", function (event) {
        classSort = event.target.value;
        drawClassGrid();
    });

    loadClassList();
    loadClassSchedule();
}

// Shows or hides the New class / Join a class form. With no argument it toggles.
function toggleClassForm(open, focus) {
    const box = document.getElementById("class-form-box");
    const button = document.getElementById("class-form-toggle");

    if (!box || !button) {
        return;
    }

    const show = open === undefined ? box.hidden : open;
    box.hidden = !show;
    button.setAttribute("aria-expanded", String(show));

    if (show && focus !== false) {
        const first = box.querySelector("input");
        if (first) {
            first.focus();
        }
    }
}


// Day codes used by the schedules table, and their full names.
const SCHEDULE_WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SCHEDULE_DAY_NAMES = {
    Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday",
    Fri: "Friday", Sat: "Saturday", Sun: "Sunday"
};
// Day codes in JavaScript's getDay() order (Sunday first).
const SCHEDULE_JS_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// Writes a number into a summary tile; shows a dash when the value is unknown.
function setClassStat(id, value) {
    const element = document.getElementById(id);
    if (element) {
        element.textContent = value == null ? "–" : String(value);
    }
}

// Converts a time like "13:30" to minutes after midnight, for comparing times.
function scheduleMinutes(time) {
    const parts = shortTime(time).split(":").map(Number);
    return parts[0] * 60 + parts[1];
}

// Whether a scheduled class is current, upcoming or finished at the given minute of the day.
function scheduleStatus(row, nowMinutes) {
    const start = scheduleMinutes(row.start_time);
    const end = scheduleMinutes(row.end_time);

    if (nowMinutes >= start && nowMinutes < end) {
        return "current";
    }
    return start > nowMinutes ? "upcoming" : "finished";
}

// Time, section, room and teacher lines for one schedule entry.
function scheduleDetails(row, dayLabel) {
    return `
        <p>${dayLabel ? safe(dayLabel) + " · " : ""}${time12(row.start_time)} to ${time12(row.end_time)}</p>
        <p class="hint">${row.section ? safe(row.section) + " · " : ""}${roomLabel(row.rooms)}${row.teacher_name ? " · " + safe(row.teacher_name) : ""}</p>
    `;
}

// Loads the timetable and fills the "Right now", "Next class", "Today's classes" and "Weekly schedule" panels.
async function loadClassSchedule() {
    const { data, error } = await supabaseClient
        .from("schedules")
        .select("*, rooms(name, building)");

    const currentBox = document.getElementById("current-class");
    if (!currentBox) {
        return;
    }

    const nextBox = document.getElementById("next-class");
    const todayBox = document.getElementById("today-classes");
    const weekBox = document.getElementById("week-classes");

    if (error) {
        const failed = `<p class="empty">Could not load the schedule.</p>`;
        currentBox.innerHTML = "";
        nextBox.innerHTML = "";
        todayBox.innerHTML = failed;
        ["class-stat-today", "class-stat-left", "class-stat-week"].forEach(function (id) { setClassStat(id, null); });
        weekBox.innerHTML = "";
        return;
    }

    const byStart = function (a, b) { return a.start_time.localeCompare(b.start_time); };
    const now = new Date();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const todayIndex = now.getDay();
    const today = SCHEDULE_JS_DAYS[todayIndex];

    const todays = data.filter(function (row) { return row.day === today; }).sort(byStart);

    setClassStat("class-stat-today", todays.length);
    setClassStat("class-stat-left", todays.filter(function (row) { return scheduleStatus(row, nowMinutes) !== "finished"; }).length);
    setClassStat("class-stat-week", data.length);

    const current = todays.find(function (row) { return scheduleStatus(row, nowMinutes) === "current"; });

    currentBox.innerHTML = current
        ? `
            <strong>${safe(current.subject)}</strong>
            ${scheduleDetails(current)}
            <span class="schedule-pill now">In progress</span>
        `
        : `<p class="hint">You don't have a class right now.</p>`;

    let next = null;
    let daysAway = 0;

    for (let offset = 0; offset < 7 && !next; offset++) {
        const day = SCHEDULE_JS_DAYS[(todayIndex + offset) % 7];

        next = data
            .filter(function (row) {
                return row.day === day && (offset > 0 || scheduleMinutes(row.start_time) > nowMinutes);
            })
            .sort(byStart)[0] || null;

        daysAway = offset;
    }

    nextBox.innerHTML = next
        ? `
            <strong>${safe(next.subject)}</strong>
            ${scheduleDetails(next, SCHEDULE_DAY_NAMES[next.day])}
            <span class="schedule-pill">${daysAway === 0 ? "Later today" : daysAway === 1 ? "Tomorrow" : "In " + daysAway + " days"}</span>
        `
        : `<p class="hint">No upcoming classes in the next 7 days.</p>`;

    const labels = { current: "Now", upcoming: "Upcoming", finished: "Finished" };

    todayBox.innerHTML = todays.length
        ? todays.map(function (row) {
            const status = scheduleStatus(row, nowMinutes);
            return `
                <div class="schedule-item ${status}">
                    <div>
                        <strong>${safe(row.subject)}</strong>
                        ${scheduleDetails(row)}
                    </div>
                    <span class="schedule-pill ${status === "current" ? "now" : ""}">${labels[status]}</span>
                </div>
            `;
        }).join("")
        : `<p class="empty">No classes scheduled for today.</p>`;

    const week = SCHEDULE_WEEK.map(function (day) {
        const rows = data.filter(function (row) { return row.day === day; }).sort(byStart);

        if (!rows.length) {
            return "";
        }

        return `
            <div class="schedule-day ${day === today ? "today" : ""}">
                <h5>${SCHEDULE_DAY_NAMES[day]}</h5>
                ${rows.map(function (row) {
                    return `
                        <div class="schedule-item">
                            <div>
                                <strong>${safe(row.subject)}</strong>
                                ${scheduleDetails(row)}
                            </div>
                        </div>
                    `;
                }).join("")}
            </div>
        `;
    }).join("");

    weekBox.innerHTML = week || `<p class="empty">No classes have been scheduled yet.</p>`;
}

// Teacher: creates a class with a new code. Tries a few times in case the random code is already taken (error 23505).
async function createClass(event) {
    event.preventDefault();

    const button = event.target.querySelector('button[type="submit"]');
    const name = field("class-name");

    if (!name) {
        showStatus("class-status", "Please enter a class name.", true);
        return;
    }

    setBusy(button, true, "Creating...");

    for (let attempt = 0; attempt < 4; attempt++) {
        const { error } = await supabaseClient.from("classes").insert({
            name: name,
            code: makeCode(),
            owner_id: currentUserId
        });

        if (!error) {
            setBusy(button, false);
            document.getElementById("class-create-form").reset();
            showStatus("class-status", "", false);
            toggleClassForm(false);
            toast("Class \"" + name + "\" created.", false);
            loadClassList();
            return;
        }

        if (error.code !== "23505") {
            break;
        }
    }

    setBusy(button, false);
    showStatus("class-status", "Could not create the class. Please try again.", true);
}

// Student: joins a class with its code (join_class database function), then opens that class.
async function joinWithCode(event) {
    event.preventDefault();

    const button = event.target.querySelector('button[type="submit"]');
    const code = field("join-code").toUpperCase();

    if (!code) {
        showStatus("class-status", "Please enter the class code.", true);
        return;
    }

    setBusy(button, true, "Joining...");
    const { data, error } = await supabaseClient.rpc("join_class", { p_code: code });
    setBusy(button, false);

    if (error) {
        showStatus("class-status", error.code === "23505"
            ? "You are already enrolled in a class. Students can join only one class."
            : error.message, true);
        return;
    }

    document.getElementById("class-join-form").reset();
    showStatus("class-status", "", false);
    toggleClassForm(false);
    toast("You joined " + data + ".", false);
    await loadClassList();

    const joined = Object.keys(classMemberships)[0];
    if (joined) {
        openClassDetail(joined);
    }
}

// Loads the classes this user can see (and, for students, their membership rows), then draws the grid.
async function loadClassList() {
    const grid = document.getElementById("class-grid");
    const teacher = currentRole === "teacher";

    if (!grid) {
        return;
    }

    grid.setAttribute("aria-busy", "true");

    const requests = [
        supabaseClient.from("classes").select("*").order("created_at", { ascending: false })
    ];

    if (!teacher) {
        requests.push(supabaseClient
            .from("class_members")
            .select("class_id, is_officer, officer_title, can_attendance, can_assignments, can_announcements")
            .eq("student_id", currentUserId));
    }

    const results = await Promise.all(requests);
    const classes = results[0];
    const members = results[1];

    const box = document.getElementById("class-grid");
    if (!box) {
        return;
    }
    box.setAttribute("aria-busy", "false");

    if (classes.error) {
        setClassStat("class-stat-count", null);
        document.getElementById("class-count").textContent = "";
        box.innerHTML = classState("error", "book", "Could not load your classes",
            "Check your internet connection and try again.",
            `<button type="button" class="ghost" data-class-retry>Try again</button>`);
        return;
    }

    classCache = classes.data;
    classMemberships = {};

    if (members && !members.error) {
        members.data.forEach(function (row) {
            classMemberships[row.class_id] = row;
        });
    }

    setClassStat("class-stat-count", classCache.length);

    if (!teacher && Object.keys(classMemberships).length > 0) {
        // Students may join only one class; the database enforces this too.
        toggleClassForm(false);
        document.getElementById("class-form-toggle").hidden = true;
    }

    if (classCache.length === 0) {
        toggleClassForm(true, false);
    }

    drawClassGrid();

    if (teacher) {
        loadMySubjects();
    }
}

// Teacher: loads their subjects with the classes each is linked to, and draws the "Your subjects" list.
async function loadMySubjects() {
    const grid = document.getElementById("subject-grid");
    if (!grid) {
        return;
    }

    // Class names come from classCache, so this runs after loadClassList.
    document.getElementById("subject-class-picks").innerHTML = classPicks("subject-class", classCache, false);

    const { data, error } = await supabaseClient
        .from("subjects")
        .select("id, name, subject_classes(class_id)")
        .eq("teacher_id", currentUserId)
        .order("name");

    if (grid !== document.getElementById("subject-grid")) {
        return;
    }
    grid.setAttribute("aria-busy", "false");

    if (error) {
        grid.innerHTML = classState("error", "book", "Could not load your subjects", "Check your connection and try again.",
            `<button type="button" class="ghost" data-subject-retry>Try again</button>`);
        return;
    }

    mySubjects = data.map(function (row) {
        return { id: row.id, name: row.name, classIds: row.subject_classes.map(function (l) { return l.class_id; }) };
    });

    if (!mySubjects.length) {
        grid.innerHTML = classState("empty", "book", "No subjects yet",
            "Create a subject, choose the classes that take it, then post tasks and announcements to all of them at once.", "");
        return;
    }

    grid.innerHTML = `<ul class="teacher-list">${mySubjects.map(function (subject) {
        const names = subject.classIds.map(className);
        return `
            <li>
                <span class="mini-avatar" aria-hidden="true">${safe(classInitials(subject.name))}</span>
                <div>
                    <strong>${safe(subject.name)}</strong>
                    <span class="hint">${names.length ? safe(names.join(", ")) : "Not in any class yet"}</span>
                </div>
                <button type="button" class="icon-btn remove" data-delete-subject="${safeAttr(subject.id)}" aria-label="Delete subject ${safeAttr(subject.name)}" title="Delete subject">${classIcon("trash")}</button>
                <button type="button" class="class-open" data-open-subject="${safeAttr(subject.id)}" aria-label="Open subject ${safeAttr(subject.name)}">Open${classIcon("arrow")}</button>
            </li>
        `;
    }).join("")}</ul>`;
}

// Creates the subject and links it to classIds. Removes the subject again if linking fails.
async function insertSubject(name, classIds) {
    const { data: subject, error } = await supabaseClient
        .from("subjects")
        .insert({ name: name, teacher_id: currentUserId })
        .select("id")
        .single();

    if (error) {
        return { error: error };
    }

    if (classIds.length) {
        const { error: linkError } = await supabaseClient.from("subject_classes").insert(classIds.map(function (classId) {
            return { subject_id: subject.id, class_id: classId };
        }));
        if (linkError) {
            await supabaseClient.from("subjects").delete().eq("id", subject.id);
            return { error: linkError };
        }
    }

    return { id: subject.id };
}

// Handles the New subject form on the class list page.
async function createSubject(event) {
    event.preventDefault();

    const name = field("subject-name");
    const classIds = pickedClasses("subject-class");

    if (!name) {
        showStatus("subject-status", "Please enter a subject name.", true);
        return;
    }
    const button = event.target.querySelector('button[type="submit"]');
    setBusy(button, true, "Creating...");
    const result = await insertSubject(name, classIds);
    setBusy(button, false);

    if (result.error) {
        showStatus("subject-status", "Could not create the subject. Please try again.", true);
        return;
    }

    event.target.reset();
    showStatus("subject-status", "", false);
    document.getElementById("subject-form-box").hidden = true;
    document.getElementById("subject-form-toggle").setAttribute("aria-expanded", "false");
    toast("Subject \"" + name + "\" created.", false);
    loadMySubjects();
}

// Draws the class cards using the current search, filter and sort. Shows a helpful message when nothing matches.
function drawClassGrid() {
    const grid = document.getElementById("class-grid");
    const count = document.getElementById("class-count");
    const teacher = currentRole === "teacher";

    if (!grid || grid.getAttribute("aria-busy") === "true") {
        return;
    }

    const query = classQuery.trim().toLowerCase();

    let list = classCache.filter(function (item) {
        return classFilter === "all" || classRoleOf(item) === classFilter;
    });

    if (query) {
        list = list.filter(function (item) {
            return [item.name, item.subject, teacher ? item.code : ""].some(function (value) {
                return String(value || "").toLowerCase().indexOf(query) !== -1;
            });
        });
    }

    list = list.slice().sort(function (a, b) {
        if (classSort === "name") {
            return String(a.name).localeCompare(String(b.name));
        }
        if (classSort === "subject") {
            return String(a.subject || "~").localeCompare(String(b.subject || "~")) || String(a.name).localeCompare(String(b.name));
        }
        return String(b.created_at).localeCompare(String(a.created_at));
    });

    const filtered = query || classFilter !== "all";
    const total = classCache.length + (classCache.length === 1 ? " class" : " classes");
    count.textContent = classCache.length ? (filtered ? "Showing " + list.length + " of " + total : total) : "";

    if (classCache.length === 0) {
        grid.innerHTML = teacher
            ? classState("empty", "book", "No classes yet", "Create your first class, then share its code with your students.",
                `<button type="button" data-class-form-open>${classIcon("plus")}Create a class</button>`)
            : classState("empty", "book", "You haven't joined a class yet", "Enter the class code from your teacher to join.",
                `<button type="button" data-class-form-open>${classIcon("plus")}Join a class</button>`);
        return;
    }

    if (list.length === 0) {
        grid.innerHTML = classState("empty", "search",
            query ? "No classes match \"" + safe(classQuery.trim()) + "\"" : "No classes in this filter",
            "Try a different name, subject" + (teacher ? " or class code" : "") + ", or show all classes.",
            `<button type="button" class="ghost" data-class-clear>Clear search and filters</button>`);
        return;
    }

    grid.innerHTML = `<div class="class-grid">${list.map(classCard).join("")}</div>`;
}

// HTML for one class card: initials, role badge, name, subject, code and actions.
function classCard(item, index) {
    const teacher = currentRole === "teacher";
    const owner = classRoleOf(item) === "owner";

    return `
        <article class="class-card ${classTone(item.id)}" style="--i:${Math.min(index, 8)}" data-open-class="${safeAttr(item.id)}">
            <div class="class-card-band">
                <span class="class-avatar" aria-hidden="true">${safe(classInitials(item.name))}</span>
                ${classRoleBadge(item)}
            </div>
            <div class="class-card-body">
                <h4>${safe(item.name)}</h4>
                <p>${item.subject ? safe(item.subject) : (teacher ? "Add subjects inside the class" : "")}</p>
            </div>
            <div class="class-card-foot">
                ${teacher
                    ? `<span class="code-tag" title="Class code">${classIcon("key")}<b>${safe(item.code)}</b></span>`
                    : `<span class="hint">Tasks, attendance and updates</span>`}
                <div class="class-card-actions">
                    ${teacher ? `<button type="button" class="icon-btn" data-copy-code="${safeAttr(item.code)}" aria-label="Copy class code for ${safeAttr(item.name)}" title="Copy class code">${classIcon("copy")}</button>` : ""}
                    ${owner ? `<button type="button" class="icon-btn remove" data-delete-class="${safeAttr(item.id)}" aria-label="Delete ${safeAttr(item.name)}" title="Delete class">${classIcon("trash")}</button>` : ""}
                    <button type="button" class="class-open" data-open-class="${safeAttr(item.id)}" aria-label="Open ${safeAttr(item.name)}">Open${classIcon("arrow")}</button>
                </div>
            </div>
        </article>
    `;
}


// ======================================================================
// 4. Class workspace
// ======================================================================
// Opens a class workspace. Works out what this user may do (the access object), builds the side menu
// from that, and shows the requested section (Overview by default) and the announcements panel.
async function openClassDetail(id, section) {
    const item = classCache.find(function (c) { return c.id === id; });

    if (!item) {
        toast("That class could not be found. It may have been deleted.");
        return;
    }

    const teacher = currentRole === "teacher";
    let membership = classMemberships[id] || null;

    if (!teacher) {
        const { data } = await supabaseClient
            .from("class_members")
            .select("class_id, is_officer, officer_title, can_attendance, can_assignments, can_announcements")
            .eq("class_id", id)
            .eq("student_id", currentUserId)
            .maybeSingle();

        if (data) {
            membership = data;
            classMemberships[id] = data;
        }
    }

    const officer = Boolean(membership && membership.is_officer);
    const access = {
        teacher: teacher,
        owner: teacher && item.owner_id === currentUserId,
        attendance: teacher || (officer && membership.can_attendance),
        assign: teacher || Boolean(membership && membership.can_assignments),
        post: teacher || Boolean(membership && membership.can_announcements),
        officer: officer
    };

    const sections = [["overview", "Overview", "home"], ["assignments", "Assignments", "check"], ["subjects", "Subjects", "book"]];
    if (access.attendance) {
        sections.push(["attendance", "Attendance", "calendar"]);
    }
    if (access.teacher) {
        sections.push(["officers", "Students & Officers", "users"]);
    }
    if (access.owner) {
        sections.push(["teachers", "Teachers", "teacher"]);
    }
    access.sections = sections.map(function (s) { return s[0]; });

    openClass = item;
    openSubject = null;
    classAccess = access;
    classTasks = null;
    classSubjects = [];
    classDone = null;
    classDoneCounts = null;
    classStudentCount = 0;
    classTaskFilter = "all";
    classTaskQuery = "";
    classTaskSubject = "all";

    const content = document.getElementById("main-content");

    content.innerHTML = `
        <div class="cw">
            <button type="button" class="ghost cw-back" data-classes-back>${classIcon("back")}All classes</button>

            <header class="cw-head ${classTone(item.id)}">
                <span class="class-avatar lg" aria-hidden="true">${safe(classInitials(item.name))}</span>
                <div class="cw-title">
                    <span class="crumb">Class workspace</span>
                    <h2>${safe(item.name)}</h2>
                    <p>${item.subject ? safe(item.subject) : "No subject set"} · ${safe(classRoleLabel(item))}</p>
                </div>
                <div class="cw-head-actions">
                    ${teacher ? `
                    <div class="code-chip">
                        <span>Class code</span>
                        <b id="cw-code">${safe(item.code)}</b>
                        <button type="button" class="icon-btn" id="cw-copy" data-copy-code="${safeAttr(item.code)}" aria-label="Copy class code" title="Copy class code">${classIcon("copy")}</button>
                    </div>` : ""}
                    ${access.owner ? `
                    <button type="button" class="ghost" data-new-code="${safeAttr(item.id)}">${classIcon("refresh")}New code</button>
                    <button type="button" class="danger" data-delete-class="${safeAttr(item.id)}">${classIcon("trash")}Delete class</button>` : ""}
                </div>
            </header>

            <div class="cw-layout">
                <nav class="cw-menu" aria-label="Class sections">
                    <span class="crumb">Class menu</span>
                    ${sections.map(function (s) {
                        return `<button type="button" class="cw-link" data-tab="${s[0]}">${classIcon(s[2])}<span>${s[1]}</span></button>`;
                    }).join("")}
                </nav>

                <section class="cw-main" id="class-tab" tabindex="-1"></section>

                <section class="panel cw-side" role="complementary" aria-labelledby="cw-ann-heading">
                    <div class="panel-head">
                        <h3 id="cw-ann-heading">Announcements</h3>
                        ${access.post ? `<button type="button" class="ghost" id="cw-ann-toggle" aria-expanded="false" aria-controls="cw-ann-form">${classIcon("plus")}Add</button>` : ""}
                    </div>
                    ${access.post ? `
                    <form id="cw-ann-form" class="cw-ann-form" hidden>
                        <input type="text" id="cw-ann-title" placeholder="Title" aria-label="Announcement title" maxlength="120" required>
                        <textarea id="cw-ann-body" placeholder="Write an update for this class" aria-label="Announcement message" rows="3" required></textarea>
                        ${teacher ? `
                        <fieldset class="check-list">
                            <legend>Post to sections</legend>
                            <div id="cw-ann-sections" aria-busy="true"><p class="hint">Loading sections...</p></div>
                        </fieldset>` : ""}
                        <div class="form-actions">
                            <button type="submit">Post</button>
                            <button type="button" class="ghost" data-cw-ann-cancel>Cancel</button>
                        </div>
                        <p id="cw-ann-status" class="status" role="status"></p>
                    </form>` : ""}
                    <div id="cw-ann-list" aria-busy="true">${classSkeleton("rows", 2)}</div>
                </section>
            </div>
        </div>
    `;

    if (access.post) {
        document.getElementById("cw-ann-toggle").addEventListener("click", function () {
            toggleAnnForm();
        });
        document.getElementById("cw-ann-form").addEventListener("submit", postClassAnnouncement);
        if (teacher) {
            fillSectionPicks("cw-ann-sections", "cw-ann-section", [item.id]);
        }
    }

    content.scrollIntoView({ block: "start" });
    window.scrollTo({ top: 0 });

    showTab(section || "overview");
    loadClassAnnouncements();
}

// Switches the class workspace to a section. Falls back to Overview when the user may not see that section.
function showTab(name) {
    if (!classAccess || classAccess.sections.indexOf(name) === -1) {
        name = "overview";
    }

    classSection = name;

    document.querySelectorAll(".cw-menu [data-tab]").forEach(function (button) {
        const on = button.dataset.tab === name;
        button.classList.toggle("active", on);
        if (on) {
            button.setAttribute("aria-current", "page");
        } else {
            button.removeAttribute("aria-current");
        }
    });

    if (name === "assignments") {
        tabAssignments();
    } else if (name === "subjects") {
        tabSubjects();
    } else if (name === "attendance") {
        tabAttendance();
    } else if (name === "officers") {
        tabOfficers();
    } else if (name === "teachers") {
        tabTeachers();
    } else {
        tabOverview();
    }
}

// Heading row at the top of a section: title, short note and an optional button.
function sectionHead(title, text, action) {
    return `
        <div class="cw-section-head">
            <div>
                <h3>${title}</h3>
                ${text ? `<p class="hint" id="cw-section-note">${text}</p>` : ""}
            </div>
            ${action || ""}
        </div>
    `;
}

// Loads the open class's tasks with everything that goes with them: this student's scores, the class's subjects,
// and completion data (counts per task for teachers, the student's own done tasks for students).
// Uses the cached tasks unless force is true. Returns { data }, { error } or { stale } (the user switched class meanwhile).
async function loadClassTasks(force) {
    if (classTasks && !force) {
        return { data: classTasks };
    }

    const cls = openClass;
    const results = await Promise.all([
        supabaseClient
            .from("assignments")
            .select("*")
            .eq("class_id", cls.id)
            .order("due_date", { ascending: true }),
        classAccess.teacher
            ? { data: [] }
            : supabaseClient.from("assignment_scores").select("assignment_id, score").eq("student_id", currentUserId),
        supabaseClient.from("subject_classes").select("subjects(id, name, teacher_id)").eq("class_id", cls.id),
        classAccess.teacher
            ? supabaseClient.rpc("class_completion_counts", { p_class: cls.id })
            : supabaseClient.from("assignment_completions").select("assignment_id").eq("student_id", currentUserId),
        classAccess.teacher
            ? supabaseClient.from("class_members").select("student_id", { count: "exact", head: true }).eq("class_id", cls.id)
            : { count: 0 }
    ]);
    const { data, error } = results[0];

    if (openClass !== cls) {
        return { stale: true };
    }
    if (error) {
        return { error: error };
    }

    // Subjects are optional extras: if they fail to load, tasks still show, just without subject tags.
    classSubjects = (results[2].data || [])
        .map(function (row) { return row.subjects; })
        .filter(Boolean)
        .sort(function (a, b) { return a.name.localeCompare(b.name); });

    // null = scores could not be loaded, so show none rather than a wrong "Not graded yet".
    classScores = results[1].error ? null : {};
    (results[1].data || []).forEach(function (row) { classScores[row.assignment_id] = row.score; });

    // Same rule for completions: null hides progress instead of showing a wrong 0%.
    const done = results[3];
    if (classAccess.teacher) {
        classDone = null;
        classDoneCounts = done.error || results[4].error ? null : {};
        if (classDoneCounts) {
            done.data.forEach(function (row) { classDoneCounts[row.assignment_id] = Number(row.done); });
        }
        classStudentCount = results[4].count || 0;
    } else {
        classDoneCounts = null;
        classDone = done.error ? null : new Set(done.data.map(function (row) { return row.assignment_id; }));
    }

    classTasks = data;
    return { data: data };
}


// Overview section: summary tiles and panels for deadlines, completion, task progress, attendance, officers and class times.
async function tabOverview() {
    const box = document.getElementById("class-tab");
    const cls = openClass;
    const access = classAccess;

    box.innerHTML = `
        ${sectionHead("Class overview", "Here's what's happening in " + safe(cls.name) + ".")}

        <div class="stat-grid cw-stats">
            ${access.teacher || access.attendance ? `
            <button type="button" class="stat-tile tone-green" ${access.teacher ? `data-tab="officers"` : `data-tab="attendance"`}>
                <svg class="ico"><use href="#i-users"/></svg>
                <strong id="cw-stat-students">–</strong>
                <span>Students</span>
            </button>` : `
            <div class="stat-tile tone-green">
                <svg class="ico"><use href="#i-student"/></svg>
                <strong class="stat-text">${safe(classRoleLabel(cls))}</strong>
                <span>Your role</span>
            </div>`}
            <button type="button" class="stat-tile tone-blue" data-tab="assignments">
                <svg class="ico"><use href="#i-check"/></svg>
                <strong id="cw-stat-tasks">–</strong>
                <span>Tasks posted</span>
            </button>
            <button type="button" class="stat-tile tone-sun" data-tab="assignments" data-task-preset="upcoming">
                <svg class="ico"><use href="#i-calendar"/></svg>
                <strong id="cw-stat-week">–</strong>
                <span>Due in 7 days</span>
            </button>
            <button type="button" class="stat-tile tone-red" data-tab="assignments" data-task-preset="overdue">
                <svg class="ico"><use href="#i-clock"/></svg>
                <strong id="cw-stat-overdue">–</strong>
                <span>Past due</span>
            </button>
        </div>

        <div class="cw-grid">
            <section class="panel">
                <div class="panel-head">
                    <h3>Upcoming deadlines</h3>
                    <button type="button" class="ghost" data-tab="assignments">All tasks</button>
                </div>
                <div id="cw-deadlines" aria-busy="true">${classSkeleton("rows", 3)}</div>
            </section>

            <section class="panel">
                <div class="panel-head"><h3>${access.teacher ? "Class completion" : "My progress"}</h3></div>
                <div id="cw-completion" aria-busy="true">${classSkeleton("rows", 2)}</div>
            </section>

            <section class="panel">
                <div class="panel-head"><h3>Task progress</h3></div>
                <div id="cw-progress" aria-busy="true">${classSkeleton("rows", 2)}</div>
            </section>

            ${access.attendance ? `
            <section class="panel">
                <div class="panel-head">
                    <h3>Today's attendance</h3>
                    <button type="button" class="ghost" data-tab="attendance">Take attendance</button>
                </div>
                <div id="cw-attendance" aria-busy="true">${classSkeleton("rows", 2)}</div>
            </section>` : ""}

            ${access.teacher ? `
            <section class="panel">
                <div class="panel-head">
                    <h3>Class officers</h3>
                    <button type="button" class="ghost" data-tab="officers">Manage</button>
                </div>
                <div id="cw-officers" aria-busy="true">${classSkeleton("rows", 2)}</div>
            </section>` : ""}

            <section class="panel">
                <div class="panel-head">
                    <h3>Class times</h3>
                    <button type="button" class="ghost" data-goto="schedules">Full schedule</button>
                </div>
                <div id="cw-times" aria-busy="true">${classSkeleton("rows", 2)}</div>
            </section>
        </div>
    `;

    const needRoster = access.teacher || access.attendance;

    const results = await Promise.all([
        loadClassTasks(true),
        needRoster ? supabaseClient.rpc("class_roster", { p_class: cls.id }) : Promise.resolve(null),
        access.attendance
            ? supabaseClient.from("attendance").select("student_id, status").eq("class_id", cls.id).eq("att_date", classTodayString())
            : Promise.resolve(null),
        supabaseClient.from("schedules").select("*, rooms(name, building)")
    ]);

    if (openClass !== cls || classSection !== "overview" || !document.getElementById("cw-deadlines")) {
        return;
    }

    drawOverviewTasks(results[0]);

    const roster = results[1];
    if (roster) {
        drawOverviewRoster(roster, results[2]);
    }

    drawOverviewTimes(results[3], cls);
}

// Fills the overview's task tiles, the upcoming deadlines list and the task progress bar.
function drawOverviewTasks(result) {
    const deadlines = document.getElementById("cw-deadlines");
    const progress = document.getElementById("cw-progress");
    deadlines.setAttribute("aria-busy", "false");
    progress.setAttribute("aria-busy", "false");

    if (result.stale) {
        return;
    }

    if (result.error) {
        const retry = `<button type="button" class="ghost" data-tab="overview">Try again</button>`;
        deadlines.innerHTML = classState("error", "check", "Could not load tasks", "Check your connection and try again.", retry);
        progress.innerHTML = "";
        document.getElementById("cw-completion").innerHTML = "";
        return;
    }

    const tasks = result.data.map(function (task) {
        return Object.assign({}, task, { due: classDue(task.due_date) });
    });

    const week = tasks.filter(function (t) { return t.due.days !== null && t.due.days >= 0 && t.due.days <= 7; });
    const overdue = tasks.filter(function (t) { return t.due.key === "overdue"; });
    const later = tasks.filter(function (t) { return t.due.key === "later"; });
    const undated = tasks.filter(function (t) { return t.due.key === "none"; });

    setClassStat("cw-stat-tasks", tasks.length);
    setClassStat("cw-stat-week", week.length);
    setClassStat("cw-stat-overdue", overdue.length);

    drawOverviewCompletion(tasks);

    deadlines.innerHTML = week.length
        ? `<ul class="deadline-list">${week.map(function (t) {
            const done = classDone && classDone.has(t.id);
            return `
                <li class="deadline-row ${t.due.key}">
                    ${classDateBlock(t.due_date)}
                    <div>
                        <strong>${safe(t.title)}</strong>
                        <span class="badge ${t.due.badge}">${safe(taskDueText(t, t.due))}</span>
                        ${done ? `<span class="badge approved">Done</span>` : ""}
                    </div>
                </li>
            `;
        }).join("")}</ul>`
        : classState("empty", "calendar", "No deadlines this week", "Nothing is due in the next 7 days.",
            classAccess.assign ? `<button type="button" class="ghost" data-tab="assignments" data-task-new>Post a task</button>` : "");

    const passed = overdue.length;
    const dated = tasks.length - undated.length;
    const percent = dated ? Math.round((passed / dated) * 100) : 0;

    progress.innerHTML = tasks.length
        ? `
            <div class="cw-progress-top">
                <strong>${percent}%</strong>
                <span class="hint">of dated tasks are past their due date (${passed} of ${dated})</span>
            </div>
            ${classBar("Task status", [
                { key: "overdue", label: "Past due", value: overdue.length },
                { key: "soon", label: "Due in 7 days", value: week.length },
                { key: "later", label: "Later", value: later.length },
                { key: "none", label: "No due date", value: undated.length }
            ])}
        `
        : classState("empty", "check", "No tasks posted yet",
            classAccess.assign ? "Post the first task to start tracking progress." : "Tasks from your teacher will show here.",
            classAccess.assign ? `<button type="button" class="ghost" data-tab="assignments" data-task-new>Post a task</button>` : "");
}

// Students see their own done / to do; teachers see how much of the class has finished, overall and per subject.
function drawOverviewCompletion(tasks) {
    const box = document.getElementById("cw-completion");
    box.setAttribute("aria-busy", "false");

    if (!tasks.length) {
        box.innerHTML = `<p class="empty">No tasks posted yet.</p>`;
        return;
    }

    if (!classAccess.teacher) {
        if (!classDone) {
            box.innerHTML = `<p class="empty">Could not load your progress.</p>`;
            return;
        }
        const done = tasks.filter(function (t) { return classDone.has(t.id); }).length;
        const late = tasks.filter(function (t) { return !classDone.has(t.id) && t.due.key === "overdue"; }).length;
        box.innerHTML = `
            <div class="cw-progress-top">
                <strong>${Math.round((done / tasks.length) * 100)}%</strong>
                <span class="hint">of tasks done (${done} of ${tasks.length})</span>
            </div>
            ${classBar("My progress", [
                { key: "present", label: "Done", value: done },
                { key: "overdue", label: "Past due", value: late },
                { key: "none", label: "To do", value: tasks.length - done - late }
            ])}
        `;
        return;
    }

    if (!classDoneCounts) {
        box.innerHTML = `<p class="empty">Could not load task completion.</p>`;
        return;
    }
    if (!classStudentCount) {
        box.innerHTML = `<p class="empty">Completion shows once students join.</p>`;
        return;
    }

    const doneOf = function (list) {
        return list.reduce(function (sum, t) { return sum + Math.min(classDoneCounts[t.id] || 0, classStudentCount); }, 0);
    };
    const percentOf = function (list) {
        return Math.round((doneOf(list) / (list.length * classStudentCount)) * 100);
    };
    const total = doneOf(tasks);
    const possible = tasks.length * classStudentCount;
    const bySubject = classSubjects
        .map(function (s) { return { name: s.name, tasks: tasks.filter(function (t) { return t.subject_id === s.id; }) }; })
        .filter(function (s) { return s.tasks.length; });

    box.innerHTML = `
        <div class="cw-progress-top">
            <strong>${percentOf(tasks)}%</strong>
            <span class="hint">of tasks marked done by students (${total} of ${possible})</span>
        </div>
        ${classBar("Class completion", [
            { key: "present", label: "Done", value: total },
            { key: "none", label: "Not done", value: possible - total }
        ])}
        ${bySubject.length ? `
        <ul class="deadline-list">${bySubject.map(function (s) {
            return `<li class="deadline-row"><div><strong>${safe(s.name)}</strong><span class="hint">${percentOf(s.tasks)}% done · ${classPlural(s.tasks.length, "task")}</span></div></li>`;
        }).join("")}</ul>` : ""}
    `;
}

// Fills the overview's student count, class officers panel and today's attendance bar.
function drawOverviewRoster(roster, attendance) {
    const officersBox = document.getElementById("cw-officers");
    const attendanceBox = document.getElementById("cw-attendance");

    if (roster.error) {
        setClassStat("cw-stat-students", null);
        const failed = classState("error", "users", "Could not load the class list", "Check your connection and try again.",
            `<button type="button" class="ghost" data-tab="overview">Try again</button>`);
        if (officersBox) { officersBox.innerHTML = failed; officersBox.setAttribute("aria-busy", "false"); }
        if (attendanceBox) { attendanceBox.innerHTML = failed; attendanceBox.setAttribute("aria-busy", "false"); }
        return;
    }

    const students = roster.data || [];
    setClassStat("cw-stat-students", students.length);

    const noStudents = classState("empty", "users", "No students yet",
        "Students appear here after they join with the class code.",
        openClass && classAccess.teacher ? `<button type="button" class="ghost" data-copy-code="${safeAttr(openClass.code)}">${classIcon("copy")}Copy class code</button>` : "");

    if (officersBox) {
        officersBox.setAttribute("aria-busy", "false");
        const officers = students.filter(function (s) { return s.is_officer; });

        officersBox.innerHTML = !students.length
            ? noStudents
            : officers.length
                ? `<ul class="officer-chips">${officers.map(function (s) {
                    return `<li><span class="mini-avatar" aria-hidden="true">${safe(classInitials(s.full_name))}</span><div><strong>${safe(s.full_name)}</strong><span class="hint">${safe(s.officer_title || "Officer")}</span></div></li>`;
                }).join("")}</ul>`
                : classState("empty", "users", "No officers yet", "Choose class officers and what they may do.",
                    `<button type="button" class="ghost" data-tab="officers">Choose officers</button>`);
    }

    if (attendanceBox) {
        attendanceBox.setAttribute("aria-busy", "false");

        if (!students.length) {
            attendanceBox.innerHTML = noStudents;
            return;
        }

        const counts = { Present: 0, Late: 0, Absent: 0, Excused: 0 };
        const records = attendance && !attendance.error ? attendance.data : [];
        records.forEach(function (r) {
            if (counts[r.status] !== undefined) {
                counts[r.status]++;
            }
        });
        const marked = records.length;

        attendanceBox.innerHTML = `
            <div class="cw-progress-top">
                <strong>${marked ? Math.round(((counts.Present + counts.Late) / students.length) * 100) + "%" : "–"}</strong>
                <span class="hint">${marked ? "of students are in class today (present or late)" : "Attendance has not been taken today."}</span>
            </div>
            ${classBar("Today's attendance", [
                { key: "present", label: "Present", value: counts.Present },
                { key: "late", label: "Late", value: counts.Late },
                { key: "absent", label: "Absent", value: counts.Absent },
                { key: "excused", label: "Excused", value: counts.Excused },
                { key: "none", label: "Not marked", value: Math.max(students.length - marked, 0) }
            ])}
        `;
    }
}

// Shows this class's times by matching schedule entries to the class name or subject.
function drawOverviewTimes(result, cls) {
    const box = document.getElementById("cw-times");
    box.setAttribute("aria-busy", "false");

    if (result.error) {
        box.innerHTML = classState("error", "clock", "Could not load the schedule", "Check your connection and try again.",
            `<button type="button" class="ghost" data-tab="overview">Try again</button>`);
        return;
    }

    const names = [cls.subject, cls.name]
        .filter(Boolean)
        .map(function (value) { return String(value).trim().toLowerCase(); });

    const rows = result.data
        .filter(function (row) { return names.indexOf(String(row.subject || "").trim().toLowerCase()) !== -1; })
        .sort(function (a, b) {
            return SCHEDULE_WEEK.indexOf(a.day) - SCHEDULE_WEEK.indexOf(b.day) || a.start_time.localeCompare(b.start_time);
        });

    box.innerHTML = rows.length
        ? rows.map(function (row) {
            return `
                <div class="schedule-item">
                    <div>
                        <strong>${safe(SCHEDULE_DAY_NAMES[row.day] || row.day)}</strong>
                        ${scheduleDetails(row)}
                    </div>
                </div>
            `;
        }).join("")
        : classState("empty", "clock", "No class times found",
            "No schedule entries match \"" + safe(cls.subject || cls.name) + "\" yet.", "");
}


// Assignments section: the task form (for users who may post), search, filters and the task list.
function tabAssignments(openForm) {
    const box = document.getElementById("class-tab");
    const access = classAccess;
    const filters = [["all", "All"], ["upcoming", "Upcoming"], ["overdue", "Past due"], ["none", "No due date"]];

    box.innerHTML = `
        ${sectionHead("Assignments", "Loading tasks...",
            access.assign ? `<button type="button" id="task-form-toggle" aria-expanded="false" aria-controls="assign-box">${classIcon("plus")}New task</button>` : "")}

        ${access.assign ? `
        <section class="panel cw-form-panel" id="assign-box" hidden>
            <form id="assign-form" class="grid-form">
                <input type="text" id="as-title" placeholder="Title" maxlength="120" required>
                <select id="as-type" aria-label="Task type">${taskTypeOptions()}</select>
                <select id="as-subject" aria-label="Subject" hidden></select>
                <label>Due date <input type="date" id="as-due"></label>
                <label>Due time <input type="time" id="as-time"></label>
                ${access.teacher ? `<label>Total score <input type="number" id="as-points" min="0.01" step="any" inputmode="decimal" placeholder="e.g. 100"></label>` : ""}
                <textarea id="as-details" placeholder="Details" rows="3"></textarea>
                <textarea id="as-instructions" placeholder="Instructions" rows="6"></textarea>
                <textarea id="as-criteria" placeholder="Rubric or grading criteria (optional)" rows="3"></textarea>
                ${access.teacher ? `
                <fieldset class="check-list">
                    <legend>Post to sections</legend>
                    <div id="as-sections" aria-busy="true"><p class="hint">Loading sections...</p></div>
                </fieldset>` : ""}
                <div class="form-actions">
                    <button type="submit" id="as-submit">Post task</button>
                    <button type="button" class="ghost" data-task-form-close>Cancel</button>
                </div>
            </form>
            <p id="assign-status" class="status" role="status"></p>
        </section>` : ""}

        <div class="class-toolbar">
            <label class="search-field">
                ${classIcon("search")}
                <input type="search" id="task-search" placeholder="Search tasks" aria-label="Search tasks" autocomplete="off" value="${safeAttr(classTaskQuery)}">
            </label>
            <select id="task-subject" aria-label="Filter by subject" hidden></select>
        </div>
        <div class="chip-filters" role="group" aria-label="Filter tasks">
            ${filters.map(function (f) {
                const on = f[0] === classTaskFilter;
                return `<button type="button" class="chip${on ? " active" : ""}" data-ctask-filter="${f[0]}" aria-pressed="${on}">${f[1]}</button>`;
            }).join("")}
        </div>
        <div id="assign-list" aria-busy="true">${classSkeleton("rows", 3)}</div>
    `;

    if (access.assign) {
        document.getElementById("task-form-toggle").addEventListener("click", function () {
            if (document.getElementById("assign-form").dataset.editId) {
                resetTaskForm();
            }
            toggleTaskForm();
        });
        document.getElementById("assign-form").addEventListener("submit", saveAssignment);
        if (access.teacher) {
            fillSectionPicks("as-sections", "as-section", [openClass.id]).then(limitSectionsToSubject);
            document.getElementById("as-subject").addEventListener("change", limitSectionsToSubject);
        }
        if (openForm) {
            toggleTaskForm(true);
        }
    }

    document.getElementById("task-search").addEventListener("input", function (event) {
        classTaskQuery = event.target.value;
        drawAssignments();
    });

    document.getElementById("task-subject").addEventListener("change", function (event) {
        classTaskSubject = event.target.value;
        drawAssignments();
    });

    loadAssignments(false);
}

// The subject menus are filled once classSubjects has loaded for this class.
function fillSubjectControls() {
    const options = classSubjects.map(function (s) {
        return `<option value="${safeAttr(s.id)}">${safe(s.name)}</option>`;
    }).join("");

    const pick = document.getElementById("as-subject");
    if (pick && !pick.options.length) {
        pick.innerHTML = `<option value="">No subject</option>` + options;
        pick.hidden = !classSubjects.length;
    }

    const filter = document.getElementById("task-subject");
    if (filter) {
        if (classTaskSubject !== "all" && !subjectName(classTaskSubject)) {
            classTaskSubject = "all";
        }
        filter.innerHTML = `<option value="all">All subjects</option>` + options;
        filter.value = classTaskSubject;
        filter.hidden = !classSubjects.length;
    }
}

// Shows or hides the task form. With no argument it toggles.
function toggleTaskForm(open) {
    const box = document.getElementById("assign-box");
    const button = document.getElementById("task-form-toggle");

    if (!box || !button) {
        return;
    }

    const show = open === undefined ? box.hidden : open;
    box.hidden = !show;
    button.setAttribute("aria-expanded", String(show));

    if (show) {
        document.getElementById("as-title").focus();
    }
}

// Clears the task form and leaves edit mode.
function resetTaskForm() {
    const form = document.getElementById("assign-form");
    form.reset();
    delete form.dataset.editId;
    delete form.dataset.group;
    delete form.dataset.sections;
    tickSections("as-section", openClass ? [openClass.id] : []);
    limitSectionsToSubject();
    document.getElementById("as-submit").textContent = "Post task";
    showStatus("assign-status", "", false);
}

function tickSections(name, ids) {
    document.querySelectorAll('input[name="' + name + '"]').forEach(function (input) {
        input.checked = ids.indexOf(input.value) !== -1;
    });
}

// A task with a subject may only go to sections that take that subject (the database refuses others).
async function limitSectionsToSubject() {
    const pick = document.getElementById("as-subject");
    const subjectId = pick && !pick.hidden ? pick.value : "";
    let linked = null;

    if (subjectId) {
        const { data, error } = await supabaseClient.from("subject_classes").select("class_id").eq("subject_id", subjectId);
        linked = error ? null : data.map(function (row) { return row.class_id; });
    }

    document.querySelectorAll('input[name="as-section"]').forEach(function (input) {
        const off = linked !== null && linked.indexOf(input.value) === -1;
        input.disabled = off;
        if (off) {
            input.checked = false;
        }
    });
}

// Teacher: fills the task form with an existing task (and the sections its copies are in) so it can be changed.
async function editTask(id) {
    const task = (classTasks || []).find(function (t) { return t.id === id; });
    if (!task) {
        return;
    }

    resetTaskForm();
    document.getElementById("assign-form").dataset.editId = id;
    document.getElementById("as-title").value = task.title || "";
    document.getElementById("as-due").value = task.due_date || "";
    document.getElementById("as-points").value = task.points == null ? "" : task.points;
    document.getElementById("as-details").value = task.details || "";
    document.getElementById("as-instructions").value = task.instructions || "";
    document.getElementById("as-type").value = task.task_type || "Assignment";
    document.getElementById("as-time").value = task.due_time ? shortTime(String(task.due_time)) : "";
    document.getElementById("as-criteria").value = task.criteria || "";
    document.getElementById("as-subject").value = subjectName(task.subject_id) ? task.subject_id : "";
    document.getElementById("as-submit").textContent = "Save changes";

    const form = document.getElementById("assign-form");
    const sections = (await postSections("assignments", task.post_group)) || [task.class_id];
    if (form.dataset.editId !== id) {
        return;
    }
    form.dataset.group = task.post_group;
    form.dataset.sections = JSON.stringify(sections);
    tickSections("as-section", sections);
    limitSectionsToSubject();
    toggleTaskForm(true);
    document.getElementById("assign-box").scrollIntoView({ behavior: "smooth", block: "start" });
}

// Saves the task form: creates a new task, or updates the one being edited.
async function saveAssignment(event) {
    event.preventDefault();

    const form = event.target;
    const button = document.getElementById("as-submit");
    const editId = form.dataset.editId;
    const title = field("as-title");

    if (!title) {
        showStatus("assign-status", "Please give the task a title.", true);
        return;
    }

    const values = {
        title: title,
        details: field("as-details"),
        instructions: field("as-instructions"),
        criteria: field("as-criteria") || null,
        task_type: field("as-type"),
        due_date: field("as-due") || null,
        due_time: field("as-time") || null
    };

    // Only send subject_id when the menu is in use, so saving never strips a tag the menu couldn't show.
    if (!document.getElementById("as-subject").hidden) {
        values.subject_id = field("as-subject") || null;
    }

    if (classAccess.teacher) {
        const points = field("as-points");
        if (points && !(Number(points) > 0)) {
            showStatus("assign-status", "The total score must be a number above 0.", true);
            return;
        }
        values.points = points ? Number(points) : null;

        // Teachers post to the ticked sections; without a loaded picker, keep the sections it already has.
        const existing = editId ? JSON.parse(form.dataset.sections || "[]") : [];
        const picked = document.querySelector('input[name="as-section"]')
            ? pickedClasses("as-section")
            : (editId ? existing : [openClass.id]);
        if (!picked.length) {
            showStatus("assign-status", "Choose at least one section.", true);
            return;
        }

        setBusy(button, true, editId ? "Saving..." : "Posting...");
        const problem = await savePostToSections("assignments", values, picked, form.dataset.group || crypto.randomUUID(), existing);
        setBusy(button, false);

        if (problem === null) {
            return;
        }
        if (problem) {
            showStatus("assign-status", problem, true);
            loadAssignments(true);
            return;
        }

        resetTaskForm();
        toggleTaskForm(false);
        toast("Task \"" + title + "\" " + (editId ? "updated" : "posted") + " in " + classPlural(picked.length, "section") + ".", false);
        loadAssignments(true);
        return;
    }

    setBusy(button, true, editId ? "Saving..." : "Posting...");

    // .select() so an update blocked by RLS (zero rows, no error) is reported as a failure.
    const { data, error } = editId
        ? await supabaseClient.from("assignments").update(values).eq("id", editId).select("id")
        : await supabaseClient.from("assignments").insert(Object.assign(values, {
            class_id: openClass.id,
            created_by: currentUserId
        })).select("id");

    setBusy(button, false);

    if (error || !data || !data.length) {
        showStatus("assign-status", editId ? "Could not save the task. Please try again." : "Could not post the task. Please try again.", true);
        return;
    }

    resetTaskForm();
    toggleTaskForm(false);
    toast("Task \"" + title + "\" " + (editId ? "updated." : "posted."), false);
    loadAssignments(true);
}

// Shows a score without trailing zeros, e.g. 10.50 becomes "10.5".
function scoreText(value) {
    return String(Number(value));
}

// Teacher: opens or closes the score entry list under a task, loading the students and their saved scores.
async function toggleScores(taskId) {
    const box = document.getElementById("scores-" + taskId);
    const button = document.querySelector('[data-task-scores="' + taskId + '"]');
    const task = (classTasks || []).find(function (t) { return t.id === taskId; });

    if (!box || !task) {
        return;
    }

    box.hidden = !box.hidden;
    button.setAttribute("aria-expanded", String(!box.hidden));
    if (box.hidden) {
        return;
    }

    box.innerHTML = classSkeleton("rows", 2);

    const results = await Promise.all([
        supabaseClient.rpc("class_roster", { p_class: openClass.id }),
        supabaseClient.from("assignment_scores").select("student_id, score").eq("assignment_id", taskId)
    ]);

    if (results[0].error || results[1].error) {
        box.innerHTML = `<p class="status bad">Could not load scores. Please try again.</p>`;
        return;
    }

    if (!results[0].data.length) {
        box.innerHTML = `<p class="hint">No students have joined this class yet.</p>`;
        return;
    }

    const scores = {};
    results[1].data.forEach(function (row) { scores[row.student_id] = row.score; });
    const total = scoreText(task.points);

    box.innerHTML = `
        <form class="score-form" data-scores-form="${safeAttr(taskId)}">
            <ul class="score-rows">
                ${results[0].data.map(function (student) {
                    const id = "sc-" + taskId + "-" + student.student_id;
                    const value = scores[student.student_id];
                    return `
                        <li>
                            <label for="${safeAttr(id)}">${safe(student.full_name || "Student")}</label>
                            <span class="score-input">
                                <input type="number" id="${safeAttr(id)}" data-student="${safeAttr(student.student_id)}" min="0" max="${safeAttr(total)}" step="any" inputmode="decimal" value="${value == null ? "" : safeAttr(scoreText(value))}">
                                <span>/${safe(total)}</span>
                            </span>
                        </li>`;
                }).join("")}
            </ul>
            <div class="form-actions">
                <button type="submit">Save scores</button>
            </div>
            <p class="status" role="status"></p>
        </form>
    `;

    box.querySelector("form").addEventListener("submit", saveScores);
}

// Teacher: saves the scores entered for a task. Blank boxes delete that student's score.
async function saveScores(event) {
    event.preventDefault();

    const form = event.target;
    const taskId = form.dataset.scoresForm;
    const task = classTasks.find(function (t) { return t.id === taskId; });
    const status = form.querySelector(".status");
    const button = form.querySelector('button[type="submit"]');
    const upserts = [];
    const cleared = [];

    for (const input of form.querySelectorAll("input[data-student]")) {
        const raw = input.value.trim();
        if (raw === "") {
            cleared.push(input.dataset.student);
            continue;
        }
        const score = Number(raw);
        if (!(score >= 0 && score <= Number(task.points))) {
            status.textContent = "Scores must be between 0 and " + scoreText(task.points) + ".";
            status.className = "status bad";
            input.focus();
            return;
        }
        upserts.push({ assignment_id: taskId, student_id: input.dataset.student, score: score });
    }

    setBusy(button, true, "Saving...");

    const results = await Promise.all([
        upserts.length ? supabaseClient.from("assignment_scores").upsert(upserts) : { error: null },
        cleared.length ? supabaseClient.from("assignment_scores").delete().eq("assignment_id", taskId).in("student_id", cleared) : { error: null }
    ]);

    setBusy(button, false);

    if (results[0].error || results[1].error) {
        status.textContent = "Could not save the scores. Please try again.";
        status.className = "status bad";
        return;
    }

    status.textContent = "";
    toast("Scores saved for \"" + task.title + "\".", false);
}

// Loads tasks for the Assignments section, then fills the subject menus and draws the list.
async function loadAssignments(force) {
    if (!document.getElementById("assign-list")) {
        return;
    }

    const result = await loadClassTasks(force);
    const list = document.getElementById("assign-list");

    if (result.stale || !list) {
        return;
    }

    list.setAttribute("aria-busy", "false");

    if (result.error) {
        document.getElementById("cw-section-note").textContent = "";
        list.innerHTML = classState("error", "check", "Could not load tasks", "Check your connection and try again.",
            `<button type="button" class="ghost" data-tab="assignments">Try again</button>`);
        return;
    }

    fillSubjectControls();
    drawAssignments();
}

// Draws the task list using the current search and filters, with badges, scores, completion and actions.
function drawAssignments() {
    const list = document.getElementById("assign-list");
    const note = document.getElementById("cw-section-note");

    if (!list || !classTasks) {
        return;
    }

    const access = classAccess;
    const query = classTaskQuery.trim().toLowerCase();

    const tasks = classTasks.map(function (task) {
        return Object.assign({}, task, { due: classDue(task.due_date) });
    }).sort(function (a, b) {
        if (!a.due_date || !b.due_date) {
            return a.due_date ? -1 : b.due_date ? 1 : 0;
        }
        return a.due_date.localeCompare(b.due_date);
    });

    const shown = tasks.filter(function (task) {
        if (classTaskFilter === "upcoming" && !(task.due.days !== null && task.due.days >= 0)) {
            return false;
        }
        if (classTaskFilter === "overdue" && task.due.key !== "overdue") {
            return false;
        }
        if (classTaskFilter === "none" && task.due.key !== "none") {
            return false;
        }
        if (classTaskSubject !== "all" && task.subject_id !== classTaskSubject) {
            return false;
        }
        return !query || [task.title, task.details, task.instructions, task.criteria, taskTypeLabel(task.task_type)].join(" ").toLowerCase().indexOf(query) !== -1;
    });

    note.textContent = tasks.length
        ? (shown.length === tasks.length ? classPlural(tasks.length, "task") : "Showing " + shown.length + " of " + classPlural(tasks.length, "task"))
        : "No tasks yet";

    if (!tasks.length) {
        list.innerHTML = access.assign
            ? classState("empty", "check", "No tasks yet", "Post the first task for this class.",
                `<button type="button" data-task-form-open>${classIcon("plus")}New task</button>`)
            : classState("empty", "check", "No tasks yet", "Your teacher hasn't posted any tasks for this class.", "");
        return;
    }

    if (!shown.length) {
        list.innerHTML = classState("empty", "search", "No tasks match", "Try another word, or show all tasks.",
            `<button type="button" class="ghost" data-ctask-clear>Clear search and filters</button>`);
        return;
    }

    list.innerHTML = `<ul class="ctask-list">${shown.map(function (task) {
        const canRemove = access.teacher || task.created_by === currentUserId;
        const total = task.points == null ? null : scoreText(task.points);
        let scoreBadge = "";
        if (access.teacher) {
            scoreBadge = `<span class="badge">${total ? "Total score: " + safe(total) : "No total score"}</span>`;
        } else if (total && classScores) {
            const earned = classScores[task.id];
            scoreBadge = earned == null
                ? `<span class="badge pending">Not graded yet · out of ${safe(total)}</span>`
                : `<span class="badge approved">Score: ${safe(scoreText(earned))}/${safe(total)}</span>`;
        }
        return `
            <li class="ctask ${task.due.key}">
                ${classDateBlock(task.due_date)}
                <div class="ctask-body">
                    <h4>${safe(task.title)}</h4>
                    ${task.details ? `<p>${safe(task.details)}</p>` : ""}
                    ${task.instructions ? `
                    <div class="ctask-instructions">
                        <span class="crumb">Instructions</span>
                        <p>${safe(task.instructions)}</p>
                    </div>` : ""}
                    ${task.criteria ? `
                    <div class="ctask-instructions">
                        <span class="crumb">Rubric</span>
                        <p>${safe(task.criteria)}</p>
                    </div>` : ""}
                    <span class="badge">${safe(taskTypeLabel(task.task_type))}</span>
                    ${subjectName(task.subject_id) ? `<span class="badge">${safe(subjectName(task.subject_id))}</span>` : ""}
                    <span class="badge ${task.due.badge}">${safe(taskDueText(task, task.due))}</span>
                    ${scoreBadge}
                    ${access.teacher && classDoneCounts && classStudentCount ? `<span class="badge in-review">${Math.min(classDoneCounts[task.id] || 0, classStudentCount)} of ${classPlural(classStudentCount, "student")} done</span>` : ""}
                    ${!access.teacher && classDone ? `
                    <div class="ctask-actions">
                        ${classDone.has(task.id)
                            ? `<span class="badge approved">${classIcon("check")}Submitted</span>
                        <button type="button" class="ghost" data-task-done="${safeAttr(task.id)}">Unsubmit</button>`
                            : `<button type="button" data-task-done="${safeAttr(task.id)}">${classIcon("check")}Mark as done</button>`}
                    </div>` : ""}
                    ${access.teacher ? `
                    <div class="ctask-actions">
                        <button type="button" class="ghost" data-task-edit="${safeAttr(task.id)}">Edit</button>
                        ${total ? `<button type="button" class="ghost" data-task-scores="${safeAttr(task.id)}" aria-expanded="false" aria-controls="scores-${safeAttr(task.id)}">Scores</button>` : `<span class="hint">Set a total score to enter student scores.</span>`}
                    </div>
                    <div class="ctask-scores" id="scores-${safeAttr(task.id)}" hidden></div>` : ""}
                </div>
                ${canRemove ? `<button type="button" class="icon-btn remove" data-cdel="assignments" data-id="${safeAttr(task.id)}" data-group="${safeAttr(task.post_group)}" aria-label="Remove task ${safeAttr(task.title)}" title="Remove task">${classIcon("trash")}</button>` : ""}
            </li>
        `;
    }).join("")}</ul>`;
}


// Subjects section of a class: lists its subjects; teachers can add one by name.
async function tabSubjects() {
    const box = document.getElementById("class-tab");
    const access = classAccess;

    box.innerHTML = `
        ${sectionHead("Subjects", access.teacher
            ? "Subjects taught in this class. Type a subject you already teach to add it here, or a new name to create one."
            : "Subjects taught in this class.")}
        ${access.teacher ? `
        <section class="panel">
            <form id="cs-form" class="grid-form cw-inline-form">
                <input type="text" id="cs-name" placeholder="Subject name" aria-label="Subject name" maxlength="80" list="cs-mine" autocomplete="off" required>
                <datalist id="cs-mine"></datalist>
                <button type="submit">${classIcon("plus")}Add subject</button>
            </form>
            <p id="cs-status" class="status" role="status"></p>
        </section>` : ""}
        <div id="cs-list" aria-busy="true">${classSkeleton("rows", 2)}</div>
    `;

    if (access.teacher) {
        document.getElementById("cs-form").addEventListener("submit", addClassSubject);
    }

    loadClassSubjectList();
}

// Loads the class's subjects (with task counts) and, for teachers, their own subjects for name suggestions.
async function loadClassSubjectList() {
    const cls = openClass;
    const results = await Promise.all([
        loadClassTasks(true),
        classAccess.teacher
            ? supabaseClient.from("subjects").select("id, name").eq("teacher_id", currentUserId).order("name")
            : { data: [] }
    ]);
    const list = document.getElementById("cs-list");

    if (openClass !== cls || classSection !== "subjects" || !list) {
        return;
    }
    list.setAttribute("aria-busy", "false");

    if (results[0].error) {
        list.innerHTML = classState("error", "book", "Could not load subjects", "Check your connection and try again.",
            `<button type="button" class="ghost" data-tab="subjects">Try again</button>`);
        return;
    }

    mySubjects = (results[1].data || []).map(function (s) { return { id: s.id, name: s.name }; });
    const mine = document.getElementById("cs-mine");
    if (mine) {
        mine.innerHTML = mySubjects
            .filter(function (s) { return !subjectName(s.id); })
            .map(function (s) { return `<option value="${safeAttr(s.name)}"></option>`; })
            .join("");
    }

    if (!classSubjects.length) {
        list.innerHTML = classState("empty", "book", "No subjects yet",
            classAccess.teacher ? "Add a subject above to group this class's tasks by subject." : "Your teacher hasn't added subjects to this class.", "");
        return;
    }

    list.innerHTML = `<ul class="teacher-list">${classSubjects.map(function (subject) {
        const count = classTasks.filter(function (t) { return t.subject_id === subject.id; }).length;
        const owned = subject.teacher_id === currentUserId;
        return `
            <li>
                <span class="mini-avatar" aria-hidden="true">${safe(classInitials(subject.name))}</span>
                <div>
                    <strong>${safe(subject.name)}</strong>
                    <span class="hint">${classPlural(count, "task")}${owned ? " · Your subject" : ""}</span>
                </div>
                <button type="button" class="ghost" data-subject-tasks="${safeAttr(subject.id)}">Tasks</button>
                ${owned ? `<button type="button" class="ghost" data-open-subject="${safeAttr(subject.id)}">Open subject</button>` : ""}
                ${classAccess.teacher ? `<button type="button" class="icon-btn remove" data-unlink-subject="${safeAttr(subject.id)}" data-class="${safeAttr(openClass.id)}" aria-label="Remove ${safeAttr(subject.name)} from this class" title="Remove from class">${classIcon("trash")}</button>` : ""}
            </li>
        `;
    }).join("")}</ul>`;
}

// Teacher: adds a subject to the class. Reuses their subject with the same name, or creates a new one.
async function addClassSubject(event) {
    event.preventDefault();

    const name = field("cs-name");
    const button = event.target.querySelector('button[type="submit"]');
    const existing = mySubjects.find(function (s) { return s.name.trim().toLowerCase() === name.toLowerCase(); });

    if (!name) {
        return;
    }
    if (existing && subjectName(existing.id)) {
        showStatus("cs-status", "\"" + existing.name + "\" is already in this class.", true);
        return;
    }

    setBusy(button, true, "Adding...");
    const { error } = existing
        ? await supabaseClient.from("subject_classes").insert({ subject_id: existing.id, class_id: openClass.id })
        : await insertSubject(name, [openClass.id]);
    setBusy(button, false);

    if (error) {
        showStatus("cs-status", "Could not add the subject. Please try again.", true);
        return;
    }

    event.target.reset();
    showStatus("cs-status", "", false);
    toast("\"" + (existing ? existing.name : name) + "\" added to " + openClass.name + ".", false);
    loadClassSubjectList();
}


// ======================================================================
// 5. Subject workspace
// ======================================================================
// Subject workspace: one subject across all of its classes. Only the subject's owner opens it.
async function openSubjectDetail(id, section) {
    const { data, error } = await supabaseClient
        .from("subjects")
        .select("id, name, teacher_id, subject_classes(class_id)")
        .eq("id", id)
        .eq("teacher_id", currentUserId)
        .maybeSingle();

    if (error || !data) {
        toast(error ? "Could not open the subject. Please try again." : "That subject could not be found. It may have been deleted.");
        return;
    }

    const linked = data.subject_classes.map(function (l) { return l.class_id; });

    openClass = null;
    classAccess = null;
    openSubject = {
        id: data.id,
        name: data.name,
        classes: classCache.filter(function (c) { return linked.indexOf(c.id) !== -1; })
    };

    const content = document.getElementById("main-content");
    const sections = [["overview", "Overview", "home"], ["tasks", "Tasks", "check"]];

    content.innerHTML = `
        <div class="cw">
            <button type="button" class="ghost cw-back" data-classes-back>${classIcon("back")}All classes</button>

            <header class="cw-head ${classTone(data.id)}">
                <span class="class-avatar lg" aria-hidden="true">${safe(classInitials(data.name))}</span>
                <div class="cw-title">
                    <span class="crumb">Subject workspace</span>
                    <h2>${safe(data.name)}</h2>
                    <p id="sw-count">Taught in ${classPlural(openSubject.classes.length, "class")}</p>
                </div>
                <div class="cw-head-actions">
                    <button type="button" class="danger" data-delete-subject="${safeAttr(data.id)}">${classIcon("trash")}Delete subject</button>
                </div>
            </header>

            <div class="cw-layout">
                <nav class="cw-menu" aria-label="Subject sections">
                    <span class="crumb">Subject menu</span>
                    ${sections.map(function (s) {
                        return `<button type="button" class="cw-link" data-stab="${s[0]}">${classIcon(s[2])}<span>${s[1]}</span></button>`;
                    }).join("")}
                </nav>

                <section class="cw-main" id="subject-tab" tabindex="-1"></section>

                <section class="panel cw-side" role="complementary" aria-labelledby="sw-ann-heading">
                    <div class="panel-head">
                        <h3 id="sw-ann-heading">Announcements</h3>
                        <button type="button" class="ghost" id="sw-ann-toggle" aria-expanded="false" aria-controls="sw-ann-form">${classIcon("plus")}Add</button>
                    </div>
                    <form id="sw-ann-form" class="cw-ann-form" hidden>
                        <input type="text" id="sw-ann-title" placeholder="Title" aria-label="Announcement title" maxlength="120" required>
                        <textarea id="sw-ann-body" placeholder="Write an update for this subject" aria-label="Announcement message" rows="3" required></textarea>
                        <fieldset class="check-list">
                            <legend>Post to</legend>
                            ${classPicks("sw-ann-class", openSubject.classes, true)}
                        </fieldset>
                        <div class="form-actions">
                            <button type="submit">Post</button>
                            <button type="button" class="ghost" data-sw-ann-cancel>Cancel</button>
                        </div>
                        <p id="sw-ann-status" class="status" role="status"></p>
                    </form>
                    <div id="sw-ann-list" aria-busy="true">${classSkeleton("rows", 2)}</div>
                </section>
            </div>
        </div>
    `;

    document.getElementById("sw-ann-toggle").addEventListener("click", function () {
        const form = document.getElementById("sw-ann-form");
        form.hidden = !form.hidden;
        this.setAttribute("aria-expanded", String(!form.hidden));
        if (!form.hidden) {
            document.getElementById("sw-ann-title").focus();
        }
    });
    document.getElementById("sw-ann-form").addEventListener("submit", postSubjectAnnouncement);

    window.scrollTo({ top: 0 });
    showSubjectTab(section || "overview");
    loadSubjectAnnouncements();
}

// Switches the subject workspace between Overview and Tasks.
function showSubjectTab(name) {
    subjectSection = name === "tasks" ? "tasks" : "overview";

    document.querySelectorAll(".cw-menu [data-stab]").forEach(function (button) {
        const on = button.dataset.stab === subjectSection;
        button.classList.toggle("active", on);
        if (on) {
            button.setAttribute("aria-current", "page");
        } else {
            button.removeAttribute("aria-current");
        }
    });

    if (subjectSection === "tasks") {
        tabSubjectTasks();
    } else {
        tabSubjectOverview();
    }
}

// Subject Overview: the classes that take the subject with task counts, and a form to add more classes.
async function tabSubjectOverview() {
    const box = document.getElementById("subject-tab");
    const subject = openSubject;
    const others = classCache.filter(function (c) { return subject.classes.indexOf(c) === -1; });

    box.innerHTML = `
        ${sectionHead("Classes", "Classes that take " + safe(subject.name) + ". Open a class for its attendance, scores and students.")}
        <div id="sw-classes" aria-busy="true">${classSkeleton("rows", 2)}</div>
        ${others.length ? `
        <section class="panel">
            <div class="panel-head"><h3>Add to more classes</h3></div>
            <form id="sw-link-form" class="grid-form cw-inline-form">
                <fieldset class="check-list">
                    <legend>Classes</legend>
                    ${classPicks("sw-link-class", others, false)}
                </fieldset>
                <button type="submit">${classIcon("plus")}Add to classes</button>
            </form>
            <p id="sw-link-status" class="status" role="status"></p>
        </section>` : ""}
    `;

    if (others.length) {
        document.getElementById("sw-link-form").addEventListener("submit", linkSubjectClasses);
    }

    const { data, error } = await supabaseClient.from("assignments").select("class_id").eq("subject_id", subject.id);
    const list = document.getElementById("sw-classes");

    if (openSubject !== subject || subjectSection !== "overview" || !list) {
        return;
    }
    list.setAttribute("aria-busy", "false");

    if (!subject.classes.length) {
        list.innerHTML = classState("empty", "book", "Not in any class yet", "Add this subject to a class below.", "");
        return;
    }

    list.innerHTML = `<ul class="teacher-list">${subject.classes.map(function (item) {
        const count = error ? null : data.filter(function (t) { return t.class_id === item.id; }).length;
        return `
            <li>
                <span class="mini-avatar" aria-hidden="true">${safe(classInitials(item.name))}</span>
                <div>
                    <strong>${safe(item.name)}</strong>
                    <span class="hint">${count === null ? "Could not count tasks" : classPlural(count, "task") + " for this subject"}</span>
                </div>
                <button type="button" class="ghost" data-open-class="${safeAttr(item.id)}">Open class</button>
                <button type="button" class="icon-btn remove" data-unlink-subject="${safeAttr(subject.id)}" data-class="${safeAttr(item.id)}" aria-label="Remove ${safeAttr(subject.name)} from ${safeAttr(item.name)}" title="Remove from class">${classIcon("trash")}</button>
            </li>
        `;
    }).join("")}</ul>`;
}

// Adds the open subject to the classes ticked in the "Add to more classes" form.
async function linkSubjectClasses(event) {
    event.preventDefault();

    const classIds = pickedClasses("sw-link-class");
    if (!classIds.length) {
        showStatus("sw-link-status", "Choose at least one class.", true);
        return;
    }

    const button = event.target.querySelector('button[type="submit"]');
    setBusy(button, true, "Adding...");
    const { error } = await supabaseClient.from("subject_classes").insert(classIds.map(function (classId) {
        return { subject_id: openSubject.id, class_id: classId };
    }));
    setBusy(button, false);

    if (error) {
        showStatus("sw-link-status", "Could not add the subject to those classes. Please try again.", true);
        return;
    }

    toast(openSubject.name + " added to " + classPlural(classIds.length, "class") + ".", false);
    openSubjectDetail(openSubject.id, "overview");
}

// Subject Tasks: a form that posts one task to several classes, and the list of this subject's tasks.
function tabSubjectTasks() {
    const box = document.getElementById("subject-tab");
    const subject = openSubject;

    box.innerHTML = `
        ${sectionHead("Tasks", "Post one task to several classes at once. Each class gets its own copy.",
            subject.classes.length ? `<button type="button" id="sw-task-toggle" aria-expanded="false" aria-controls="sw-task-box">${classIcon("plus")}New task</button>` : "")}

        <section class="panel cw-form-panel" id="sw-task-box" hidden>
            <form id="sw-task-form" class="grid-form">
                <input type="text" id="sw-title" placeholder="Title" maxlength="120" required>
                <select id="sw-type" aria-label="Task type">${taskTypeOptions()}</select>
                <label>Due date <input type="date" id="sw-due"></label>
                <label>Due time <input type="time" id="sw-time"></label>
                <label>Total score <input type="number" id="sw-points" min="0.01" step="any" inputmode="decimal" placeholder="e.g. 100"></label>
                <textarea id="sw-details" placeholder="Details" rows="3"></textarea>
                <textarea id="sw-instructions" placeholder="Instructions" rows="6"></textarea>
                <textarea id="sw-criteria" placeholder="Rubric or grading criteria (optional)" rows="3"></textarea>
                <fieldset class="check-list">
                    <legend>Post to</legend>
                    ${classPicks("sw-task-class", subject.classes, true)}
                </fieldset>
                <div class="form-actions">
                    <button type="submit">Post task</button>
                    <button type="button" class="ghost" data-sw-task-close>Cancel</button>
                </div>
            </form>
            <p id="sw-task-status" class="status" role="status"></p>
        </section>

        <div id="sw-task-list" aria-busy="true">${classSkeleton("rows", 3)}</div>
    `;

    if (subject.classes.length) {
        document.getElementById("sw-task-toggle").addEventListener("click", function () {
            const panel = document.getElementById("sw-task-box");
            panel.hidden = !panel.hidden;
            this.setAttribute("aria-expanded", String(!panel.hidden));
            if (!panel.hidden) {
                document.getElementById("sw-title").focus();
            }
        });
        document.getElementById("sw-task-form").addEventListener("submit", postSubjectTask);
    }

    loadSubjectTasks();
}

// Loads every task tagged with the open subject, across all its classes.
async function loadSubjectTasks() {
    const subject = openSubject;
    const { data, error } = await supabaseClient
        .from("assignments")
        .select("*")
        .eq("subject_id", subject.id)
        .order("due_date", { ascending: true });
    const list = document.getElementById("sw-task-list");

    if (openSubject !== subject || !list) {
        return;
    }
    list.setAttribute("aria-busy", "false");

    if (error) {
        list.innerHTML = classState("error", "check", "Could not load tasks", "Check your connection and try again.",
            `<button type="button" class="ghost" data-stab="tasks">Try again</button>`);
        return;
    }

    if (!data.length) {
        list.innerHTML = classState("empty", "check", "No tasks yet",
            subject.classes.length ? "Use New task to post to this subject's classes." : "Add this subject to a class first.", "");
        return;
    }

    list.innerHTML = `<ul class="ctask-list">${data.map(function (task) {
        const due = classDue(task.due_date);
        return `
            <li class="ctask ${due.key}">
                ${classDateBlock(task.due_date)}
                <div class="ctask-body">
                    <h4>${safe(task.title)}</h4>
                    ${task.details ? `<p>${safe(task.details)}</p>` : ""}
                    <span class="badge in-review">${safe(className(task.class_id))}</span>
                    <span class="badge">${safe(taskTypeLabel(task.task_type))}</span>
                    <span class="badge ${due.badge}">${safe(taskDueText(task, due))}</span>
                    ${task.points == null ? "" : `<span class="badge">Total score: ${safe(scoreText(task.points))}</span>`}
                </div>
                <button type="button" class="icon-btn remove" data-cdel="assignments" data-id="${safeAttr(task.id)}" data-group="${safeAttr(task.post_group)}" aria-label="Remove task ${safeAttr(task.title)}" title="Remove task">${classIcon("trash")}</button>
            </li>
        `;
    }).join("")}</ul>`;
}

// Posts the subject task form: one copy of the task for each ticked class.
async function postSubjectTask(event) {
    event.preventDefault();

    const title = field("sw-title");
    const points = field("sw-points");
    const classIds = pickedClasses("sw-task-class");

    if (!title) {
        showStatus("sw-task-status", "Please give the task a title.", true);
        return;
    }
    if (points && !(Number(points) > 0)) {
        showStatus("sw-task-status", "The total score must be a number above 0.", true);
        return;
    }
    if (!classIds.length) {
        showStatus("sw-task-status", "Choose at least one class.", true);
        return;
    }

    const button = event.target.querySelector('button[type="submit"]');
    setBusy(button, true, "Posting...");

    const group = crypto.randomUUID();
    const { error } = await supabaseClient.from("assignments").insert(classIds.map(function (classId) {
        return {
            class_id: classId,
            post_group: group,
            subject_id: openSubject.id,
            title: title,
            details: field("sw-details"),
            instructions: field("sw-instructions"),
            criteria: field("sw-criteria") || null,
            task_type: field("sw-type"),
            due_date: field("sw-due") || null,
            due_time: field("sw-time") || null,
            points: points ? Number(points) : null,
            created_by: currentUserId
        };
    }));

    setBusy(button, false);

    if (error) {
        showStatus("sw-task-status", "Could not post the task. Please try again.", true);
        return;
    }

    event.target.reset();
    showStatus("sw-task-status", "", false);
    document.getElementById("sw-task-box").hidden = true;
    document.getElementById("sw-task-toggle").setAttribute("aria-expanded", "false");
    toast("Task \"" + title + "\" posted to " + classPlural(classIds.length, "class") + ".", false);
    loadSubjectTasks();
}

// Loads the open subject's announcements (one row per class it was posted to).
async function loadSubjectAnnouncements() {
    const subject = openSubject;
    const { data, error } = await supabaseClient
        .from("announcements")
        .select("*")
        .eq("subject_id", subject.id)
        .order("created_at", { ascending: false })
        .limit(30);
    const list = document.getElementById("sw-ann-list");

    if (openSubject !== subject || !list) {
        return;
    }
    list.setAttribute("aria-busy", "false");

    if (error) {
        list.innerHTML = classState("error", "news", "Could not load announcements", "Check your connection and try again.",
            `<button type="button" class="ghost" data-sw-ann-retry>Try again</button>`);
        return;
    }

    if (!data.length) {
        list.innerHTML = classState("empty", "news", "No announcements yet", "Use Add to post to this subject's classes.", "");
        return;
    }

    classAnnRows = data;
    list.innerHTML = data.map(function (row) {
        return `
            <article class="cw-ann" data-ann="${safeAttr(row.id)}">
                <div class="cw-ann-top">
                    <span class="cw-ann-icon">${classIcon("news")}</span>
                    <div>
                        <h4>${safe(row.title)}</h4>
                        <span class="hint">${safe(className(row.class_id))} · ${classNiceDate(String(row.created_at).slice(0, 10))}</span>
                    </div>
                    ${annEditButton(row)}
                    <button type="button" class="icon-btn remove" data-cw-ann-del="${safeAttr(row.id)}" data-group="${safeAttr(row.post_group)}" aria-label="Remove announcement ${safeAttr(row.title)}" title="Remove">${classIcon("trash")}</button>
                </div>
                <p>${safe(row.body)}</p>
            </article>
        `;
    }).join("");
}

// Posts an announcement from the subject workspace to each ticked class.
async function postSubjectAnnouncement(event) {
    event.preventDefault();

    const title = field("sw-ann-title");
    const body = field("sw-ann-body");
    const classIds = pickedClasses("sw-ann-class");

    if (!title || !body) {
        showStatus("sw-ann-status", "Please add a title and a message.", true);
        return;
    }
    if (!classIds.length) {
        showStatus("sw-ann-status", "Choose at least one class.", true);
        return;
    }

    const button = event.target.querySelector('button[type="submit"]');
    setBusy(button, true, "Posting...");

    const group = crypto.randomUUID();
    const { error } = await supabaseClient.from("announcements").insert(classIds.map(function (classId) {
        return {
            title: title,
            body: body,
            class_id: classId,
            post_group: group,
            subject_id: openSubject.id,
            pinned: false,
            created_by: currentUserId,
            author_name: currentProfile.full_name
        };
    }));

    setBusy(button, false);

    if (error) {
        showStatus("sw-ann-status", "Could not post the announcement. Please try again.", true);
        return;
    }

    event.target.reset();
    showStatus("sw-ann-status", "", false);
    document.getElementById("sw-ann-form").hidden = true;
    document.getElementById("sw-ann-toggle").setAttribute("aria-expanded", "false");
    toast("Announcement posted.", false);
    loadSubjectAnnouncements();
}


// Attendance section: date picker, one row per student with four status choices, and saved sheets.
function tabAttendance() {
    const box = document.getElementById("class-tab");
    const today = classTodayString();

    box.innerHTML = `
        ${sectionHead("Attendance", "Only teachers and officers allowed to take attendance can see these records.")}
        <section class="panel">
            <form id="att-form" class="att-toolbar">
                <label class="att-date">Date <input type="date" id="att-date" value="${today}" required></label>
                <label class="search-field">
                    ${classIcon("search")}
                    <input type="search" id="att-search" placeholder="Find a student" aria-label="Find a student" autocomplete="off">
                </label>
                <button type="button" class="ghost" data-att-all>Mark all present</button>
                <button type="submit" id="att-save">Save attendance</button>
            </form>
            <div id="att-summary" class="att-summary" aria-live="polite"></div>
            <p id="att-status" class="status" role="status"></p>
            <div id="att-list" aria-busy="true">${classSkeleton("rows", 4)}</div>
        </section>
        <section class="panel">
            <div class="panel-head"><h3>Saved sheets</h3></div>
            <p class="hint">Pick a day to open its attendance.</p>
            <div id="att-saved" class="att-saved" aria-busy="true">${classSkeleton("rows", 1)}</div>
        </section>
    `;

    document.getElementById("att-date").addEventListener("change", loadAttendance);
    document.getElementById("att-form").addEventListener("submit", saveAttendance);
    document.getElementById("att-search").addEventListener("input", function (event) {
        filterRows("#att-list .att-row", event.target.value);
    });
    document.getElementById("att-list").addEventListener("change", updateAttendanceSummary);
    loadAttendance();
    loadAttendanceDates();
}

// Lists the days that already have saved attendance (class_attendance_dates database function).
async function loadAttendanceDates() {
    const cls = openClass;
    const { data, error } = await supabaseClient.rpc("class_attendance_dates", { p_class: cls.id });
    const box = document.getElementById("att-saved");

    if (openClass !== cls || !box) {
        return;
    }
    box.setAttribute("aria-busy", "false");

    if (error) {
        box.innerHTML = classState("error", "calendar", "Could not load saved sheets", "Check your connection and try again.",
            `<button type="button" class="ghost" data-att-dates-retry>Try again</button>`);
        return;
    }

    box.innerHTML = data.length
        ? `<div class="chip-filters" role="group" aria-label="Saved attendance days">${data.map(function (row) {
            return `<button type="button" class="chip" data-att-day="${safeAttr(row.att_date)}" aria-pressed="false">${safe(classNiceDate(row.att_date))} · ${classPlural(Number(row.marked), "student")}</button>`;
        }).join("")}</div>`
        : `<p class="empty">No attendance has been saved yet.</p>`;

    markAttendanceDay();
}

// Highlights the saved-sheet chip that matches the date being viewed.
function markAttendanceDay() {
    const date = document.getElementById("att-date");
    document.querySelectorAll("[data-att-day]").forEach(function (chip) {
        const on = Boolean(date) && chip.dataset.attDay === date.value;
        chip.classList.toggle("active", on);
        chip.setAttribute("aria-pressed", String(on));
    });
}

// Hides list rows whose data-name does not contain the search text.
function filterRows(selector, value) {
    const query = value.trim().toLowerCase();
    document.querySelectorAll(selector).forEach(function (row) {
        row.hidden = Boolean(query) && row.dataset.name.indexOf(query) === -1;
    });
}

// Loads the student list and any attendance already saved for the chosen date. Unsaved students default to Present.
async function loadAttendance() {
    const list = document.getElementById("att-list");
    const cls = openClass;
    const date = field("att-date");

    list.setAttribute("aria-busy", "true");
    list.innerHTML = classSkeleton("rows", 4);
    document.getElementById("att-summary").innerHTML = "";
    markAttendanceDay();

    const results = await Promise.all([
        supabaseClient.rpc("class_roster", { p_class: cls.id }),
        supabaseClient.from("attendance").select("student_id, status").eq("class_id", cls.id).eq("att_date", date)
    ]);

    if (openClass !== cls || !document.getElementById("att-list")) {
        return;
    }

    list.setAttribute("aria-busy", "false");
    const roster = results[0];

    if (roster.error) {
        list.innerHTML = classState("error", "users", "Could not load the class list", "Check your connection and try again.",
            `<button type="button" class="ghost" data-tab="attendance">Try again</button>`);
        return;
    }

    if (!roster.data.length) {
        list.innerHTML = classState("empty", "users", "No students yet", "Students appear here after they join with the class code.",
            classAccess.teacher ? `<button type="button" class="ghost" data-copy-code="${safeAttr(cls.code)}">${classIcon("copy")}Copy class code</button>` : "");
        return;
    }

    const saved = {};
    (results[1].data || []).forEach(function (r) {
        saved[r.student_id] = r.status;
    });
    list.dataset.saved = String(Object.keys(saved).length);

    list.innerHTML = roster.data.map(function (student) {
        const current = saved[student.student_id] || "Present";
        const name = String(student.full_name || "Student");
        return `
            <div class="att-row" data-student="${safeAttr(student.student_id)}" data-name="${safeAttr(name.toLowerCase())}">
                <div class="att-who">
                    <span class="mini-avatar" aria-hidden="true">${safe(classInitials(name))}</span>
                    <div>
                        <strong>${safe(name)}</strong>
                        <span class="hint">${student.section ? safe(student.section) : "No section"}${saved[student.student_id] ? "" : " · not saved yet"}</span>
                    </div>
                </div>
                <div class="seg-control" role="radiogroup" aria-label="Attendance for ${safeAttr(name)}">
                    ${ATTENDANCE_STATUS.map(function (status) {
                        return `<label class="seg-opt ${status.toLowerCase()}"><input type="radio" name="att-${safeAttr(student.student_id)}" value="${status}"${status === current ? " checked" : ""}><span>${status}</span></label>`;
                    }).join("")}
                </div>
            </div>
        `;
    }).join("");

    updateAttendanceSummary();
}

// Counts the chosen statuses and shows whether the sheet has been saved.
function updateAttendanceSummary() {
    const summary = document.getElementById("att-summary");
    const list = document.getElementById("att-list");
    const rows = document.querySelectorAll("#att-list .att-row");

    if (!summary || !rows.length) {
        return;
    }

    const counts = { Present: 0, Late: 0, Absent: 0, Excused: 0 };
    rows.forEach(function (row) {
        const picked = row.querySelector("input:checked");
        if (picked) {
            counts[picked.value]++;
        }
    });

    const saved = Number(list.dataset.saved || 0);

    summary.innerHTML = `
        ${ATTENDANCE_STATUS.map(function (status) {
            return `<span class="att-count ${status.toLowerCase()}"><i class="seg-dot k-${status.toLowerCase()}"></i>${status}<b>${counts[status]}</b></span>`;
        }).join("")}
        <span class="hint">${saved === rows.length ? "Saved for this date" : saved ? saved + " of " + rows.length + " saved" : "Not saved yet"}</span>
    `;
}

// Saves the whole sheet for the chosen date. Saving again for the same date replaces it (upsert).
async function saveAttendance(event) {
    event.preventDefault();

    const date = field("att-date");
    const rows = document.querySelectorAll("#att-list .att-row");

    if (!date) {
        showStatus("att-status", "Please choose a date.", true);
        return;
    }

    if (rows.length === 0) {
        showStatus("att-status", "No students have joined this class yet.", true);
        return;
    }

    const records = Array.from(rows).map(function (row) {
        const picked = row.querySelector("input:checked");
        return {
            class_id: openClass.id,
            student_id: row.dataset.student,
            att_date: date,
            status: picked ? picked.value : "Present",
            marked_by: currentUserId
        };
    });

    const button = document.getElementById("att-save");
    setBusy(button, true, "Saving...");

    const { error } = await supabaseClient
        .from("attendance")
        .upsert(records, { onConflict: "class_id,student_id,att_date" });

    setBusy(button, false);

    if (error) {
        showStatus("att-status", "Could not save attendance. Please try again.", true);
        return;
    }

    showStatus("att-status", "", false);
    toast("Attendance saved for " + classNiceDate(date) + ".", false);
    loadAttendance();
    loadAttendanceDates();
}


// Students & Officers section (teachers): per-student officer settings and permissions.
function tabOfficers() {
    const box = document.getElementById("class-tab");

    box.innerHTML = `
        ${sectionHead("Students & Officers", "Choose what each student may do. Taking attendance also needs Officer ticked.")}
        <section class="panel">
            <div class="class-toolbar">
                <label class="search-field">
                    ${classIcon("search")}
                    <input type="search" id="officer-search" placeholder="Find a student" aria-label="Find a student" autocomplete="off">
                </label>
                <span class="hint" id="officer-count"></span>
            </div>
            <p id="officer-status" class="status" role="status"></p>
            <div id="officer-list" aria-busy="true">${classSkeleton("rows", 4)}</div>
            <datalist id="officer-titles">${OFFICER_TITLES.map(function (t) { return `<option value="${safeAttr(t)}"></option>`; }).join("")}</datalist>
        </section>
    `;

    document.getElementById("officer-search").addEventListener("input", function (event) {
        filterRows("#officer-list .officer-row", event.target.value);
    });

    loadOfficers();
}

// Loads the students with their officer settings and draws one row of controls per student.
async function loadOfficers() {
    const list = document.getElementById("officer-list");
    const cls = openClass;

    // class_roster_v2 = class_roster plus can_announcements.
    const { data, error } = await supabaseClient.rpc("class_roster_v2", { p_class: cls.id });

    if (openClass !== cls || !document.getElementById("officer-list")) {
        return;
    }

    list.setAttribute("aria-busy", "false");

    if (error) {
        list.innerHTML = classState("error", "users", "Could not load the class list", "Check your connection and try again.",
            `<button type="button" class="ghost" data-tab="officers">Try again</button>`);
        return;
    }

    const officers = data.filter(function (s) { return s.is_officer; }).length;
    document.getElementById("officer-count").textContent = classPlural(data.length, "student") + " · " + classPlural(officers, "officer");

    if (!data.length) {
        list.innerHTML = classState("empty", "users", "No students yet", "Students appear here after they join with the class code.",
            `<button type="button" class="ghost" data-copy-code="${safeAttr(cls.code)}">${classIcon("copy")}Copy class code</button>`);
        return;
    }

    list.innerHTML = `<div class="officer-rows">${data.map(function (student) {
        const name = String(student.full_name || "Student");
        const id = safeAttr(student.student_id);
        return `
            <div class="officer-row${student.is_officer ? " is-officer" : ""}" data-officer-row data-name="${safeAttr(name.toLowerCase())}">
                <div class="att-who">
                    <span class="mini-avatar" aria-hidden="true">${safe(classInitials(name))}</span>
                    <div><strong>${safe(name)}</strong><span class="hint">${student.section ? safe(student.section) : "No section"}</span></div>
                </div>
                <div class="officer-controls">
                    <label class="check"><input type="checkbox" data-f="is_officer"${student.is_officer ? " checked" : ""}> Officer</label>
                    <input type="text" data-f="officer_title" list="officer-titles" value="${safeAttr(student.officer_title || "")}" placeholder="Title, e.g. President" aria-label="Officer title for ${safeAttr(name)}" maxlength="40">
                    <label class="check"><input type="checkbox" data-f="can_attendance"${student.can_attendance ? " checked" : ""}> Takes attendance</label>
                    <label class="check"><input type="checkbox" data-f="can_assignments"${student.can_assignments ? " checked" : ""}> Posts tasks</label>
                    <label class="check"><input type="checkbox" data-f="can_announcements"${student.can_announcements ? " checked" : ""}> Posts announcements</label>
                    <button type="button" class="ghost" data-save-officer="${id}" aria-label="Save settings for ${safeAttr(name)}">Save</button>
                    <button type="button" class="danger" data-remove-student="${id}" data-name="${safeAttr(name)}" aria-label="Remove ${safeAttr(name)} from this class">Remove</button>
                </div>
            </div>
        `;
    }).join("")}</div>`;
}


// Teachers section (class owner): add co-teachers by email and see who teaches the class.
function tabTeachers() {
    const box = document.getElementById("class-tab");

    box.innerHTML = `
        ${sectionHead("Teachers", "Co-teachers can see this class, post tasks and take attendance. Add them by their account email.")}
        <section class="panel">
            <form id="cot-form" class="grid-form cw-inline-form">
                <input type="email" id="cot-email" placeholder="Teacher email" required>
                <button type="submit">${classIcon("plus")}Add teacher</button>
            </form>
            <p id="cot-status" class="status" role="status"></p>
            <div id="cot-list" aria-busy="true">${classSkeleton("rows", 2)}</div>
        </section>
    `;

    document.getElementById("cot-form").addEventListener("submit", addCoTeacher);
    loadCoTeachers();
}

// Adds a co-teacher by their account email (add_co_teacher database function).
async function addCoTeacher(event) {
    event.preventDefault();

    const button = event.target.querySelector('button[type="submit"]');
    setBusy(button, true, "Adding...");

    const { error } = await supabaseClient.rpc("add_co_teacher", {
        p_class: openClass.id,
        p_email: field("cot-email")
    });

    setBusy(button, false);

    if (error) {
        showStatus("cot-status", error.message, true);
        return;
    }

    document.getElementById("cot-form").reset();
    showStatus("cot-status", "", false);
    toast("Teacher added.", false);
    loadCoTeachers();
}

// Lists the class's teachers with the subjects each one teaches here.
async function loadCoTeachers() {
    const list = document.getElementById("cot-list");
    const cls = openClass;

    const results = await Promise.all([
        supabaseClient.rpc("class_teacher_list", { p_class: cls.id }),
        supabaseClient.rpc("class_teacher_subjects", { p_class: cls.id })
    ]);
    const { data, error } = results[0];
    const subjects = results[1].data || [];

    if (openClass !== cls || !document.getElementById("cot-list")) {
        return;
    }

    list.setAttribute("aria-busy", "false");

    if (error) {
        list.innerHTML = classState("error", "teacher", "Could not load teachers", "Check your connection and try again.",
            `<button type="button" class="ghost" data-tab="teachers">Try again</button>`);
        return;
    }

    list.innerHTML = `<ul class="teacher-list">${data.map(function (row) {
        const name = String(row.full_name || "Teacher");
        const taught = subjects
            .filter(function (s) { return s.teacher_id === row.teacher_id; })
            .map(function (s) { return s.subject_name; });
        return `
            <li>
                <span class="mini-avatar" aria-hidden="true">${safe(classInitials(name))}</span>
                <div><strong>${safe(name)}</strong><span class="hint">${row.is_owner ? "Owner" : "Co-teacher"}${taught.length ? " · " + safe(taught.join(", ")) : ""}</span></div>
                ${row.is_owner
                    ? `<span class="badge approved">Owner</span>`
                    : `<button type="button" class="danger" data-remove-cot="${safeAttr(row.teacher_id)}" aria-label="Remove ${safeAttr(name)} from this class">Remove</button>`}
            </li>
        `;
    }).join("")}</ul>`;
}


// ======================================================================
// 6. Announcements
// ======================================================================
// Shows or hides the announcement form in the class workspace. With no argument it toggles.
function toggleAnnForm(open) {
    const form = document.getElementById("cw-ann-form");
    const button = document.getElementById("cw-ann-toggle");

    if (!form || !button) {
        return;
    }

    const show = open === undefined ? form.hidden : open;
    form.hidden = !show;
    button.setAttribute("aria-expanded", String(show));

    if (show) {
        document.getElementById("cw-ann-title").focus();
    }
}

// Loads the open class's announcements, pinned first, newest next.
async function loadClassAnnouncements() {
    const cls = openClass;
    const box = document.getElementById("cw-ann-list");

    if (!box) {
        return;
    }

    const { data, error } = await supabaseClient
        .from("announcements")
        .select("*")
        .eq("class_id", cls.id)
        .order("pinned", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(20);

    const list = document.getElementById("cw-ann-list");
    if (openClass !== cls || !list) {
        return;
    }

    list.setAttribute("aria-busy", "false");

    if (error) {
        list.innerHTML = classState("error", "news", "Could not load announcements", "Check your connection and try again.",
            `<button type="button" class="ghost" data-cw-ann-retry>Try again</button>`);
        return;
    }

    if (!data.length) {
        list.innerHTML = classState("empty", "news", "No announcements yet",
            classAccess.post ? "Use Add to post an update for this class." : "Updates for this class will appear here.", "");
        return;
    }

    classAnnRows = data;
    list.innerHTML = data.map(function (row) {
        const canRemove = row.created_by === currentUserId || currentRole === "teacher";
        return `
            <article class="cw-ann${row.pinned ? " pinned" : ""}" data-ann="${safeAttr(row.id)}">
                <div class="cw-ann-top">
                    <span class="cw-ann-icon">${classIcon("news")}</span>
                    <div>
                        <h4>${safe(row.title)}</h4>
                        <span class="hint">${classNiceDate(String(row.created_at).slice(0, 10))}${row.author_name ? " · " + safe(row.author_name) : ""}${row.subject_id && subjectName(row.subject_id) ? " · " + safe(subjectName(row.subject_id)) : ""}</span>
                    </div>
                    ${annEditButton(row)}
                    ${canRemove ? `<button type="button" class="icon-btn remove" data-cw-ann-del="${safeAttr(row.id)}" data-group="${safeAttr(row.post_group)}" aria-label="Remove announcement ${safeAttr(row.title)}" title="Remove">${classIcon("trash")}</button>` : ""}
                </div>
                ${row.pinned ? `<span class="badge new">Pinned</span>` : ""}
                <p>${safe(row.body)}</p>
            </article>
        `;
    }).join("");
}

// Teachers only: the announcements UPDATE policy allows teachers, not student posters.
function annEditButton(row) {
    return currentRole === "teacher"
        ? `<button type="button" class="ghost" data-cw-ann-edit="${safeAttr(row.id)}" aria-label="Edit announcement ${safeAttr(row.title)}">Edit</button>`
        : "";
}

// Reloads whichever announcements panel is on screen: the subject's or the class's.
function reloadAnnouncements() {
    if (openSubject) {
        loadSubjectAnnouncements();
    } else {
        loadClassAnnouncements();
    }
}

// Turns an announcement card into an edit form, and saves the changes.
function editAnnouncement(id) {
    const row = classAnnRows.find(function (r) { return r.id === id; });
    const card = document.querySelector('[data-ann="' + id + '"]');
    if (!row || !card) {
        return;
    }

    card.innerHTML = `
        <form class="cw-ann-form" data-ann-edit-form>
            <input type="text" name="title" value="${safeAttr(row.title)}" aria-label="Announcement title" maxlength="120" required>
            <textarea name="body" aria-label="Announcement message" rows="4" required>${safe(row.body)}</textarea>
            ${row.class_id ? `
            <fieldset class="check-list">
                <legend>Sections</legend>
                <div id="ann-edit-sections-${safeAttr(id)}" aria-busy="true"><p class="hint">Loading sections...</p></div>
            </fieldset>` : ""}
            <div class="form-actions">
                <button type="submit">Save</button>
                <button type="button" class="ghost" data-cw-ann-edit-cancel>Cancel</button>
            </div>
            <p class="status" role="status"></p>
        </form>
    `;

    const form = card.querySelector("form");
    form.elements.namedItem("title").focus();

    // Sections this post's copies are in; school-wide posts have none. Loaded in the background; submit waits for it.
    const pickName = "ann-edit-section-" + id;
    let existing = [];
    let picksLoaded = false;
    const sectionsReady = row.class_id ? (async function () {
        existing = (await postSections("announcements", row.post_group)) || [row.class_id];
        picksLoaded = await fillSectionPicks("ann-edit-sections-" + id, pickName, existing);
    })() : Promise.resolve();
    form.addEventListener("submit", async function (event) {
        event.preventDefault();
        const title = form.elements.namedItem("title").value.trim();
        const body = form.elements.namedItem("body").value.trim();
        const status = form.querySelector(".status");

        if (!title || !body) {
            status.textContent = "Please add a title and a message.";
            status.className = "status bad";
            return;
        }

        await sectionsReady;
        const picked = picksLoaded ? pickedClasses(pickName) : existing;
        if (row.class_id && !picked.length) {
            status.textContent = "Choose at least one section.";
            status.className = "status bad";
            return;
        }

        const button = form.querySelector('button[type="submit"]');
        setBusy(button, true, "Saving...");
        let problem;
        if (row.class_id) {
            problem = await savePostToSections("announcements",
                { title: title, body: body, pinned: row.pinned, author_name: row.author_name }, picked, row.post_group, existing);
        } else {
            // School-wide: one row. .select() so an update blocked by RLS (zero rows, no error) is reported as a failure.
            const { data, error } = await supabaseClient.from("announcements").update({ title: title, body: body }).eq("id", id).select("id");
            problem = error || !data.length ? "Could not save the announcement. Please try again." : "";
        }
        setBusy(button, false);

        if (problem === null) {
            return;
        }
        if (problem) {
            status.textContent = problem;
            status.className = "status bad";
            return;
        }

        toast("Announcement updated.", false);
        reloadAnnouncements();
    });
}

// Posts an announcement to the open class.
async function postClassAnnouncement(event) {
    event.preventDefault();

    const title = field("cw-ann-title");
    const body = field("cw-ann-body");

    if (!title || !body) {
        showStatus("cw-ann-status", "Please add a title and a message.", true);
        return;
    }

    // Teachers post to the ticked sections; student posters only to their own class.
    const picked = document.querySelector('input[name="cw-ann-section"]') ? pickedClasses("cw-ann-section") : [openClass.id];
    if (!picked.length) {
        showStatus("cw-ann-status", "Choose at least one section.", true);
        return;
    }

    const button = event.target.querySelector('button[type="submit"]');
    setBusy(button, true, "Posting...");

    const problem = await savePostToSections("announcements", {
        title: title,
        body: body,
        pinned: false,
        author_name: currentProfile.full_name
    }, picked, crypto.randomUUID(), []);

    setBusy(button, false);

    if (problem) {
        showStatus("cw-ann-status", "Could not post the announcement. Please try again.", true);
        return;
    }

    event.target.reset();
    showStatus("cw-ann-status", "", false);
    toggleAnnForm(false);
    toast("Announcement posted.", false);
    loadClassAnnouncements();
}


// ======================================================================
// 7. Click handling
// ======================================================================
// One click listener for the whole Classes page. Buttons say what they do with data-* attributes
// (e.g. data-delete-class="<id>"), so content redrawn with innerHTML needs no new listeners.
// Each branch handles one kind of button and returns.
document.addEventListener("click", async function (event) {
    if (currentPage !== "classes") {
        return;
    }

    const target = event.target;

    // Copy a class code.
    const copy = target.closest("[data-copy-code]");
    if (copy) {
        copyClassCode(copy.dataset.copyCode);
        return;
    }

    // Delete a class after confirming. Returns to the class list if that class was open.
    const del = target.closest("[data-delete-class]");
    if (del) {
        const cls = classCache.find(function (c) { return c.id === del.dataset.deleteClass; });
        if (!cls || !await askConfirm("Delete the class \"" + cls.name + "\"? Its tasks, attendance and members will be removed. This cannot be undone.")) {
            return;
        }
        del.disabled = true;
        const { error } = await supabaseClient.from("classes").delete().eq("id", cls.id);
        del.disabled = false;
        if (error) {
            toast("Could not delete the class. Please try again.");
            return;
        }
        toast("Class \"" + cls.name + "\" deleted.", false);
        if (openClass && openClass.id === cls.id) {
            renderClasses();
        } else {
            loadClassList();
        }
        return;
    }

    // Retry loading the teacher's subjects.
    if (target.closest("[data-subject-retry]")) {
        loadMySubjects();
        return;
    }

    // Open a subject workspace.
    const openSub = target.closest("[data-open-subject]");
    if (openSub) {
        openSubjectDetail(openSub.dataset.openSubject);
        return;
    }

    // Delete a subject after confirming. Its tasks and announcements stay, without the subject tag.
    const delSub = target.closest("[data-delete-subject]");
    if (delSub) {
        const id = delSub.dataset.deleteSubject;
        const subject = openSubject && openSubject.id === id ? openSubject : mySubjects.find(function (s) { return s.id === id; });
        const name = subject ? subject.name : "this subject";
        if (!await askConfirm("Delete " + name + "? Its tasks and announcements stay in their classes without the subject tag.")) {
            return;
        }
        delSub.disabled = true;
        const { data, error } = await supabaseClient.from("subjects").delete().eq("id", id).select("id");
        delSub.disabled = false;
        if (error || !data.length) {
            toast("Could not delete the subject. Please try again.");
            return;
        }
        toast("Subject \"" + name + "\" deleted.", false);
        if (openSubject) {
            renderClasses();
        } else {
            loadMySubjects();
        }
        return;
    }

    // Take a subject off one class after confirming.
    const unlink = target.closest("[data-unlink-subject]");
    if (unlink) {
        if (!await askConfirm("Remove this subject from " + className(unlink.dataset.class) + "? Its tasks stay in the class without the subject tag.")) {
            return;
        }
        const { data, error } = await supabaseClient
            .from("subject_classes")
            .delete()
            .eq("subject_id", unlink.dataset.unlinkSubject)
            .eq("class_id", unlink.dataset.class)
            .select("class_id");
        if (error || !data.length) {
            toast("Could not remove the subject. Please try again.");
            return;
        }
        toast("Subject removed from " + className(unlink.dataset.class) + ".", false);
        if (openSubject) {
            openSubjectDetail(openSubject.id, "overview");
        } else {
            loadClassSubjectList();
        }
        return;
    }

    // Show only one subject's tasks in the Assignments section.
    const subTasks = target.closest("[data-subject-tasks]");
    if (subTasks) {
        classTaskSubject = subTasks.dataset.subjectTasks;
        classTaskFilter = "all";
        classTaskQuery = "";
        showTab("assignments");
        return;
    }

    // Switch subject workspace section.
    const stab = target.closest("[data-stab]");
    if (stab) {
        showSubjectTab(stab.dataset.stab);
        return;
    }

    // Cancel the subject task form.
    if (target.closest("[data-sw-task-close]")) {
        document.getElementById("sw-task-form").reset();
        showStatus("sw-task-status", "", false);
        document.getElementById("sw-task-box").hidden = true;
        document.getElementById("sw-task-toggle").setAttribute("aria-expanded", "false");
        return;
    }

    // Cancel the subject announcement form.
    if (target.closest("[data-sw-ann-cancel]")) {
        document.getElementById("sw-ann-form").reset();
        showStatus("sw-ann-status", "", false);
        document.getElementById("sw-ann-form").hidden = true;
        document.getElementById("sw-ann-toggle").setAttribute("aria-expanded", "false");
        return;
    }

    // Retry loading subject announcements.
    if (target.closest("[data-sw-ann-retry]")) {
        loadSubjectAnnouncements();
        return;
    }

    // Open a saved attendance sheet.
    const attDay = target.closest("[data-att-day]");
    if (attDay) {
        document.getElementById("att-date").value = attDay.dataset.attDay;
        loadAttendance();
        return;
    }

    // Retry loading the saved attendance days.
    if (target.closest("[data-att-dates-retry]")) {
        loadAttendanceDates();
        return;
    }

    // Make a new class code after confirming (retries if the random code is taken).
    const newCode = target.closest("[data-new-code]");
    if (newCode) {
        if (!await askConfirm("Make a new class code? The old code will stop working for new students.")) {
            return;
        }
        for (let attempt = 0; attempt < 4; attempt++) {
            const code = makeCode();
            const { error } = await supabaseClient
                .from("classes")
                .update({ code: code })
                .eq("id", newCode.dataset.newCode);

            if (!error) {
                const cls = classCache.find(function (c) { return c.id === newCode.dataset.newCode; });
                if (cls) {
                    cls.code = code;
                }
                const label = document.getElementById("cw-code");
                const copyButton = document.getElementById("cw-copy");
                if (label) {
                    label.textContent = code;
                }
                if (copyButton) {
                    copyButton.dataset.copyCode = code;
                }
                toast("New class code: " + code + ". The old code no longer works.", false);
                return;
            }

            if (error.code !== "23505") {
                break;
            }
        }
        toast("Could not create a new code. Please try again.");
        return;
    }

    // Scroll to the class list.
    if (target.closest("[data-class-jump]")) {
        document.getElementById("class-panel").scrollIntoView({ behavior: "smooth" });
        return;
    }

    // Retry loading the class list.
    if (target.closest("[data-class-retry]")) {
        loadClassList();
        return;
    }

    // Open the New class / Join a class form.
    if (target.closest("[data-class-form-open]")) {
        toggleClassForm(true);
        return;
    }

    // Clear the class search and filter.
    if (target.closest("[data-class-clear]")) {
        classQuery = "";
        classFilter = "all";
        document.getElementById("class-search").value = "";
        document.querySelectorAll("[data-class-filter]").forEach(function (chip) {
            chip.classList.toggle("active", chip.dataset.classFilter === "all");
            chip.setAttribute("aria-pressed", String(chip.dataset.classFilter === "all"));
        });
        drawClassGrid();
        return;
    }

    // Apply a class filter chip.
    const filter = target.closest("[data-class-filter]");
    if (filter) {
        classFilter = filter.dataset.classFilter;
        document.querySelectorAll("[data-class-filter]").forEach(function (chip) {
            const on = chip === filter;
            chip.classList.toggle("active", on);
            chip.setAttribute("aria-pressed", String(on));
        });
        drawClassGrid();
        return;
    }

    // Back from a workspace to the class list.
    if (target.closest("[data-classes-back]")) {
        renderClasses();
        return;
    }

    // Apply a task filter chip.
    const taskFilter = target.closest("[data-ctask-filter]");
    if (taskFilter) {
        classTaskFilter = taskFilter.dataset.ctaskFilter;
        document.querySelectorAll("[data-ctask-filter]").forEach(function (chip) {
            const on = chip === taskFilter;
            chip.classList.toggle("active", on);
            chip.setAttribute("aria-pressed", String(on));
        });
        drawAssignments();
        return;
    }

    // Clear the task search and filters.
    if (target.closest("[data-ctask-clear]")) {
        classTaskFilter = "all";
        classTaskQuery = "";
        classTaskSubject = "all";
        document.getElementById("task-search").value = "";
        document.getElementById("task-subject").value = "all";
        document.querySelectorAll("[data-ctask-filter]").forEach(function (chip) {
            const on = chip.dataset.ctaskFilter === "all";
            chip.classList.toggle("active", on);
            chip.setAttribute("aria-pressed", String(on));
        });
        drawAssignments();
        return;
    }

    // Open the task form.
    if (target.closest("[data-task-form-open]")) {
        toggleTaskForm(true);
        return;
    }

    // Cancel the task form.
    if (target.closest("[data-task-form-close]")) {
        resetTaskForm();
        toggleTaskForm(false);
        return;
    }

    // Edit a task.
    const taskEdit = target.closest("[data-task-edit]");
    if (taskEdit) {
        editTask(taskEdit.dataset.taskEdit);
        return;
    }

    // Open or close a task's score entry.
    const taskScores = target.closest("[data-task-scores]");
    if (taskScores) {
        toggleScores(taskScores.dataset.taskScores);
        return;
    }

    // Mark every student present (not saved until Save is pressed).
    if (target.closest("[data-att-all]")) {
        document.querySelectorAll('#att-list .att-row input[value="Present"]').forEach(function (input) {
            input.checked = true;
        });
        updateAttendanceSummary();
        showStatus("att-status", "Everyone is marked present. Save to keep it.", false);
        return;
    }

    // Cancel the class announcement form.
    if (target.closest("[data-cw-ann-cancel]")) {
        document.getElementById("cw-ann-form").reset();
        showStatus("cw-ann-status", "", false);
        toggleAnnForm(false);
        return;
    }

    // Retry loading class announcements.
    if (target.closest("[data-cw-ann-retry]")) {
        loadClassAnnouncements();
        return;
    }

    // Remove an announcement after confirming.
    const annDel = target.closest("[data-cw-ann-del]");
    if (annDel) {
        if (!await askConfirm("Remove this announcement from all its sections?")) {
            return;
        }
        // Every copy of the post (same post_group); RLS limits it to copies this user may remove.
        const { error } = await supabaseClient.from("announcements").delete().eq("post_group", annDel.dataset.group);
        if (error) {
            toast("Could not remove it. You can only remove announcements you are allowed to manage.");
            return;
        }
        toast("Announcement removed.", false);
        reloadAnnouncements();
        return;
    }

    // Edit an announcement in place.
    const annEdit = target.closest("[data-cw-ann-edit]");
    if (annEdit) {
        editAnnouncement(annEdit.dataset.cwAnnEdit);
        return;
    }

    // Cancel editing an announcement.
    if (target.closest("[data-cw-ann-edit-cancel]")) {
        reloadAnnouncements();
        return;
    }

    // Student: mark a task done, or unsubmit it.
    const taskDone = target.closest("[data-task-done]");
    if (taskDone) {
        const id = taskDone.dataset.taskDone;
        const wasDone = classDone.has(id);
        if (wasDone && !await askConfirm("Unsubmit this task? It will show as not done until you mark it again.")) {
            return;
        }
        taskDone.disabled = true;
        // .select() so a change blocked by RLS (zero rows, no error) is reported as a failure.
        const { data, error } = wasDone
            ? await supabaseClient.from("assignment_completions").delete().eq("assignment_id", id).eq("student_id", currentUserId).select("assignment_id")
            : await supabaseClient.from("assignment_completions").insert({ assignment_id: id, student_id: currentUserId }).select("assignment_id");
        taskDone.disabled = false;
        if (error || !data.length) {
            toast("Could not update the task. Please try again.");
            return;
        }
        if (wasDone) {
            classDone.delete(id);
        } else {
            classDone.add(id);
        }
        drawAssignments();
        return;
    }

    // Teacher: remove a student from the class after confirming. Their account is kept.
    const removeStudent = target.closest("[data-remove-student]");
    if (removeStudent) {
        if (!await askConfirm("Remove " + removeStudent.dataset.name + " from this class? Their account is kept, and they can join again with the class code.")) {
            return;
        }
        const { data, error } = await supabaseClient
            .from("class_members")
            .delete()
            .eq("class_id", openClass.id)
            .eq("student_id", removeStudent.dataset.removeStudent)
            .select("student_id");
        if (error || !data.length) {
            showStatus("officer-status", "Could not remove the student. Please try again.", true);
            return;
        }
        classTasks = null;
        toast(removeStudent.dataset.name + " was removed from the class.", false);
        loadOfficers();
        return;
    }

    // Switch class workspace section (from the menu or from a tile or button). Some buttons also preset a task filter or open the task form.
    const tab = target.closest("[data-tab]");
    if (tab) {
        if (tab.dataset.taskPreset) {
            classTaskFilter = tab.dataset.taskPreset;
            classTaskQuery = "";
        }
        if (tab.dataset.tab === "assignments" && tab.hasAttribute("data-task-new")) {
            classSection = "assignments";
            showTab("assignments");
            toggleTaskForm(true);
            return;
        }
        showTab(tab.dataset.tab);
        if (tab.closest(".cw-menu") === null) {
            document.getElementById("class-tab").focus({ preventScroll: true });
        }
        return;
    }

    // Remove a task after confirming.
    const remove = target.closest("[data-cdel]");
    if (remove) {
        if (!await askConfirm("Remove this task from all its sections? This cannot be undone.")) {
            return;
        }

        // Every copy of the task (same post_group); RLS limits it to copies this user may remove.
        const { error } = await supabaseClient.from(remove.dataset.cdel).delete().eq("post_group", remove.dataset.group);

        if (error) {
            toast("Could not remove it. Please try again.");
            return;
        }

        toast("Task removed.", false);
        if (openSubject) {
            loadSubjectTasks();
        } else {
            loadAssignments(true);
        }
        return;
    }

    // Save one student's officer settings and permissions.
    const save = target.closest("[data-save-officer]");
    if (save) {
        const row = save.closest("[data-officer-row]");
        const get = function (name) {
            return row.querySelector('[data-f="' + name + '"]');
        };

        setBusy(save, true, "Saving...");

        const { data: saved, error } = await supabaseClient
            .from("class_members")
            .update({
                is_officer: get("is_officer").checked,
                officer_title: get("officer_title").value.trim(),
                can_attendance: get("can_attendance").checked,
                can_assignments: get("can_assignments").checked,
                can_announcements: get("can_announcements").checked
            })
            .eq("class_id", openClass.id)
            .eq("student_id", save.dataset.saveOfficer)
            .select("student_id");

        setBusy(save, false);

        // RLS can block an update without an error, leaving zero rows changed.
        if (error || !saved || !saved.length) {
            showStatus("officer-status", "Could not save. Please try again.", true);
            return;
        }

        row.classList.toggle("is-officer", get("is_officer").checked);
        showStatus("officer-status", "", false);
        toast("Officer settings saved.", false);
        return;
    }

    // Class owner: remove a co-teacher after confirming. Their subjects are taken off the class too.
    const cot = target.closest("[data-remove-cot]");
    if (cot) {
        if (!await askConfirm("Remove this teacher from the class? Their subjects are taken off this class too.")) {
            return;
        }

        // The function also unlinks that teacher's subjects from this class (owner only).
        const { error } = await supabaseClient.rpc("remove_class_teacher", {
            p_class: openClass.id,
            p_teacher: cot.dataset.removeCot
        });

        if (error) {
            toast("Could not remove the teacher. Please try again.");
            return;
        }

        classTasks = null;
        toast("Teacher removed.", false);
        loadCoTeachers();
        return;
    }

    // Open a class (clicking a card or its Open button, but not its inputs or links).
    const open = target.closest("[data-open-class]");
    if (open && !target.closest("a, input, select, textarea")) {
        openClassDetail(open.dataset.openClass);
    }
});
