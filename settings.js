// settings.js: the Settings page (name, password, light/dark theme and accent colour).
// Also applies the saved accent colour as soon as the app loads.

// Accent colours: [value used in CSS, name shown to the user]. Gold is the default.
const ACCENTS = [
    ["gold", "Sunflower"],
    ["crimson", "Berry"],
    ["emerald", "Meadow"],
    ["royal", "Sky"]
];

// Applies an accent colour (data-accent on <html>) and remembers it. Gold removes the attribute.
function applyAccent(name) {
    if (name === "gold") {
        document.documentElement.removeAttribute("data-accent");
    } else {
        document.documentElement.setAttribute("data-accent", name);
    }

    try {
        localStorage.setItem("accent", name);
    } catch (error) {
        return;
    }
}

// Applies light or dark from the Settings page and remembers it.
function chooseTheme(theme) {
    applyTheme(theme);

    try {
        localStorage.setItem("theme", theme);
    } catch (error) {
        return;
    }
}

// Highlights the theme and accent buttons that are currently in use.
function markThemeChoices() {
    const theme = document.documentElement.getAttribute("data-theme");
    const accent = document.documentElement.getAttribute("data-accent") || "gold";

    document.querySelectorAll("[data-theme-set]").forEach(function (button) {
        button.classList.toggle("on", button.dataset.themeSet === theme);
    });

    document.querySelectorAll("[data-accent-set]").forEach(function (button) {
        button.classList.toggle("on", button.dataset.accentSet === accent);
    });
}

// Apply the saved accent on load. localStorage can be blocked, hence the try/catch.
let savedAccent = null;
try {
    savedAccent = localStorage.getItem("accent");
} catch (error) {
    savedAccent = null;
}
if (savedAccent) {
    applyAccent(savedAccent);
}

// Draws the Settings page: profile name, password and appearance.
async function renderSettings() {
    const content = document.getElementById("main-content");
    const { data } = await supabaseClient.auth.getUser();
    const email = data && data.user ? data.user.email : "";

    content.innerHTML = `
        <h2>Settings</h2>
        <p>Manage your account and how the portal looks.</p>

        <div class="settings-card">
            <h3>Account</h3>
            <form id="name-form">
                <label>Email <input type="text" value="${safe(email)}" disabled></label>
                <label>Full name <input type="text" id="set-name" value="${safe(currentProfile.full_name)}" required></label>
                <button type="submit">Save name</button>
            </form>
            <p id="name-status" class="status"></p>
        </div>

        ${currentRole === "student" ? `
        <div class="settings-card">
            <h3>ID picture</h3>
            <div class="id-photo">
                <div class="id-photo-frame" id="id-photo-preview">${ID_PHOTO_PLACEHOLDER}</div>
                <div class="id-photo-side">
                    <p class="hint">A clear photo of your school ID. JPG, PNG or WebP, up to 2 MB. Visible to everyone signed in.</p>
                    <div class="row">
                        <button type="button" id="id-photo-choose">Upload</button>
                        <button type="button" class="ghost" id="id-photo-remove" hidden>Remove</button>
                    </div>
                    <input type="file" id="id-photo-file" accept="image/jpeg,image/png,image/webp" hidden>
                    <p id="id-photo-status" class="status" role="status"></p>
                </div>
            </div>
        </div>` : ""}

        <div class="settings-card">
            <h3>Password</h3>
            <form id="password-form">
                <input type="password" id="set-pass" placeholder="New password" minlength="8" required>
                <input type="password" id="set-pass2" placeholder="Confirm new password" minlength="8" required>
                <button type="submit">Change password</button>
            </form>
            <p id="pass-status" class="status"></p>
        </div>

        <div class="settings-card">
            <h3>Theme</h3>
            <div class="row">
                <button type="button" class="choice" data-theme-set="light">Light mode</button>
                <button type="button" class="choice" data-theme-set="dark">Dark mode</button>
            </div>
            <h3 style="margin-top:18px">Accent color</h3>
            <div class="row">
                ${ACCENTS.map(function (a) {
                    return `<button type="button" class="choice" data-accent-set="${a[0]}"><span class="swatch ${a[0]}"></span>${a[1]}</button>`;
                }).join("")}
            </div>
        </div>

        <div class="settings-card">
            <h3>Session</h3>
            <button type="button" id="settings-logout">Log out</button>
        </div>
    `;

    document.getElementById("name-form").addEventListener("submit", saveName);

    if (currentRole === "student") {
        document.getElementById("id-photo-choose").addEventListener("click", function () {
            document.getElementById("id-photo-file").click();
        });
        document.getElementById("id-photo-file").addEventListener("change", uploadIdPhoto);
        document.getElementById("id-photo-remove").addEventListener("click", removeIdPhoto);
        drawIdPhoto();
    }
    document.getElementById("password-form").addEventListener("submit", savePassword);

    document.getElementById("settings-logout").addEventListener("click", function () {
        document.getElementById("logout-button").click();
    });

    document.querySelectorAll("[data-theme-set]").forEach(function (button) {
        button.addEventListener("click", function () {
            chooseTheme(button.dataset.themeSet);
            markThemeChoices();
        });
    });

    document.querySelectorAll("[data-accent-set]").forEach(function (button) {
        button.addEventListener("click", function () {
            applyAccent(button.dataset.accentSet);
            markThemeChoices();
        });
    });

    markThemeChoices();
}

const ID_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const ID_PHOTO_PLACEHOLDER = `<svg class="ico" aria-hidden="true"><use href="#i-student"/></svg><span>No picture yet</span>`;

// Shows the student's ID picture in Settings; the main button reads Upload or Replace.
async function drawIdPhoto() {
    const urls = await idPhotoUrls([currentUserId]);
    const box = document.getElementById("id-photo-preview");
    if (!box) {
        return;
    }
    const url = urls[currentUserId];
    box.innerHTML = url ? `<img src="${safe(url)}" alt="Your ID picture">` : ID_PHOTO_PLACEHOLDER;
    document.getElementById("id-photo-choose").textContent = url ? "Replace" : "Upload";
    document.getElementById("id-photo-remove").hidden = !url;
}

// Disables the ID picture buttons while a change is saving.
function busyIdPhoto(busy) {
    ["id-photo-choose", "id-photo-remove"].forEach(function (id) {
        const button = document.getElementById(id);
        if (button) {
            button.disabled = busy;
        }
    });
}

// Uploads (or replaces) the student's ID picture after checking its type and size.
async function uploadIdPhoto() {
    const input = this;
    const file = input.files[0];
    input.value = "";
    if (!file) {
        return;
    }
    if (!ID_PHOTO_TYPES.includes(file.type)) {
        showStatus("id-photo-status", "Please choose a JPG, PNG or WebP image.", true);
        return;
    }
    if (file.size > 2 * 1024 * 1024) {
        showStatus("id-photo-status", "That picture is over 2 MB. Please choose a smaller one.", true);
        return;
    }

    busyIdPhoto(true);
    showStatus("id-photo-status", "Uploading...", false);
    const { error } = await supabaseClient.storage.from(ID_PHOTO_BUCKET)
        .upload(idPhotoPath(currentUserId), file, { upsert: true, contentType: file.type, cacheControl: "60" });
    busyIdPhoto(false);
    if (error) {
        showStatus("id-photo-status", "Could not upload the picture. Please try again.", true);
        return;
    }
    showStatus("id-photo-status", "ID picture saved.", false);
    drawIdPhoto();
    showAvatarPhoto();
}

// Deletes the student's ID picture after confirming.
async function removeIdPhoto() {
    if (!await askConfirm("Remove your ID picture?")) {
        return;
    }
    busyIdPhoto(true);
    const { data, error } = await supabaseClient.storage.from(ID_PHOTO_BUCKET).remove([idPhotoPath(currentUserId)]);
    busyIdPhoto(false);
    if (error || !data || !data.length) {
        showStatus("id-photo-status", "Could not remove the picture. Please try again.", true);
        return;
    }
    showStatus("id-photo-status", "ID picture removed.", false);
    fillUserChip(currentProfile);
    drawIdPhoto();
}

// Saves a new display name to the user's profile.
async function saveName(event) {
    event.preventDefault();

    const name = field("set-name");

    const { error } = await supabaseClient
        .from("profiles")
        .update({ full_name: name })
        .eq("id", currentUserId);

    if (error) {
        showStatus("name-status", "Could not save your name. Please try again.", true);
        return;
    }

    currentProfile.full_name = name;
    fillUserChip(currentProfile);
    showStatus("name-status", "Name updated.", false);
}

// Changes the password after checking both boxes match.
async function savePassword(event) {
    event.preventDefault();

    const first = document.getElementById("set-pass").value;
    const second = document.getElementById("set-pass2").value;

    if (first !== second) {
        showStatus("pass-status", "The two passwords do not match.", true);
        return;
    }

    const { error } = await supabaseClient.auth.updateUser({ password: first });

    if (error) {
        showStatus("pass-status", error.message, true);
        return;
    }

    document.getElementById("password-form").reset();
    showStatus("pass-status", "Password changed.", false);
}