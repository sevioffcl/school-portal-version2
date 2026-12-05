// reports.js: Reports and Suggestions. Students send private reports (optionally anonymous, with a photo);
// teachers review them in an inbox, set a status and leave a note. A student can later choose to share
// their name on an anonymous report (this cannot be undone).

// Signed photo links for reports on screen, by storage path.
let reportUrls = {};

// Kinds of submission and the statuses a teacher can set.
const REPORT_KINDS = ["Report", "Bullying", "Suggestion"];
const REPORT_STATUS = ["New", "In review", "Resolved", "Dismissed"];

// Teacher inbox: all loaded reports, filtered on screen without reloading.
let reportCache = [];

// CSS class for a status, e.g. "In review" becomes "in-review".
function statusClass(status) {
    return status.toLowerCase().replace(" ", "-");
}

// Teachers get the inbox, students get the form and their own submissions.
function renderReports() {
    if (currentRole === "teacher") {
        renderReportInbox();
    } else {
        renderReportForm();
    }
}

// ======================================================================
// Student side
// ======================================================================
// Student page: the report form and a list of their past submissions.
async function renderReportForm() {
    const content = document.getElementById("main-content");

    content.innerHTML = `
        <h2>Reports and Suggestions</h2>
        <p>What you send here is private. Only you and school teachers can see it. You can choose to hide your name.</p>
        <p class="hint">If someone is in danger right now, tell a teacher or an adult in person immediately.</p>

        <form id="report-form" class="grid-form">
            <select id="rp-kind">
                <option value="Report">General report</option>
                <option value="Bullying">Bullying report</option>
                <option value="Suggestion">Suggestion</option>
            </select>
            <input type="text" id="rp-subject" placeholder="Short title" required>
            <input type="text" id="rp-location" placeholder="Where it happened (optional)">
            <input type="text" id="rp-people" placeholder="People involved (optional)">
            <label>Photo evidence (optional) <input type="file" id="rp-photo" accept="image/jpeg,image/png,image/webp"></label>
            <textarea id="rp-details" placeholder="Tell us what happened or what you suggest" required></textarea>
            <label class="check"><input type="checkbox" id="rp-anon"> Hide my name from teachers</label>
            <button type="submit">Send</button>
        </form>
        <p id="report-status" class="status"></p>

        <h3 class="sub">My submissions</h3>
        <div id="my-reports"></div>
    `;

    document.getElementById("report-form").addEventListener("submit", sendReport);
    loadMyReports();
}

// Sends a report, uploading the photo first when there is one.
async function sendReport(event) {
    event.preventDefault();

    let evidencePath = null;
    const photo = document.getElementById("rp-photo").files[0];

    if (photo) {
        try {
            evidencePath = await uploadPhoto("report-evidence", photo);
        } catch (uploadError) {
            showStatus("report-status", uploadError.message, true);
            return;
        }
    }

    const { error } = await supabaseClient.from("reports").insert({
        kind: field("rp-kind"),
        subject: field("rp-subject"),
        details: field("rp-details"),
        location: field("rp-location"),
        people_involved: field("rp-people"),
        is_anonymous: document.getElementById("rp-anon").checked,
        submitted_by: currentUserId,
        evidence_path: evidencePath
    });

    if (error) {
        showStatus("report-status", "Could not send it. Please try again.", true);
        return;
    }

    document.getElementById("report-form").reset();
    showStatus("report-status", "Sent. Thank you for speaking up.", false);
    loadMyReports();
}

// Lists the student's own submissions with their status and the teacher's note.
async function loadMyReports() {
    const box = document.getElementById("my-reports");

    const { data, error } = await supabaseClient
        .from("reports")
        .select("*")
        .order("created_at", { ascending: false });

    if (error) {
        box.innerHTML = `<p class="empty">Could not load your submissions.</p>`;
        return;
    }

    reportUrls = await signedPhotoUrls("report-evidence", data.map(function (row) { return row.evidence_path; }));

    const rows = data.map(function (row) {
        return `
            <tr>
                <td>${row.created_at.slice(0, 10)}</td>
                <td>${row.kind}</td>
                <td>${safe(row.subject)}</td>
                <td><span class="badge ${statusClass(row.status)}">${row.status}</span></td>
                <td>${safe(row.response)}</td>
                <td>${photoThumb(reportUrls[row.evidence_path])}</td>
                <td>${nameCell(row)}</td>
                <td><button class="ghost danger" data-remove-report="${row.id}">Remove</button></td>
            </tr>
        `;
    });

    box.innerHTML = buildTable(["Date", "Type", "Title", "Status", "Teacher reply", "Photo", "My name", ""], rows);
}

// Shows whether the student's name is hidden, shared later, or visible, with a share button for hidden ones.
function nameCell(row) {
    if (row.is_anonymous) {
        return `<span class="hint">Hidden</span> <button class="ghost" data-share-name="${row.id}">Share my name with staff</button>`;
    }

    if (row.name_shared_at) {
        return `<span class="hint">Shared on ${row.name_shared_at.slice(0, 10)}</span>`;
    }

    return `<span class="hint">Visible</span>`;
}

// Student: share their name on an anonymous report, after confirming.
document.addEventListener("click", async function (event) {
    const share = event.target.closest("[data-share-name]");

    if (!share) {
        return;
    }

    if (!await askConfirm("Teachers will see your name on this report. This cannot be undone. Continue?")) {
        return;
    }

    const { error } = await supabaseClient.rpc("share_report_name", { p_id: share.dataset.shareName });

    if (error) {
        toast("Could not share your name. Please try again.");
        return;
    }

    loadMyReports();
});

// ======================================================================
// Teacher side
// ======================================================================
// Teacher inbox: filters by type and status, then the list of submissions.
async function renderReportInbox() {
    const content = document.getElementById("main-content");

    content.innerHTML = `
        <h2>Reports and Suggestions</h2>
        <p>Private submissions from students. Names are hidden when a student chose to stay anonymous.</p>
        <div class="grid-form" style="max-width:520px;margin:18px 0 4px">
            <select id="rp-filter">
                <option value="">All types</option>
                <option value="Bullying">Bullying reports</option>
                <option value="Report">General reports</option>
                <option value="Suggestion">Suggestions</option>
            </select>
            <select id="rp-status-filter">
                <option value="">All statuses</option>
                ${REPORT_STATUS.map(function (s) { return `<option>${s}</option>`; }).join("")}
            </select>
        </div>
        <p id="inbox-summary" class="status"></p>
        <div id="inbox"></div>
    `;

    document.getElementById("rp-filter").addEventListener("change", drawInbox);
    document.getElementById("rp-status-filter").addEventListener("change", drawInbox);

    const { data, error } = await supabaseClient.rpc("report_list");

    if (error) {
        document.getElementById("inbox").innerHTML = `<p class="empty">Could not load reports.</p>`;
        return;
    }

    reportCache = data;
    reportUrls = await signedPhotoUrls("report-evidence", data.map(function (row) { return row.evidence_path; }));
    drawInbox();
}

// Draws the inbox cards that match the chosen filters.
function drawInbox() {
    const kind = document.getElementById("rp-filter").value;
    const status = document.getElementById("rp-status-filter").value;

    const shown = reportCache.filter(function (row) {
        return (!kind || row.kind === kind) && (!status || row.status === status);
    });

    const fresh = reportCache.filter(function (row) { return row.status === "New"; }).length;
    const bullying = reportCache.filter(function (row) {
        return row.kind === "Bullying" && row.status === "New";
    }).length;

    document.getElementById("inbox-summary").textContent =
        fresh + " new in total, " + bullying + " of them bullying reports.";

    const box = document.getElementById("inbox");

    if (shown.length === 0) {
        box.innerHTML = `<p class="empty">Nothing to show.</p>`;
        return;
    }

    box.innerHTML = shown.map(function (row) {
        return `
            <div class="report-card${row.kind === "Bullying" ? " urgent" : ""}">
                <div class="report-top">
                    <span class="badge">${row.kind}</span>
                    <span class="badge ${statusClass(row.status)}">${row.status}</span>
                    <span class="hint">${row.created_at.slice(0, 10)} by ${row.is_anonymous ? "Anonymous" : safe(row.reporter_name)}</span>
                    ${row.name_shared_at ? `<span class="badge">Name shared on ${row.name_shared_at.slice(0, 10)}</span>` : ""}
                </div>
                <h4>${safe(row.subject)}</h4>
                <p>${safe(row.details)}</p>
                ${row.evidence_path ? photoThumb(reportUrls[row.evidence_path], true) : ""}
                ${row.location ? `<p class="meta">Where: ${safe(row.location)}</p>` : ""}
                ${row.people_involved ? `<p class="meta">People involved: ${safe(row.people_involved)}</p>` : ""}
                <div class="report-actions" data-report="${row.id}">
                    <select data-f="status">
                        ${REPORT_STATUS.map(function (s) {
                            return `<option${s === row.status ? " selected" : ""}>${s}</option>`;
                        }).join("")}
                    </select>
                    <textarea data-f="response" placeholder="Reply to the student (optional)">${safe(row.response)}</textarea>
                    <button class="ghost" data-save-report="${row.id}">Save</button>
                    <button class="ghost danger" data-remove-report="${row.id}">Remove</button>
                </div>
            </div>
        `;
    }).join("");
}

// Teacher: save a report's status and note (data-save-report).
document.addEventListener("click", async function (event) {
    const save = event.target.closest("[data-save-report]");

    if (!save) {
        return;
    }

    const card = save.closest(".report-actions");

    const { error } = await supabaseClient.rpc("update_report", {
        p_id: save.dataset.saveReport,
        p_status: card.querySelector('[data-f="status"]').value,
        p_response: card.querySelector('[data-f="response"]').value
    });

    if (error) {
        toast("Could not save. Please try again.");
        return;
    }

    const { data } = await supabaseClient.rpc("report_list");

    if (data) {
        reportCache = data;
        reportUrls = await signedPhotoUrls("report-evidence", data.map(function (row) { return row.evidence_path; }));
        drawInbox();
    }
});

// Remove a submission after confirming (data-remove-report).
document.addEventListener("click", async function (event) {
    const btn = event.target.closest("[data-remove-report]");

    if (!btn) {
        return;
    }

    if (!await askConfirm("Are you sure you want to remove this submission? This cannot be undone.")) {
        return;
    }

    const id = btn.dataset.removeReport;

    const { error } = await supabaseClient.rpc("delete_report", { p_id: id });

    if (error) {
        toast("Could not remove. Please try again.");
        return;
    }

    if (currentRole === "teacher") {
        reportCache = reportCache.filter(function (r) { return String(r.id) !== id; });
        drawInbox();
    } else {
        loadMyReports();
    }
});