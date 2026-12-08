// tutoring.js: Tutoring Services. Students offer to tutor (shown after a teacher approves) and find tutors;
// teachers post sessions, approve or reject offers, and remove listings.

// Subjects offered in the form and the filter.
const TUTOR_SUBJECTS = ["Mathematics", "Science", "English", "Filipino", "Araling Panlipunan", "TLE", "MAPEH", "ICT", "Other"];

// Loaded listings and the subject filter on screen.
let tutorCache = [];
let tutorFilter = "";

// Draws the page: the offer form, the subject filter and the listings.
async function renderTutoring() {
    const content = document.getElementById("main-content");
    const teacher = currentRole === "teacher";
    tutorFilter = "";

    content.innerHTML = `
        <h2>Tutoring Services</h2>
        <p>${teacher
            ? "Review tutoring offers from students, post sessions, and remove listings that are no longer available."
            : "Find a classmate or teacher who can help you study, or offer to tutor a subject you are good at. Student offers appear after a teacher approves them."}</p>

        <h3 class="sub">${teacher ? "Post a tutoring session" : "Offer to tutor"}</h3>
        <form id="tutor-form" class="grid-form">
            <select id="tu-subject">${TUTOR_SUBJECTS.map(function (s) { return `<option>${s}</option>`; }).join("")}</select>
            <input type="text" id="tu-topic" placeholder="Topics" required>
            <input type="text" id="tu-when" placeholder="When" required>
            <input type="text" id="tu-where" placeholder="Where">
            <input type="number" id="tu-slots" placeholder="Slots" min="1" max="50">
            <textarea id="tu-details" placeholder="Describe how you can help. Do not include phone numbers or home addresses."></textarea>
            <button type="submit">${teacher ? "Post session" : "Submit for approval"}</button>
        </form>
        <p id="tutor-status" class="status"></p>

        ${teacher ? `<h3 class="sub">Pending approval</h3><div id="tutor-pending"></div>` : ""}

        <h3 class="sub">Available tutoring</h3>
        <form id="tutor-filter-form" class="grid-form">
            <select id="tu-filter">
                <option value="">All subjects</option>
                ${TUTOR_SUBJECTS.map(function (s) { return `<option>${s}</option>`; }).join("")}
            </select>
        </form>
        <div id="tutor-list"></div>

        ${teacher ? "" : `<h3 class="sub">My offers</h3><div id="tutor-mine"></div>`}
    `;

    document.getElementById("tutor-form").addEventListener("submit", submitTutoring);
    document.getElementById("tu-filter").addEventListener("change", function (event) {
        tutorFilter = event.target.value;
        drawTutoring();
    });

    loadTutoring();
}

// Sends a tutoring offer (students) or posts a session (teachers).
async function submitTutoring(event) {
    event.preventDefault();

    const teacher = currentRole === "teacher";
    const slots = field("tu-slots");

    const { error } = await supabaseClient.from("tutoring_listings").insert({
        subject: field("tu-subject"),
        topic: field("tu-topic"),
        meeting_time: field("tu-when"),
        location: field("tu-where"),
        slots: slots ? Number(slots) : null,
        details: field("tu-details"),
        status: teacher ? "approved" : "pending",
        tutor_id: currentUserId,
        tutor_name: currentProfile.full_name,
        tutor_role: currentRole
    });

    if (error) {
        showStatus("tutor-status", "Could not save the listing. Please try again.", true);
        return;
    }

    document.getElementById("tutor-form").reset();
    showStatus(
        "tutor-status",
        teacher ? "Session posted." : "Submitted. A teacher will review your offer before it appears.",
        false
    );
    loadTutoring();
}

// Loads all listings this user can see, then draws them.
async function loadTutoring() {
    const { data, error } = await supabaseClient
        .from("tutoring_listings")
        .select("*")
        .order("created_at", { ascending: false });

    if (error) {
        document.getElementById("tutor-list").innerHTML =
            `<p class="empty">Could not load tutoring listings. Ask your teacher to run the tutoring setup.</p>`;
        return;
    }

    tutorCache = data;
    drawTutoring();
}

// HTML card for one listing: subject, tutor, when, where, slots and any action buttons.
function tutorCard(row, actions) {
    const facts = [
        row.meeting_time ? "When: " + safe(row.meeting_time) : "",
        row.location ? "Where: " + safe(row.location) : "",
        row.slots ? row.slots + " slots" : ""
    ].filter(Boolean).join(" · ");

    return `
        <div class="report-card tutor-card${row.is_full ? " full" : ""}">
            <div class="report-top">
                <span class="badge">${safe(row.subject)}</span>
                ${row.tutor_role === "teacher" ? `<span class="badge approved">Teacher</span>` : `<span class="badge">Student tutor</span>`}
                ${row.is_full ? `<span class="badge rejected">Full</span>` : ""}
                ${row.status !== "approved" ? `<span class="badge ${row.status}">${row.status}</span>` : ""}
            </div>
            <h4>${safe(row.topic)}</h4>
            ${row.details ? `<p>${safe(row.details)}</p>` : ""}
            <p class="meta">${facts}</p>
            <p class="meta">Tutor: ${safe(row.tutor_name)}</p>
            ${actions ? `<div class="note-actions">${actions}</div>` : ""}
        </div>
    `;
}

// Draws listings for the chosen subject; teachers also see offers waiting for approval.
function drawTutoring() {
    const teacher = currentRole === "teacher";
    const list = document.getElementById("tutor-list");

    if (!list) {
        return;
    }

    const approved = tutorCache.filter(function (row) {
        return row.status === "approved" && (!tutorFilter || row.subject === tutorFilter);
    });

    list.innerHTML = approved.length
        ? `<div class="tutor-grid">${approved.map(function (row) {
            let actions = "";

            // Only teachers mark approved listings full or remove them (enforced by RLS too).
            if (teacher) {
                actions += `<button class="ghost" data-tutor-full="${row.id}" data-full="${row.is_full}">${row.is_full ? "Mark open" : "Mark full"}</button>`;
                actions += `<button class="danger" data-tutor-del="${row.id}">Remove</button>`;
            }

            return tutorCard(row, actions);
        }).join("")}</div>`
        : `<p class="empty">No tutoring listed${tutorFilter ? " for " + safe(tutorFilter) : ""} yet.</p>`;

    if (teacher) {
        const pending = tutorCache.filter(function (row) { return row.status === "pending"; });

        document.getElementById("tutor-pending").innerHTML = pending.length
            ? `<div class="tutor-grid">${pending.map(function (row) {
                return tutorCard(row, `
                    <button class="ghost" data-tutor-status="approved" data-id="${row.id}">Approve</button>
                    <button class="danger" data-tutor-status="rejected" data-id="${row.id}">Reject</button>
                `);
            }).join("")}</div>`
            : `<p class="empty">No offers waiting for approval.</p>`;
        return;
    }

    const mine = tutorCache.filter(function (row) {
        return row.tutor_id === currentUserId && row.status !== "approved";
    });

    document.getElementById("tutor-mine").innerHTML = mine.length
        ? `<div class="tutor-grid">${mine.map(function (row) {
            return tutorCard(row, `<button class="danger" data-tutor-del="${row.id}">${row.status === "pending" ? "Cancel" : "Remove"}</button>`);
        }).join("")}</div>`
        : `<p class="empty">You have no offers waiting for review.</p>`;
}

// Approve/reject (data-tutor-status), mark full (data-tutor-full) or remove (data-tutor-del) a listing.
document.addEventListener("click", async function (event) {
    const status = event.target.closest("[data-tutor-status]");

    if (status) {
        const { error } = await supabaseClient
            .from("tutoring_listings")
            .update({ status: status.dataset.tutorStatus })
            .eq("id", status.dataset.id);

        if (error) {
            toast("Could not update the listing. Please try again.");
            return;
        }

        loadTutoring();
        return;
    }

    const full = event.target.closest("[data-tutor-full]");

    if (full) {
        const { error } = await supabaseClient
            .from("tutoring_listings")
            .update({ is_full: full.dataset.full !== "true" })
            .eq("id", full.dataset.tutorFull);

        if (error) {
            toast("Could not update the listing. Please try again.");
            return;
        }

        loadTutoring();
        return;
    }

    const remove = event.target.closest("[data-tutor-del]");

    if (remove) {
        if (!confirm("Remove this tutoring listing?")) {
            return;
        }

        const { error } = await supabaseClient.from("tutoring_listings").delete().eq("id", remove.dataset.tutorDel);

        if (error) {
            toast("Could not remove the listing. Please try again.");
            return;
        }

        loadTutoring();
    }
});
