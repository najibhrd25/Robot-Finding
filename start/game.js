/* ======================================================
   ROBOT FINDING — CYBER NEON EDITION (A* HEX PATHFINDING)
   Performance-optimized + Clear A* Visualization (no ugly white overlays)
====================================================== */

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

/* ===================== COLOR PALETTE ===================== */
const WHITE  = "rgba(255,255,255,0.8)";
const GREY   = "rgba(180,180,200,0.35)";
const RED    = "rgb(255,70,70)";
const PURPLE = "rgb(200,0,255)";
const ORANGE = "rgb(255,170,0)";
const GOLD   = "rgb(255,220,0)";

/* Neon Terrain Palette */
const TERRAIN_COLORS = {
    grass:    "rgba(3, 91, 65, 1)",
    forest:   "rgba(1, 50, 29, 1)",
    mountain: "rgba(23,23,23,0.88)",
    water:    "rgba(0,140,255,0.80)",
};
const TERRAIN_COST = { grass:1, forest:3, mountain:6, water:Infinity };

const TERRAIN_EMOJI = {
    grass: "🍃",
    forest: "🌳",
    mountain: "⛰️",
    water: "🐟",
    start: "🌟",
    end: "📍"
};



/* ===================== GRID CONFIG ===================== */
const ROWS = 16;
const COLS = 24;

const HEX_RADIUS = 18;
const HEX_WIDTH  = HEX_RADIUS * 2;
const HEX_HEIGHT = Math.sqrt(3) * HEX_RADIUS;

/* ===================== PERFORMANCE CONFIG ===================== */
let highPerf = true; // true: scanning lebih cepat

/* ===================== UTIL ===================== */
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function computeGridSize() {
    const gridWidth  = (COLS - 1) * (HEX_WIDTH * 0.75) + HEX_WIDTH;
    const gridHeight = ROWS * HEX_HEIGHT + (HEX_HEIGHT / 2);
    return { gridWidth, gridHeight };
}

function computeOffsets() {
    const { gridWidth, gridHeight } = computeGridSize();
    const offsetX = Math.max(0, (canvas.width  - gridWidth)  / 2);
    const offsetY = Math.max(0, (canvas.height - gridHeight) / 2) + 12;
    return { offsetX, offsetY };
}

/* ======================================================
   CACHED TILE RENDERER (glow dasar tiap warna)
====================================================== */
const cachedHexMap = new Map();

function makeCachedHex(color, opts = {}) {
    // opts: { isPath, isStartEnd, blurMultiplier }
    const key = `${color}|p:${opts.isPath?1:0}|s:${opts.isStartEnd?1:0}|b:${opts.blurMultiplier||1}`;
    if (cachedHexMap.has(key)) return cachedHexMap.get(key);

    const pad = 20;
    const off = document.createElement("canvas");
    off.width  = HEX_WIDTH  + pad * 2;
    off.height = HEX_HEIGHT + pad * 2;
    const octx = off.getContext("2d");

    const cx = off.width  / 2;
    const cy = off.height / 2;

    const maxRadius = HEX_RADIUS * (opts.isPath ? 1.6 : 1.3);
    const glow = octx.createRadialGradient(cx, cy, HEX_RADIUS * 0.15, cx, cy, maxRadius);
    glow.addColorStop(0, color);
    glow.addColorStop(1, "rgba(0,0,0,0)");

    octx.fillStyle   = glow;
    octx.shadowColor = color;
    const blurBase   = opts.isPath ? 18 : 8;
    octx.shadowBlur  = Math.round((opts.blurMultiplier || 1) * blurBase);

    // bentuk hex
    octx.beginPath();
    for (let i = 0; i < 6; i++) {
        const ang = (Math.PI / 180) * (60 * i);
        const x   = cx + HEX_RADIUS * Math.cos(ang);
        const y   = cy + HEX_RADIUS * Math.sin(ang);
        if (i === 0) octx.moveTo(x, y);
        else         octx.lineTo(x, y);
    }
    octx.closePath();
    octx.fill();

    // outline neon
    octx.shadowBlur  = Math.round((opts.blurMultiplier || 1) * 6);
    octx.lineWidth   = opts.isPath ? 3 : 1.6;
    octx.strokeStyle = opts.isPath ? "rgba(200, 0, 255, 1)" : "rgba(0,255,255,0.35)";
    octx.stroke();
    octx.shadowBlur = 0;

    cachedHexMap.set(key, off);
    return off;
}

/* ======================================================
   HEX SPOT
====================================================== */
class HexSpot {
    constructor(r, c) {
        this.row = r;
        this.col = c;

        this.x = 0;
        this.y = 0;
        this.points = [];

        this.terrain = null;
        this.color   = WHITE;

        this.is_path   = false;
        this.is_open   = false;
        this.is_closed = false;
        this.is_start  = false;
        this.is_end    = false;

        this.neighbors = [];
    }

    setPosition(x, y) {
        this.x = x;
        this.y = y;
        this.points = [];

        for (let i = 0; i < 6; i++) {
            const ang = (Math.PI / 180) * (60 * i);
            this.points.push([
                this.x + HEX_RADIUS * Math.cos(ang),
                this.y + HEX_RADIUS * Math.sin(ang)
            ]);
        }
    }

    get_pos()   { return [this.row, this.col]; }
    get_cost()  { return this.terrain ? TERRAIN_COST[this.terrain] : 1; }
    is_barrier(){ return this.terrain === "water"; }

    reset() {
        this.color = WHITE;
        this.terrain = null;
        this.is_path = this.is_open = this.is_closed =
        this.is_start = this.is_end = false;
    }

    set_terrain(t) {
        this.terrain = t;
        this.color   = TERRAIN_COLORS[t];
    }

    make_start(){ this.is_start = true; this.color = GOLD; }
    make_end()  { this.is_end   = true; this.color = GOLD; }
    make_open() { this.is_open  = true; }
    make_closed(){ this.is_closed = true; }
    make_path() { this.is_path  = true; }

    update_neighbors(grid) {
        this.neighbors = [];
        const even = this.col % 2 === 0;

        const dirs = even
            ? [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1]]
            : [[-1,0],[1,0],[0,-1],[0,1],[1,-1],[1,1]];

        for (const [dr,dc] of dirs) {
            const nr = this.row + dr, nc = this.col + dc;
            if (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS) {
                const n = grid[nr][nc];
                if (!n.is_barrier()) this.neighbors.push(n);
            }
        }
    }
    drawEmoji() {
    let emoji = null;

    if (this.is_start) emoji = TERRAIN_EMOJI.start;
    else if (this.is_end) emoji = TERRAIN_EMOJI.end;
    else if (this.terrain) emoji = TERRAIN_EMOJI[this.terrain];

    if (!emoji) return;

    ctx.save();

    // 🔒 HARD RESET VISUAL STATE
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.shadowBlur = 0;
    ctx.shadowColor = "transparent";

    ctx.font = `${HEX_RADIUS * 1.25}px serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#ffffff"; // netral, tidak terpengaruh warna bawah

    ctx.fillText(emoji, this.x, this.y);

    ctx.restore();
    }


    draw(ctx) {
        if (this.points.length < 6) return;

        const isStartEnd = this.is_start || this.is_end;
        const isPath     = this.is_path && !isStartEnd;

        // base: terrain / start-end / default
        let baseColor = this.terrain
            ? this.color
            : (isStartEnd ? GOLD : WHITE);

        const blurMultiplier = highPerf ? 0.6 : 1.0;
        const cached = makeCachedHex(baseColor, {
            isPath:false,
            isStartEnd,
            blurMultiplier
        });

        // gambar glow / grid dasar
        ctx.drawImage(
            cached,
            Math.round(this.x - cached.width  / 2),
            Math.round(this.y - cached.height / 2)
        );

        // terrain overlay tipis (biar warnanya kerasa tapi glow tetap kelihatan)
        if (this.terrain && !isPath && !isStartEnd) {
            ctx.beginPath();
            ctx.moveTo(this.points[0][0], this.points[0][1]);
            for (let i = 1; i < 6; i++) ctx.lineTo(this.points[i][0], this.points[i][1]);
            ctx.closePath();
            ctx.fillStyle = this.color.replace(/1\)$/, "0.12)");
            ctx.fill();
        }

        // ===================== A* VISUAL OVERLAYS =====================

        // OPEN = pink overlay, transparan (grid tetap terlihat)
        if (this.is_open) {
            ctx.beginPath();
            ctx.moveTo(this.points[0][0], this.points[0][1]);
            for (let i = 1; i < 6; i++) ctx.lineTo(this.points[i][0], this.points[i][1]);
            ctx.closePath();

            ctx.fillStyle   = "rgba(6, 56, 100, 1)"; // pink overlay
            ctx.fill();
            ctx.lineWidth   = 2;
            ctx.strokeStyle = "rgba(0,255,255,0.35)";
            ctx.stroke();
        }

        // CLOSED = merah overlay transparan
        if (this.is_closed) {
            ctx.beginPath();
            ctx.moveTo(this.points[0][0], this.points[0][1]);
            for (let i = 1; i < 6; i++) ctx.lineTo(this.points[i][0], this.points[i][1]);
            ctx.closePath();

            ctx.fillStyle   = "rgba(118, 19, 19, 1)";
            ctx.fill();
            ctx.lineWidth   = 2;
            ctx.strokeStyle = "rgba(0,255,255,0.35)";
            ctx.stroke();
        }

        // PATH = ungu overlay + stroke, masih transparan (grid tetap hidup)
        if (isPath) {
            ctx.beginPath();
            ctx.moveTo(this.points[0][0], this.points[0][1]);
            for (let i = 1; i < 6; i++) ctx.lineTo(this.points[i][0], this.points[i][1]);
            ctx.closePath();

            ctx.fillStyle   = "rgba(200,0,255,0.55)";
            ctx.fill();
            ctx.lineWidth   = 2;
            ctx.strokeStyle = "rgba(0,255,255,0.35)";
            ctx.stroke();
        }

        // START & END: selalu emas di paling atas, tidak hilang
        if (this.is_start || this.is_end) {
            ctx.beginPath();
            ctx.moveTo(this.points[0][0], this.points[0][1]);
            for (let i = 1; i < 6; i++) ctx.lineTo(this.points[i][0], this.points[i][1]);
            ctx.closePath();
            ctx.fillStyle   = GOLD;
            ctx.fill();
            ctx.lineWidth   = 2;
            ctx.strokeStyle = "rgba(0,255,255,0.35)";
            ctx.stroke();
        }
        /* ===================== EMOJI (TOPMOST LAYER) ===================== */
        this.drawEmoji();
    }
}

/* ======================================================
   AGENT (Robot)
====================================================== */
class Agent {
    constructor(x, y) {
        this.x = x; this.y = y;
        this.target_x = x; this.target_y = y;
        this.baseSpeed = 5;
        this.speed     = this.baseSpeed;
        this.path  = [];
        this.index = 0;
        this.moving = false;
        this.totalCost = 0;
        this.popuopShown = false;
    }

    set_path(p) {
        this.path   = p.slice();
        this.index  = 0;
        this.moving = true;
        if (p.length) {
            this.target_x = p[0].x;
            this.target_y = p[0].y;
        }
    }

update() {
    if (!this.moving || !this.path.length) return;

    this.speed = this.baseSpeed * (highPerf ? 1.15 : 1);

    let dx = this.target_x - this.x;
    let dy = this.target_y - this.y;
    let dist = Math.hypot(dx, dy);

    if (dist < this.speed) {
        this.x = this.target_x;
        this.y = this.target_y;
        this.index++;

        if (this.index < this.path.length) {
            this.target_x = this.path[this.index].x;
            this.target_y = this.path[this.index].y;
        } else {
            // 🏁 FINISH
            this.moving = false;

            // 🔔 POPUP MUNCUL DI SINI
            if (!this.popupShown) {
                this.popupShown = true;
                alert(`Path completed!\nTotal cost: ${this.totalCost}`);
            }
        }
    } else {
        this.x += (dx / dist) * this.speed;
        this.y += (dy / dist) * this.speed;
    }
}


    draw(ctx) {
        let ang = this.moving
            ? Math.atan2(this.target_y - this.y, this.target_x - this.x)
            : 0;
        const s = 12;

        const p1 = [this.x + s * Math.cos(ang),     this.y + s * Math.sin(ang)];
        const p2 = [this.x + s * Math.cos(ang+2.4), this.y + s * Math.sin(ang+2.4)];
        const p3 = [this.x + s * Math.cos(ang-2.4), this.y + s * Math.sin(ang-2.4)];

        ctx.save();
        ctx.shadowColor = "rgb(255,190,0)";
        ctx.shadowBlur  = highPerf ? 8 : 15;

        ctx.fillStyle = ORANGE;
        ctx.beginPath();
        ctx.moveTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
        ctx.lineTo(p3[0], p3[1]);
        ctx.closePath();
        ctx.fill();

        ctx.restore();
    }
}

/* ======================================================
   GRID INIT
====================================================== */
function make_grid() {
    let g = [];
    for (let r = 0; r < ROWS; r++) {
        let row = [];
        for (let c = 0; c < COLS; c++) row.push(new HexSpot(r, c));
        g.push(row);
    }
    return g;
}

let grid  = make_grid();
let start = null;
let end   = null;
let agent = null;

function updateHexPositions() {
    const { offsetX, offsetY } = computeOffsets();
    for (const row of grid) {
        for (const spot of row) {
            const x = spot.col * (HEX_WIDTH * 0.75) + offsetX;
            const y = spot.row * HEX_HEIGHT + (spot.col % 2) * (HEX_HEIGHT / 2) + offsetY;
            spot.setPosition(x, y);
        }
    }
}

function updateAllNeighbors() {
    for (const row of grid)
        for (const s of row)
            s.update_neighbors(grid);
}

updateHexPositions();
updateAllNeighbors();

/* ======================================================
   DRAW FUNCTION
====================================================== */
function draw_all() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (const row of grid)
        for (const s of row)
            s.draw(ctx);

    if (agent) agent.draw(ctx);
}

/* ======================================================
   A* PATHFINDING (dengan animasi mencari satu-satu)
====================================================== */
function h(a, b) { return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]); }

class MinHeap {
    constructor() { this.data = []; }
    push(v) {
        this.data.push(v);
        let i = this.data.length - 1;
        while (i > 0) {
            let p = Math.floor((i - 1) / 2);
            if (this.data[p][0] <= this.data[i][0]) break;
            [this.data[p], this.data[i]] = [this.data[i], this.data[p]];
            i = p;
        }
    }
    pop() {
        if (!this.data.length) return null;
        const top  = this.data[0];
        const last = this.data.pop();
        if (this.data.length) {
            this.data[0] = last;
            let i = 0;
            while (true) {
                let l = 2*i+1, r = 2*i+2, s = i;
                if (l < this.data.length && this.data[l][0] < this.data[s][0]) s = l;
                if (r < this.data.length && this.data[r][0] < this.data[s][0]) s = r;
                if (s === i) break;
                [this.data[i], this.data[s]] = [this.data[s], this.data[i]];
                i = s;
            }
        }
        return top;
    }
    empty() { return this.data.length === 0; }
}

// bikin path mundur pelan-pelan (path ungu muncul satu-satu)
async function reconstruct(came, current, endNode) {
    let path = [];
    path.push(endNode);
    endNode.make_path();
    draw_all();
    await sleep(40);

    while (came.has(current)) {
        current = came.get(current);
        current.make_path();
        path.push(current);
        draw_all();
        await sleep(40);
    }

    return path.reverse();
}

async function algorithm(startNode, endNode) {
    let count = 0;
    const open = new MinHeap();
    open.push([0, count, startNode]);

    const came = new Map();
    const g    = new Map();
    const f    = new Map();

    for (const row of grid)
        for (const s of row) {
            g.set(s, Infinity);
            f.set(s, Infinity);
        }

    g.set(startNode, 0);
    f.set(startNode, h(startNode.get_pos(), endNode.get_pos()));

    const openSet = new Set([startNode]);

    while (!open.empty()) {
        const current = open.pop()[2];
        openSet.delete(current);

        if (current === endNode) {
            const path = await reconstruct(came, endNode, endNode);
            return {
                path,
                cost: g.get(endNode)
            };
        }

        for (const nb of current.neighbors) {
            const temp_g = g.get(current) + nb.get_cost();
            if (temp_g < g.get(nb)) {
                came.set(nb, current);
                g.set(nb, temp_g);
                f.set(nb, temp_g + h(nb.get_pos(), endNode.get_pos()));

                if (!openSet.has(nb)) {
                    count++;
                    open.push([f.get(nb), count, nb]);
                    openSet.add(nb);
                    nb.make_open(); // jadi OPEN (pink overlay)
                }
            }
        }

        draw_all();                         // animasi step-by-step
        await sleep(highPerf ? 15 : 30);    // speed scanning

        if (current !== startNode) current.make_closed(); // jadi CLOSED (merah overlay)
    }

    return null;
}

/* ======================================================
   MOUSE + KEYBOARD
====================================================== */
let placing_start = false;
let placing_end   = false;
let selected      = "grass";

function getMouse(e) {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
}

function getHex(x, y) {
    for (const row of grid)
        for (const s of row)
            if (Math.hypot(x - s.x, y - s.y) < HEX_RADIUS)
                return s;
    return null;
}

canvas.onmousedown   = e => handle(e);
canvas.onmousemove   = e => { if (e.buttons === 1 || e.buttons === 2) handle(e); };
canvas.oncontextmenu = e => e.preventDefault();

function handle(e) {
    const [x,y] = getMouse(e);
    const s = getHex(x,y);
    if (!s) return;

    if (e.buttons === 1) {
        if (placing_start) {
            if (start) start.reset();
            start = s;
            start.make_start();
            agent = new Agent(start.x, start.y);
            placing_start = false;
        }
        else if (placing_end) {
            if (end) end.reset();
            end = s;
            end.make_end();
            placing_end = false;
        }
        else if (s !== start && s !== end) {
            // user gambar terrain di atas jejak A* → hapus status A*
            s.is_path = s.is_open = s.is_closed = false;
            s.set_terrain(selected);
        }
    }

    if (e.buttons === 2) {
        s.reset();
        if (s === start) { start = null; agent = null; }
        if (s === end)   end = null;
    }
}

window.onkeydown = e => {
    if (e.key === "1") selected = "grass";
    if (e.key === "2") selected = "forest";
    if (e.key === "3") selected = "mountain";
    if (e.key === "4") selected = "water";

    if (e.key.toLowerCase() === "s") { placing_start = true; placing_end = false; }
    if (e.key.toLowerCase() === "e") { placing_end   = true; placing_start = false; }

    if (e.code === "Space" && start && end) {
        // bersihkan jejak A* lama, tapi jaga start/end
        for (const row of grid)
            for (const s of row) {
                if (s.is_path || s.is_open || s.is_closed) {
                    if (!s.is_start && !s.is_end) {
                        s.color = s.terrain ? TERRAIN_COLORS[s.terrain] : WHITE;
                    }
                }
                s.is_path = s.is_open = s.is_closed = false;

                if (s.is_start || s.is_end) s.color = GOLD;
            }

        (async () => {
        const result = await algorithm(start, end);

        if (result) {
        const { path, cost } = result;

        agent = new Agent(start.x, start.y);
        agent.totalCost =  result.cost;
        agent.set_path(result.path);
        }
    })();
    }

    if (e.key.toLowerCase() === "c") {
        grid = make_grid();
        updateHexPositions();
        updateAllNeighbors();
        start = end = agent = null;
    }

    // Toggle performance mode
    if (e.key.toLowerCase() === "h") {
        highPerf = !highPerf;
        cachedHexMap.clear();
        console.log("High Performance:", highPerf);
    }
};

/* ======================================================
   MAIN LOOP
====================================================== */
function loop() {
    if (agent) agent.update();
    draw_all();
    requestAnimationFrame(loop);
}
loop();

/* ======================================================
   Resize handling (recompute positions)
====================================================== */
window.addEventListener("resize", () => {
    updateHexPositions();
    updateAllNeighbors();
    cachedHexMap.clear();
});
