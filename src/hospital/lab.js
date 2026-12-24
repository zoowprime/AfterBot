// =========================================
// LABORATOIRE — production des médicaments (mini-jeu en 3 phases)
// -----------------------------------------
// 1. start  : le soignant choisit une recette ; les ingrédients sont retirés de
//             la pharmacie ; le serveur tire les paramètres de la partie.
// 2. Le panel fait jouer les 3 phases et renvoie les gestes BRUTS :
//      broyage  : instants des appuis (ms depuis le début de la phase)
//      dosage   : intervalles d'appui [début, fin] (ms)
//      mélange  : échantillons [t, angle] du pilon autour du bécher
// 3. finish : le serveur REJOUE ces gestes avec les mêmes règles et calcule
//             le score (0–100) → qualité. Le panel ne fait qu'afficher.
//      < 35 Raté (ingrédients perdus) · < 60 Médiocre · < 85 Standard · ≥ 85 Excellent
// 4. Le lot repose (attente de la recette), puis on le range en pharmacie
//    (stupéfiants inscrits au registre, motif « Production »).
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const hospital = require("./hospital");
const pharmacy = require("./pharmacy");

const { CompanyError } = company;

const DOSES_PER_BATCH = 2;
const ABANDON_MS = 15 * 60_000;

// Durées des phases (ms) : identiques côté panel
const PHASES = {
    grind: { beats: 8, lead: 1800, tolerance: 350 },
    dose: { duration: 11000, step: 20, up: 0.4, down: 0.4, width: 0.24 },
    mix: { duration: 8000, window: 500, minSamples: 60 }
};

db.exec(`
    CREATE TABLE IF NOT EXISTS hospital_lab (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id  INTEGER NOT NULL,
        actor_id    TEXT NOT NULL,
        med_id      TEXT NOT NULL,
        params      TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'playing',   -- playing | brewing | collected | failed | abandoned
        score       INTEGER,
        detail      TEXT NOT NULL DEFAULT '{}',
        quality     TEXT NOT NULL DEFAULT '',
        started_at  INTEGER NOT NULL,
        finished_at INTEGER NOT NULL DEFAULT 0,
        ready_at    INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_lab ON hospital_lab(company_id, status);
`);

const STATUS_LABELS = { playing: "En cours", brewing: "Au repos", collected: "Rangé", failed: "Raté", abandoned: "Abandonné" };

/* ---------- Paramètres d'une partie ---------- */

function makeParams(random = Math.random) {
    const interval = Math.round(950 + random() * 250);       // tempo du broyage
    const period = Math.round(5600 + random() * 2000);       // vitesse de la zone verte
    const phase = Math.round(random() * 628) / 100;
    const turn = Math.round(1500 + random() * 600);          // ms par tour de pilon visé
    const clockwise = random() < 0.5;
    return {
        grind: { ...PHASES.grind, interval },
        dose: { ...PHASES.dose, period, phase },
        mix: { ...PHASES.mix, turn, clockwise }
    };
}

/* ---------- Règles de score (rejouées à l'identique dans le panel) ---------- */

// Broyage : un appui juste au moment du coup ; trop tôt, trop tard ou en trop coûte
function scoreGrind(p, presses) {
    const list = (Array.isArray(presses) ? presses : []).map(Number).filter(Number.isFinite).slice(0, 60).sort((a, b) => a - b);
    const used = new Set();
    let sum = 0;
    for (let i = 0; i < p.beats; i++) {
        const at = p.lead + i * p.interval;
        let best = -1;
        let bestDt = Infinity;
        list.forEach((t, k) => {
            const dt = Math.abs(t - at);
            if (!used.has(k) && dt < bestDt) { best = k; bestDt = dt; }
        });
        if (best >= 0 && bestDt <= p.tolerance) {
            used.add(best);
            sum += 1 - (bestDt / p.tolerance) * 0.7;
        }
    }
    const extra = list.length - used.size;
    return clamp(Math.round((sum / p.beats) * 100 - extra * 6));
}

// Centre de la zone verte du dosage à l'instant t (ms)
function doseZone(p, t) {
    return 0.5 + 0.24 * Math.sin((2 * Math.PI * t) / p.period + p.phase);
}

// Dosage : la jauge monte tant qu'on appuie, redescend sinon ; il faut la garder dans la zone
function scoreDose(p, holds) {
    const list = (Array.isArray(holds) ? holds : [])
        .filter((h) => Array.isArray(h) && h.length === 2)
        .map(([a, b]) => [Number(a), Number(b)])
        .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b >= a)
        .slice(0, 200);
    const holding = (t) => list.some(([a, b]) => t >= a && t < b);
    let g = 0;
    let inside = 0;
    let total = 0;
    for (let t = 0; t < p.duration; t += p.step) {
        g += (holding(t) ? p.up : -p.down) * (p.step / 1000);
        g = Math.max(0, Math.min(1, g));
        if (t >= 1000) { // la première seconde sert à remplir
            total++;
            if (Math.abs(g - doseZone(p, t)) <= p.width / 2) inside++;
        }
    }
    return clamp(Math.round(((inside / total) / 0.85) * 100));
}

// Mélange : tourner dans le bon sens, au bon rythme, sans s'arrêter
function scoreMix(p, samples) {
    const list = (Array.isArray(samples) ? samples : [])
        .filter((s) => Array.isArray(s) && s.length === 2)
        .map(([t, a]) => [Number(t), Number(a)])
        .filter(([t, a]) => Number.isFinite(t) && Number.isFinite(a) && t >= 0 && t <= p.duration + 500)
        .sort((x, y) => x[0] - y[0])
        .slice(0, 2000);
    if (list.length < p.minSamples) return 0;
    // Angle « déroulé » (cumulé), sens horaire positif
    const unwrapped = [];
    let acc = 0;
    for (let i = 0; i < list.length; i++) {
        if (i > 0) {
            let d = list[i][1] - list[i - 1][1];
            while (d > Math.PI) d -= 2 * Math.PI;
            while (d < -Math.PI) d += 2 * Math.PI;
            acc += d;
        }
        unwrapped.push([list[i][0], p.clockwise ? acc : -acc]);
    }
    const target = (2 * Math.PI) / (p.turn / 1000); // rad/s
    let good = 0;
    let windows = 0;
    for (let start = 0; start + p.window <= p.duration; start += p.window) {
        windows++;
        const inWin = unwrapped.filter(([t]) => t >= start && t <= start + p.window);
        if (inWin.length < 2) continue;
        const speed = (inWin[inWin.length - 1][1] - inWin[0][1]) / ((inWin[inWin.length - 1][0] - inWin[0][0]) / 1000 || 1);
        const ratio = speed / target;
        if (ratio >= 0.65 && ratio <= 1.4) good += 1;
        else if (ratio >= 0.4 && ratio <= 1.8) good += 0.5;
    }
    return clamp(Math.round((good / windows) * 100));
}

function clamp(n) {
    return Math.max(0, Math.min(100, n));
}

function qualityOf(score) {
    if (score < 35) return "failed";
    if (score < 60) return "poor";
    if (score < 85) return "standard";
    return "excellent";
}

// Durée minimale d'une partie honnête (un peu de marge pour les écrans entre phases)
function minDuration(p) {
    return p.grind.lead + p.grind.interval * p.grind.beats + p.dose.duration + p.mix.duration - 1500;
}

/* ---------- Droits et vues ---------- */

function requireLab(actorId, companyId) {
    const a = hospital.requireAccess(actorId, companyId);
    if (!a.can.nursing) throw new CompanyError("Le labo est réservé aux médecins et infirmiers licenciés.");
    return a;
}

function sessionView(r, now = Date.now()) {
    const med = pharmacy.getMed(r.med_id);
    return {
        id: r.id, medId: r.med_id, med: med?.name || r.med_id, status: r.status, statusLabel: STATUS_LABELS[r.status] || r.status,
        score: r.score, detail: JSON.parse(r.detail || "{}"), quality: r.quality || null, qualityLabel: r.quality ? pharmacy.QUALITY_LABELS[r.quality] : null,
        doses: DOSES_PER_BATCH, actor: company.nameOf(r.actor_id) || "", actorId: r.actor_id, startedAt: r.started_at,
        readyAt: r.ready_at || null, readyIn: r.status === "brewing" ? Math.max(0, r.ready_at - now) : null
    };
}

// Parties en cours trop vieilles : abandonnées (les ingrédients sont perdus)
function sweep(companyId) {
    db.prepare("UPDATE hospital_lab SET status = 'abandoned' WHERE company_id = ? AND status = 'playing' AND started_at < ?")
        .run(Number(companyId), Date.now() - ABANDON_MS);
}

function recipes(companyId) {
    return pharmacy.MEDS.map((m) => {
        const items = Object.entries(m.recipe).map(([id, qty]) => {
            // L'anesthésiant demande de la morphine : on compte toutes les qualités
            const have = pharmacy.countOf(companyId, id, pharmacy.getMed(id) ? undefined : "standard");
            return { id, name: pharmacy.nameOfItem(id), qty, have };
        });
        return { id: m.id, name: m.name, narcotic: m.narcotic, wait: m.wait, doses: DOSES_PER_BATCH, items, ready: items.every((i) => i.have >= i.qty) };
    });
}

function view(actorId, companyId) {
    const a = hospital.requireAccess(actorId, companyId);
    sweep(a.company.id);
    const rows = db.prepare("SELECT * FROM hospital_lab WHERE company_id = ? ORDER BY id DESC LIMIT 30").all(a.company.id);
    return {
        canProduce: a.can.nursing,
        recipes: recipes(a.company.id),
        batches: rows.map((r) => sessionView(r)),
        mine: mineOf(rows, actorId)
    };
}

// Ma préparation en cours (avec ses paramètres, pour la reprendre après un rechargement)
function mineOf(rows, actorId) {
    const r = rows.find((x) => x.status === "playing" && x.actor_id === String(actorId));
    return r ? { ...sessionView(r), params: JSON.parse(r.params) } : null;
}

// Retire un ingrédient : pour un médicament (morphine de l'anesthésiant), la pire qualité part d'abord
function takeIngredient(companyId, id, qty) {
    if (!pharmacy.getMed(id)) return pharmacy.takeRaw(companyId, id, qty, "standard");
    let left = qty;
    for (const q of ["poor", "standard", "excellent"]) {
        const n = Math.min(left, pharmacy.countOf(companyId, id, q));
        if (n > 0) {
            pharmacy.takeRaw(companyId, id, n, q);
            left -= n;
        }
    }
    if (left > 0) throw new CompanyError(`Pas assez de ${pharmacy.nameOfItem(id)} en pharmacie.`);
}

/* ---------- Partie ---------- */

function start({ actorId, companyId, medId, random = Math.random }) {
    const a = requireLab(actorId, companyId);
    const med = pharmacy.getMed(medId);
    if (!med) throw new CompanyError("Choisis une recette.");
    sweep(a.company.id);
    if (db.prepare("SELECT 1 FROM hospital_lab WHERE actor_id = ? AND status = 'playing'").get(String(actorId))) {
        throw new CompanyError("Tu as déjà une préparation en cours : termine-la d'abord.");
    }
    return transaction(() => {
        for (const [id, qty] of Object.entries(med.recipe)) {
            const have = pharmacy.getMed(id) ? pharmacy.countOf(a.company.id, id) : pharmacy.countOf(a.company.id, id, "standard");
            if (have < qty) throw new CompanyError(`Il manque ${qty - have} × ${pharmacy.nameOfItem(id)} pour cette recette.`);
        }
        for (const [id, qty] of Object.entries(med.recipe)) {
            takeIngredient(a.company.id, id, qty);
            if (pharmacy.getMed(id)?.narcotic) {
                pharmacy.registryRaw(a.company.id, { direction: "out", itemId: id, quantity: qty, reason: `Production : ${med.name}`, actorId });
            }
        }
        const params = makeParams(random);
        const { lastInsertRowid } = db.prepare("INSERT INTO hospital_lab (company_id, actor_id, med_id, params, started_at) VALUES (?, ?, ?, ?, ?)")
            .run(a.company.id, String(actorId), med.id, JSON.stringify(params), Date.now());
        return { session: sessionView(db.prepare("SELECT * FROM hospital_lab WHERE id = ?").get(lastInsertRowid)), params };
    });
}

function finish({ actorId, companyId, sessionId, grind, dose, mix, now = Date.now() }) {
    const a = requireLab(actorId, companyId);
    return transaction(() => {
        const r = db.prepare("SELECT * FROM hospital_lab WHERE id = ? AND company_id = ? AND actor_id = ?").get(Number(sessionId), a.company.id, String(actorId));
        if (!r) throw new CompanyError("Préparation introuvable.");
        if (r.status !== "playing") throw new CompanyError("Cette préparation est déjà terminée.");
        const p = JSON.parse(r.params);
        if (now - r.started_at > ABANDON_MS) {
            db.prepare("UPDATE hospital_lab SET status = 'abandoned' WHERE id = ?").run(r.id);
            throw new CompanyError("Trop tard : la préparation a tourné, les ingrédients sont perdus.");
        }
        if (now - r.started_at < minDuration(p)) throw new CompanyError("Préparation trop rapide pour être honnête : recommence.");
        const detail = { grind: scoreGrind(p.grind, grind), dose: scoreDose(p.dose, dose), mix: scoreMix(p.mix, mix) };
        const score = Math.round(detail.grind * 0.35 + detail.dose * 0.35 + detail.mix * 0.3);
        const quality = qualityOf(score);
        const med = pharmacy.getMed(r.med_id);
        if (quality === "failed") {
            db.prepare("UPDATE hospital_lab SET status = 'failed', score = ?, detail = ?, quality = 'failed', finished_at = ? WHERE id = ?")
                .run(score, JSON.stringify(detail), now, r.id);
        } else {
            db.prepare("UPDATE hospital_lab SET status = 'brewing', score = ?, detail = ?, quality = ?, finished_at = ?, ready_at = ? WHERE id = ?")
                .run(score, JSON.stringify(detail), quality, now, now + med.wait * 60_000, r.id);
        }
        return sessionView(db.prepare("SELECT * FROM hospital_lab WHERE id = ?").get(r.id), now);
    });
}

// Un lot au repos est prêt : n'importe quel soignant le range en pharmacie
function collect({ actorId, companyId, sessionId, now = Date.now() }) {
    const a = hospital.requireAccess(actorId, companyId);
    if (!a.role) throw new CompanyError("Il faut un poste à l'hôpital.");
    return transaction(() => {
        const r = db.prepare("SELECT * FROM hospital_lab WHERE id = ? AND company_id = ?").get(Number(sessionId), a.company.id);
        if (!r || r.status !== "brewing") throw new CompanyError("Rien à ranger.");
        if (r.ready_at > now) throw new CompanyError("Le lot n'est pas encore prêt.");
        pharmacy.addRaw(a.company.id, r.med_id, DOSES_PER_BATCH, r.quality);
        pharmacy.registryRaw(a.company.id, { direction: "in", itemId: r.med_id, quality: r.quality, quantity: DOSES_PER_BATCH, reason: "Production", actorId });
        db.prepare("UPDATE hospital_lab SET status = 'collected' WHERE id = ?").run(r.id);
        return sessionView({ ...r, status: "collected" }, now);
    });
}

// Abandonner sa partie en cours (ingrédients perdus)
function abandon({ actorId, companyId, sessionId }) {
    const a = hospital.requireAccess(actorId, companyId);
    return db.prepare("UPDATE hospital_lab SET status = 'abandoned' WHERE id = ? AND company_id = ? AND actor_id = ? AND status = 'playing'")
        .run(Number(sessionId), a.company.id, String(actorId)).changes;
}

function paramsOf(sessionId, actorId) {
    const r = db.prepare("SELECT * FROM hospital_lab WHERE id = ? AND actor_id = ? AND status = 'playing'").get(Number(sessionId), String(actorId));
    return r ? JSON.parse(r.params) : null;
}

module.exports = {
    PHASES, DOSES_PER_BATCH, makeParams, scoreGrind, scoreDose, scoreMix, doseZone, qualityOf, minDuration,
    view, start, finish, collect, abandon, paramsOf
};
