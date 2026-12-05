// lostfound.js: Lost and Found. Students report items (with an optional photo) for teachers to review;
// teachers can post items directly and mark them as returned.

// Signed photo links for the items on screen, by storage path.
let lfUrls = {};

// Draws the page: the report form and the item list.
async function renderLostFound() {
    const content = document.getElementById("main-content");
    const teacher = currentRole === "teacher";

    content.innerHTML = `
        <h2>Lost and Found</h2>
        <p>${teacher
            ? "Review submissions, post items directly, and mark items as returned."
            : "Browse items found or lost on campus. Submitted items appear after a teacher approves them."}</p>

        <h3 class="sub">${teacher ? "Post an item" : "Submit an item"}</h3>
        <form id="lf-form" class="grid-form">
            <select id="lf-kind"><option>Lost</option><option>Found</option></select>
            <input type="text" id="lf-item" placeholder="Item" required>
            <input type="text" id="lf-location" placeholder="Where">
            <label>Date <input type="date" id="lf-date"></label>
            <label>Photo (optional) <input type="file" id="lf-photo" accept="image/jpeg,image/png,image/webp"></label>
            <textarea id="lf-details" placeholder="Describe the item. Do not include phone numbers."></textarea>
            <button type="submit">${teacher ? "Post item" : "Submit for approval"}</button>
        </form>
        <p id="lf-status" class="status"></p>

        ${teacher ? `<h3 class="sub">Pending approval</h3><div id="lf-pending"></div>` : ""}

        <h3 class="sub">Posted items</h3>
        <div id="lf-posts"></div>

        ${teacher ? "" : `<h3 class="sub">My submissions</h3><div id="lf-mine"></div>`}
    `;

    document.getElementById("lf-form").addEventListener("submit", submitLostFound);
    loadLostFound();
}

// Sends the form, uploading the photo first when there is one.
async function submitLostFound(event) {
    event.preventDefault();

    const teacher = currentRole === "teacher";
    let photoPath = null;
    const photo = document.getElementById("lf-photo").files[0];

    if (photo) {
        try {
            photoPath = await uploadPhoto("lost-found-photos", photo);
        } catch (uploadError) {
            showStatus("lf-status", uploadError.message, true);
            return;
        }
    }

    const { error } = await supabaseClient.from("lost_found").insert({
        kind: field("lf-kind"),
        item: field("lf-item"),
        location: field("lf-location"),
        event_date: field("lf-date") || null,
        description: field("lf-details"),
        status: teacher ? "approved" : "pending",
        submitted_by: currentUserId,
        submitter_name: currentProfile.full_name,
        photo_path: photoPath
    });

    if (error) {
        showStatus("lf-status", "Could not submit the item. Please try again.", true);
        return;
    }

    document.getElementById("lf-form").reset();
    showStatus(
        "lf-status",
        teacher ? "Item posted." : "Submitted. A teacher will review it before it appears.",
        false
    );
    loadLostFound();
}

// Table cells for one item: kind, item, details, place, date and photo.
function lostFoundCells(row) {
    return `
        <td><span class="badge">${row.kind}</span></td>
        <td>${safe(row.item)}</td>
        <td>${safe(row.description)}</td>
        <td>${safe(row.location)}</td>
        <td>${row.event_date || ""}</td>
        <td>${photoThumb(lfUrls[row.photo_path])}</td>
    `;
}

// Loads items and draws them; teachers also see pending submissions with status buttons.
async function loadLostFound() {
    const teacher = currentRole === "teacher";

    const { data, error } = await supabaseClient
        .from("lost_found")
        .select("*")
        .order("created_at", { ascending: false });

    const posts = document.getElementById("lf-posts");

    if (error) {
        posts.innerHTML = `<p class="empty">Could not load items.</p>`;
        return;
    }

    lfUrls = await signedPhotoUrls("lost-found-photos", data.map(function (row) { return row.photo_path; }));

    const visible = data.filter(function (row) {
        return row.status === "approved" || row.status === "returned";
    });

    const postRows = visible.map(function (row) {
        return `
            <tr>
                ${lostFoundCells(row)}
                <td>${row.status === "returned" ? `<span class="badge approved">Returned</span>` : "Open"}</td>
                <td>${safe(row.submitter_name)}</td>
                ${teacher ? `<td>
                    ${row.status === "approved" ? `<button class="ghost" data-lf-status="returned" data-id="${row.id}">Mark returned</button>` : ""}
                    <button class="danger" data-lf-del="${row.id}" data-photo="${row.photo_path || ""}">Remove</button>
                </td>` : ""}
            </tr>
        `;
    });

    const postHeaders = ["Type", "Item", "Details", "Where", "Date", "Photo", "Status", "Posted by"];
    posts.innerHTML = buildTable(teacher ? postHeaders.concat([""]) : postHeaders, postRows);

    if (teacher) {
        const pending = data.filter(function (row) { return row.status === "pending"; });

        const pendingRows = pending.map(function (row) {
            return `
                <tr>
                    ${lostFoundCells(row)}
                    <td>${safe(row.submitter_name)}</td>
                    <td>
                        <button class="ghost" data-lf-status="approved" data-id="${row.id}">Approve</button>
                        <button class="danger" data-lf-status="rejected" data-id="${row.id}">Reject</button>
                    </td>
                </tr>
            `;
        });

        document.getElementById("lf-pending").innerHTML =
            buildTable(["Type", "Item", "Details", "Where", "Date", "Photo", "Submitted by", ""], pendingRows);
        return;
    }

    const mine = data.filter(function (row) { return row.submitted_by === currentUserId; });

    const mineRows = mine.map(function (row) {
        return `
            <tr>
                ${lostFoundCells(row)}
                <td><span class="badge ${row.status}">${row.status}</span></td>
                <td>${row.status === "pending" ? `<button class="danger" data-lf-del="${row.id}" data-photo="${row.photo_path || ""}">Cancel</button>` : ""}</td>
            </tr>
        `;
    });

    document.getElementById("lf-mine").innerHTML =
        buildTable(["Type", "Item", "Details", "Where", "Date", "Photo", "Status", ""], mineRows);
}

// Change an item's status (data-lf-status) or remove it (data-lf-del).
document.addEventListener("click", async function (event) {
    const change = event.target.closest("[data-lf-status]");

    if (change) {
        const { error } = await supabaseClient
            .from("lost_found")
            .update({ status: change.dataset.lfStatus })
            .eq("id", change.dataset.id);

        if (error) {
            toast("Could not update the item. Please try again.");
            return;
        }

        loadLostFound();
        return;
    }

    const remove = event.target.closest("[data-lf-del]");

    if (remove) {
        if (!await askConfirm("Remove this item?")) {
            return;
        }

        const { error } = await supabaseClient.from("lost_found").delete().eq("id", remove.dataset.lfDel);

        if (error) {
            toast("Could not remove the item. Please try again.");
            return;
        }

        if (remove.dataset.photo) {
            supabaseClient.storage.from("lost-found-photos").remove([remove.dataset.photo]);
        }

        loadLostFound();
    }
});