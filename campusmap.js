// campusmap.js: the interactive campus map. Shows each building area as free, occupied, suspended,
// closed to students, or not set up, for a chosen date and time. Has a 2D drawing (SVG) and a 3D view
// (campusmap3d.js), search and filters, and a details panel for the selected area.

// Every area on the map: its key, name, building, and where it is drawn on the 2D map (x, y, width, height).
const MAP_AREAS = [
    { key: "library", name: "Library", building: "Library", x: 38, y: 148, w: 116, h: 284, size: 30, vertical: true },
    { key: "bonifacio", name: "Bonifacio", building: "North Wing", x: 165, y: 60, w: 90, h: 126, size: 14, vertical: true },
    { key: "tle lab", name: "TLE Lab", building: "North Wing", x: 257, y: 60, w: 90, h: 126, size: 14, vertical: true },
    { key: "durian", name: "Durian", building: "North Wing", x: 349, y: 60, w: 90, h: 126, size: 14, vertical: true },
    { key: "sci lab", name: "Sci Lab", building: "North Wing", x: 441, y: 60, w: 90, h: 126, size: 14, vertical: true },
    { key: "industrial", name: "Industrial", building: "Industrial Building", x: 571, y: 62, w: 146, h: 84, size: 17, vertical: false },
    { key: "gym", name: "Gym", building: "Gym", x: 783, y: 74, w: 164, h: 230, size: 30, vertical: false },
    { key: "lawaan", name: "Lawaan", building: "Southwest Wing", x: 176, y: 388, w: 68, h: 116, size: 12, vertical: true },
    { key: "dao", name: "Dao", building: "Southwest Wing", x: 246, y: 388, w: 68, h: 116, size: 12, vertical: true },
    { key: "acacia", name: "Acacia", building: "Southwest Wing", x: 316, y: 388, w: 68, h: 116, size: 12, vertical: true },
    { key: "aguinaldo", name: "Aguinaldo", building: "Southwest Wing", x: 386, y: 388, w: 68, h: 116, size: 11, vertical: true },
    { key: "daisy", name: "Daisy", building: "Southeast Wing", x: 456, y: 388, w: 68, h: 116, size: 12, vertical: true },
    { key: "cattleya", name: "Cattleya", building: "Southeast Wing", x: 526, y: 388, w: 68, h: 116, size: 11, vertical: true },
    { key: "adelfa", name: "Adelfa", building: "Southeast Wing", x: 596, y: 388, w: 68, h: 116, size: 12, vertical: true },
    { key: "atis", name: "Atis", building: "Southeast Wing", x: 666, y: 388, w: 68, h: 116, size: 12, vertical: true }
];

// Text for each room status.
const MAP_STATUS_TEXT = {
    free: "Free",
    busy: "Occupied",
    suspended: "Suspended - unavailable",
    closed: "Not open to students",
    missing: "Not set up yet"
};

// Status and room details per area key, and the area currently selected.
let mapState = {};
let selectedArea = "";

// Finds the room record that belongs to a map area by comparing names.
function areaRoom(area, rooms) {
    const expected = area.key.replace(/[^a-z0-9]/g, "");

    return rooms.find(function (room) {
        const name = room.name.toLowerCase().replace(/[^a-z0-9]/g, "");
        return name === expected || name.indexOf(expected) === 0 || name.indexOf(expected) !== -1;
    });
}

// Returns the suspension affecting a room's classes at the chosen time, if any.
function roomSuspension(room, schedules, suspensions) {
    let found = null;

    schedules.some(function (schedule) {
        if (schedule.room_id !== room.id) {
            return false;
        }
        found = suspensions.find(function (change) {
            return change.schedule_id === schedule.id || (change.section && change.section === schedule.section);
        }) || null;
        return Boolean(found);
    });

    return found;
}

// Default time range: now until one hour from now.
function mapDefaultTimes() {
    const now = new Date();
    const later = new Date(now.getTime() + 60 * 60 * 1000);
    const start = pad(now.getHours()) + ":" + pad(now.getMinutes());
    let end = pad(later.getHours()) + ":" + pad(later.getMinutes());

    if (end <= start) {
        end = "23:59";
    }

    return { start: start, end: end };
}

// Draws the map page: date/time controls, filters, the 2D/3D map, area chips and the details panel.
async function renderMap() {
    const content = document.getElementById("main-content");
    const times = mapDefaultTimes();
    const today = new Date().toLocaleDateString("en-CA");

    map3dDispose();
    selectedArea = "";
    mapState = {};

    const buildings = MAP_AREAS
        .map(function (area) { return area.building; })
        .filter(function (name, i, all) { return all.indexOf(name) === i; });

    content.innerHTML = `
        <h2>Campus Map</h2>
        <p>Pick a date and time, then tap a building or room to see if it is free and what is scheduled there.</p>

        <form id="map-form" class="grid-form">
            <label>Date <input type="date" id="map-date" value="${today}" required></label>
            <label>From <input type="time" id="map-start" value="${times.start}" required></label>
            <label>Until <input type="time" id="map-end" value="${times.end}" required></label>
            <button type="submit">Check rooms</button>
        </form>
        <p id="map-status" class="status"></p>
        <div id="map-admin"></div>

        <div class="map-toolbar">
            <label>Find a room
                <input type="search" id="map-search" placeholder="Room or building name" autocomplete="off">
            </label>
            <label>Building
                <select id="map-cat">
                    <option value="">All buildings</option>
                    ${buildings.map(function (name) { return `<option value="${safe(name)}">${safe(name)}</option>`; }).join("")}
                </select>
            </label>
            <label>Status
                <select id="map-filter-status">
                    <option value="">Any status</option>
                    ${Object.keys(MAP_STATUS_TEXT).map(function (key) { return `<option value="${key}">${MAP_STATUS_TEXT[key]}</option>`; }).join("")}
                </select>
            </label>
            <div class="map-view" role="group" aria-label="Map view">
                <button type="button" class="ghost" data-map-view="3d" aria-pressed="true">3D</button>
                <button type="button" class="ghost" data-map-view="2d" aria-pressed="false">2D</button>
            </div>
        </div>

        <div class="map-layout">
        <div id="map-wrap" data-view="3d">
        <div id="map3d" class="map3d" tabindex="0" aria-label="3D campus map. Drag to rotate, right-drag or two fingers to pan, scroll or pinch to zoom. Arrow keys pan, plus and minus zoom, R resets. Use the room list to pick a building with the keyboard."></div>
        <div class="map-scroll"><div id="map-box"></div></div>

        <div class="map-legend">
            <strong>Legend</strong>
            <span><i class="sw free"></i>Free</span>
            <span><i class="sw busy"></i>Occupied</span>
            <span><i class="sw suspended"></i>Suspended / unavailable</span>
            <span><i class="sw closed"></i>Not open to students</span>
            <span><i class="sw missing"></i>Not set up yet</span>
            <span><i class="sw road"></i>Walkway</span>
            <span><i class="sw pin"></i>Landmark</span>
        </div>
        </div>

        <div class="map-side">
            <div id="map-panel"><div class="map-panel"><p class="empty">Select a building on the map or in the list to see its details.</p></div></div>

            <h3 class="sub">All rooms</h3>
            <div id="map-chips" class="map-chips"></div>
            <p id="map-none" class="empty" hidden>No rooms match these filters.</p>
        </div>
        </div>
    `;

    document.getElementById("map-form").addEventListener("submit", function (event) {
        event.preventDefault();
        refreshMap();
    });

    ["map-search", "map-cat", "map-filter-status"].forEach(function (id) {
        document.getElementById(id).addEventListener("input", mapApplyFilter);
    });
    document.getElementById("map-search").addEventListener("keydown", function (event) {
        if (event.key !== "Enter") {
            return;
        }
        event.preventDefault();
        const first = document.querySelector("#map-chips .map-chip:not([hidden])");
        if (first) {
            showMapPanel(first.dataset.area);
        }
    });
    document.querySelectorAll("[data-map-view]").forEach(function (button) {
        button.addEventListener("click", function () { mapSetView(button.dataset.mapView); });
    });

    if (map3dSupported()) {
        map3dInit(document.getElementById("map3d"));
    } else {
        mapFallback2d("This device cannot show the 3D map, so the flat map is shown instead.");
    }

    await refreshMap();
}

// Switches between the 2D and 3D views.
function mapSetView(view) {
    const wrap = document.getElementById("map-wrap");
    if (!wrap) {
        return;
    }
    wrap.dataset.view = view;
    document.querySelectorAll("[data-map-view]").forEach(function (button) {
        button.setAttribute("aria-pressed", String(button.dataset.mapView === view));
    });
}

// Stays on 2D and disables the 3D button with a reason (e.g. no WebGL).
function mapFallback2d(message) {
    mapSetView("2d");
    const button = document.querySelector('[data-map-view="3d"]');
    if (button) {
        button.disabled = true;
        button.title = message;
    }
    showStatus("map-status", message, false);
}

// Whether an area matches the search text, building filter and status filter.
function mapMatches(area) {
    const text = field("map-search").trim().toLowerCase();
    const category = field("map-cat");
    const status = field("map-filter-status");
    const state = mapState[area.key];
    const roomBuilding = state && state.room && state.room.building ? state.room.building.toLowerCase() : "";

    return (!text || area.name.toLowerCase().indexOf(text) !== -1 || area.building.toLowerCase().indexOf(text) !== -1 || roomBuilding.indexOf(text) !== -1)
        && (!category || area.building === category)
        && (!status || (state && state.status === status));
}

// Dims or hides areas that don't match the filters, in both the 2D and 3D views.
function mapApplyFilter() {
    if (!document.getElementById("map-search")) {
        return;
    }
    const hidden = [];

    MAP_AREAS.forEach(function (area) {
        const match = mapMatches(area);
        if (!match) {
            hidden.push(area.key);
        }
        document.querySelectorAll('[data-area="' + area.key + '"]').forEach(function (element) {
            if (element.classList.contains("map-chip")) {
                element.hidden = !match;
            } else {
                element.classList.toggle("dim", !match);
            }
        });
    });

    document.getElementById("map-none").hidden = hidden.length < MAP_AREAS.length;
    map3dFilter(hidden);
}

// "14:30" becomes "2:30 PM".
function to12h(time24) {
    const [h, m] = time24.split(":").map(Number);
    const period = h >= 12 ? "PM" : "AM";
    const hour = h % 12 || 12;
    return hour + ":" + String(m).padStart(2, "0") + " " + period;
}

// Works out each area's status for the chosen date and time from rooms, schedules, exams and changes, then redraws.
async function refreshMap() {
    const start = field("map-start");
    const end = field("map-end");

    if (end <= start) {
        showStatus("map-status", "The end time must be after the start time.", true);
        return;
    }

    showStatus("map-status", "Checking rooms...", false);

    const rooms = await getRooms();
    const date = field("map-date");
    const day = WEEKDAYS[new Date(date + "T00:00:00").getDay()];

    const [availability, changesResult, schedulesResult] = await Promise.all([
        supabaseClient.rpc("room_availability", {
            p_date: date,
            p_start: start,
            p_end: end
        }),
        supabaseClient
            .from("schedule_changes")
            .select("*")
            .eq("change_date", date)
            .eq("kind", "Suspension"),
        supabaseClient
            .from("schedules")
            .select("id, room_id, section")
            .eq("day", day)
    ]);

    const data = availability.data;
    const error = availability.error;
    const suspensions = changesResult.data || [];
    const schedules = schedulesResult.data || [];

    if (error) {
        showStatus("map-status", "Could not check the rooms. Please try again.", true);
        return;
    }

    const counts = { free: 0, busy: 0, suspended: 0, closed: 0, missing: 0 };
    mapState = {};

    const wholeSchool = suspensions.find(function (change) {
        return !change.schedule_id && !change.section;
    });

    MAP_AREAS.forEach(function (area) {
        const room = areaRoom(area, rooms);
        const suspension = wholeSchool || (room && roomSuspension(room, schedules, suspensions));
        let status;

        if (suspension) {
            status = "suspended";
        } else if (area.key === "atis") {
            const result = room && data.find(function (item) { return item.room_id === room.id; });
            status = result && !result.is_free ? "busy" : "free";
        } else if (!room) {
            status = "missing";
        } else if (room.student_visible === false) {
            status = "closed";
        } else {
            const result = data.find(function (item) { return item.room_id === room.id; });
            status = result ? (result.is_free ? "free" : "busy") : "closed";
        }

        counts[status] += 1;
        mapState[area.key] = { room: room, status: status, suspension: suspension || null };
    });

    const free = counts.free;
    const busy = counts.busy;
    const suspended = counts.suspended;

    const summary = wholeSchool
        ? "Classes are suspended school-wide" + (wholeSchool.reason ? " (" + wholeSchool.reason + ")" : "") + ". All rooms are unavailable"
        : free + " free, " + busy + " occupied" + (suspended ? ", " + suspended + " suspended" : "");
    showStatus("map-status", summary + " from " + to12h(start) + " to " + to12h(end) + ".", Boolean(wholeSchool));

    drawMap();
    drawChips();
    drawAdmin();

    if (selectedArea) {
        showMapPanel(selectedArea);
    }
}

// ======================================================================
// 2D map drawing
// ======================================================================
// Short status words drawn on the buildings.
const MAP_SHORT_STATUS = {
    free: "FREE",
    busy: "OCCUPIED",
    suspended: "SUSPENDED",
    closed: "CLOSED",
    missing: "NOT SET UP"
};

// Positions of landmark bubbles, wing signs, trees and bushes in the 2D drawing.
const MAP_LANDMARKS = {
    library: { x: 96, y: 98, r: 33, tip: 146 },
    industrial: { x: 644, y: 12, r: 40, tip: 60 },
    gym: { x: 865, y: 26, r: 33, tip: 72 }
};

const MAP_SIGNS = [
    { text: "NORTH WING", x: 345, y: 34, w: 128, up: false, tip: 58 },
    { text: "SOUTHWEST WING", x: 315, y: 524, w: 160, up: true, tip: 504 },
    { text: "SOUTHEAST WING", x: 595, y: 524, w: 160, up: true, tip: 504 }
];

const MAP_TREES = [
    [22, 62], [22, 140], [18, 360], [150, 30], [548, 92], [548, 150],
    [584, 172], [706, 168], [742, 176], [978, 120], [978, 232],
    [836, 336], [906, 326], [962, 362], [852, 418], [934, 440],
    [826, 470], [874, 500], [982, 500], [124, 470], [150, 448],
    [60, 230], [60, 310], [18, 240], [18, 460],
    [460, 30], [520, 30], [200, 30], [260, 30],
    [740, 30], [800, 30], [860, 30],
    [460, 550], [520, 550], [200, 550], [260, 550], [340, 550],
    [600, 550], [660, 550], [720, 550], [780, 550],
    [978, 340], [978, 440], [906, 500], [962, 500],
    [808, 200], [808, 280], [770, 230]
];

const MAP_BUSHES = [];

// A round label bubble with a pointer.
function mapBubble(text, x, y, r, tip) {
    return `
        <g class="fm-pin">
            <path class="fm-pin-tail" d="M ${x - 9} ${y + r - 6} L ${x} ${tip} L ${x + 9} ${y + r - 6} Z"></path>
            <circle class="fm-pin-body" cx="${x}" cy="${y}" r="${r}"></circle>
            <text class="fm-pin-text" x="${x}" y="${y}">${text}</text>
        </g>
    `;
}

// A wing sign.
function mapSign(sign) {
    const half = sign.w / 2;
    const edge = sign.up ? sign.y - 11 : sign.y + 11;

    return `
        <g class="fm-pin fm-sign">
            <path class="fm-pin-tail" d="M ${sign.x - 7} ${edge} L ${sign.x} ${sign.tip} L ${sign.x + 7} ${edge} Z"></path>
            <rect class="fm-pin-body" x="${sign.x - half}" y="${sign.y - 12}" width="${sign.w}" height="24" rx="12"></rect>
            <text class="fm-pin-text" x="${sign.x}" y="${sign.y}">${sign.text}</text>
        </g>
    `;
}

// A tree.
function mapTree(x, y) {
    return `
        <g class="fm-tree">
            <rect class="fm-trunk" x="${x - 1.5}" y="${y + 8}" width="3" height="6"></rect>
            <path class="fm-leaf" d="M ${x} ${y - 12} L ${x + 9} ${y + 9} L ${x - 9} ${y + 9} Z"></path>
        </g>
    `;
}

// A decorative balloon.
function mapBalloon(x, y, scale) {
    return `
        <g transform="translate(${x} ${y}) scale(${scale})">
            <g class="fm-balloon">
                <path class="fm-balloon-body" d="M 0 -26 C 18 -26 22 -10 18 0 C 14 10 6 16 4 20 L -4 20 C -6 16 -14 10 -18 0 C -22 -10 -18 -26 0 -26 Z"></path>
                <path class="fm-balloon-stripe" d="M 0 -26 C 8 -26 9 -8 7 2 C 6 10 3 16 2 20 L -2 20 C -3 16 -6 10 -7 2 C -9 -8 -8 -26 0 -26 Z"></path>
                <line class="fm-rope" x1="-4" y1="20" x2="-3" y2="26"></line>
                <line class="fm-rope" x1="4" y1="20" x2="3" y2="26"></line>
                <rect class="fm-basket" x="-4" y="26" width="8" height="6" rx="1"></rect>
            </g>
        </g>
    `;
}

// Background scenery: grass, sports field, roads, trees, bushes and wing banners.
function mapScenery() {
    const trees = MAP_TREES.map(function (spot) { return mapTree(spot[0], spot[1]); }).join("");
    const bushes = MAP_BUSHES.map(function (spot) {
        return `<circle class="fm-bush" cx="${spot[0]}" cy="${spot[1]}" r="6"></circle>`;
    }).join("");

    return `
        <rect class="fm-grass" x="0" y="-70" width="1000" height="640" rx="10"></rect>
        <ellipse class="fm-patch" cx="110" cy="40" rx="90" ry="38"></ellipse>
        <ellipse class="fm-patch" cx="900" cy="440" rx="110" ry="90"></ellipse>
        <ellipse class="fm-patch" cx="660" cy="170" rx="120" ry="26"></ellipse>
        <ellipse class="fm-patch" cx="60" cy="470" rx="70" ry="40"></ellipse>

        <rect class="fm-field" x="200" y="218" width="530" height="130" rx="40"></rect>
        <rect class="fm-field-line" x="222" y="232" width="486" height="102" rx="30"></rect>
        <text class="fm-field-text" x="465" y="283">FIELD</text>

        <g class="fm-roads">
            <rect class="fm-road" x="170" y="198" width="590" height="170" rx="62"></rect>
            <path class="fm-road" d="M 170 290 H 150"></path>
            <path class="fm-road" d="M 760 250 H 787"></path>
            <path class="fm-road" d="M 644 198 V 142"></path>
        </g>
        <g class="fm-road-lines">
            <rect class="fm-road-line" x="170" y="198" width="590" height="170" rx="62"></rect>
        </g>


        ${trees}
        ${bushes}
        ${mapBalloon(60, -32, 1)}
        ${mapBalloon(760, -44, 0.65)}
        ${mapBalloon(952, -40, 0.85)}

        <g class="fm-banner">
            <rect class="fm-banner-back" x="272" y="-50" width="268" height="44" rx="4"></rect>
            <rect class="fm-banner-back" x="266" y="-55" width="268" height="44" rx="4"></rect>
            <rect class="fm-banner-front" x="260" y="-60" width="268" height="44" rx="4"></rect>
            <text class="fm-banner-text" x="394" y="-38">CAMPUS MAP</text>
        </g>
    `;
}

// One area drawn as a building, coloured by its status, clickable and keyboard reachable.
function mapBuilding(area, state) {
    const cx = area.x + area.w / 2;
    const cy = area.y + area.h / 2;
    const label = MAP_STATUS_TEXT[state.status];
    const landmark = MAP_LANDMARKS[area.key];
    const roof = Math.min(14, area.h * 0.16);
    const turn = area.vertical && !landmark ? ` transform="rotate(-90 ${cx} ${cy})"` : "";
    const inside = landmark
        ? `<text class="map-label fm-status-text" x="${cx}" y="${cy}"${area.vertical ? ` transform="rotate(-90 ${cx} ${cy})"` : ""}>${MAP_SHORT_STATUS[state.status]}</text>`
        : `<text class="map-label" x="${cx}" y="${cy}" style="font-size:${area.size}px"${turn}>${area.name.toUpperCase()}</text>`;
    const pin = landmark ? mapBubble(area.name.toUpperCase(), landmark.x, landmark.y, landmark.r, landmark.tip) : "";

    return `
        <g class="map-area ${state.status}${area.key === selectedArea ? " selected" : ""}" data-area="${area.key}" tabindex="0" role="button" aria-label="${area.name}: ${label}">
            <title>${area.name}: ${label}</title>
            <rect class="fm-shadow" x="${area.x + 4}" y="${area.y + 5}" width="${area.w}" height="${area.h}" rx="6"></rect>
            <rect class="shape" x="${area.x}" y="${area.y}" width="${area.w}" height="${area.h}" rx="6"></rect>
            <rect class="fm-roof" x="${area.x + 3}" y="${area.y + 3}" width="${area.w - 6}" height="${roof}" rx="3"></rect>
            ${inside}
            ${pin}
        </g>
    `;
}

// Draws the whole 2D map.
function drawMap() {
    const buildings = MAP_AREAS.map(function (area) {
        return mapBuilding(area, mapState[area.key]);
    }).join("");

    document.getElementById("map-box").innerHTML = `
        <svg class="campus-map" viewBox="0 -70 1000 640" role="group" aria-label="Campus map">
            <defs>
                <pattern id="fm-hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <rect class="fm-hatch-base" width="10" height="10"></rect>
                    <rect class="fm-hatch-line" width="4" height="10"></rect>
                </pattern>
                <pattern id="fm-dots" width="9" height="9" patternUnits="userSpaceOnUse">
                    <rect class="fm-dots-base" width="9" height="9"></rect>
                    <circle class="fm-dots-dot" cx="4.5" cy="4.5" r="1.8"></circle>
                </pattern>
            </defs>
            ${mapScenery()}
            ${MAP_SIGNS.map(mapSign).join("")}
            ${buildings}
        </svg>
    `;
    map3dPaint();
}

// Draws the list of area chips under the map.
function drawChips() {
    document.getElementById("map-chips").innerHTML = MAP_AREAS.map(function (area) {
        const state = mapState[area.key];
        return `<div class="map-chip ${state.status}${area.key === selectedArea ? " selected" : ""}" data-area="${area.key}" tabindex="0" role="button">${area.name}</div>`;
    }).join("");
    mapApplyFilter();
}

// Teacher: lists areas that have no room record yet, with buttons to create them.
function drawAdmin() {
    const box = document.getElementById("map-admin");

    if (currentRole !== "teacher") {
        box.innerHTML = "";
        return;
    }

    const missing = MAP_AREAS.filter(function (area) {
        return mapState[area.key].status === "missing";
    });

    if (missing.length === 0) {
        box.innerHTML = "";
        return;
    }

    box.innerHTML = `
        <p class="hint">${missing.length} rooms on the map are not in the room list yet, so their status cannot be checked.</p>
        <button type="button" id="map-seed" style="margin-top:8px">Add ${missing.length} missing rooms</button>
    `;
}

// Teacher: creates room records for the given map areas.
async function addMapRooms(keys) {
    const rooms = await getRooms();

    const rows = MAP_AREAS
        .filter(function (area) {
            return keys.indexOf(area.key) !== -1 && !areaRoom(area, rooms);
        })
        .map(function (area) {
            return { name: area.name, building: area.building, student_visible: true };
        });

    if (rows.length === 0) {
        return;
    }

    const { error } = await supabaseClient.from("rooms").insert(rows);

    if (error) {
        showStatus("map-status", "Could not add the rooms. A room with the same name may already exist.", true);
        return;
    }

    await refreshMap();
}

// Selects an area and shows its details: status, room, and what is scheduled there.
async function showMapPanel(key) {
    selectedArea = key;

    document.querySelectorAll("[data-area]").forEach(function (element) {
        element.classList.toggle("selected", element.dataset.area === key);
    });
    map3dSelect(key);

    const area = MAP_AREAS.find(function (item) { return item.key === key; });
    const state = mapState[key];
    const panel = document.getElementById("map-panel");

    if (!area || !state) {
        return;
    }

    const badge = state.status === "free"
        ? "approved"
        : (state.status === "busy" || state.status === "suspended" ? "rejected" : "");
    let html = `
        <div class="map-panel">
            <h3>${safe(area.name)}</h3>
            <div class="report-top">
                <span class="badge ${badge}">${MAP_STATUS_TEXT[state.status]}</span>
                <span class="hint">${safe((state.room && state.room.building) || area.building)}</span>
                ${state.room && state.room.capacity ? `<span class="hint">${state.room.capacity} seats</span>` : ""}
            </div>
    `;

    const date = field("map-date");
    const selectedStart = field("map-start");
    const selectedEnd = field("map-end");
    const suspendedNote = state.suspension
        ? `<p class="notice-bar">Suspended - not available${state.suspension.reason ? ": " + safe(state.suspension.reason) : "."}</p>`
        : "";

    if (!state.room) {
        if (state.suspension) {
            html += suspendedNote;
        } else if (area.key === "atis") {
            html += `<p class="hint"><strong>Available:</strong> Open and free from ${to12h(selectedStart)} to ${to12h(selectedEnd)}.</p><p class="empty">Nothing is listed in this room on ${date}.</p>`;
        } else {
            html += `<p>This room has not been set up yet.</p>`;
        }
        if (currentRole === "teacher") {
            html += `<button type="button" data-map-add="${area.key}" style="margin-top:8px">Add this room</button>`;
        }
        panel.innerHTML = html + `</div>`;
        return;
    }

    if (state.status === "closed") {
        panel.innerHTML = html + `<p>This room is not open for student room checks.</p></div>`;
        return;
    }

    panel.innerHTML = html + `<p class="empty">Loading what is scheduled here...</p></div>`;

    const day = WEEKDAYS[new Date(date + "T00:00:00").getDay()];
    const roomId = state.room.id;

    const results = await Promise.all([
        supabaseClient.from("schedules").select("id, subject, section, start_time, end_time").eq("room_id", roomId).eq("day", day),
        supabaseClient.from("exam_assignments").select("subject, section, start_time, end_time").eq("room_id", roomId).eq("exam_date", date),
        supabaseClient.from("events").select("title, kind, start_time, end_time").eq("room_id", roomId).eq("event_date", date),
        supabaseClient.from("schedule_changes").select("kind, reason, schedule_id, section").eq("change_date", date).eq("kind", "Suspension")
    ]);

    if (selectedArea !== key) {
        return;
    }

    const items = [];
    const suspensions = results[3].data || [];

    (results[0].data || []).forEach(function (row) {
        const off = suspensions.some(function (change) {
            return (!change.schedule_id && !change.section)
                || change.schedule_id === row.id
                || (change.section && change.section === row.section);
        });
        items.push({ start: row.start_time, end: row.end_time, text: "Class: " + row.subject + " (" + row.section + ")", suspended: off });
    });
    (results[1].data || []).forEach(function (row) {
        items.push({ start: row.start_time, end: row.end_time, text: "Exam: " + row.subject + " (" + row.section + ")" });
    });
    (results[2].data || []).forEach(function (row) {
        items.push({ start: row.start_time, end: row.end_time, text: row.kind + ": " + row.title });
    });

    items.sort(function (a, b) {
        return a.start.localeCompare(b.start);
    });

    const rows = items.map(function (item) {
        const cls = item.suspended ? "strike" : "";
        const badge = item.suspended ? ` <span class="badge rejected">Suspended</span>` : "";
        return `<tr${item.suspended ? ` class="suspended"` : ""}><td><span class="${cls}">${shortTime(item.start)} to ${shortTime(item.end)}</span></td><td><span class="${cls}">${safe(item.text)}</span>${badge}</td></tr>`;
    });

    html += `<h3 class="sub" style="font-size:16px;margin-top:16px">On ${date}</h3>`;

    if (state.status === "suspended") {
        html += suspendedNote;
    } else if (state.status === "free") {
        html += `<p class="hint"><strong>Available:</strong> Free from ${to12h(selectedStart)} to ${to12h(selectedEnd)}.</p>`;
    } else if (state.status === "busy") {
        html += `<p class="hint"><strong>Unavailable:</strong> Occupied from ${to12h(selectedStart)} to ${to12h(selectedEnd)}.</p>`;
    }

    html += rows.length ? buildTable(["Time", "What"], rows) : `<p class="empty">Nothing is listed in this room on this day.</p>`;

    panel.innerHTML = html + `</div>`;
}

// Clicks: select an area, create all missing rooms (#map-seed), or create one (data-map-add).
document.addEventListener("click", async function (event) {
    const area = event.target.closest("[data-area]");

    if (area) {
        showMapPanel(area.dataset.area);
        return;
    }

    if (event.target.closest("#map-seed")) {
        const missing = MAP_AREAS.filter(function (item) {
            return mapState[item.key] && mapState[item.key].status === "missing";
        }).map(function (item) { return item.key; });

        if (await askConfirm("Add " + missing.length + " rooms named after the map? Building names can be changed later.")) {
            addMapRooms(missing);
        }
        return;
    }

    const add = event.target.closest("[data-map-add]");

    if (add) {
        addMapRooms([add.dataset.mapAdd]);
    }
});

// Enter or Space on a focused area selects it (keyboard access).
document.addEventListener("keydown", function (event) {
    if (event.key !== "Enter" && event.key !== " ") {
        return;
    }

    const area = event.target.closest && event.target.closest("[data-area]");

    if (area) {
        event.preventDefault();
        showMapPanel(area.dataset.area);
    }
}); 