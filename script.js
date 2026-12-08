// script.js: the app shell, loaded first by index.html.
// It owns page switching (showPage), the dashboard, toasts and confirm dialogs, sign-in and sign-out,
// the Supabase connection, and the light/dark theme. Other page scripts rely on the globals made here:
// supabaseClient, currentRole, currentUserId, currentProfile and currentPage.

// ======================================================================
// Page switching
// ======================================================================
// Title shown in the browser tab for each page.
const PAGE_TITLES = {
    dashboard: "Dashboard",
    announcements: "Announcements",
    classes: "Classes",
    students: "Student Accounts",
    calendar: "Event Calendar",
    schedules: "Class Schedules",
    changes: "Schedule Changes",
    exams: "Exam Rooms",
    rooms: "Room Availability",
    map: "Campus Map",
    study: "Flashcards & Quiz",
tutoring: "Tutoring",
    "lost-and-found": "Lost and Found",
    reports: "Reports and Suggestions",
    survey: "Evaluation Survey",
    settings: "Settings"
};

// The function that draws each page. Each one lives in its page's own script file.
const PAGE_RENDERERS = {
    dashboard: function () { renderDashboard(); },
    announcements: function () { renderAnnouncements(); },
    classes: function () { renderClasses(); },
    students: function () { renderStudents(); },
    calendar: function () { renderCalendar(); },
    schedules: function () { renderSchedules(); },
    changes: function () { renderChanges(); },
    exams: function () { renderExams(); },
    rooms: function () { renderRooms(); },
    map: function () { renderMap(); },
    study: function () { renderStudy(); },
tutoring: function () { renderTutoring(); },
    "lost-and-found": function () { renderLostFound(); },
    reports: function () { renderReports(); },
    survey: function () { renderSurvey(); },
    settings: function () { renderSettings(); }
};

// The page on screen now. Page scripts check it so their click handlers only act on their own page.
let currentPage = "";

// Shows a page: highlights its menu button, sets the tab title, clears the main area and calls its renderer.
function showPage(page) {
    if (!PAGE_RENDERERS[page]) {
        return;
    }

    currentPage = page;
    if (typeof map3dDispose === "function") map3dDispose();
    document.querySelectorAll("[data-page]").forEach(function (button) {
        const on = button.dataset.page === page;
        button.classList.toggle("active", on);
        if (on) {
            button.setAttribute("aria-current", "page");
        } else {
            button.removeAttribute("aria-current");
        }
    });

    document.getElementById("topbar-page").textContent = PAGE_TITLES[page];
    document.title = PAGE_TITLES[page] + " · EduCentral";
    window.scrollTo(0, 0);

    PAGE_RENDERERS[page]();

    const heading = document.querySelector("#main-content h2");
    if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
    }
}

// ======================================================================
// Shared UI helpers
// ======================================================================
// Shows a short message at the bottom of the screen. isError styles it as an error; pass false for success.
function toast(message, isError) {
    const error = isError !== false;
    let region = document.getElementById("toast-region");

    if (!region) {
        region = document.createElement("div");
        region.id = "toast-region";
        region.setAttribute("aria-live", "polite");
        document.body.appendChild(region);
    }

    const item = document.createElement("div");
    item.className = "toast " + (error ? "bad" : "good");
    item.setAttribute("role", error ? "alert" : "status");

    const text = document.createElement("span");
    text.textContent = message;

    const close = document.createElement("button");
    close.type = "button";
    close.className = "toast-close";
    close.setAttribute("aria-label", "Dismiss");
    close.textContent = "×";
    close.addEventListener("click", function () { item.remove(); });

    item.append(text, close);
    region.appendChild(item);

    if (!error) {
        setTimeout(function () { item.remove(); }, 4000);
    }
}

// Asks a yes/no question in a dialog and resolves to true or false. The confirm button is named after the action (Delete, Remove...).
function askConfirm(message) {
    const verb = (message.match(/\b(delete|remove|clear)\b/i) || [])[1];
    const label = verb ? verb[0].toUpperCase() + verb.slice(1).toLowerCase() : "Continue";

    return new Promise(function (resolve) {
        const dialog = document.createElement("dialog");
        dialog.className = "confirm-dialog";
        dialog.setAttribute("aria-labelledby", "confirm-text");
        dialog.innerHTML = `
            <form method="dialog">
                <p id="confirm-text"></p>
                <div class="confirm-actions">
                    <button type="submit" value="cancel" class="btn-quiet" autofocus>Cancel</button>
                    <button type="submit" value="ok" class="btn-solid${verb ? " is-danger" : ""}"></button>
                </div>
            </form>`;
        dialog.querySelector("#confirm-text").textContent = message;
        dialog.querySelector('[value="ok"]').textContent = label;
        dialog.addEventListener("close", function () {
            dialog.remove();
            resolve(dialog.returnValue === "ok");
        });
        document.body.appendChild(dialog);
        dialog.showModal();
    });
}

// Accessibility: gives inputs that only have a placeholder a proper label, so screen readers can name them.
function labelFields(root) {
    root.querySelectorAll("input[placeholder], textarea[placeholder]").forEach(function (field) {
        if (field.closest("label") || field.getAttribute("aria-label") || (field.id && document.querySelector('label[for="' + field.id + '"]'))) {
            return;
        }

        const text = field.getAttribute("placeholder");

        if (!field.closest("form.grid-form") || field.type === "search" || /^search/i.test(text)) {
            field.setAttribute("aria-label", text);
            return;
        }

        const label = document.createElement("label");
        field.replaceWith(label);
        label.append(text, field);
        field.removeAttribute("placeholder");
    });
}

new MutationObserver(function () {
    labelFields(document.getElementById("main-content"));
}).observe(document.getElementById("main-content"), { childList: true, subtree: true });

// ======================================================================
// Dashboard
// ======================================================================
// "Good morning", "Good afternoon" or "Good evening" for the current time.
function greetingWord() {
    const hour = new Date().getHours();
    if (hour < 12) {
        return "Good morning";
    }
    if (hour < 18) {
        return "Good afternoon";
    }
    return "Good evening";
}

// First word of a full name, for the greeting.
function firstName(name) {
    return String(name || "").trim().split(/\s+/)[0] || "there";
}

// Decorative illustration for the top banner of a page.
function heroArtSvg() {
    return `
    <svg class="hero-art" viewBox="0 0 220 140" aria-hidden="true">
        <g class="ha-sun-shape">
            <circle class="ha-sun" cx="176" cy="34" r="14"/>
            <g class="ha-sun-rays" stroke-linecap="round">
                <line x1="176" y1="14" x2="176" y2="9"/>
                <line x1="176" y1="54" x2="176" y2="59"/>
                <line x1="156" y1="34" x2="151" y2="34"/>
                <line x1="196" y1="34" x2="201" y2="34"/>
                <line x1="162" y1="20" x2="158" y2="16"/>
                <line x1="190" y1="48" x2="194" y2="52"/>
                <line x1="190" y1="20" x2="194" y2="16"/>
                <line x1="162" y1="48" x2="158" y2="52"/>
            </g>
        </g>
        <path class="ha-moon-shape" d="M188 20 A20 20 0 1 0 188 48 A13 13 0 1 1 188 20Z"/>
        <g class="fm-balloon"><path class="ha-bal" d="M60 20c14 0 17 12 14 19-3 8-9 12-11 15h-6c-2-3-8-7-11-15-3-7 0-19 14-19Z"/><path class="ha-bal-s" d="M60 20c5 0 6 13 5 20-1 7-3 11-3 14h-4c0-3-2-7-3-14-1-7 0-20 5-20Z"/><rect class="ha-basket" x="57" y="57" width="6" height="5" rx="1"/></g>
        <path class="ha-hill2" d="M0 104c40-22 90-24 130-10s70 6 90-6v52H0Z"/>
        <path class="ha-hill1" d="M0 118c50-14 100-10 140 2s60 8 80 0v20H0Z"/>
        <g class="ha-tree"><path d="M30 86l10 22H20Z"/><path d="M190 90l9 18h-18Z"/><path d="M160 98l8 16h-16Z"/></g>
    </svg>
    `;
}

// Draws the dashboard: greeting, summary tiles, quick links and today's panels.
function renderDashboard() {
    const content = document.getElementById("main-content");
    const teacher = currentRole === "teacher";
    const today = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });

    content.innerHTML = `
      <div class="dash-layout">
       <div class="dash-main">
        <section class="hero" style="order:1">
            <div class="hero-copy">
                <span class="pill-tag">${safe(today)}</span>
                <h2 class="hero-title">${greetingWord()}, ${safe(firstName(currentProfile && currentProfile.full_name))}!</h2>
                <p>${teacher
                    ? "Here is what is happening in your classes and around campus today."
                    : "Here is your day at a glance. Stay on top of classes, tasks and school news."}</p>
            </div>
            ${heroArtSvg()}
        </section>

        <div class="stat-grid" style="order:2">
            <button type="button" class="stat-tile tone-blue" data-goto="schedules">
                <svg class="ico"><use href="#i-clock"/></svg>
                <strong id="stat-classes">–</strong>
                <span>Classes today</span>
            </button>
            <button type="button" class="stat-tile tone-sun" data-goto="dashboard-todo">
                <svg class="ico"><use href="#i-check"/></svg>
                <strong id="stat-tasks">–</strong>
                <span>Tasks left</span>
            </button>
            <button type="button" class="stat-tile tone-green" data-goto="calendar">
                <svg class="ico"><use href="#i-calendar"/></svg>
                <strong id="stat-events">–</strong>
                <span>Upcoming events</span>
            </button>
            <button type="button" class="stat-tile tone-red" data-goto="announcements">
                <svg class="ico"><use href="#i-news"/></svg>
                <strong id="stat-news">–</strong>
                <span>News this week</span>
            </button>
        </div>

        <div class="quick-row" style="order:3">
            ${teacher ? "" : `<button type="button" class="quick" id="dash-join" data-goto="classes" hidden><svg class="ico"><use href="#i-key"/></svg>Join a class</button>`}
            <button type="button" class="quick" data-goto="map"><svg class="ico"><use href="#i-map"/></svg>Campus map</button>
            <button type="button" class="quick" data-goto="rooms"><svg class="ico"><use href="#i-door"/></svg>Find a free room</button>
            <button type="button" class="quick" data-goto="tutoring"><svg class="ico"><use href="#i-cap"/></svg>Tutoring</button>
            <button type="button" class="quick" data-goto="lost-and-found"><svg class="ico"><use href="#i-search"/></svg>Lost and found</button>
            <button type="button" class="quick" data-goto="reports"><svg class="ico"><use href="#i-flag"/></svg>Send a report</button>
        </div>

        <div class="dash-grid" style="order:4">
            <section class="panel" style="order:4">
                <div class="panel-head">
                    <h3>Today's classes</h3>
                    <button type="button" class="ghost" data-goto="schedules">Full schedule</button>
                </div>
                <div id="dash-schedule"><p class="empty">Loading...</p></div>
            </section>

            <section class="panel" style="order:6">
                <div class="panel-head">
                    <h3>Latest announcements</h3>
                    <button type="button" class="ghost" data-goto="announcements">See all</button>
                </div>
                <div id="dash-announcements"><p class="empty">Loading...</p></div>
            </section>

            <section class="panel" id="dashboard-calendar" style="order:8"></section>
            <section class="panel" id="dashboard-cork" style="order:10"></section>
        </div>
       </div>

       <div class="dash-rail" role="complementary" aria-label="Your tasks and upcoming events">
            <section class="panel todo-app" id="dashboard-todo" style="order:5"></section>

            <section class="panel" style="order:7">
                <div class="panel-head">
                    <h3>Upcoming events</h3>
                    <button type="button" class="ghost" data-goto="calendar">Calendar</button>
                </div>
                <div id="dash-events"><p class="empty">Loading...</p></div>
            </section>

            <section class="panel" id="dashboard-activities" style="order:9"></section>
       </div>
      </div>
    `;

    loadTodaySchedule("dash-schedule");
    loadAnnouncements("dash-announcements", 3, false);
    loadUpcomingEvents("dash-events");
    loadDashboardStats();
    renderPlanner();

    if (!teacher) {
        // Students can be in one class; offer Join only until they have one. The Classes page opens the join form.
        supabaseClient.from("class_members").select("class_id", { count: "exact", head: true })
            .eq("student_id", currentUserId)
            .then(function (result) {
                const join = document.getElementById("dash-join");
                if (join && !result.error && !result.count) {
                    join.hidden = false;
                }
            });
    }
}

// Counts today's classes, upcoming events and this week's announcements for the dashboard tiles.
async function loadDashboardStats() {
    const todayIso = new Date().toLocaleDateString("en-CA");
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const day = WEEKDAYS[new Date().getDay()];

    const results = await Promise.all([
        supabaseClient.from("schedules").select("id", { count: "exact", head: true }).eq("day", day),
        supabaseClient.from("events").select("id", { count: "exact", head: true }).gte("event_date", todayIso),
        supabaseClient.from("announcements").select("id", { count: "exact", head: true }).gte("created_at", weekAgo)
    ]);

    const targets = ["stat-classes", "stat-events", "stat-news"];

    results.forEach(function (result, index) {
        const element = document.getElementById(targets[index]);
        if (element) {
            element.textContent = result.error ? "–" : String(result.count || 0);
        }
    });
}

// Any button with data-goto="<page>" opens that page. "dashboard-todo" jumps to the to-do box instead.
document.addEventListener("click", function (event) {
    const target = event.target.closest("[data-goto]");

    if (!target) {
        return;
    }

    const page = target.dataset.goto;

    if (page === "dashboard-todo") {
        const box = document.getElementById("input-box");
        if (box) {
            box.scrollIntoView({ behavior: "smooth", block: "center" });
            box.focus({ preventScroll: true });
        }
        return;
    }

    showPage(page);
});

// ======================================================================
// Supabase connection and sign-in
// ======================================================================
// Project address and public (publishable) key. These are safe in the browser; row level security protects the data.
const SUPABASE_URL = "https://ucgfplbnhnjkpdowjagf.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_J9qFoCii3HEl25i-1BJN3Q_sEKZC-qe";

// The shared Supabase client every page script uses.
const supabaseClient = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_ANON_KEY
);

// Who is signed in. selectedRole is the portal picked on the welcome screen (student or teacher).
let selectedRole = "";
let currentRole = "";
let currentUserId = "";
let currentProfile = null;

// Welcome screen: remembers the chosen portal and shows the sign-in form.
function selectRole(role) {
    selectedRole = role;

    document.getElementById("role-screen").hidden = true;
    document.getElementById("login-screen").hidden = false;

    document.getElementById("login-title").textContent =
        role === "teacher" ? "Teacher Login" : "Student Login";

    document.getElementById("login-message").textContent = "";
    document.getElementById("email").focus();
}

// Sign-in form: goes back to choosing student or teacher.
function backToRoles() {
    document.getElementById("login-screen").hidden = true;
    document.getElementById("role-screen").hidden = false;

    document.getElementById("login-message").textContent = "";
    document.getElementById("login-form").reset();

    selectedRole = "";
}

// Student ID pictures live at id-photos/<user id>/id (private bucket; any signed-in user may view).
const ID_PHOTO_BUCKET = "id-photos";
function idPhotoPath(userId) {
    return userId + "/id";
}

// One-hour links to the ID pictures of these users, keyed by user id. Users without a picture are left out.
async function idPhotoUrls(userIds) {
    if (!userIds.length) {
        return {};
    }
    const { data } = await supabaseClient.storage.from(ID_PHOTO_BUCKET).createSignedUrls(userIds.map(idPhotoPath), 3600);
    const urls = {};
    (data || []).forEach(function (item) {
        if (item.signedUrl && !item.error && item.path) {
            urls[item.path.split("/")[0]] = item.signedUrl;
        }
    });
    return urls;
}

// Puts the user's ID picture in the header avatar, or keeps the initials when there is none.
async function showAvatarPhoto() {
    const userId = currentUserId;
    const urls = await idPhotoUrls([userId]);
    const avatar = document.getElementById("user-avatar");
    if (urls[userId] && userId === currentUserId) {
        avatar.innerHTML = `<img src="${safe(urls[userId])}" alt="">`;
    }
}

// Shows the signed-in user's name, initials and role in the header.
function fillUserChip(profile) {
    const name = profile.full_name || "Member";
    const initials = name.trim().split(/\s+/).slice(0, 2).map(function (part) {
        return part.charAt(0).toUpperCase();
    }).join("") || "?";

    document.getElementById("user-avatar").textContent = initials;
    showAvatarPhoto();
    document.getElementById("user-name").textContent = name;
    document.getElementById("user-role").textContent =
        profile.role === "teacher" ? "Teacher" : ("Student" + (profile.section ? " · " + profile.section : ""));
}

// Sign-in: checks the email and password with Supabase, then checks the account's role matches the chosen portal.
document.getElementById("login-form").addEventListener("submit", async function (event) {
    event.preventDefault();

    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;
    const message = document.getElementById("login-message");
    const submit = event.target.querySelector("button[type='submit']");

    message.textContent = "";
    submit.disabled = true;
    submit.textContent = "Checking your account...";

    function finish(text) {
        submit.disabled = false;
        submit.textContent = "Log In";
        message.textContent = text || "";
    }

    const { data, error } = await supabaseClient.auth.signInWithPassword({
        email: email,
        password: password
    });

    if (error) {
        finish("Login failed. Please check your email and password.");
        return;
    }

    const { data: profile, error: profileError } = await supabaseClient
        .from("profiles")
        .select("full_name, role, section")
        .eq("id", data.user.id)
        .single();

    if (profileError || !profile) {
        await supabaseClient.auth.signOut({ scope: "local" });
        finish("Your school profile could not be found. Please contact your administrator.");
        return;
    }

    if (profile.role !== selectedRole) {
        await supabaseClient.auth.signOut({ scope: "local" });
        finish("This account does not belong to the selected portal.");
        return;
    }

    finish("");
    enterPortal(data.user.id, profile);
});

// Opens the portal for a signed-in user: stores who they are, shows teacher-only menu items, opens the dashboard.
function enterPortal(userId, profile) {
    document.getElementById("welcome").hidden = true;
    document.getElementById("portal").hidden = false;

    currentRole = profile.role;
    currentUserId = userId;
    currentProfile = profile;

    document.querySelectorAll('[data-role="teacher"]').forEach(function (button) {
        button.hidden = currentRole !== "teacher";
    });

    fillUserChip(profile);
    showPage("dashboard");
}

// Resets everything and shows the welcome screen (used on sign-out).
function showLogin() {
    currentRole = "";
    currentProfile = null;
    currentUserId = "";
    selectedRole = "";
    currentPage = "";

    document.getElementById("portal").hidden = true;
    document.getElementById("welcome").hidden = false;
    document.getElementById("login-screen").hidden = true;
    document.getElementById("role-screen").hidden = false;

    document.getElementById("login-form").reset();
    document.getElementById("login-message").textContent = "";
    document.title = "EduCentral";

    document.getElementById("main-content").innerHTML = `<h2>Dashboard</h2>`;
}

// Supabase keeps the session in localStorage; restore it so a refresh does not log the user out.
async function restoreSession() {
    document.getElementById("welcome").hidden = true;

    const { data } = await supabaseClient.auth.getSession();
    const user = data.session && data.session.user;

    if (user) {
        const { data: profile } = await supabaseClient
            .from("profiles")
            .select("full_name, role, section")
            .eq("id", user.id)
            .single();

        if (profile) {
            enterPortal(user.id, profile);
            return;
        }
    }

    document.getElementById("welcome").hidden = false;
}

// Fires when the session expires (refresh token rejected) or the user logs out in another tab.
supabaseClient.auth.onAuthStateChange(function (event) {
    if (event === "SIGNED_OUT" && currentRole) {
        showLogin();
    }
});

// Wait for the other page scripts (planner.js, classes.js...) that the dashboard needs.
document.addEventListener("DOMContentLoaded", restoreSession);

// Makes a value safe to place inside HTML (turns < > & into text).
function escapeText(value) {
    const element = document.createElement("span");
    element.textContent = value || "Member";
    return element.innerHTML;
}

// Sign-out button.
document.getElementById("logout-button").addEventListener("click", async function () {
    try {
        // "local": the default (global) revokes this account's sessions in every tab and browser,
        // which then fail on reload with "Invalid Refresh Token".
        await supabaseClient.auth.signOut({ scope: "local" });
    } catch (error) {
        console.error(error);
    }

    showLogin();
});

// ======================================================================
// Light and dark theme
// ======================================================================
const themeToggle = document.getElementById("theme-toggle");

// Switches between light and dark: sets data-theme on <html>, updates the toggle button and the browser's theme colour.
function applyTheme(theme) {
    const dark = theme === "dark";
    document.documentElement.setAttribute("data-theme", theme);
    themeToggle.querySelector(".theme-text").textContent = dark ? "Light mode" : "Dark mode";
    themeToggle.setAttribute("aria-pressed", String(dark));
    themeToggle.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
        meta.setAttribute("content", dark ? "#15181b" : "#ffffff");
    }
}

// Start with the saved choice, or the device's setting. localStorage can be blocked, hence the try/catch.
let savedTheme = null;
try {
    savedTheme = localStorage.getItem("theme");
} catch (error) {
    savedTheme = null;
}

applyTheme(
    savedTheme ||
    (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);

// Theme button: flips the theme and remembers the choice.
themeToggle.addEventListener("click", function () {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
    if (typeof markThemeChoices === "function") {
        markThemeChoices();
    }
    try {
        localStorage.setItem("theme", next);
    } catch (error) {
        return;
    }
});
