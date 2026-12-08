// survey.js: the evaluation survey. Users rate statements from 5 (Strongly Agree) to 1 (Strongly Disagree);
// teachers see results per statement (mean, standard deviation, interpretation) and can download them as CSV.

// The survey: groups of statements, each with a section and an area.
const SURVEY = [
    { section: "I. Current difficulties encountered", area: "Announcements", items: [
        "It is hard for me to find out about school announcements on time.",
        "Announcements reach me through too many different platforms."
    ] },
    { section: "I. Current difficulties encountered", area: "Class schedules and room availability", items: [
        "It is difficult for me to find my class schedule.",
        "It is difficult to find out which rooms are available or where a room is."
    ] },
    { section: "I. Current difficulties encountered", area: "School events", items: [
        "It is hard for me to keep track of school events and their dates.",
        "I sometimes miss school events because the information is not easy to find."
    ] },
    { section: "I. Current difficulties encountered", area: "Lost and found", items: [
        "It is difficult to report or find lost items in school.",
        "Lost items are rarely returned because the information is not shared well."
    ] },
    { section: "I. Current difficulties encountered", area: "Reports and suggestions", items: [
        "It is hard to report a school concern or send a suggestion.",
        "I am not sure whether my concerns or suggestions are received."
    ] },
    { section: "II. Efficiency of the web-based application", area: "System efficiency", items: [
        "The application loads and responds quickly.",
        "The application works properly without errors."
    ] },
    { section: "II. Efficiency of the web-based application", area: "User convenience", items: [
        "The application is easy to use and navigate.",
        "Having school services in one place is convenient for me."
    ] },
    { section: "II. Efficiency of the web-based application", area: "Information accessibility", items: [
        "I can easily find the information I need in the application.",
        "The application works well on my phone, tablet or computer."
    ] },
    { section: "III. Impact on academic performance", area: "Time management", items: [
        "Using the application helps me manage my time better.",
        "The calendar, schedules and reminders help me plan my activities."
    ] },
    { section: "III. Impact on academic performance", area: "Task completion", items: [
        "The application helps me keep track of my tasks and assignments.",
        "The application helps me finish my tasks on time."
    ] }
];

// The same statements as one flat list, each with an id q01, q02, ... used as the answer key.
const SURVEY_ITEMS = [];

SURVEY.forEach(function (group) {
    group.items.forEach(function (text) {
        SURVEY_ITEMS.push({
            id: "q" + String(SURVEY_ITEMS.length + 1).padStart(2, "0"),
            section: group.section,
            area: group.area,
            text: text
        });
    });
});

// The rating scale shown above the questions.
const SURVEY_SCALE = "5 Strongly Agree, 4 Agree, 3 Neutral, 2 Disagree, 1 Strongly Disagree";

// Result rows on screen, kept for the CSV download.
let surveyRows = [];

// Turns an average rating into words using equal-width bands (4.21+ Strongly Agree ... below 1.81 Strongly Disagree).
function interpretMean(mean) {
    if (mean >= 4.21) {
        return "Strongly Agree";
    }
    if (mean >= 3.41) {
        return "Agree";
    }
    if (mean >= 2.61) {
        return "Neutral";
    }
    return mean >= 1.81 ? "Disagree" : "Strongly Disagree";
}

// Draws the survey form, or a thank-you if already answered; teachers also see the results.
async function renderSurvey() {
    const content = document.getElementById("main-content");
    const teacher = currentRole === "teacher";

    const { data: existing } = await supabaseClient
        .from("survey_responses")
        .select("id")
        .eq("user_id", currentUserId)
        .maybeSingle();

    let lastSection = "";
    let lastArea = "";

    const questions = SURVEY_ITEMS.map(function (item, index) {
        let head = "";

        if (item.section !== lastSection) {
            head += `<h3 class="sub">${item.section}</h3>`;
            lastSection = item.section;
        }
        if (item.area !== lastArea) {
            head += `<p class="hint" style="margin-top:14px"><strong>${item.area}</strong></p>`;
            lastArea = item.area;
        }

        return `
            ${head}
            <div class="survey-row">
                <p class="survey-q">${index + 1}. ${item.text}</p>
                <div class="likert">
                    ${[5, 4, 3, 2, 1].map(function (value) {
                        return `<label><input type="radio" name="${item.id}" value="${value}"> ${value}</label>`;
                    }).join("")}
                </div>
            </div>
        `;
    }).join("");

    content.innerHTML = `
        <h2>Evaluation Survey</h2>
        <p>Help us evaluate this application. Taking part is voluntary, and not taking part will not affect your standing in school.</p>

        ${existing ? `
            <div class="map-panel"><h3>Thank you</h3><p>You already answered the survey. Your response has been recorded.</p></div>
        ` : `
            <form id="survey-form" class="survey-form">
                <p class="hint">Rate how much you agree with each statement. ${SURVEY_SCALE}.</p>
                ${questions}
                <h3 class="sub">Comments (optional)</h3>
                <textarea id="survey-comment" placeholder="Share any comments or suggestions for improvement"></textarea>
                <label class="check-line"><input type="checkbox" id="survey-consent"> I agree to take part in this survey and understand my answers will be used for the research.</label>
                <p id="survey-progress" class="status">0 of ${SURVEY_ITEMS.length} answered</p>
                <button type="submit">Submit survey</button>
                <p id="survey-status" class="status"></p>
            </form>
        `}

        ${teacher ? `
            <h3 class="sub">Results</h3>
            <div class="grid-form" style="max-width:520px;margin:0 0 8px">
                <select id="survey-filter">
                    <option value="">All respondents</option>
                    <option value="student">Students only</option>
                    <option value="teacher">Teachers only</option>
                </select>
                <button type="button" class="ghost" id="survey-csv">Download CSV</button>
            </div>
            <div id="survey-results"></div>
            <div id="survey-comments"></div>
        ` : ""}
    `;

    if (!existing) {
        const form = document.getElementById("survey-form");
        form.addEventListener("submit", submitSurvey);
        form.addEventListener("change", updateSurveyProgress);
    }

    if (teacher) {
        document.getElementById("survey-filter").addEventListener("change", loadSurveyResults);
        loadSurveyResults();
    }
}

// Shows how many statements have been answered.
function updateSurveyProgress() {
    const answered = SURVEY_ITEMS.filter(function (item) {
        return document.querySelector('input[name="' + item.id + '"]:checked');
    }).length;

    document.getElementById("survey-progress").textContent = answered + " of " + SURVEY_ITEMS.length + " answered";
}

// Saves the answers once every statement is rated.
async function submitSurvey(event) {
    event.preventDefault();

    const answers = {};

    SURVEY_ITEMS.forEach(function (item) {
        const picked = document.querySelector('input[name="' + item.id + '"]:checked');
        if (picked) {
            answers[item.id] = Number(picked.value);
        }
    });

    if (Object.keys(answers).length < SURVEY_ITEMS.length) {
        showStatus("survey-status", "Please answer every statement before submitting.", true);
        return;
    }

    if (!document.getElementById("survey-consent").checked) {
        showStatus("survey-status", "Please tick the box to agree to take part.", true);
        return;
    }

    const { error } = await supabaseClient.from("survey_responses").insert({
        user_id: currentUserId,
        role: currentRole,
        consent: true,
        answers: answers,
        comment: field("survey-comment")
    });

    if (error) {
        showStatus(
            "survey-status",
            error.code === "23505" ? "You already answered the survey." : "Could not submit. Please try again.",
            true
        );
        return;
    }

    renderSurvey();
}

// Teacher: loads all answers and works out count, mean and standard deviation per statement.
async function loadSurveyResults() {
    const role = field("survey-filter") || null;
    const box = document.getElementById("survey-results");

    const results = await Promise.all([
        supabaseClient.rpc("survey_results", { p_role: role }),
        supabaseClient.rpc("survey_overview"),
        supabaseClient.rpc("survey_response_list", { p_role: role })
    ]);

    if (results[0].error) {
        box.innerHTML = `<p class="empty">Could not load the results.</p>`;
        return;
    }

    const byItem = {};
    results[0].data.forEach(function (row) {
        byItem[row.item] = row;
    });

    const people = results[1].data || [];
    const total = people.reduce(function (sum, row) { return sum + Number(row.total); }, 0);
    const detail = people.map(function (row) { return row.total + " " + row.role + "s"; }).join(", ");

    surveyRows = [];
    let html = `<p class="status good">${total} respondents${detail ? " (" + detail + ")" : ""}.</p>`;

    const sections = [];
    SURVEY_ITEMS.forEach(function (item) {
        if (sections.indexOf(item.section) === -1) {
            sections.push(item.section);
        }
    });

    sections.forEach(function (section) {
        const means = [];

        const rows = SURVEY_ITEMS.filter(function (item) { return item.section === section; }).map(function (item) {
            const row = byItem[item.id];
            const mean = row ? Number(row.mean) : null;

            if (mean !== null) {
                means.push(mean);
            }

            surveyRows.push({
                section: section, area: item.area, text: item.text,
                n: row ? row.n : 0, mean: mean, sd: row ? row.sd : null,
                words: mean !== null ? interpretMean(mean) : "",
                counts: row ? [row.c5, row.c4, row.c3, row.c2, row.c1] : [0, 0, 0, 0, 0]
            });

            return `
                <tr>
                    <td>${item.area}</td>
                    <td>${item.text}</td>
                    <td>${row ? row.n : 0}</td>
                    <td>${mean !== null ? mean.toFixed(2) : ""}</td>
                    <td>${row ? Number(row.sd).toFixed(2) : ""}</td>
                    <td>${mean !== null ? interpretMean(mean) : ""}</td>
                    <td>${row ? [row.c5, row.c4, row.c3, row.c2, row.c1].join(" / ") : ""}</td>
                </tr>
            `;
        });

        const sectionMean = means.length ? means.reduce(function (a, b) { return a + b; }, 0) / means.length : null;

        rows.push(`
            <tr>
                <td colspan="3"><strong>Section mean</strong></td>
                <td><strong>${sectionMean !== null ? sectionMean.toFixed(2) : ""}</strong></td>
                <td></td>
                <td><strong>${sectionMean !== null ? interpretMean(sectionMean) : ""}</strong></td>
                <td></td>
            </tr>
        `);

        html += `<h3 class="sub" style="font-size:17px">${section}</h3>` +
            buildTable(["Area", "Statement", "n", "Mean", "SD", "Interpretation", "5 / 4 / 3 / 2 / 1"], rows);
    });

    box.innerHTML = html;

    // Every response, newest first; teachers can remove one (its answers and comment) with "Remove".
    const responses = results[2].data || [];

    document.getElementById("survey-comments").innerHTML = responses.length === 0 ? "" : `
        <h3 class="sub" style="font-size:17px">Responses and comments</h3>
        ${responses.map(function (row) {
            return `<div class="report-card">
                <p>${row.comment ? safe(row.comment) : "<em>No comment</em>"}</p>
                <p class="meta">${safe(row.role)}, ${safe(row.created_at.slice(0, 10))}</p>
                <button type="button" class="danger" data-survey-del="${safe(String(row.id))}">Remove response</button>
            </div>`;
        }).join("")}
    `;
}

// Downloads the results table as a CSV file.
function downloadSurveyCsv() {
    const quote = function (value) {
        return '"' + String(value == null ? "" : value).replace(/"/g, '""') + '"';
    };

    const lines = [["Section", "Area", "Statement", "n", "Mean", "SD", "Interpretation", "Count 5", "Count 4", "Count 3", "Count 2", "Count 1"].map(quote).join(",")];

    surveyRows.forEach(function (row) {
        lines.push([row.section, row.area, row.text, row.n, row.mean, row.sd, row.words].concat(row.counts).map(quote).join(","));
    });

    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    link.download = "survey-results.csv";
    link.click();
    URL.revokeObjectURL(link.href);
}

// CSV download button, and (teachers) removing a whole response.
document.addEventListener("click", async function (event) {
    if (event.target.closest("#survey-csv")) {
        downloadSurveyCsv();
        return;
    }

    const remove = event.target.closest("[data-survey-del]");
    if (remove && currentRole === "teacher") {
        if (!await askConfirm("Remove this survey response and its comment? It will no longer count in the results. This cannot be undone.")) {
            return;
        }
        remove.disabled = true;
        const { error } = await supabaseClient.rpc("survey_delete_response", { p_id: remove.dataset.surveyDel });
        if (error) {
            remove.disabled = false;
            toast("Could not remove the response. Please try again.");
            return;
        }
        toast("Response removed.", false);
        loadSurveyResults();
    }
});