// announcements.js: the Announcements page. Teachers post to the whole school or a class and can pin posts;
// students with the "Posts announcements" permission can post to their own class.

// Classes this user may post to: every class for teachers, only permitted classes for students.
// Teachers get only the sections they teach (teaching_classes database function), not every class in the school.
async function getPostableClasses() {
    if (currentRole === "teacher") {
        const { data: taught } = await supabaseClient.rpc("teaching_classes");
        return taught || [];
    }

    const { data: classes } = await supabaseClient.from("classes").select("id, name").order("name");
    const all = classes || [];

    const { data: mine } = await supabaseClient
        .from("class_members")
        .select("class_id, can_announcements")
        .eq("student_id", currentUserId);

    const allowed = (mine || [])
        .filter(function (row) { return row.can_announcements; })
        .map(function (row) { return row.class_id; });

    return all.filter(function (item) {
        return allowed.indexOf(item.id) !== -1;
    });
}

// Draws the page: the post form (when the user may post) and the announcement list.
async function renderAnnouncements() {
    const content = document.getElementById("main-content");
    const teacher = currentRole === "teacher";
    const targets = await getPostableClasses();
    const canPost = teacher || targets.length > 0;

    // Teachers tick "Whole school" or any of their sections; a student poster has only their own class.
    const picks =
        (teacher ? `<label class="check"><input type="checkbox" id="ann-school"> Whole school</label>` : "") +
        targets.map(function (item) {
            return `<label class="check"><input type="checkbox" name="ann-section" value="${safeAttr(item.id)}"${teacher ? "" : " checked"}> ${safe(item.name)}</label>`;
        }).join("");

    content.innerHTML = `
        <h2>Announcements</h2>
        <p>${canPost
            ? "Post updates for the whole school or for a class. Students see school-wide posts and posts from their own classes."
            : "School-wide announcements and updates from your classes."}</p>

        ${canPost ? `
        <form id="ann-form" class="grid-form">
            <input type="text" id="ann-title" placeholder="Title" required>
            <fieldset class="check-list">
                <legend>Post to</legend>
                ${picks}
            </fieldset>
            ${teacher ? `<label class="check"><input type="checkbox" id="ann-pin"> Pin to top</label>` : ""}
            <textarea id="ann-body" placeholder="Write your announcement" required></textarea>
            <button type="submit">Post announcement</button>
        </form>
        <p id="ann-status" class="status"></p>
        ` : ""}

        <div id="ann-list"></div>
    `;

    if (canPost) {
        document.getElementById("ann-form").addEventListener("submit", postAnnouncement);
    }

    loadAnnouncements("ann-list", 0, true);
}

// Posts the form as a new announcement.
async function postAnnouncement(event) {
    event.preventDefault();

    const pin = document.getElementById("ann-pin");
    const school = document.getElementById("ann-school");
    const sections = Array.from(document.querySelectorAll('input[name="ann-section"]:checked')).map(function (input) {
        return input.value;
    });

    if (school && school.checked && sections.length) {
        showStatus("ann-status", "Choose either the whole school or sections, not both.", true);
        return;
    }
    if (!(school && school.checked) && !sections.length) {
        showStatus("ann-status", "Choose who should see this: the whole school or at least one section.", true);
        return;
    }

    // One row per section, linked by post_group; a school-wide post is a single row with no class.
    const group = crypto.randomUUID();
    const rows = (sections.length ? sections : [null]).map(function (classId) {
        return {
            title: field("ann-title"),
            body: field("ann-body"),
            class_id: classId,
            post_group: group,
            pinned: pin ? pin.checked : false,
            created_by: currentUserId,
            author_name: currentProfile.full_name
        };
    });

    const button = event.target.querySelector('button[type="submit"]');
    setBusy(button, true, "Posting...");
    const { error } = await supabaseClient.from("announcements").insert(rows);
    setBusy(button, false);

    if (error) {
        showStatus("ann-status", "Could not post the announcement. Please try again.", true);
        return;
    }

    document.getElementById("ann-form").reset();
    showStatus("ann-status", "Announcement posted.", false);
    loadAnnouncements("ann-list", 0, true);
}

// Loads announcements into an element. limit caps how many; withActions adds pin and remove buttons. Also used by the dashboard.
async function loadAnnouncements(targetId, limit, withActions) {
    const box = document.getElementById(targetId);

    if (!box) {
        return;
    }

    let query = supabaseClient
        .from("announcements")
        .select("*, classes(name)")
        .order("pinned", { ascending: false })
        .order("created_at", { ascending: false });

    if (limit) {
        query = query.limit(limit);
    }

    const { data, error } = await query;

    if (error) {
        box.innerHTML = `<p class="empty">Could not load announcements.</p>`;
        return;
    }

    if (data.length === 0) {
        box.innerHTML = `<p class="empty">No announcements yet.</p>`;
        return;
    }

    // Copies of one post sent to several sections share post_group: show them as one card.
    const groups = {};
    const posts = [];
    data.forEach(function (row) {
        if (!groups[row.post_group]) {
            groups[row.post_group] = Object.assign({}, row, { sectionNames: [] });
            posts.push(groups[row.post_group]);
        }
        if (row.class_id) {
            groups[row.post_group].sectionNames.push(row.classes ? row.classes.name : "Class");
        }
    });

    box.innerHTML = posts.map(function (row) {
        const mine = row.created_by === currentUserId;
        const canRemove = withActions && (mine || currentRole === "teacher");
        const canPin = withActions && currentRole === "teacher";

        return `
            <div class="report-card">
                <div class="report-top">
                    ${row.class_id
                        ? row.sectionNames.map(function (name) { return `<span class="badge">${safe(name)}</span>`; }).join("")
                        : `<span class="badge approved">School-wide</span>`}
                    ${row.pinned ? `<span class="badge new">Pinned</span>` : ""}
                    <span class="hint">${row.created_at.slice(0, 10)} by ${safe(row.author_name)}</span>
                </div>
                <h4>${safe(row.title)}</h4>
                <p>${safe(row.body)}</p>
                ${canPin || canRemove ? `
                <div class="report-top" style="margin:8px 0 0">
                    ${canPin ? `<button class="ghost" data-ann-pin="${safeAttr(row.post_group)}" data-pinned="${row.pinned}">${row.pinned ? "Unpin" : "Pin"}</button>` : ""}
                    ${canRemove ? `<button class="danger" data-ann-del="${safeAttr(row.post_group)}">Remove</button>` : ""}
                </div>` : ""}
            </div>
        `;
    }).join("");
}

// Pin/unpin (data-ann-pin) and remove (data-ann-del) buttons.
document.addEventListener("click", async function (event) {
    const pin = event.target.closest("[data-ann-pin]");

    if (pin) {
        const { error } = await supabaseClient
            .from("announcements")
            .update({ pinned: pin.dataset.pinned !== "true" })
            .eq("post_group", pin.dataset.annPin);

        if (error) {
            toast("Could not update the announcement. Please try again.");
            return;
        }

        loadAnnouncements("ann-list", 0, true);
        return;
    }

    const remove = event.target.closest("[data-ann-del]");

    if (remove) {
        if (!await askConfirm("Remove this announcement?")) {
            return;
        }

        // Every copy of the post; RLS limits it to copies this user may remove.
        const { error } = await supabaseClient.from("announcements").delete().eq("post_group", remove.dataset.annDel);

        if (error) {
            toast("Could not remove it. You can only remove announcements you are allowed to manage.");
            return;
        }

        loadAnnouncements("ann-list", 0, true);
    }
});