// students.js: Student Accounts (teachers). Create many student accounts at once from pasted lines,
// download their temporary passwords, and edit, reset or remove accounts. Account changes go through
// the manage-students server function, because creating users needs admin rights the browser must not have.

// Accounts shown in the directory, and the logins made in the last batch (for download).
let studentList = [];
let studentPhotos = {};
let lastCredentials = [];

// Random 10-character temporary password without look-alike characters.
function makePassword() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
    const bytes = crypto.getRandomValues(new Uint8Array(10));

    return Array.from(bytes).map(function (b) {
        return chars[b % chars.length];
    }).join("");
}

// Calls the manage-students server function and turns its errors into readable messages.
async function callStudentService(body) {
    const { data, error } = await supabaseClient.functions.invoke("manage-students", { body: body });

    if (error) {
        let message = "Could not reach the account service. Check that the function is deployed.";

        try {
            const detail = await error.context.json();
            if (detail && detail.error) {
                message = detail.error;
            }
        } catch (parseError) {
            console.error(parseError);
        }

        throw new Error(message);
    }

    return data;
}

// Draws the page: the bulk create form and the student directory.
async function renderStudents() {
    const content = document.getElementById("main-content");

    content.innerHTML = `
        <h2>Student Accounts</h2>
        <p>Create student accounts and give students their login. A temporary password is made for each student and shown only once.</p>

        <form id="student-form" class="survey-form" style="max-width:520px;display:inline-block;width:100%">
            <div class="grid-form" style="max-width:100%">
                <label class="field">Full name
                    <input type="text" id="s-name" placeholder="e.g. Juan Dela Cruz" required>
                </label>
                <label class="field">Student ID
                    <input type="text" id="s-id" placeholder="e.g. 2026-00123" required>
                </label>
                <label class="field">Section
                    <input type="text" id="s-section" placeholder="e.g. 1A" required>
                </label>
                <label class="field">School email
                    <input type="email" id="s-email" placeholder="e.g. juan@school.edu" required>
                </label>
            </div>
            <button type="submit" style="margin-top:10px">Create account</button>
        </form>
        <p id="student-status" class="status"></p>
        <div id="student-created"></div>

        <h3 class="sub">Registered students</h3>
        <div class="grid-form" style="max-width:420px;margin:0 0 4px">
            <input type="text" id="student-search" placeholder="Search by name, ID or section">
        </div>
        <div id="student-reset-note"></div>
        <div id="student-directory"></div>
    `;

    document.getElementById("student-form").addEventListener("submit", createStudents);
    document.getElementById("student-search").addEventListener("input", drawStudentDirectory);
    loadStudentDirectory();
}

// Reads pasted lines "name, student ID, section, email" (commas or tabs). Returns the students and any problem lines.
function parseStudentLines(text) {
    const students = [];
    const problems = [];

    text.split("\n").forEach(function (raw, index) {
        const line = raw.trim();

        if (!line) {
            return;
        }

        const parts = (line.indexOf("\t") !== -1 ? line.split("\t") : line.split(",")).map(function (part) {
            return part.trim();
        });

        if (parts.length !== 4 || parts.some(function (part) { return !part; })) {
            problems.push("Line " + (index + 1) + " needs four parts: name, student ID, section, email.");
            return;
        }

        students.push({
            full_name: parts[0],
            student_id: parts[1],
            section: parts[2],
            email: parts[3],
            password: makePassword()
        });
    });

    return { students: students, problems: problems };
}

// Creates the pasted accounts and shows their temporary passwords.
async function createStudents(event) {
    event.preventDefault();

    const full_name = document.getElementById("s-name").value.trim();
    const student_id = document.getElementById("s-id").value.trim();
    const section = document.getElementById("s-section").value.trim();
    const email = document.getElementById("s-email").value.trim();

    if (!full_name || !student_id || !section || !email) {
        showStatus("student-status", "Please fill in all fields.", true);
        return;
    }

    const parsed = {
        students: [{ full_name, student_id, section, email, password: makePassword() }],
        problems: []
    };

    if (parsed.students.length === 0) {
        showStatus("student-status", "Add at least one student.", true);
        return;
    }

    showStatus("student-status", "Creating accounts...", false);

    let data;

    try {
        data = await callStudentService({ action: "create", students: parsed.students });
    } catch (error) {
        showStatus("student-status", error.message, true);
        return;
    }

    const byEmail = {};
    data.results.forEach(function (result) {
        byEmail[result.email] = result;
    });

    lastCredentials = [];

    const rows = parsed.students.map(function (student) {
        const result = byEmail[student.email.toLowerCase()] || { ok: false, error: "No answer from the server." };

        if (result.ok) {
            lastCredentials.push(student);
        }

        return `
            <tr>
                <td>${safe(student.full_name)}</td>
                <td>${safe(student.student_id)}</td>
                <td>${safe(student.email)}</td>
                <td>${result.ok ? `<span class="code">${safe(student.password)}</span>` : ""}</td>
                <td>${result.ok ? `<span class="badge approved">Created</span>` : `<span class="badge rejected">${safe(result.error)}</span>`}</td>
            </tr>
        `;
    });

    showStatus(
        "student-status",
        lastCredentials.length + " of " + parsed.students.length + " accounts created.",
        lastCredentials.length === 0
    );

    document.getElementById("student-created").innerHTML = `
        <p class="hint" style="margin-top:12px">Passwords are shown only now. Download or print this list before leaving the page, then hand each student their login.</p>
        ${buildTable(["Name", "Student ID", "Email", "Temporary password", "Result"], rows)}
        ${lastCredentials.length ? `<button type="button" class="ghost" id="student-csv" style="margin-top:10px">Download credentials</button>` : ""}
    `;

    if (lastCredentials.length === parsed.students.length) {
        ["s-name", "s-id", "s-section", "s-email"].forEach(function (id) {
            document.getElementById(id).value = "";
        });
    }

    loadStudentDirectory();
}

// Loads all student accounts (student_directory database function).
async function loadStudentDirectory() {
    const { data, error } = await supabaseClient.rpc("student_directory");

    if (error) {
        document.getElementById("student-directory").innerHTML = `<p class="empty">Could not load students.</p>`;
        return;
    }

    studentList = data;
    drawStudentDirectory();
    // ID pictures arrive after the table so a slow storage call never hides the directory.
    studentPhotos = await idPhotoUrls(data.map(function (row) { return row.user_id; }));
    if (document.getElementById("student-directory")) {
        drawStudentDirectory();
    }
}

// Draws the directory, filtered by the search box.
function drawStudentDirectory() {
    const term = field("student-search").toLowerCase();

    const shown = studentList.filter(function (row) {
        return [row.full_name, row.student_id, row.section].join(" ").toLowerCase().indexOf(term) !== -1;
    });

    const rows = shown.map(function (row) {
        return `
            <tr>
                <td>${studentPhotos[row.user_id] ? `<img class="id-thumb" src="${safe(studentPhotos[row.user_id])}" alt="ID picture of ${safe(row.full_name)}">` : ""}</td>
                <td>${safe(row.full_name)}</td>
                <td>${safe(row.student_id)}</td>
                <td><input type="text" data-section-for="${row.user_id}" value="${safe(row.section)}" style="min-width:110px"></td>
                <td>${safe(row.email)}</td>
                <td>
                    <button class="ghost" data-student-save="${row.user_id}">Save section</button>
                    <button class="ghost" data-student-reset="${row.user_id}">Reset password</button>
                    <button class="ghost" data-student-remove="${row.user_id}" style="color:var(--alert)">Remove</button>
                </td>
            </tr>
        `;
    });

    document.getElementById("student-directory").innerHTML =
        buildTable(["Photo", "Name", "Student ID", "Section", "Email", ""], rows);
}

// Downloads the last batch of logins as a CSV file.
function downloadCredentials() {
    const quote = function (value) {
        return '"' + String(value == null ? "" : value).replace(/"/g, '""') + '"';
    };

    const lines = [["Name", "Student ID", "Section", "Email", "Temporary password"].map(quote).join(",")];

    lastCredentials.forEach(function (row) {
        lines.push([row.full_name, row.student_id, row.section, row.email, row.password].map(quote).join(","));
    });

    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    link.download = "student-logins.csv";
    link.click();
    URL.revokeObjectURL(link.href);
}

// Directory buttons: save changes (data-student-save), reset password (data-student-reset), remove (data-student-remove).
document.addEventListener("click", async function (event) {
    if (event.target.closest("#student-csv")) {
        downloadCredentials();
        return;
    }

    const save = event.target.closest("[data-student-save]");

    if (save) {
        const input = document.querySelector('[data-section-for="' + save.dataset.studentSave + '"]');

        const { error } = await supabaseClient.rpc("set_student_section", {
            p_user: save.dataset.studentSave,
            p_section: input.value
        });

        if (error) {
            toast("Could not save the section. Please try again.");
            return;
        }

        loadStudentDirectory();
        return;
    }

    const remove = event.target.closest("[data-student-remove]");

    if (remove) {
        const student = studentList.find(function (row) { return row.user_id === remove.dataset.studentRemove; });

        if (!student || !await askConfirm("Remove " + student.full_name + "? This will delete their account and cannot be undone.")) {
            return;
        }

        try {
            await callStudentService({ action: "remove", user_id: student.user_id });
        } catch (error) {
            toast(error.message);
            return;
        }

        loadStudentDirectory();
        return;
    }

    const reset = event.target.closest("[data-student-reset]");

    if (reset) {
        const student = studentList.find(function (row) { return row.user_id === reset.dataset.studentReset; });

        if (!student || !await askConfirm("Make a new temporary password for " + student.full_name + "? The old password will stop working.")) {
            return;
        }

        const password = makePassword();

        try {
            await callStudentService({ action: "reset", user_id: student.user_id, password: password });
        } catch (error) {
            toast(error.message);
            return;
        }

        document.getElementById("student-reset-note").innerHTML = `
            <p class="status good">New password for ${safe(student.full_name)}: <span class="code">${safe(password)}</span> (shown only once)</p>
        `;
    }
});