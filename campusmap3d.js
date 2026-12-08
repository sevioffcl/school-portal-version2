// campusmap3d.js: the 3D view of the campus map, built with three.js (loaded on demand from the import map
// in index.html). Buildings are coloured by the same statuses as the 2D map; click one to select it.

// Building heights (others use the default), which side each entrance faces, and the two camera positions
// (angled view and top-down view).
const MAP3D_HEIGHT = { "Library": 46, "Gym": 50, "Industrial Building": 34 };
const MAP3D_DEFAULT_HEIGHT = 26;
const MAP3D_ENTRANCE = { "North Wing": "s", "Southwest Wing": "n", "Southeast Wing": "n", "Library": "e", "Industrial Building": "s", "Gym": "w" };
const MAP3D_ISO = [500, 650, 740];
const MAP3D_TOP = [0, 1150, 1];

// The live 3D scene, or null when it is not open. map3dToken cancels a load that finishes after the user left.
let map3d = null;
let map3dToken = 0;

// True when this browser can draw WebGL.
function map3dSupported() {
    try {
        const canvas = document.createElement("canvas");
        return Boolean(window.WebGLRenderingContext && (canvas.getContext("webgl2") || canvas.getContext("webgl")));
    } catch (error) {
        return false;
    }
}

// Reads a CSS colour variable so the 3D scene follows the light/dark theme.
function map3dVar(name, fallback) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

// True while EduCentral is in dark mode (data-theme on <html>, set by applyTheme in script.js).
function map3dDark() {
    return document.documentElement.getAttribute("data-theme") === "dark";
}

// Colours a material or light from a CSS variable and remembers it, so map3dTheme can recolour it later.
// prop is "color" (default), "emissive" or "groundColor".
function map3dTint(target, name, fallback, prop) {
    const key = prop || "color";
    target.userData.tint = Object.assign(target.userData.tint || {}, { [key]: [name, fallback] });
    target[key].set(map3dVar(name, fallback));
    return target;
}

// Gives a number (light intensity, window glow, line opacity) one value in light mode and one in dark mode.
function map3dLevel(target, prop, light, dark) {
    target.userData.level = Object.assign(target.userData.level || {}, { [prop]: [light, dark] });
    target[prop] = map3dDark() ? dark : light;
    return target;
}

// Adds a rounded rectangle to a three.js shape path.
function map3dRoundRect(THREE, x, y, w, h, r, path) {
    const p = path || new THREE.Shape();
    const X = function (v) { return v - 500; };
    const Y = function (v) { return 250 - v; };
    p.moveTo(X(x + r), Y(y));
    p.lineTo(X(x + w - r), Y(y));
    p.quadraticCurveTo(X(x + w), Y(y), X(x + w), Y(y + r));
    p.lineTo(X(x + w), Y(y + h - r));
    p.quadraticCurveTo(X(x + w), Y(y + h), X(x + w - r), Y(y + h));
    p.lineTo(X(x + r), Y(y + h));
    p.quadraticCurveTo(X(x), Y(y + h), X(x), Y(y + h - r));
    p.lineTo(X(x), Y(y + r));
    p.quadraticCurveTo(X(x), Y(y), X(x + r), Y(y));
    return p;
}

// A flat ground piece (lawn, path) lying at height y, coloured from a CSS variable.
function map3dFlat(THREE, geometry, name, fallback, y) {
    geometry.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, map3dTint(new THREE.MeshStandardMaterial({ roughness: 1 }), name, fallback));
    mesh.position.y = y;
    mesh.receiveShadow = true;
    return mesh;
}

const MAP3D_LABEL_FONT = "600 30px 'Source Sans 3', system-ui, sans-serif";

// A text label drawn on a canvas and used as a sprite above a building.
function map3dLabel(THREE, text) {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    ctx.font = MAP3D_LABEL_FONT;
    canvas.width = Math.ceil(ctx.measureText(text).width) + 36;
    canvas.height = 52;

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true }));
    sprite.scale.set(canvas.width / 2.6, 52 / 2.6, 1);
    sprite.userData.label = text;
    map3dDrawLabel(sprite);
    return sprite;
}

// Paints a label's pill and text in the current theme's colours.
function map3dDrawLabel(sprite) {
    const canvas = sprite.material.map.image;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = map3dVar("--m3d-label-bg", "rgba(255, 255, 255, .92)");
    ctx.beginPath();
    ctx.roundRect(0, 0, canvas.width, 52, 26);
    ctx.fill();
    ctx.font = MAP3D_LABEL_FONT;
    ctx.fillStyle = map3dVar("--m3d-label-ink", "#2b1a1d");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(sprite.userData.label, canvas.width / 2, 27);
    sprite.material.map.needsUpdate = true;
}

// Creates the sky, lights, ground, field, roads and paths.
function map3dScene(THREE) {
    const scene = new THREE.Scene();
    const sky = new THREE.Color(map3dVar("--wa-sky-2", "#e8f6fb"));
    scene.background = sky;
    scene.fog = new THREE.Fog(sky, 1500, 2800);

    const ambient = new THREE.HemisphereLight();
    map3dTint(ambient, "--m3d-sky-light", "#ffffff");
    map3dTint(ambient, "--fm-grass", "#86c86a", "groundColor");
    map3dLevel(ambient, "intensity", 1.5, 1.05);
    scene.add(ambient);
    // Daylight sun in light mode, a cool dimmer moon in dark mode.
    const sun = new THREE.DirectionalLight();
    map3dTint(sun, "--m3d-sun", "#ffffff");
    map3dLevel(sun, "intensity", 2.4, 1.35);
    sun.position.set(-360, 620, 300);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -580, right: 580, top: 420, bottom: -420, near: 100, far: 1500 });
    sun.shadow.bias = -0.0005;
    scene.add(sun);

    const base = new THREE.Mesh(new THREE.BoxGeometry(1000, 14, 640), map3dTint(new THREE.MeshStandardMaterial({ roughness: 1 }), "--fm-grass", "#86c86a"));
    base.position.y = -7;
    base.receiveShadow = true;
    scene.add(base);

    [[110, 40, 90, 38], [900, 440, 110, 90], [660, 170, 120, 26], [60, 470, 70, 40]].forEach(function (p) {
        const patch = map3dFlat(THREE, new THREE.CircleGeometry(1, 40), "--fm-patch", "#9ad57c", 0.15);
        patch.scale.set(p[2], 1, p[3]);
        patch.position.set(p[0] - 500, 0.15, p[1] - 250);
        scene.add(patch);
    });

    const ring = map3dRoundRect(THREE, 162.5, 190.5, 605, 185, 69.5);
    ring.holes.push(map3dRoundRect(THREE, 177.5, 205.5, 575, 155, 54.5, new THREE.Path()));
    scene.add(map3dFlat(THREE, new THREE.ShapeGeometry(ring, 16), "--fm-road", "#2f8a57", 0.5));
    scene.add(map3dFlat(THREE, new THREE.ShapeGeometry(map3dRoundRect(THREE, 200, 218, 530, 130, 40), 16), "--fm-field", "#a8dd8a", 0.35));

    [[142, 282.5, 28, 15], [760, 242.5, 30, 15], [636.5, 140, 15, 60]].forEach(function (c) {
        const path = map3dFlat(THREE, new THREE.PlaneGeometry(c[2], c[3]), "--fm-road", "#2f8a57", 0.5);
        path.position.set(c[0] + c[2] / 2 - 500, 0.5, c[1] + c[3] / 2 - 250);
        scene.add(path);
    });

    const toLine = function (shape, y) {
        return shape.getPoints(24).map(function (p) { return new THREE.Vector3(p.x, y, -p.y); });
    };
    const dash = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(toLine(map3dRoundRect(THREE, 170, 198, 590, 170, 62), 0.7)),
        map3dTint(new THREE.LineDashedMaterial({ dashSize: 10, gapSize: 9 }), "--fm-road-line", "#bfe8a6")
    );
    dash.computeLineDistances();
    scene.add(dash);
    scene.add(new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(toLine(map3dRoundRect(THREE, 222, 232, 486, 102, 30), 0.55)),
        map3dLevel(new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true }), "opacity", 0.85, 0.45)
    ));

    const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(1.6, 2, 8, 6), map3dTint(new THREE.MeshStandardMaterial(), "--fm-trunk", "#6b4a2b"), MAP_TREES.length);
    const leaves = new THREE.InstancedMesh(new THREE.ConeGeometry(9, 24, 7), map3dTint(new THREE.MeshStandardMaterial({ roughness: 0.9 }), "--fm-leaf", "#2c7a47"), MAP_TREES.length);
    const matrix = new THREE.Matrix4();
    MAP_TREES.forEach(function (spot, i) {
        const s = 0.85 + ((i * 37) % 10) / 30;
        matrix.makeScale(s, s, s).setPosition(spot[0] - 500, 4 * s, spot[1] - 250);
        trunks.setMatrixAt(i, matrix);
        matrix.makeScale(s, s, s).setPosition(spot[0] - 500, 18 * s, spot[1] - 250);
        leaves.setMatrixAt(i, matrix);
    });
    trunks.castShadow = leaves.castShadow = true;
    scene.add(trunks, leaves);

    return scene;
}

// Creates one block per map area, with windows, a door on its entrance side and a name label.
function map3dBuildings(THREE, scene) {
    const rooms = {};
    const windowGeo = new THREE.BoxGeometry(1, 1, 1);
    // Windows are dark glass by day and lit from inside at night.
    const windowMat = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.3 });
    map3dTint(windowMat, "--m3d-window", "#2c3946");
    map3dTint(windowMat, "--m3d-window-glow", "#000000", "emissive");
    map3dLevel(windowMat, "emissiveIntensity", 0, 0.6);
    const doorMat = map3dTint(new THREE.MeshStandardMaterial({ roughness: 0.8 }), "--m3d-door", "#3a2a24");
    const roofColor = 0xf1ebe6;
    const matrix = new THREE.Matrix4();

    MAP_AREAS.forEach(function (area) {
        const h = MAP3D_HEIGHT[area.building] || MAP3D_DEFAULT_HEIGHT;
        const w = area.w - 3;
        const d = area.h - 3;
        const group = new THREE.Group();
        group.position.set(area.x + area.w / 2 - 500, 0, area.y + area.h / 2 - 250);

        const mat = new THREE.MeshStandardMaterial({ color: map3dVar("--fm-closed", "#8792a6"), roughness: 0.75 });
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        body.position.y = h / 2;
        body.castShadow = body.receiveShadow = true;
        body.userData.key = area.key;
        group.add(body);

        const roofMat = new THREE.MeshStandardMaterial({ color: roofColor, roughness: 0.85 });
        let top = h + 3;
        let roof;
        if (area.key === "gym") {
            const profile = new THREE.Shape([new THREE.Vector2(-w / 2 - 4, 0), new THREE.Vector2(w / 2 + 4, 0), new THREE.Vector2(0, 24)]);
            const geo = new THREE.ExtrudeGeometry(profile, { depth: d + 8, bevelEnabled: false });
            geo.translate(0, h, -(d + 8) / 2);
            roof = new THREE.Mesh(geo, roofMat);
            top = h + 24;
        } else {
            roof = new THREE.Mesh(new THREE.BoxGeometry(w + 4, 3, d + 4), roofMat);
            roof.position.y = h + 1.5;
        }
        roof.castShadow = roof.receiveShadow = true;
        group.add(roof);

        const extras = [roof];
        if (area.key === "library" || area.key === "industrial") {
            const upper = new THREE.Mesh(new THREE.BoxGeometry(w * 0.5, 9, d * 0.55), roofMat);
            upper.position.y = h + 7.5;
            upper.castShadow = true;
            group.add(upper);
            extras.push(upper);
            top = h + 12;
        }

        const floors = Math.max(1, Math.floor((h - 6) / 13));
        const faces = /Wing/.test(area.building) ? ["n", "s"] : ["n", "s", "e", "w"];
        const spots = [];
        faces.forEach(function (face) {
            const along = face === "n" || face === "s" ? w : d;
            const count = Math.max(1, Math.floor((along - 10) / 16));
            for (let f = 0; f < floors; f++) {
                for (let i = 0; i < count; i++) {
                    const t = (i + 0.5) / count * (along - 10) - (along - 10) / 2;
                    const y = 9 + f * 13;
                    if (face === "n") spots.push([t, y, -d / 2 - 0.4, 7, 8, 1]);
                    if (face === "s") spots.push([t, y, d / 2 + 0.4, 7, 8, 1]);
                    if (face === "e") spots.push([w / 2 + 0.4, y, t, 1, 8, 7]);
                    if (face === "w") spots.push([-w / 2 - 0.4, y, t, 1, 8, 7]);
                }
            }
        });
        const windows = new THREE.InstancedMesh(windowGeo, windowMat, spots.length);
        spots.forEach(function (s, i) {
            windows.setMatrixAt(i, matrix.makeScale(s[3], s[4], s[5]).setPosition(s[0], s[1], s[2]));
        });
        group.add(windows);

        const side = MAP3D_ENTRANCE[area.building] || "s";
        const door = new THREE.Mesh(new THREE.BoxGeometry(side === "e" || side === "w" ? 2 : 12, 13, side === "e" || side === "w" ? 12 : 2), doorMat);
        door.position.set(side === "e" ? w / 2 : side === "w" ? -w / 2 : 0, 6.5, side === "s" ? d / 2 : side === "n" ? -d / 2 : 0);
        const canopy = new THREE.Mesh(new THREE.BoxGeometry(side === "e" || side === "w" ? 8 : 20, 1.5, side === "e" || side === "w" ? 20 : 8), roofMat);
        canopy.position.set(door.position.x + (side === "e" ? 4 : side === "w" ? -4 : 0), 15, door.position.z + (side === "s" ? 4 : side === "n" ? -4 : 0));
        canopy.castShadow = true;
        group.add(door, canopy);

        const label = map3dLabel(THREE, area.name);
        label.position.y = top + 12;
        group.add(label);

        scene.add(group);
        rooms[area.key] = { area: area, group: group, body: body, mat: mat, extras: extras, windows: windows, door: door, canopy: canopy, label: label, h: h, w: w, d: d };
    });

    return rooms;
}

// Loads three.js, builds the scene, camera and controls, and starts listening for clicks, hovers and resizes.
async function map3dInit(stage) {
    const token = ++map3dToken;
    stage.innerHTML = `<div class="map3d-loading" role="status">Loading 3D campus...</div>`;

    let THREE;
    let OrbitControls;
    try {
        THREE = await import("three");
        OrbitControls = (await import("three/addons/controls/OrbitControls.js")).OrbitControls;
    } catch (error) {
        if (token === map3dToken) {
            mapFallback2d("The 3D map could not load, so the flat map is shown instead.");
        }
        return;
    }

    if (token !== map3dToken || !stage.isConnected) {
        return;
    }

    let renderer;
    try {
        renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch (error) {
        mapFallback2d("This device cannot show the 3D map, so the flat map is shown instead.");
        return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = map3dScene(THREE);
    const rooms = map3dBuildings(THREE, scene);
    const camera = new THREE.PerspectiveCamera(35, 1, 5, 4000);
    camera.position.set(MAP3D_ISO[0], MAP3D_ISO[1], MAP3D_ISO[2]);

    const pad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), map3dTint(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.6 }), "--accent-bright", "#f9c74f"));
    pad.position.y = 0.9;
    pad.visible = false;
    scene.add(pad);

    stage.innerHTML = `
        <div class="map3d-tools" role="group" aria-label="3D map view controls">
            <button type="button" data-map3d="in" aria-label="Zoom in" title="Zoom in">+</button>
            <button type="button" data-map3d="out" aria-label="Zoom out" title="Zoom out">&minus;</button>
            <button type="button" data-map3d="top" aria-pressed="false" title="Top-down view">Top</button>
            <button type="button" data-map3d="reset" title="Reset camera">Reset</button>
        </div>
        <div class="map3d-tip" hidden></div>
        <p class="map3d-note">Building heights and details are illustrative. Positions follow the campus map.</p>
    `;
    stage.prepend(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.screenSpacePanning = false;
    controls.minDistance = 120;
    controls.maxDistance = 1600;
    controls.maxPolarAngle = 1.38;
    controls.listenToKeyEvents(stage);
    controls.update();

    map3d = {
        THREE: THREE, renderer: renderer, scene: scene, camera: camera, controls: controls, rooms: rooms, pad: pad,
        stage: stage, tip: stage.querySelector(".map3d-tip"), raycaster: new THREE.Raycaster(), pointer: new THREE.Vector2(),
        white: new THREE.Color(0xffffff), frame: 0, fly: null, hover: "", focused: "", hidden: new Set(), down: null, token: token,
        reduced: window.matchMedia("(prefers-reduced-motion: reduce)").matches
    };

    controls.addEventListener("change", map3dRequest);
    controls.addEventListener("start", function () { map3d.fly = null; map3d.focused = ""; });

    map3d.resize = new ResizeObserver(function () {
        const width = stage.clientWidth;
        const height = stage.clientHeight;
        if (!width || !height) {
            return;
        }
        renderer.setSize(width, height);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        map3dRequest();
    });
    map3d.resize.observe(stage);

    // Follow EduCentral's theme (header toggle or Settings) and accent while the map is open.
    map3d.theme = new MutationObserver(function () { map3dTheme(true); });
    map3d.theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-accent"] });

    const canvas = renderer.domElement;
    canvas.addEventListener("pointermove", map3dPointerMove);
    canvas.addEventListener("pointerleave", function () { map3dHover("", null); });
    canvas.addEventListener("pointerdown", function (event) { map3d.down = { x: event.clientX, y: event.clientY }; });
    canvas.addEventListener("pointerup", function (event) {
        const down = map3d.down;
        map3d.down = null;
        if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 6) {
            const key = map3dPick(event);
            if (key) {
                showMapPanel(key);
            }
        }
    });
    stage.addEventListener("click", function (event) {
        const tool = event.target.closest("[data-map3d]");
        if (tool) {
            map3dTool(tool.dataset.map3d);
        }
    });
    stage.addEventListener("keydown", function (event) {
        if (event.target !== stage) {
            return;
        }
        const keys = { "+": "in", "=": "in", "-": "out", "r": "reset", "t": "top" };
        if (keys[event.key]) {
            event.preventDefault();
            map3dTool(keys[event.key]);
        }
    });

    mapApplyFilter();
    if (selectedArea) {
        map3dSelect(selectedArea);
    }
}

// Asks for a redraw on the next animation frame (only draws when something changed).
function map3dRequest() {
    if (map3d && !map3d.frame) {
        map3d.frame = requestAnimationFrame(map3dFrame);
    }
}

// Draws one frame, moving the camera along any fly animation in progress.
function map3dFrame() {
    const now = performance.now();
    const m = map3d;
    m.frame = 0;

    if (m.fly) {
        const k = m.fly.ms ? Math.min(1, (now - m.fly.t0) / m.fly.ms) : 1;
        const e = 1 - Math.pow(1 - k, 3);
        m.camera.position.lerpVectors(m.fly.fromPos, m.fly.pos, e);
        m.controls.target.lerpVectors(m.fly.fromTarget, m.fly.target, e);
        if (k < 1) {
            map3dRequest();
        } else {
            m.fly = null;
        }
    }

    if (m.fade) {
        const k = Math.min(1, (now - m.fade.t0) / MAP3D_FADE_MS);
        const e = k * k * (3 - 2 * k);
        m.fade.from.forEach(function (entry, i) {
            const to = m.fade.to[i][2];
            if (typeof to === "number") {
                entry[0][entry[1]] = entry[2] + (to - entry[2]) * e;
            } else {
                entry[0][entry[1]].lerpColors(entry[2], to, e);
            }
        });
        if (k < 1) {
            map3dRequest();
        } else {
            m.fade = null;
            map3dPaint(); // re-apply any hover/selection change made during the fade
        }
    }

    m.controls.update();
    m.renderer.render(m.scene, m.camera);
}

const MAP3D_FADE_MS = 450;

// Every colour and light level a theme change can touch, as [object, property, value] (values are copies).
function map3dSnapshot(scene) {
    const list = [[scene, "background"], [scene.fog, "color"]];
    scene.traverse(function (object) {
        if (object.isLight) {
            list.push([object, "color"], [object, "intensity"]);
            if (object.groundColor) {
                list.push([object, "groundColor"]);
            }
        }
        [].concat(object.material || []).forEach(function (material) {
            if (material.color) {
                list.push([material, "color"]);
            }
            if (material.emissive) {
                list.push([material, "emissive"], [material, "emissiveIntensity"]);
            }
        });
    });
    return list.map(function (entry) {
        const value = entry[0][entry[1]];
        return [entry[0], entry[1], typeof value === "number" ? value : value.clone()];
    });
}

// Recolours the scene for the current light/dark theme: sky, fog, lights, ground, trees, windows, labels and
// building statuses. With animate, colours fade from the old theme to the new one (instantly for reduced motion).
function map3dTheme(animate) {
    const m = map3d;
    if (!m) {
        return;
    }
    const dark = map3dDark();
    const before = animate && !m.reduced ? map3dSnapshot(m.scene) : null;

    const sky = map3dVar("--wa-sky-2", "#e8f6fb");
    m.scene.background.set(sky);
    m.scene.fog.color.set(sky);
    m.scene.traverse(function (object) {
        [object].concat(object.material || []).forEach(function (target) {
            const tint = target.userData.tint;
            const level = target.userData.level;
            Object.keys(tint || {}).forEach(function (key) {
                target[key].set(map3dVar(tint[key][0], tint[key][1]));
            });
            Object.keys(level || {}).forEach(function (key) {
                target[key] = level[key][dark ? 1 : 0];
            });
        });
        if (object.userData.label) {
            map3dDrawLabel(object);
        }
    });
    map3dPaint();

    if (before) {
        const after = map3dSnapshot(m.scene);
        before.forEach(function (entry) {
            if (typeof entry[2] === "number") {
                entry[0][entry[1]] = entry[2];
            } else {
                entry[0][entry[1]].copy(entry[2]);
            }
        });
        m.fade = { from: before, to: after, t0: performance.now() };
    }
    map3dRequest();
}

// Smoothly moves the camera (instantly when the user prefers reduced motion).
function map3dFly(pos, target) {
    const m = map3d;
    m.fly = {
        fromPos: m.camera.position.clone(), fromTarget: m.controls.target.clone(),
        pos: pos, target: target, t0: performance.now(), ms: m.reduced ? 0 : 750
    };
    map3dRequest();
}

// Toolbar buttons: zoom in, zoom out, reset view, and toggle top-down view.
function map3dTool(action) {
    const m = map3d;
    if (!m) {
        return;
    }
    const V = m.THREE.Vector3;
    const offset = m.camera.position.clone().sub(m.controls.target);
    const topButton = m.stage.querySelector('[data-map3d="top"]');
    m.focused = "";

    if (action === "in" || action === "out") {
        const length = Math.min(m.controls.maxDistance, Math.max(m.controls.minDistance, offset.length() * (action === "in" ? 0.72 : 1.38)));
        map3dFly(m.controls.target.clone().add(offset.setLength(length)), m.controls.target.clone());
    } else if (action === "reset") {
        topButton.setAttribute("aria-pressed", "false");
        map3dFly(new V(MAP3D_ISO[0], MAP3D_ISO[1], MAP3D_ISO[2]), new V(0, 0, 0));
    } else if (action === "top") {
        const on = topButton.getAttribute("aria-pressed") !== "true";
        topButton.setAttribute("aria-pressed", String(on));
        const target = on ? new V(m.controls.target.x, 0, m.controls.target.z) : new V(0, 0, 0);
        const view = on ? MAP3D_TOP : MAP3D_ISO;
        map3dFly(target.clone().add(new V(view[0], view[1], view[2])), target);
    }
}

// Finds which building is under the pointer.
function map3dPick(event) {
    const m = map3d;
    const rect = m.renderer.domElement.getBoundingClientRect();
    m.pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    m.raycaster.setFromCamera(m.pointer, m.camera);

    const bodies = Object.keys(m.rooms)
        .filter(function (key) { return !m.hidden.has(key); })
        .map(function (key) { return m.rooms[key].body; });
    const hit = m.raycaster.intersectObjects(bodies, false)[0];
    return hit ? hit.object.userData.key : "";
}

// Highlights the building under the pointer.
function map3dPointerMove(event) {
    if (event.buttons) {
        map3dHover("", null);
        return;
    }
    map3dHover(map3dPick(event), event);
}

// Shows or hides the hover tooltip for a building.
function map3dHover(key, event) {
    const m = map3d;
    if (!m) {
        return;
    }
    if (key !== m.hover) {
        m.hover = key;
        m.renderer.domElement.style.cursor = key ? "pointer" : "";
        map3dPaint();
    }
    if (!key || !event) {
        m.tip.hidden = true;
        return;
    }
    const room = m.rooms[key];
    const state = mapState[key];
    const rect = m.stage.getBoundingClientRect();
    m.tip.textContent = room.area.name + " · " + room.area.building + (state ? " · " + MAP_STATUS_TEXT[state.status] : "");
    m.tip.style.left = (event.clientX - rect.left + 14) + "px";
    m.tip.style.top = (event.clientY - rect.top + 14) + "px";
    m.tip.hidden = false;
}

// Recolours buildings from their status, selection and filter state.
function map3dPaint() {
    const m = map3d;
    if (!m) {
        return;
    }
    const colors = {
        free: map3dVar("--fm-free", "#1f78d1"),
        busy: map3dVar("--fm-busy", "#e2453c"),
        suspended: map3dVar("--fm-suspended", "#b52b38"),
        closed: map3dVar("--fm-closed", "#8792a6"),
        missing: map3dVar("--fm-missing", "#7b3fa0")
    };
    const roofMix = m.white.clone().set(map3dVar("--m3d-roof-mix", "#ffffff"));

    Object.keys(m.rooms).forEach(function (key) {
        const room = m.rooms[key];
        const state = mapState[key];
        const dim = m.hidden.has(key);
        room.mat.color.set(colors[state ? state.status : "closed"]);
        room.extras[0].material.color.set(room.mat.color).lerp(roofMix, 0.5);
        room.mat.emissive.set(key === selectedArea || key === m.hover ? "#ffffff" : "#000000");
        room.mat.emissiveIntensity = key === selectedArea ? 0.2 : 0.1;
        [room.mat].concat(room.extras.map(function (mesh) { return mesh.material; })).forEach(function (material) {
            material.transparent = dim;
            material.opacity = dim ? 0.2 : 1;
            material.depthWrite = !dim;
        });
        room.body.castShadow = !dim;
        room.windows.visible = room.door.visible = room.canopy.visible = room.label.visible = !dim;
    });

    const selected = m.rooms[selectedArea];
    m.pad.visible = Boolean(selected);
    if (selected) {
        m.pad.position.x = selected.group.position.x;
        m.pad.position.z = selected.group.position.z;
        m.pad.scale.set(selected.w + 16, 1, selected.d + 16);
    }
    map3dRequest();
}

// Selects a building and turns the camera toward it.
function map3dSelect(key) {
    const m = map3d;
    if (!m || !m.rooms[key]) {
        return;
    }
    map3dPaint();
    if (m.focused === key) {
        return;
    }
    m.focused = key;

    const room = m.rooms[key];
    const target = room.group.position.clone();
    target.y = room.h / 2;
    const offset = m.camera.position.clone().sub(m.controls.target);
    offset.setLength(Math.max(room.w, room.d) * 2.2 + 220);
    map3dFly(target.clone().add(offset), target);
}

// Dims buildings hidden by the map filters.
function map3dFilter(hiddenKeys) {
    if (map3d) {
        map3d.hidden = new Set(hiddenKeys);
        map3dPaint();
    }
}

// Shuts the 3D view down and frees its memory (called when leaving the map page).
function map3dDispose() {
    map3dToken += 1;
    const m = map3d;
    if (!m) {
        return;
    }
    map3d = null;
    cancelAnimationFrame(m.frame);
    m.resize.disconnect();
    m.theme.disconnect();
    m.controls.dispose();
    m.scene.traverse(function (object) {
        if (object.geometry) {
            object.geometry.dispose();
        }
        [].concat(object.material || []).forEach(function (material) {
            if (material.map) {
                material.map.dispose();
            }
            material.dispose();
        });
    });
    m.renderer.dispose();
    m.renderer.domElement.remove();
}
