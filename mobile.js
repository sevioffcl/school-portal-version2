// mobile.js: the slide-out menu on small screens (opened from the menu button or the More tab).

// Elements the menu uses.
const portalBox = document.getElementById("portal");
const menuButton = document.getElementById("menu-toggle");
const menuOverlay = document.getElementById("menu-overlay");
const moreButton = document.getElementById("tab-more");

// Opens or closes the menu and keeps the buttons' accessibility state in step.
function setMenu(open) {
    portalBox.classList.toggle("menu-open", open);
    menuButton.setAttribute("aria-expanded", String(open));
    menuButton.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    moreButton.classList.toggle("active", open);
    moreButton.setAttribute("aria-expanded", String(open));
}

// Menu button and More tab both toggle the menu.
menuButton.addEventListener("click", function () {
    setMenu(!portalBox.classList.contains("menu-open"));
});

moreButton.addEventListener("click", function () {
    setMenu(!portalBox.classList.contains("menu-open"));
});

// Close the menu by clicking the dimmed background, choosing a page, or pressing Escape.
menuOverlay.addEventListener("click", function () {
    setMenu(false);
});

document.querySelector("aside").addEventListener("click", function (event) {
    if (event.target.closest("button")) {
        setMenu(false);
    }
});

document.querySelector(".tabbar").addEventListener("click", function (event) {
    if (event.target.closest("[data-page]")) {
        setMenu(false);
    }
});

document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
        setMenu(false);
    }
});

// On wide screens the menu is always shown, so drop the open state.
window.addEventListener("resize", function () {
    if (window.innerWidth > 760) {
        setMenu(false);
    }
});
