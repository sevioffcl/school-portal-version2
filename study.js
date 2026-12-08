// study.js: Flashcards & Quiz. Users make sets of flashcards by hand,
// review them as flip cards, and take quizzes whose scores are kept in a history.
// Sets are saved in this browser first, then synced to the study_sets table so they follow the user's account.


// Difficulty levels a set can have.
const STUDY_DIFFICULTIES = ["Mixed", "Easy", "Medium", "Hard"];

// Study state: the user's sets and quiz history, whose data is loaded, the cloud sync state,
// and the set, review session and quiz currently open.
let studySets = [];
let studyHistory = [];
let studyLoadedFor = "";
let studyCloud = "idle";
let studySyncedFor = "";
let studyActiveSetId = null;
let studyReview = null;
let studyQuiz = null;


// ======================================================================
// Saving in this browser
// ======================================================================
// localStorage key for one list, made unique per signed-in user.
function studyKey(name) {
    return "study-" + name + "-" + currentUserId;
}

// Reads a saved list; returns [] when nothing is saved or the data is damaged.
function studyReadList(name) {
    try {
        const value = JSON.parse(localStorage.getItem(studyKey(name)));
        return Array.isArray(value) ? value : [];
    } catch (error) {
        return [];
    }
}

// Saves a list. Returns false (and tells the user) when browser storage is full or blocked.
function studyWriteList(name, list) {
    try {
        localStorage.setItem(studyKey(name), JSON.stringify(list));
        return true;
    } catch (error) {
        toast("This could not be saved on this device. Your browser storage may be full; try removing large images.");
        return false;
    }
}

// Loads this user's saved sets and history once per sign-in.
function ensureStudyData() {
    if (studyLoadedFor === currentUserId) {
        return;
    }
    studySets = studyReadList("sets").map(normalizeSet).filter(Boolean);
    studyHistory = studyReadList("history");
    studyLoadedFor = currentUserId;
    studyCloud = "idle";
}

// Saves all sets in this browser.
function saveStudySets() {
    return studyWriteList("sets", studySets);
}

// A unique id for a new set or card.
function studyId() {
    if (window.crypto && crypto.randomUUID) {
        return crypto.randomUUID();
    }
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, function (x) { return x.toString(16).padStart(2, "0"); }).join("");
    return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
}

// True for an embedded image (a data: URL), which cards may use instead of text.
function isImageData(value) {
    return typeof value === "string" && /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(value);
}

// Cleans up one card: fills missing fields and drops invalid ones. Returns null if it is unusable.
function normalizeCard(card) {
    if (!card || typeof card !== "object") {
        return null;
    }
    const question = String(card.question || "").trim();
    const answer = String(card.answer || "").trim();
    if (!question || !answer) {
        return null;
    }
    return {
        id: String(card.id || studyId()),
        question: question,
        description: String(card.description || ""),
        answer: answer,
        choices: Array.isArray(card.choices) ? card.choices.map(String).map(function (c) { return c.trim(); }).filter(Boolean) : [],
        explanation: String(card.explanation || ""),
        image: isImageData(card.image) ? card.image : null,
        attachmentName: String(card.attachmentName || ""),
        attachmentText: String(card.attachmentText || "")
    };
}

// Cleans up one set and its cards. Returns null if it is unusable.
function normalizeSet(set) {
    if (!set || typeof set !== "object" || !set.id) {
        return null;
    }
    const now = new Date().toISOString();
    return {
        id: String(set.id),
        title: String(set.title || "Untitled set").slice(0, 100),
        subject: String(set.subject || "").slice(0, 100),
        description: String(set.description || "").slice(0, 1000),
        difficulty: STUDY_DIFFICULTIES.includes(set.difficulty) ? set.difficulty : "Mixed",
        cards: (Array.isArray(set.cards) ? set.cards : []).map(normalizeCard).filter(Boolean),
        createdAt: set.createdAt || set.created_at || now,
        updatedAt: set.updatedAt || set.updated_at || now,
        synced: Boolean(set.synced)
    };
}

// The set with this id.
function findSet(id) {
    return studySets.find(function (set) { return set.id === id; });
}


// ======================================================================
// Cloud sync
// ======================================================================
// True when the study_sets table is not set up yet, so sync is skipped instead of failing.
function isMissingTable(error) {
    return error && (error.code === "42P01" || error.code === "PGRST205" ||
        /study_sets/.test(error.message || "") && /(not find|does not exist)/i.test(error.message || ""));
}

// A set in the shape of a study_sets row (lengths trimmed to the column limits).
function setToRow(set) {
    return {
        id: set.id,
        user_id: currentUserId,
        title: set.title.slice(0, 100) || "Untitled set",
        subject: set.subject.slice(0, 100),
        description: set.description.slice(0, 1000),
        difficulty: set.difficulty,
        cards: set.cards,
        created_at: set.createdAt,
        updated_at: set.updatedAt
    };
}

// Updates the sync state and the status pill on screen.
function setCloud(state) {
    studyCloud = state;
    const pill = document.getElementById("study-cloud");
    if (pill) {
        pill.outerHTML = cloudPill();
    }
}

// The small status pill that shows whether sets are synced.
function cloudPill() {
    const states = {
        idle: ["", "Not synced yet"],
        syncing: ["busy", "Syncing..."],
        ok: ["good", "Synced to your account"],
        offline: ["warn", "Saved on this device (offline)"],
        missing: ["warn", "Saved on this device (cloud sync not set up)"]
    };
    const s = states[studyCloud] || states.idle;
    return `<span id="study-cloud" class="cloud-pill ${s[0]}" role="status">${s[1]}</span>`;
}

// Two-way sync: sends pending deletes, then merges local and cloud sets (the newest version of each wins)
// and uploads local changes. announce forces a retry even when the table was missing.
async function syncStudySets(announce) {
    if (studyCloud === "syncing" || studyCloud === "missing" && !announce) {
        return;
    }
    const owner = currentUserId;
    setCloud("syncing");

    const deleted = studyReadList("deleted");
    if (deleted.length) {
        const { error } = await supabaseClient.from("study_sets").delete().in("id", deleted);
        if (!error) {
            studyWriteList("deleted", []);
        }
    }

    const { data, error } = await supabaseClient.from("study_sets").select("*");

    if (owner !== currentUserId) {
        return;
    }
    if (error) {
        setCloud(isMissingTable(error) ? "missing" : "offline");
        if (announce) {
            toast(isMissingTable(error)
                ? "Cloud sync is not set up yet. Your sets are saved on this device."
                : "Could not reach the cloud. Your sets are saved on this device.");
        }
        return;
    }

    const pendingDelete = studyReadList("deleted");
    const remote = new Map(data.map(function (row) { return [row.id, row]; }));
    const merged = [];
    const uploads = [];

    studySets.forEach(function (local) {
        const row = remote.get(local.id);
        if (!row) {
            if (!local.synced) {
                merged.push(local);
                uploads.push(local);
            }
            return;
        }
        remote.delete(local.id);
        if (new Date(row.updated_at) > new Date(local.updatedAt)) {
            merged.push(normalizeSet(Object.assign({}, row, { synced: true })));
        } else {
            merged.push(local);
            if (new Date(local.updatedAt) > new Date(row.updated_at) || !local.synced) {
                uploads.push(local);
            }
        }
    });

    remote.forEach(function (row) {
        if (!pendingDelete.includes(row.id)) {
            const set = normalizeSet(Object.assign({}, row, { synced: true }));
            if (set) {
                merged.push(set);
            }
        }
    });

    let uploadError = null;
    if (uploads.length) {
        const result = await supabaseClient.from("study_sets").upsert(uploads.map(setToRow), { onConflict: "id" });
        uploadError = result.error;
        if (!uploadError) {
            uploads.forEach(function (set) { set.synced = true; });
        }
    }

    studySets = merged.filter(Boolean).map(function (set) { return set; });
    saveStudySets();
    studySyncedFor = owner;
    setCloud(uploadError ? "offline" : "ok");

    if (announce) {
        toast(uploadError ? "Some sets could not be uploaded. They are still saved on this device." : "Your study sets are up to date.", Boolean(uploadError));
    }

    if (document.getElementById("study-set-list")) {
        renderStudyStats();
        renderStudySetCards();
    }
}

// Uploads one set after a change (stays saved locally if offline).
async function cloudSaveSet(set) {
    if (studyCloud === "missing") {
        return;
    }
    const { error } = await supabaseClient.from("study_sets").upsert(setToRow(set), { onConflict: "id" });
    if (error) {
        setCloud(isMissingTable(error) ? "missing" : "offline");
        return;
    }
    set.synced = true;
    saveStudySets();
    if (studyCloud !== "syncing") {
        setCloud("ok");
    }
}

// Deletes a set in the cloud, or remembers to delete it at the next sync if offline.
async function cloudDeleteSet(set) {
    if (!set.synced) {
        return;
    }
    const { error } = await supabaseClient.from("study_sets").delete().eq("id", set.id);
    if (error) {
        const pending = studyReadList("deleted");
        pending.push(set.id);
        studyWriteList("deleted", pending);
    }
}

// Saves a changed set locally, then uploads it.
function commitSet(set) {
    set.updatedAt = new Date().toISOString();
    if (!saveStudySets()) {
        return false;
    }
    cloudSaveSet(set);
    return true;
}


// ======================================================================
// Shared helpers
// ======================================================================
// The main content area.
function studyContent() {
    return document.getElementById("main-content");
}

// A shuffled copy of a list (Fisher-Yates).
function shuffled(list) {
    const copy = list.slice();
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const t = copy[i];
        copy[i] = copy[j];
        copy[j] = t;
    }
    return copy;
}

// Normalises an answer for comparing: lower case, single spaces, no trailing punctuation.
function normAnswer(value) {
    return String(value || "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
}

// True when a card has at least two choices and one of them is the answer.
function isMultipleChoice(card) {
    return card.choices.length >= 2 && card.choices.some(function (c) { return normAnswer(c) === normAnswer(card.answer); });
}

// "1 card" / "3 cards".
function plural(n, word) {
    return n + " " + word + (n === 1 ? "" : "s");
}

// Page heading with a back button.
function studyHeader(title, subtitle, backAction, backLabel, backId) {
    return `
        <div class="study-head">
            <div>
                <h2>${safe(title)}</h2>
                ${subtitle ? `<p>${subtitle}</p>` : ""}
            </div>
            <button type="button" class="ghost" data-study="${backAction}" ${backId ? `data-id="${backId}"` : ""}>← ${backLabel}</button>
        </div>
    `;
}

// Reads an image (up to 10 MB) and returns it as a data: URL, shrunk for storage.
function readImageFile(file) {
    return new Promise(function (resolve, reject) {
        if (!file.type.startsWith("image/")) {
            reject(new Error("Please choose an image file."));
            return;
        }
        if (file.size > 10 * 1024 * 1024) {
            reject(new Error("Please choose an image smaller than 10 MB."));
            return;
        }
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = function () {
            const scale = Math.min(1, 900 / Math.max(img.width, img.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#fff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            URL.revokeObjectURL(url);
            let quality = 0.82;
            let data = canvas.toDataURL("image/jpeg", quality);
            while (data.length > 700000 && quality > 0.4) {
                quality -= 0.12;
                data = canvas.toDataURL("image/jpeg", quality);
            }
            resolve(data);
        };
        img.onerror = function () {
            URL.revokeObjectURL(url);
            reject(new Error("That image could not be read."));
        };
        img.src = url;
    });
}

// ======================================================================
// Home and sets
// ======================================================================
// Opens the Flashcards & Quiz page.
function renderStudy() {
    ensureStudyData();
    studyHome("sets");
    if (studySyncedFor !== currentUserId) {
        syncStudySets(false);
    }
}

// Home screen with tabs: "sets" (the user's sets) or "history" (past quizzes).
function studyHome(tab) {
    const content = studyContent();

    content.innerHTML = `
        <section class="hero">
            <div class="hero-copy">
                <span class="pill-tag">Study tools</span>
                <h2 class="hero-title">Flashcards &amp; Quiz</h2>
                <p>Make flashcards from your lessons, review them, and test yourself with quizzes.</p>
            </div>
            ${heroArtSvg()}
        </section>

        <div class="stat-grid" id="study-stats"></div>

        <div class="study-actions">
            <button type="button" data-study="new-set">+ New study set</button>
            <button type="button" class="ghost" data-study="sync">Sync now</button>
            ${cloudPill()}
        </div>

        <div class="tabs study-tabs">
            <button type="button" class="tab ${tab === "sets" ? "active" : ""}" data-study="tab" data-id="sets">My study sets</button>
            <button type="button" class="tab ${tab === "history" ? "active" : ""}" data-study="tab" data-id="history">Quiz history</button>
        </div>

        <div id="study-tab"></div>
    `;

    renderStudyStats();

    if (tab === "history") {
        renderStudyHistory();
    } else {
        document.getElementById("study-tab").innerHTML = `
            <div class="study-toolbar">
                <input type="search" id="study-search" placeholder="Search study sets" aria-label="Search study sets">
            </div>
            <div id="study-set-list"></div>
        `;
        document.getElementById("study-search").addEventListener("input", renderStudySetCards);
        renderStudySetCards();
    }
}

// Summary numbers at the top of the home screen.
function renderStudyStats() {
    const box = document.getElementById("study-stats");
    if (!box) {
        return;
    }
    const cards = studySets.reduce(function (total, set) { return total + set.cards.length; }, 0);
    const average = studyHistory.length
        ? Math.round(studyHistory.reduce(function (t, h) { return t + h.percentage; }, 0) / studyHistory.length) + "%"
        : "–";

    box.innerHTML = `
        <div class="stat-tile tone-green"><svg class="ico"><use href="#i-cards"/></svg><strong>${studySets.length}</strong><span>Study sets</span></div>
        <div class="stat-tile tone-blue"><svg class="ico"><use href="#i-book"/></svg><strong>${cards}</strong><span>Flashcards</span></div>
        <div class="stat-tile tone-sun"><svg class="ico"><use href="#i-check"/></svg><strong>${studyHistory.length}</strong><span>Quizzes taken</span></div>
        <div class="stat-tile tone-red"><svg class="ico"><use href="#i-exam"/></svg><strong>${average}</strong><span>Average score</span></div>
    `;
}

// Draws a card for each set with its actions.
function renderStudySetCards() {
    const box = document.getElementById("study-set-list");
    if (!box) {
        return;
    }

    const search = normAnswer((document.getElementById("study-search") || {}).value || "");
    const sets = studySets
        .filter(function (set) {
            return !search || normAnswer(set.title).includes(search) || normAnswer(set.subject).includes(search);
        })
        .sort(function (a, b) { return b.updatedAt.localeCompare(a.updatedAt); });

    if (sets.length === 0) {
        box.innerHTML = studySets.length
            ? `<p class="empty">No study sets match your search.</p>`
            : `
                <div class="empty study-empty">
                    <strong>No study sets yet</strong>
                    <p>Create your first set to start studying.</p>
                    <div class="study-actions center">
                        <button type="button" data-study="new-set">Create a study set</button>
                    </div>
                </div>
            `;
        return;
    }

    box.innerHTML = `<div class="study-grid">${sets.map(function (set) {
        const count = set.cards.length;
        return `
            <article class="study-card">
                <div class="study-card-tags">
                    <span class="badge">${safe(set.subject || "General")}</span>
                    <span class="badge">${safe(set.difficulty)}</span>
                </div>
                <strong>${safe(set.title)}</strong>
                <p>${safe(set.description || "No description added.")}</p>
                <span class="study-card-meta">${plural(count, "flashcard")}</span>
                <div class="study-card-actions">
                    <button type="button" data-study="open" data-id="${set.id}">Open</button>
                    <button type="button" class="ghost" data-study="review" data-id="${set.id}" ${count ? "" : "disabled"}>Review</button>
                    <button type="button" class="ghost" data-study="quiz" data-id="${set.id}" ${count ? "" : "disabled"}>Quiz</button>
                    <button type="button" class="danger" data-study="delete-set" data-id="${set.id}" aria-label="Delete ${safeAttr(set.title)}">Delete</button>
                </div>
            </article>
        `;
    }).join("")}</div>`;
}

// Lists finished quizzes with their scores.
function renderStudyHistory() {
    const box = document.getElementById("study-tab");

    if (studyHistory.length === 0) {
        box.innerHTML = `<p class="empty">Your finished quizzes will appear here.</p>`;
        return;
    }

    const rows = studyHistory.map(function (item) {
        const tone = item.percentage >= 75 ? "approved" : item.percentage >= 50 ? "pending" : "rejected";
        return `
            <tr>
                <td>${safe(new Date(item.date).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }))}</td>
                <td>${safe(item.title)}</td>
                <td>${item.score} / ${item.total}</td>
                <td><span class="badge ${tone}">${item.percentage}%</span></td>
            </tr>
        `;
    });

    box.innerHTML = `
        <div class="study-toolbar">
            <p class="hint">Quiz history is saved on this device.</p>
            <button type="button" class="danger" data-study="clear-history">Clear history</button>
        </div>
        ${buildTable(["Date", "Study set", "Score", "Result"], rows)}
    `;
}


// Form to create a set (id null) or edit one.
function studySetForm(id) {
    const set = id ? findSet(id) : null;
    const content = studyContent();

    content.innerHTML = `
        ${set
            ? studyHeader("Edit study set", safe(set.title), "open", "Back to set", set.id)
            : studyHeader("New study set", "Set up a new collection of flashcards.", "home", "Back to study sets")}
        <form id="study-set-form" class="grid-form study-form">
            <input type="text" id="set-title" placeholder="Study set title" maxlength="100" required value="${set ? safeAttr(set.title) : ""}">
            <input type="text" id="set-subject" placeholder="Subject (for example, Science)" maxlength="100" value="${set ? safeAttr(set.subject) : ""}">
            <label>Difficulty
                <select id="set-difficulty">
                    ${STUDY_DIFFICULTIES.map(function (d) { return `<option ${set && set.difficulty === d ? "selected" : ""}>${d}</option>`; }).join("")}
                </select>
            </label>
            <textarea id="set-description" placeholder="Description (what will you learn?)" maxlength="1000" rows="3">${set ? safe(set.description) : ""}</textarea>
            <div class="form-actions">
                <button type="submit">${set ? "Save changes" : "Create study set"}</button>
                ${set ? `<button type="button" class="danger" data-study="delete-set" data-id="${set.id}">Delete study set</button>` : ""}
            </div>
        </form>
    `;

    document.getElementById("study-set-form").addEventListener("submit", function (event) {
        event.preventDefault();
        const values = {
            title: document.getElementById("set-title").value.trim(),
            subject: document.getElementById("set-subject").value.trim(),
            difficulty: document.getElementById("set-difficulty").value,
            description: document.getElementById("set-description").value.trim()
        };

        if (!values.title) {
            toast("Please give the study set a title.");
            return;
        }

        if (set) {
            Object.assign(set, values);
            if (commitSet(set)) {
                toast("Study set saved.", false);
                studyOpenSet(set.id);
            }
            return;
        }

        const now = new Date().toISOString();
        const created = Object.assign({ id: studyId(), cards: [], createdAt: now, updatedAt: now, synced: false }, values);
        studySets.push(created);
        if (commitSet(created)) {
            studyOpenSet(created.id);
        } else {
            studySets.pop();
        }
    });
}

// Deletes a set after confirming.
async function deleteStudySet(id) {
    const set = findSet(id);
    if (!set || !await askConfirm("Delete \"" + set.title + "\" and all of its flashcards? This cannot be undone.")) {
        return;
    }
    studySets = studySets.filter(function (s) { return s.id !== id; });
    if (saveStudySets()) {
        cloudDeleteSet(set);
        toast("Study set deleted.", false);
        studyHome("sets");
    }
}

// Makes a copy of a set under a new id.
function copyStudySet(id) {
    const set = findSet(id);
    if (!set) {
        return;
    }
    const now = new Date().toISOString();
    const copy = normalizeSet(Object.assign({}, JSON.parse(JSON.stringify(set)), {
        id: studyId(),
        title: (set.title + " (copy)").slice(0, 100),
        createdAt: now,
        updatedAt: now,
        synced: false
    }));
    copy.cards.forEach(function (card) { card.id = studyId(); });
    studySets.push(copy);
    if (commitSet(copy)) {
        toast("Made a copy of \"" + set.title + "\".", false);
        studyOpenSet(copy.id);
    }
}


// Opens a set: its cards and the review and quiz buttons.
function studyOpenSet(id) {
    const set = findSet(id);
    if (!set) {
        studyHome("sets");
        return;
    }
    studyActiveSetId = id;
    const count = set.cards.length;

    studyContent().innerHTML = `
        ${studyHeader(set.title, safe(set.subject || "General") + " · " + safe(set.difficulty) + " · " + plural(count, "flashcard"), "home", "Back to study sets")}
        ${set.description ? `<p class="study-desc">${safe(set.description)}</p>` : ""}
        <div class="study-actions">
            <button type="button" data-study="add-card" data-id="${set.id}">+ Add flashcard</button>
            <button type="button" class="ghost" data-study="review" data-id="${set.id}" ${count ? "" : "disabled"}>Review flashcards</button>
            <button type="button" class="ghost" data-study="quiz" data-id="${set.id}" ${count ? "" : "disabled"}>Take a quiz</button>
            <button type="button" class="ghost" data-study="edit-set" data-id="${set.id}">Edit details</button>
            <button type="button" class="ghost" data-study="copy" data-id="${set.id}">Make a copy</button>
        </div>
        <div id="study-card-list" class="card-list"></div>
    `;

    const list = document.getElementById("study-card-list");

    if (count === 0) {
        list.innerHTML = `
            <div class="empty study-empty">
                <strong>No flashcards yet</strong>
                <p>Add your first question and answer.</p>
                <button type="button" data-study="add-card" data-id="${set.id}">Add flashcard</button>
            </div>
        `;
        return;
    }

    list.innerHTML = set.cards.map(function (card, index) {
        return `
            <article class="panel flashcard-item">
                <div class="panel-head">
                    <span class="badge">Card ${index + 1}</span>
                    <div class="flashcard-item-actions">
                        <button type="button" class="ghost" data-study="edit-card" data-id="${card.id}">Edit</button>
                        <button type="button" class="danger" data-study="delete-card" data-id="${card.id}">Delete</button>
                    </div>
                </div>
                <div class="flashcard-item-body">
                    <div>
                        <h4>${safe(card.question)}</h4>
                        ${card.description ? `<p class="hint">${safe(card.description)}</p>` : ""}
                        <p><strong>Answer:</strong> ${safe(card.answer)}</p>
                        ${card.choices.length ? `<div class="choice-pills">${card.choices.map(function (c) {
                            return `<span class="choice-pill ${normAnswer(c) === normAnswer(card.answer) ? "correct" : ""}">${safe(c)}</span>`;
                        }).join("")}</div>` : ""}
                        ${card.explanation ? `<p class="hint"><strong>Why:</strong> ${safe(card.explanation)}</p>` : ""}
                        ${card.attachmentName ? `<p class="hint">Attachment: ${safe(card.attachmentName)}</p>` : ""}
                    </div>
                    ${card.image ? `<img class="flashcard-thumb" src="${card.image}" alt="Image for card ${index + 1}">` : ""}
                </div>
            </article>
        `;
    }).join("");
}

// ======================================================================
// Cards
// ======================================================================
// Form to add a card (cardId null) or edit one: question, answer, optional choices and images.
function studyCardForm(cardId) {
    const set = findSet(studyActiveSetId);
    if (!set) {
        studyHome("sets");
        return;
    }
    const card = cardId ? set.cards.find(function (c) { return c.id === cardId; }) : null;
    let image = card ? card.image : null;

    studyContent().innerHTML = `
        ${studyHeader(card ? "Edit flashcard" : "New flashcard", "Study set: " + safe(set.title), "open", "Back to set", set.id)}
        <form id="card-form" class="grid-form study-form" autocomplete="off">
            <textarea id="card-question" placeholder="Question or term" maxlength="500" rows="2" required>${card ? safe(card.question) : ""}</textarea>
            <textarea id="card-description" placeholder="Hint or description (optional)" maxlength="1000" rows="2">${card ? safe(card.description) : ""}</textarea>
            <textarea id="card-answer" placeholder="Correct answer" maxlength="500" rows="2" required>${card ? safe(card.answer) : ""}</textarea>
            <textarea id="card-choices" placeholder="Multiple-choice options, one per line (optional; include the correct answer)" rows="4">${card ? safe(card.choices.join("\n")) : ""}</textarea>
            <textarea id="card-explanation" placeholder="Answer explanation (optional)" maxlength="1000" rows="2">${card ? safe(card.explanation) : ""}</textarea>
            <label>Image (optional)
                <input type="file" id="card-image" accept="image/*">
            </label>
            <div id="card-image-preview" class="image-preview"></div>
            <label>Document (optional)
                <input type="file" id="card-file" accept=".txt,.pdf,.doc,.docx">
            </label>
            <p class="hint">Text files are read and saved with the card. PDF and Word files are attached by name only.</p>
            <p class="hint" id="card-file-name">${card && card.attachmentName ? "Current attachment: " + safe(card.attachmentName) : ""}</p>
            <div class="form-actions">
                <button type="submit">${card ? "Save flashcard" : "Add flashcard"}</button>
                ${card ? "" : `<button type="button" class="ghost" id="card-save-another">Save and add another</button>`}
            </div>
        </form>
    `;

    function showImage() {
        const box = document.getElementById("card-image-preview");
        box.innerHTML = image
            ? `<img src="${image}" alt="Selected image"><button type="button" class="ghost" id="card-image-remove">Remove image</button>`
            : "";
        const remove = document.getElementById("card-image-remove");
        if (remove) {
            remove.addEventListener("click", function () {
                image = null;
                document.getElementById("card-image").value = "";
                showImage();
            });
        }
    }
    showImage();

    document.getElementById("card-image").addEventListener("change", async function () {
        const file = this.files[0];
        if (!file) {
            return;
        }
        try {
            image = await readImageFile(file);
            showImage();
        } catch (error) {
            this.value = "";
            toast(error.message);
        }
    });

    document.getElementById("card-file").addEventListener("change", function () {
        const file = this.files[0];
        document.getElementById("card-file-name").textContent = file ? "Selected: " + file.name : "";
    });

    let addAnother = false;
    const another = document.getElementById("card-save-another");
    if (another) {
        another.addEventListener("click", function () {
            addAnother = true;
            document.getElementById("card-form").requestSubmit();
        });
    }

    document.getElementById("card-form").addEventListener("submit", async function (event) {
        event.preventDefault();
        const question = document.getElementById("card-question").value.trim();
        const answer = document.getElementById("card-answer").value.trim();
        const choices = Array.from(new Set(document.getElementById("card-choices").value
            .split("\n").map(function (v) { return v.trim(); }).filter(Boolean)));

        if (!question || !answer) {
            toast("Please enter a question and the correct answer.");
            addAnother = false;
            return;
        }
        if (choices.length === 1) {
            toast("Add at least two multiple-choice options, or leave the options empty.");
            addAnother = false;
            return;
        }
        if (choices.length && !choices.some(function (c) { return normAnswer(c) === normAnswer(answer); })) {
            toast("One of the multiple-choice options must match the correct answer exactly.");
            addAnother = false;
            return;
        }

        let attachmentName = card ? card.attachmentName : "";
        let attachmentText = card ? card.attachmentText : "";
        const file = document.getElementById("card-file").files[0];
        if (file) {
            attachmentName = file.name;
            attachmentText = /\.(txt|md)$/i.test(file.name) || file.type === "text/plain" ? (await file.text()).slice(0, 20000) : "";
        }

        const data = normalizeCard({
            id: card ? card.id : studyId(),
            question: question,
            description: document.getElementById("card-description").value.trim(),
            answer: answer,
            choices: choices,
            explanation: document.getElementById("card-explanation").value.trim(),
            image: image,
            attachmentName: attachmentName,
            attachmentText: attachmentText
        });

        if (card) {
            set.cards[set.cards.indexOf(card)] = data;
        } else {
            set.cards.push(data);
        }

        if (!commitSet(set)) {
            if (!card) {
                set.cards.pop();
            }
            return;
        }

        if (addAnother) {
            toast("Flashcard added.", false);
            studyCardForm(null);
            document.getElementById("card-question").focus();
        } else {
            studyOpenSet(set.id);
        }
    });
}

// Deletes a card after confirming.
async function deleteStudyCard(cardId) {
    const set = findSet(studyActiveSetId);
    if (!set || !await askConfirm("Delete this flashcard?")) {
        return;
    }
    set.cards = set.cards.filter(function (c) { return c.id !== cardId; });
    if (commitSet(set)) {
        studyOpenSet(set.id);
    }
}


// ======================================================================
// Flashcard review
// ======================================================================
// Starts reviewing a set's cards, in order or shuffled.
function startReview(id, shuffle) {
    const set = findSet(id);
    if (!set || !set.cards.length) {
        toast("Add flashcards before starting a review.");
        return;
    }
    studyActiveSetId = id;
    const order = set.cards.map(function (_, i) { return i; });
    studyReview = { setId: id, order: shuffle ? shuffled(order) : order, index: 0, flipped: false, shuffle: Boolean(shuffle) };
    renderReview();
}

// Draws the current flip card with its progress and controls.
function renderReview() {
    const set = studyReview && findSet(studyReview.setId);
    if (!set) {
        studyHome("sets");
        return;
    }

    const total = studyReview.order.length;

    if (studyReview.index >= total) {
        studyContent().innerHTML = `
            ${studyHeader("Review finished", safe(set.title), "open", "Back to set", set.id)}
            <div class="panel study-finish">
                <strong>You went through all ${plural(total, "card")}.</strong>
                <p class="hint">Review again, or check what you remember with a quiz.</p>
                <div class="study-actions center">
                    <button type="button" data-study="review" data-id="${set.id}">Review again</button>
                    <button type="button" class="ghost" data-study="review-shuffle" data-id="${set.id}">Review shuffled</button>
                    <button type="button" class="ghost" data-study="quiz" data-id="${set.id}">Take a quiz</button>
                </div>
            </div>
        `;
        return;
    }

    const card = set.cards[studyReview.order[studyReview.index]];
    const flipped = studyReview.flipped;
    const progress = Math.round((studyReview.index / total) * 100);

    studyContent().innerHTML = `
        ${studyHeader("Flashcard review", safe(set.title), "open", "Exit review", set.id)}
        <div class="review-wrap">
            <div class="review-progress">
                <span>Card ${studyReview.index + 1} of ${total}${studyReview.shuffle ? " · shuffled" : ""}</span>
                <div class="progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}"><span style="width:${progress}%"></span></div>
            </div>
            <button type="button" id="study-flashcard" class="flip-card ${flipped ? "flipped" : ""}" data-study="flip" aria-live="polite" aria-label="${flipped ? "Answer" : "Question"}: ${safeAttr(flipped ? card.answer : card.question)}. Select to flip.">
                <span class="flip-inner">
                    <span class="flip-face front">
                        <span class="badge">Question</span>
                        <span class="flip-text">${safe(card.question)}</span>
                        ${card.description ? `<span class="flip-sub">${safe(card.description)}</span>` : ""}
                        ${card.image ? `<img src="${card.image}" alt="">` : ""}
                    </span>
                    <span class="flip-face back">
                        <span class="badge approved">Answer</span>
                        <span class="flip-text">${safe(card.answer)}</span>
                        ${card.explanation ? `<span class="flip-sub">${safe(card.explanation)}</span>` : ""}
                    </span>
                </span>
            </button>
            <p class="hint review-hint">Select the card or press Space to flip. Use the arrow keys to move between cards.</p>
            <div class="review-controls">
                <button type="button" class="ghost" data-study="prev" ${studyReview.index === 0 ? "disabled" : ""}>Previous</button>
                <button type="button" data-study="flip">${flipped ? "Show question" : "Show answer"}</button>
                <button type="button" class="ghost" data-study="next">${studyReview.index === total - 1 ? "Finish" : "Next"}</button>
            </div>
        </div>
    `;
}

// Goes to the previous (-1) or next (+1) card.
function moveReview(step) {
    if (!studyReview) {
        return;
    }
    const next = studyReview.index + step;
    if (next < 0) {
        return;
    }
    studyReview.index = next;
    studyReview.flipped = false;
    renderReview();
}

// Flips the current card between question and answer.
function flipReview() {
    if (!studyReview) {
        return;
    }
    studyReview.flipped = !studyReview.flipped;
    const card = document.getElementById("study-flashcard");
    if (card) {
        renderReview();
        document.getElementById("study-flashcard").focus();
    }
}

// Review keyboard shortcuts (Space/Enter flips, arrows move). Ignored while typing in a field.
document.addEventListener("keydown", function (event) {
    if (currentPage !== "study" || !document.getElementById("study-flashcard")) {
        return;
    }
    if (event.target.matches("input, textarea, select") || event.altKey || event.ctrlKey || event.metaKey) {
        return;
    }
    if (event.key === " " || event.key === "Enter") {
        if (event.target.closest("button") && event.target.id !== "study-flashcard") {
            return;
        }
        event.preventDefault();
        flipReview();
    } else if (event.key === "ArrowRight") {
        moveReview(1);
    } else if (event.key === "ArrowLeft") {
        moveReview(-1);
    }
});


// ======================================================================
// Quiz
// ======================================================================
// Quiz options for a set: number of questions, question type (multiple choice or identification), shuffle, explanations.
function studyQuizSetup(id) {
    const set = findSet(id);
    if (!set || !set.cards.length) {
        toast("Add flashcards before taking a quiz.");
        return;
    }
    studyActiveSetId = id;
    const total = set.cards.length;
    const multiple = set.cards.filter(isMultipleChoice).length;

    studyContent().innerHTML = `
        ${studyHeader("Quiz", safe(set.title), "open", "Back to set", set.id)}
        <form id="quiz-setup" class="grid-form study-form">
            <label>Number of questions
                <select id="quiz-count">
                    ${[5, 10, 15, 20].filter(function (n) { return n < total; }).map(function (n) { return `<option value="${n}">${n} questions</option>`; }).join("")}
                    <option value="all" selected>All ${plural(total, "question")}</option>
                </select>
            </label>
            <label>Question type
                <select id="quiz-type">
                    <option value="all">Mixed</option>
                    <option value="multiple" ${multiple ? "" : "disabled"}>Multiple choice only (${multiple})</option>
                    <option value="identification">Type the answer</option>
                </select>
            </label>
            <label class="check"><input type="checkbox" id="quiz-shuffle" checked> Shuffle questions</label>
            <label class="check"><input type="checkbox" id="quiz-explanations" checked> Show explanations in the results</label>
            <div class="form-actions">
                <button type="submit">Start quiz</button>
            </div>
        </form>
    `;

    document.getElementById("quiz-setup").addEventListener("submit", function (event) {
        event.preventDefault();
        const type = document.getElementById("quiz-type").value;
        const countValue = document.getElementById("quiz-count").value;
        let pool = type === "multiple" ? set.cards.filter(isMultipleChoice) : set.cards.slice();

        if (pool.length === 0) {
            toast("No cards have valid multiple-choice options. Add options that include the correct answer first.");
            return;
        }
        if (document.getElementById("quiz-shuffle").checked) {
            pool = shuffled(pool);
        }
        if (countValue !== "all") {
            pool = pool.slice(0, Number(countValue));
        }

        studyQuiz = {
            setId: set.id,
            title: set.title,
            showExplanations: document.getElementById("quiz-explanations").checked,
            questions: pool.map(function (card) {
                const multipleChoice = type !== "identification" && isMultipleChoice(card);
                return { card: card, type: multipleChoice ? "multiple" : "identification", choices: multipleChoice ? shuffled(card.choices) : [] };
            })
        };
        renderQuiz();
    });
}

// Draws the quiz: choices for multiple-choice cards, a text box for the rest.
function renderQuiz() {
    const quiz = studyQuiz;
    const total = quiz.questions.length;

    studyContent().innerHTML = `
        ${studyHeader("Quiz: " + quiz.title, plural(total, "question"), "open", "Exit quiz", quiz.setId)}
        <form id="quiz-form" class="quiz-form" novalidate>
            <p class="quiz-progress" id="quiz-progress" aria-live="polite">0 of ${total} answered</p>
            ${quiz.questions.map(function (q, index) {
                const card = q.card;
                return `
                    <fieldset class="panel quiz-question">
                        <legend><span class="badge">Question ${index + 1}</span></legend>
                        <h4>${safe(card.question)}</h4>
                        ${card.description ? `<p class="hint">${safe(card.description)}</p>` : ""}
                        ${card.image ? `<img class="flashcard-thumb" src="${card.image}" alt="">` : ""}
                        ${q.type === "multiple"
                            ? `<div class="quiz-options">${q.choices.map(function (choice, i) {
                                return `<label class="quiz-option"><input type="radio" name="q${index}" value="${i}"><span>${safe(choice)}</span></label>`;
                            }).join("")}</div>`
                            : `<input type="text" name="q${index}" placeholder="Type your answer" aria-label="Your answer to question ${index + 1}" autocomplete="off">`}
                    </fieldset>
                `;
            }).join("")}
            <div class="form-actions">
                <button type="submit">Submit quiz</button>
            </div>
        </form>
    `;

    const form = document.getElementById("quiz-form");

    function answers() {
        return quiz.questions.map(function (q, index) {
            if (q.type === "multiple") {
                const picked = form.querySelector(`[name="q${index}"]:checked`);
                return picked ? q.choices[Number(picked.value)] : "";
            }
            return form.querySelector(`[name="q${index}"]`).value.trim();
        });
    }

    form.addEventListener("input", function () {
        const done = answers().filter(Boolean).length;
        document.getElementById("quiz-progress").textContent = done + " of " + total + " answered";
    });

    form.addEventListener("submit", async function (event) {
        event.preventDefault();
        const given = answers();
        const missing = given.filter(function (a) { return !a; }).length;
        if (missing && !await askConfirm("You have " + plural(missing, "unanswered question") + ". Submit anyway?")) {
            return;
        }
        finishQuiz(given);
    });
}

// Marks the answers, shows the results and adds the score to the history (last 100 kept).
function finishQuiz(given) {
    const quiz = studyQuiz;
    let score = 0;

    const results = quiz.questions.map(function (q, index) {
        const correct = normAnswer(given[index]) === normAnswer(q.card.answer) && given[index] !== "";
        if (correct) {
            score++;
        }
        return { card: q.card, answer: given[index], correct: correct };
    });

    const total = results.length;
    const percentage = Math.round((score / total) * 100);

    studyHistory.unshift({
        id: studyId(),
        setId: quiz.setId,
        title: quiz.title,
        score: score,
        total: total,
        percentage: percentage,
        date: new Date().toISOString()
    });
    studyHistory = studyHistory.slice(0, 100);
    studyWriteList("history", studyHistory);

    const message = percentage >= 90 ? "Excellent work! You know this material well."
        : percentage >= 75 ? "Good job! Review the questions you missed."
        : percentage >= 50 ? "Keep practicing. You are making progress."
        : "Take some time to review the flashcards, then try again.";

    studyContent().innerHTML = `
        ${studyHeader("Quiz results", safe(quiz.title), "open", "Back to set", quiz.setId)}
        <section class="panel quiz-score">
            <div class="score-ring" style="--score:${percentage}"><span>${percentage}%</span></div>
            <div>
                <strong>${score} out of ${total} correct</strong>
                <p>${message}</p>
                <div class="study-actions">
                    <button type="button" data-study="quiz" data-id="${quiz.setId}">Try again</button>
                    <button type="button" class="ghost" data-study="review" data-id="${quiz.setId}">Review flashcards</button>
                </div>
            </div>
        </section>
        <div class="card-list">
            ${results.map(function (r, index) {
                return `
                    <article class="panel quiz-result ${r.correct ? "correct" : "incorrect"}">
                        <div class="panel-head">
                            <h4>${index + 1}. ${safe(r.card.question)}</h4>
                            <span class="badge ${r.correct ? "approved" : "rejected"}">${r.correct ? "Correct" : "Incorrect"}</span>
                        </div>
                        <p>Your answer: <strong>${r.answer ? safe(r.answer) : "No answer"}</strong></p>
                        ${r.correct ? "" : `<p>Correct answer: <strong>${safe(r.card.answer)}</strong></p>`}
                        ${quiz.showExplanations && r.card.explanation ? `<p class="hint">${safe(r.card.explanation)}</p>` : ""}
                    </article>
                `;
            }).join("")}
        </div>
    `;
    window.scrollTo(0, 0);
}


// ======================================================================
// Clicks
// ======================================================================
// Every button on this page has data-study="<action>" (and data-id when needed); this runs the action.
document.addEventListener("click", async function (event) {
    const el = event.target.closest("[data-study]");
    if (!el || currentPage !== "study" || el.disabled) {
        return;
    }
    const id = el.dataset.id;

    switch (el.dataset.study) {
        case "home": studyHome("sets"); break;
        case "tab": studyHome(id); break;
        case "new-set": studySetForm(null); break;
        case "edit-set": studySetForm(id); break;
        case "delete-set": deleteStudySet(id); break;
        case "copy": copyStudySet(id); break;
        case "open": studyOpenSet(id); break;
        case "add-card": studyActiveSetId = id; studyCardForm(null); break;
        case "edit-card": studyCardForm(id); break;
        case "delete-card": deleteStudyCard(id); break;
        case "review": startReview(id, false); break;
        case "review-shuffle": startReview(id, true); break;
        case "flip": flipReview(); break;
        case "prev": moveReview(-1); break;
        case "next": moveReview(1); break;
        case "quiz": studyQuizSetup(id); break;
        case "sync": syncStudySets(true); break;
        case "clear-history":
            if (await askConfirm("Clear all quiz history on this device?")) {
                studyHistory = [];
                studyWriteList("history", studyHistory);
                studyHome("history");
            }
            break;
        default: return;
    }

    if (["home", "tab", "new-set", "edit-set", "open", "add-card", "edit-card", "review", "review-shuffle", "quiz"].includes(el.dataset.study)) {
        window.scrollTo(0, 0);
    }
});
