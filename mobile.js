// mobile.js: the side menu. One menu button (top bar) works on every screen size:
// - desktop: slides the sidebar away and back; it hides itself shortly after sign-in to give pages more room;
// - phones (760px and narrower): opens the menu as a slide-out drawer (the More tab does the same).

// Elements the menu uses.
const portalBox = document.getElementById("portal");
const sideMenu = document.getElementById("side-menu");
const menuButton = document.getElementById("menu-toggle");
const menuOverlay = document.getElementById("menu-overlay");
const moreButton = document.getElementById("tab-more");
const phoneScreen = window.matchMedia("(max-width: 760px)");

// How long the sidebar stays visible after sign-in before sliding away (ms).
const SIDEBAR_AUTO_HIDE_MS = 700;
let sidebarAutoHide = 0;

// True when the menu is currently showing (drawer open on phones, sidebar shown on desktop).
function menuShown() {
    return phoneScreen.matches
        ? portalBox.classList.contains("menu-open")
        : !portalBox.classList.contains("side-collapsed");
}

// Keeps the menu button's label and state in step with what is on screen.
function syncMenuButton() {
    const shown = menuShown();
    menuButton.setAttribute("aria-expanded", String(shown));
    menuButton.setAttribute("aria-label", shown ? "Hide menu" : "Show menu");
}

// Phones: opens or closes the drawer. Opening moves focus into it; closing returns focus to the button used.
function setMenu(open) {
    const wasOpen = portalBox.classList.contains("menu-open");
    portalBox.classList.toggle("menu-open", open);
    moreButton.classList.toggle("active", open);
    moreButton.setAttribute("aria-expanded", String(open));
    syncMenuButton();

    if (open && !wasOpen) {
        const current = sideMenu.querySelector("button.active") || sideMenu.querySelector("button");
        if (current) {
            current.focus({ preventScroll: true });
        }
    } else if (!open && wasOpen && sideMenu.contains(document.activeElement)) {
        (moreButton.offsetParent ? moreButton : menuButton).focus({ preventScroll: true });
    }
}

// Desktop: shows or hides the sidebar (the page content widens to fill the space).
function setSidebar(shown) {
    clearTimeout(sidebarAutoHide);
    portalBox.classList.toggle("side-collapsed", !shown);
    syncMenuButton();
}

// Menu button: drawer on phones, sidebar on desktop. The More tab only exists on phones.
menuButton.addEventListener("click", function () {
    if (phoneScreen.matches) {
        setMenu(!portalBox.classList.contains("menu-open"));
    } else {
        setSidebar(portalBox.classList.contains("side-collapsed"));
    }
});

moreButton.addEventListener("click", function () {
    setMenu(!portalBox.classList.contains("menu-open"));
});

// Close the drawer by tapping the dimmed background, choosing a page, or pressing Escape.
menuOverlay.addEventListener("click", function () {
    setMenu(false);
});

sideMenu.addEventListener("click", function (event) {
    if (phoneScreen.matches && event.target.closest("button")) {
        setMenu(false);
    }
});

document.querySelector(".tabbar").addEventListener("click", function (event) {
    if (event.target.closest("[data-page]")) {
        setMenu(false);
    }
});

document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && portalBox.classList.contains("menu-open")) {
        setMenu(false);
    }
});

// Moving between phone and desktop widths: the drawer only exists on phones, so drop its open state.
phoneScreen.addEventListener("change", function () {
    if (!phoneScreen.matches) {
        setMenu(false);
    }
    syncMenuButton();
});

// After sign-in (or a restored session) the desktop sidebar shows briefly, then slides away.
// On sign-out everything resets so the next sign-in animates again.
function onPortalVisibility() {
    clearTimeout(sidebarAutoHide);
    portalBox.classList.remove("side-collapsed");
    if (portalBox.hidden) {
        setMenu(false);
        return;
    }
    syncMenuButton();
    if (!phoneScreen.matches) {
        sidebarAutoHide = setTimeout(function () { setSidebar(false); }, SIDEBAR_AUTO_HIDE_MS);
    }
}

new MutationObserver(onPortalVisibility).observe(portalBox, { attributes: true, attributeFilter: ["hidden"] });
onPortalVisibility();
