// =========================================
// BLOC OPÉRATOIRE — chirurgie (mini-jeu en 3 phases)
// -----------------------------------------
// Le médecin cible un patient depuis son dossier et choisit un type d'opération.
// Il faut que le patient ait reçu un anesthésiant (médicament du protocole).
// Phases, jouées dans le panel, gestes BRUTS renvoyés au serveur :
//   1. Incision     : suivre le tracé au scalpel → échantillons [t, x, y] (bouton enfoncé)
//   2. Intervention : geste demandé (retirer les fragments, clamper les saignements,
//                     poser les vis) → clics [t, x, y] ; toucher une artère ou un nerf coûte cher
//   3. Suture       : séquence de touches → appuis [t, touche]
// Le serveur rejoue tout et note (30 % / 40 % / 30 %) :
//   ≥ 60 réussite · 40–59 réussite avec complications (+1 niveau, plafonné à Critique)
//   < 40 échec (+1 niveau ; un patient déjà critique meurt sur la table)
// Une opération qui ne correspond pas à la vraie pathologie ne soigne rien et aggrave.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const hospital = require("./hospital");
const patients = require("./patients");

const { CompanyError } = company;

const OPERATIONS = [
    { id: "extraction", name: "Extraction de projectile", fits: ["gunshot"], target: "fragment", goal: "Retire les fragments de balle", text: "Plaie par arme à feu : retirer la balle et ses éclats." },
    { id: "fracture", name: "Réduction de fracture ouverte", fits: ["open_fracture"], target: "screw", goal: "Pose les vis de fixation", text: "Os sorti ou brisé : remettre en place et fixer." },
    { id: "hemostasis", name: "Laparotomie d'hémostase", fits: ["internal_bleeding"], target: "bleed", goal: "Clampe les saignements", text: "Saignement dans l'abdomen : ouvrir et arrêter l'hémorragie." },
    { id: "drainage", name: "Drainage d'abcès", fits: [], target: "bleed", goal: "Draine les poches d'infection", text: "Collection infectée sous la peau : ouvrir et drainer." }
];
const OP_BY_ID = new Map(OPERATIONS.map((o) => [o.id, o]));
const KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const ABANDON_MS = 15 * 60_000;

db.exec(`
    CREATE TABLE IF NOT EXISTS hospital_surgery (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id  INTEGER NOT NULL,
        file_id     INTEGER NOT NULL,
        actor_id    TEXT NOT NULL,
        operation   TEXT NOT NULL,
        params      TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'playing',   -- playing | success | complication | failed | useless | abandoned
        score       INTEGER,
        detail      TEXT NOT NULL DEFAULT '{}',
        started_at  INTEGER NOT NULL,
        finished_at INTEGER NOT NULL DEFAULT 0
    );
`);

const OUTCOME_LABELS = {
    success: "Opération réussie", complication: "Réussie avec complications", failed: "Opération ratée",
    useless: "Opération inutile", abandoned: "Opération interrompue", death: "Décès sur la table"
};

/* ---------- Paramètres ---------- */

function makeParams(op, random = Math.random) {
    // Incision : tracé doux à travers la zone opératoire
    const amp = 18 + random() * 26;
    const phase = random() * Math.PI * 2;
    const tilt = (random() - 0.5) * 40;
    const line = Array.from({ length: 25 }, (_, i) => {
        const s = i / 24;
        return [Math.round(170 + s * 380), Math.round(200 + tilt * (s - 0.5) + Math.sin(phase + s * Math.PI * 1.6) * amp)];
    });
    // Intervention : zones à éviter puis cibles qui apparaissent l'une après l'autre
    const hazards = [];
    while (hazards.length < 3) {
        const h = { x: Math.round(190 + random() * 340), y: Math.round(120 + random() * 170), r: 26, kind: hazards.length === 1 ? "nerve" : "artery" };
        if (hazards.every((o) => Math.hypot(o.x - h.x, o.y - h.y) > 90)) hazards.push(h);
    }
    const targets = [];
    let guard = 0;
    while (targets.length < 7 && guard++ < 500) {
        const t = { x: Math.round(190 + random() * 340), y: Math.round(115 + random() * 180), r: 22, at: 1300 + targets.length * 2100, life: 2700 };
        if (hazards.every((h) => Math.hypot(h.x - t.x, h.y - t.y) > h.r + t.r + 18)) targets.push(t);
    }
    const sequence = Array.from({ length: 8 }, () => KEYS[Math.floor(random() * KEYS.length)]);
    return {
        operation: op.id,
        target: op.target,
        goal: op.goal,
        incision: { line, tolerance: 18, minTime: 1200 },
        intervention: { duration: 17000, hazards, targets },
        suture: { sequence, slot: 2100 }
    };
}

/* ---------- Règles de score (rejouées à l'identique dans le panel) ---------- */

function clamp(n) {
    return Math.max(0, Math.min(100, n));
}

// Distance d'un point à la polyligne + position le long du tracé (0..1)
function nearest(line, x, y) {
    let best = { d: Infinity, s: 0 };
    let total = 0;
    const lens = [];
    for (let i = 1; i < line.length; i++) {
        const l = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
        lens.push(l);
        total += l;
    }
    let acc = 0;
    for (let i = 1; i < line.length; i++) {
        const [ax, ay] = line[i - 1];
        const [bx, by] = line[i];
        const l2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
        const k = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l2));
        const d = Math.hypot(x - (ax + k * (bx - ax)), y - (ay + k * (by - ay)));
        if (d < best.d) best = { d, s: (acc + k * lens[i - 1]) / total };
        acc += lens[i - 1];
    }
    return best;
}

function cleanTriples(list, max = 1500) {
    return (Array.isArray(list) ? list : [])
        .filter((s) => Array.isArray(s) && s.length === 3)
        .map(([t, x, y]) => [Number(t), Number(x), Number(y)])
        .filter((s) => s.every(Number.isFinite))
        .sort((a, b) => a[0] - b[0])
        .slice(0, max);
}

// Incision : couvrir tout le tracé, sans s'en écarter, sans se précipiter
function scoreIncision(p, samples) {
    const list = cleanTriples(samples);
    if (list.length < 5) return 0;
    let inside = 0;
    let reach = 0;
    let start = 1;
    for (const [, x, y] of list) {
        const n = nearest(p.line, x, y);
        if (n.d <= p.tolerance) {
            inside++;
            reach = Math.max(reach, n.s);
            start = Math.min(start, n.s);
        }
    }
    const coverage = Math.max(0, reach - start);
    const accuracy = inside / list.length;
    const time = list[list.length - 1][0] - list[0][0];
    const rushed = time < p.minTime ? 25 : 0;
    return clamp(Math.round(coverage * 55 + accuracy * 45 - rushed));
}

// Intervention : chaque cible touchée pendant qu'elle est visible ; artère / nerf = lourde faute
function scoreIntervention(p, clicks) {
    const list = cleanTriples(clicks, 200).filter(([t]) => t >= 0 && t <= p.duration);
    const hit = new Set();
    let hazards = 0;
    let misses = 0;
    for (const [t, x, y] of list) {
        const target = p.targets.findIndex((g, i) => !hit.has(i) && t >= g.at && t <= g.at + g.life && Math.hypot(g.x - x, g.y - y) <= g.r + 6);
        if (target >= 0) {
            hit.add(target);
            continue;
        }
        if (p.hazards.some((h) => Math.hypot(h.x - x, h.y - y) <= h.r)) hazards++;
        else misses++;
    }
    return clamp(Math.round((hit.size / p.targets.length) * 100 - hazards * 15 - misses * 4));
}

// Suture : la bonne touche, dans l'ordre, avant la fin de chaque point
function scoreSuture(p, presses) {
    const list = (Array.isArray(presses) ? presses : [])
        .filter((s) => Array.isArray(s) && s.length === 2 && Number.isFinite(Number(s[0])) && KEYS.includes(s[1]))
        .map(([t, k]) => [Number(t), k])
        .sort((a, b) => a[0] - b[0])
        .slice(0, 100);
    let idx = 0;
    let mistakes = 0;
    for (const [t, k] of list) {
        if (idx >= p.sequence.length) break;
        if (t > (idx + 1) * p.slot) break; // trop tard : le fil a lâché
        if (k === p.sequence[idx]) idx++;
        else mistakes++;
    }
    return clamp(Math.round((idx / p.sequence.length) * 100 - mistakes * 8));
}

function minDuration(p) {
    return p.incision.minTime + p.intervention.duration + 2000;
}

/* ---------- Partie ---------- */

function requireSurgeon(actorId, companyId) {
    const a = hospital.requireAccess(actorId, companyId);
    if (!a.can.medical) throw new CompanyError("Seul un médecin licencié opère.");
    return a;
}

function sweep() {
    db.prepare("UPDATE hospital_surgery SET status = 'abandoned' WHERE status = 'playing' AND started_at < ?").run(Date.now() - ABANDON_MS);
}

function options() {
    return OPERATIONS.map((o) => ({ id: o.id, name: o.name, text: o.text }));
}

function start({ actorId, companyId, fileId, operation, random = Math.random }) {
    const a = requireSurgeon(actorId, companyId);
    const op = OP_BY_ID.get(String(operation));
    if (!op) throw new CompanyError("Choisis un type d'opération.");
    sweep();
    return transaction(() => {
        const row = patients.advance(patients.requireFile(a.company.id, fileId));
        if (row.status !== "open") throw new CompanyError("Ce dossier est clos.");
        if (!(patients.json(row.given).anesthesiant > 0)) throw new CompanyError("Le patient doit d'abord recevoir un anesthésiant.");
        if (patients.json(row.acts).surgery) throw new CompanyError("Ce patient a déjà été opéré.");
        if (db.prepare("SELECT 1 FROM hospital_surgery WHERE (actor_id = ? OR file_id = ?) AND status = 'playing'").get(String(actorId), row.id)) {
            throw new CompanyError("Une opération est déjà en cours (pour toi ou pour ce patient).");
        }
        const params = makeParams(op, random);
        const { lastInsertRowid } = db.prepare("INSERT INTO hospital_surgery (company_id, file_id, actor_id, operation, params, started_at) VALUES (?, ?, ?, ?, ?, ?)")
            .run(a.company.id, row.id, String(actorId), op.id, JSON.stringify(params), Date.now());
        patients.addEvent(row.id, "act", actorId, { act: "Bloc", text: `Entrée au bloc : ${op.name.toLowerCase()}` });
        return { id: lastInsertRowid, operation: { id: op.id, name: op.name }, params };
    });
}

function worsen(row, actorId, why, allowDeath, now) {
    const fresh = patients.getRow(row.id);
    if (fresh.level >= 2 && allowDeath) {
        db.prepare("UPDATE hospital_patients SET level = 3, clock_at = ?, status = 'dead', closed_at = ?, closed_by = ?, close_note = ? WHERE id = ?")
            .run(now, now, String(actorId), "Décédé au bloc opératoire", row.id);
        patients.addEvent(row.id, "state", "", { from: "critical", to: "dead", cause: why });
        patients.addEvent(row.id, "close", actorId, { status: "dead", note: "Décédé au bloc opératoire" });
        return true;
    }
    if (fresh.level < 2) {
        db.prepare("UPDATE hospital_patients SET level = ?, clock_at = ? WHERE id = ?").run(fresh.level + 1, now, row.id);
        patients.addEvent(row.id, "state", "", { from: ["stable", "unstable"][fresh.level], to: ["unstable", "critical"][fresh.level], cause: why });
    }
    return false;
}

function finish({ actorId, companyId, surgeryId, incision, intervention, suture, now = Date.now() }) {
    const a = requireSurgeon(actorId, companyId);
    return transaction(() => {
        const s = db.prepare("SELECT * FROM hospital_surgery WHERE id = ? AND company_id = ? AND actor_id = ?").get(Number(surgeryId), a.company.id, String(actorId));
        if (!s) throw new CompanyError("Opération introuvable.");
        if (s.status !== "playing") throw new CompanyError("Cette opération est déjà terminée.");
        const p = JSON.parse(s.params);
        if (now - s.started_at > ABANDON_MS) {
            db.prepare("UPDATE hospital_surgery SET status = 'abandoned' WHERE id = ?").run(s.id);
            throw new CompanyError("Trop tard : l'opération a été interrompue.");
        }
        if (now - s.started_at < minDuration(p)) throw new CompanyError("Opération trop rapide pour être honnête.");
        const row = patients.advance(patients.getRow(s.file_id));
        if (row.status !== "open") {
            db.prepare("UPDATE hospital_surgery SET status = 'abandoned' WHERE id = ?").run(s.id);
            throw new CompanyError("Le dossier a été clos pendant l'opération.");
        }
        const detail = {
            incision: scoreIncision(p.incision, incision),
            intervention: scoreIntervention(p.intervention, intervention),
            suture: scoreSuture(p.suture, suture)
        };
        const score = Math.round(detail.incision * 0.3 + detail.intervention * 0.4 + detail.suture * 0.3);
        const op = OP_BY_ID.get(s.operation);
        const fits = op.fits.includes(row.pathology);
        let status;
        let died = false;
        if (!fits) {
            status = "useless";
            died = worsen(row, actorId, "Opération inutile", false, now);
        } else if (score >= 60) {
            status = "success";
        } else if (score >= 40) {
            status = "complication";
        } else {
            status = "failed";
            died = worsen(row, actorId, "Opération ratée", true, now);
        }
        if (status === "success" || status === "complication") {
            const acts = { ...patients.json(patients.getRow(row.id).acts), surgery: true };
            db.prepare("UPDATE hospital_patients SET acts = ?, clock_at = ? WHERE id = ?").run(JSON.stringify(acts), now, row.id);
            if (status === "complication") worsen(row, actorId, "Complications opératoires", false, now);
        }
        patients.addEvent(row.id, "act", actorId, { act: "Chirurgie", text: `${op.name} : ${OUTCOME_LABELS[died ? "death" : status].toLowerCase()} (${score}/100)` });
        if (status === "success" || status === "complication") patients.checkCured(row.id, actorId);
        db.prepare("UPDATE hospital_surgery SET status = ?, score = ?, detail = ?, finished_at = ? WHERE id = ?")
            .run(status, score, JSON.stringify(detail), now, s.id);
        return {
            id: s.id, status, statusLabel: OUTCOME_LABELS[died ? "death" : status], score, detail, died,
            operation: op.name, file: patients.getRow(row.id)
        };
    });
}

function abandon({ actorId, companyId, surgeryId }) {
    const a = hospital.requireAccess(actorId, companyId);
    const s = db.prepare("SELECT * FROM hospital_surgery WHERE id = ? AND company_id = ? AND actor_id = ? AND status = 'playing'").get(Number(surgeryId), a.company.id, String(actorId));
    if (!s) return 0;
    db.prepare("UPDATE hospital_surgery SET status = 'abandoned' WHERE id = ?").run(s.id);
    patients.addEvent(s.file_id, "act", actorId, { act: "Bloc", text: "Opération interrompue" });
    return 1;
}

// Mon opération en cours sur ce dossier (pour la reprendre)
function current(actorId, fileId) {
    sweep();
    const s = db.prepare("SELECT * FROM hospital_surgery WHERE actor_id = ? AND file_id = ? AND status = 'playing'").get(String(actorId), Number(fileId));
    if (!s) return null;
    const op = OP_BY_ID.get(s.operation);
    return { id: s.id, operation: { id: op.id, name: op.name }, params: JSON.parse(s.params) };
}

module.exports = {
    OPERATIONS, KEYS, makeParams, nearest, scoreIncision, scoreIntervention, scoreSuture, minDuration,
    options, start, finish, abandon, current
};
