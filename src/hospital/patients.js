// =========================================
// DOSSIERS PATIENTS — parcours, triage, états, kit de diagnostic
// -----------------------------------------
// Parcours : arrivée (ambulance ou à pied) → dossier ouvert → triage (infirmier)
// → diagnostic (médecin) → traitement (étape suivante) → sortie.
//
// États : Stable → Instable → Critique → Décès. Sans soins, le patient glisse
// d'un état au suivant toutes les 15 minutes, jusqu'au plafond de sa pathologie
// (mineure : Instable au pire, majeure : Critique, mortelle : Décès).
// Stabiliser (ambulancier, infirmier, médecin) remet le compteur à zéro ;
// en état critique, cela ne fait gagner que la moitié du temps.
// L'état est recalculé à chaque lecture (pas de minuterie qui tourne dans le bot).
//
// La pathologie reste cachée. Le kit de diagnostic donne des indices :
//   constantes (tension, température, saturation, pouls), scanner, interrogatoire.
// Le médecin conclut ; le diagnostic peut être faux.
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("../inventory/inventory");
const company = require("../company/company");
const hospital = require("./hospital");
const { PATHOLOGIES, CIRCUMSTANCES, getPathology, getCircumstance, draw, protocolOf } = require("./pathologies");
const pharmacy = require("./pharmacy");

const { CompanyError } = company;

const STEP_MS = 15 * 60_000;
const LEVELS = ["stable", "unstable", "critical", "dead"];
const LEVEL_LABELS = { stable: "Stable", unstable: "Instable", critical: "Critique", dead: "Décédé" };
const MAX_LEVEL = { minor: 1, major: 2, fatal: 3 };
const TRIAGE = { minor: "Mineur", moderate: "Modéré", critical: "Critique" };
const ARRIVALS = { ambulance: "En ambulance", walk: "À pied" };
const STATUS_LABELS = { open: "En charge", discharged: "Sorti", dead: "Décédé", left: "Sorti contre avis médical" };
const TEXT_MAX = 400;
const MAX_OPEN = 40;

db.exec(`
    CREATE TABLE IF NOT EXISTS hospital_patients (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id     INTEGER NOT NULL,
        patient_id     TEXT NOT NULL,
        patient_name   TEXT NOT NULL DEFAULT '',
        opened_by      TEXT NOT NULL,
        opened_at      INTEGER NOT NULL,
        arrival        TEXT NOT NULL DEFAULT 'walk',
        circumstance   TEXT NOT NULL DEFAULT 'unknown',
        reason         TEXT NOT NULL DEFAULT '',     -- ce que le patient ou l'accompagnant décrit
        report         TEXT NOT NULL DEFAULT '',     -- bilan de l'ambulancier
        pathology      TEXT NOT NULL,                -- cachée aux soignants
        level          INTEGER NOT NULL DEFAULT 0,   -- 0 stable, 1 instable, 2 critique, 3 décès
        clock_at       INTEGER NOT NULL,             -- départ du compteur de l'état actuel
        triage         TEXT NOT NULL DEFAULT '',
        triaged_by     TEXT NOT NULL DEFAULT '',
        diagnosis      TEXT NOT NULL DEFAULT '',
        diagnosed_by   TEXT NOT NULL DEFAULT '',
        diagnosed_at   INTEGER NOT NULL DEFAULT 0,
        status         TEXT NOT NULL DEFAULT 'open', -- open | discharged | dead | left
        closed_at      INTEGER NOT NULL DEFAULT 0,
        closed_by      TEXT NOT NULL DEFAULT '',
        close_note     TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_patients ON hospital_patients(company_id, status, id DESC);
    CREATE INDEX IF NOT EXISTS idx_hospital_patients_player ON hospital_patients(patient_id, status);

    CREATE TABLE IF NOT EXISTS hospital_patient_events (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        file_id     INTEGER NOT NULL,
        kind        TEXT NOT NULL,      -- open | triage | vitals | scan | interview | stabilize | diagnose | note | report | state | close
        actor_id    TEXT NOT NULL DEFAULT '',
        data        TEXT NOT NULL DEFAULT '{}',
        at          INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_events ON hospital_patient_events(file_id, id);
`);

// Traitement : doses données, gestes faits (chirurgie, réanimation, suivi), patient soigné
for (const sql of [
    "ALTER TABLE hospital_patients ADD COLUMN given TEXT NOT NULL DEFAULT '{}'",
    "ALTER TABLE hospital_patients ADD COLUMN acts TEXT NOT NULL DEFAULT '{}'",
    "ALTER TABLE hospital_patients ADD COLUMN treated INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE hospital_patients ADD COLUMN prescription TEXT NOT NULL DEFAULT ''"
]) {
    try {
        db.exec(sql);
    } catch {
        // colonne déjà là
    }
}

const ACT_KEYS = { Chirurgie: "surgery", "Réanimation": "reanimation", "Suivi infirmier": "followup" };
const ACT_LABELS = { surgery: "Chirurgie", reanimation: "Réanimation", followup: "Suivi infirmier" };

function json(value, fallback = {}) {
    try {
        return JSON.parse(value) || fallback;
    } catch {
        return fallback;
    }
}

// Ce qu'il faut réellement pour guérir (d'après la VRAIE pathologie) : { meds: { id: qty }, acts: [..] }
// Un médicament avec une note (« si état de choc ») est facultatif.
function needsOf(row) {
    const p = getPathology(row.pathology);
    const meds = {};
    const acts = [];
    for (const t of p?.treatment || []) {
        if (t.act) acts.push(ACT_KEYS[t.act]);
        else if (!t.note) meds[t.med] = (meds[t.med] || 0) + t.qty;
    }
    return { meds, acts };
}

// Reste à faire : { doses, total, acts: [..] }
function remainingOf(row) {
    const need = needsOf(row);
    const given = json(row.given);
    const done = json(row.acts);
    let doses = 0;
    let total = 0;
    for (const [m, q] of Object.entries(need.meds)) {
        total += q;
        doses += Math.max(0, q - (given[m] || 0));
    }
    return { doses, total, acts: need.acts.filter((k) => !done[k]) };
}

// Traitement complet ? Le patient redevient stable et ne s'aggrave plus
function checkCured(rowId, actorId) {
    const row = getRow(rowId);
    if (row.treated) return row;
    const left = remainingOf(row);
    if (left.doses === 0 && left.acts.length === 0) {
        db.prepare("UPDATE hospital_patients SET treated = 1, level = 0, clock_at = ? WHERE id = ?").run(Date.now(), row.id);
        addEvent(row.id, "cured", actorId, { text: "Traitement complet : le patient est stabilisé et se rétablit." });
    }
    return getRow(row.id);
}

function text(value, max = TEXT_MAX) {
    return String(value ?? "").replace(/\r/g, "").trim().slice(0, max);
}

function addEvent(fileId, kind, actorId, data = {}, at = Date.now()) {
    db.prepare("INSERT INTO hospital_patient_events (file_id, kind, actor_id, data, at) VALUES (?, ?, ?, ?, ?)")
        .run(fileId, kind, String(actorId || ""), JSON.stringify(data), at);
}

/* ---------- État qui se dégrade ---------- */

// Fait avancer l'état d'un dossier ouvert selon le temps passé. Retour : la ligne à jour (+ died: true s'il vient de mourir)
function advance(row, now = Date.now()) {
    if (!row || row.status !== "open") return row;
    const p = getPathology(row.pathology);
    const max = MAX_LEVEL[p?.severity] ?? 3;
    if (row.level >= max || row.treated) return row;
    const steps = Math.floor((now - row.clock_at) / STEP_MS);
    if (steps <= 0) return row;
    const level = Math.min(max, row.level + steps);
    const applied = level - row.level;
    const clockAt = row.clock_at + applied * STEP_MS;
    return transaction(() => {
        for (let i = 1; i <= applied; i++) {
            addEvent(row.id, "state", "", { from: LEVELS[row.level + i - 1], to: LEVELS[row.level + i], cause: "Sans soins" }, row.clock_at + i * STEP_MS);
        }
        if (level === 3) {
            db.prepare("UPDATE hospital_patients SET level = 3, clock_at = ?, status = 'dead', closed_at = ?, close_note = 'Décédé faute de soins' WHERE id = ?")
                .run(clockAt, clockAt, row.id);
            addEvent(row.id, "close", "", { status: "dead", note: "Décédé faute de soins" }, clockAt);
            return { ...getRow(row.id), died: true };
        }
        db.prepare("UPDATE hospital_patients SET level = ?, clock_at = ? WHERE id = ?").run(level, clockAt, row.id);
        return getRow(row.id);
    });
}

function getRow(fileId) {
    return db.prepare("SELECT * FROM hospital_patients WHERE id = ?").get(Number(fileId)) || null;
}

// Prochaine aggravation : ms restantes (null si aucune)
function nextChangeIn(row, now = Date.now()) {
    if (row.status !== "open" || row.treated) return null;
    const max = MAX_LEVEL[getPathology(row.pathology)?.severity] ?? 3;
    if (row.level >= max) return null;
    return Math.max(0, row.clock_at + STEP_MS - now);
}

/* ---------- Constantes ---------- */

const round1 = (n) => Math.round(n * 10) / 10;
function jitter(n, spread) {
    return n + (Math.random() * 2 - 1) * spread;
}

// Constantes mesurées : la base de la pathologie, aggravée selon l'état
function measure(row) {
    if (row.level >= 3) return { sys: 0, dia: 0, temp: 34.0, spo2: 0, hr: 0 };
    const v = getPathology(row.pathology)?.vitals || { sys: 120, dia: 80, temp: 37, spo2: 98, hr: 80 };
    const l = row.level;
    const slow = v.hr < 60; // overdose : le cœur ralentit encore
    return {
        sys: Math.round(jitter(v.sys - 9 * l, 3)),
        dia: Math.round(jitter(v.dia - 6 * l, 2)),
        temp: round1(jitter(v.temp + (v.temp >= 38 ? 0.2 * l : v.temp < 36.5 ? -0.3 * l : 0), 0.1)),
        spo2: Math.max(60, Math.min(100, Math.round(jitter(v.spo2 - 3 * l, 1)))),
        hr: Math.max(20, Math.round(jitter(slow ? v.hr - 6 * l : v.hr + 10 * l, 3)))
    };
}

/* ---------- Lecture ---------- */

const nameOf = (id) => company.nameOf(id) || "";

function eventView(e) {
    let data = {};
    try {
        data = JSON.parse(e.data);
    } catch {
        // ancienne ligne
    }
    return { id: e.id, kind: e.kind, actor: e.actor_id ? nameOf(e.actor_id) || "Inconnu" : "", data, at: e.at };
}

function summary(row, now = Date.now()) {
    return {
        id: row.id,
        patientId: row.patient_id,
        name: row.patient_name,
        openedAt: row.opened_at,
        arrival: row.arrival,
        arrivalLabel: ARRIVALS[row.arrival] || row.arrival,
        circumstance: getCircumstance(row.circumstance)?.label || "Inconnu",
        state: LEVELS[row.level],
        stateLabel: LEVEL_LABELS[LEVELS[row.level]],
        nextChangeIn: nextChangeIn(row, now),
        triage: row.triage || null,
        triageLabel: TRIAGE[row.triage] || null,
        diagnosis: row.diagnosis ? { id: row.diagnosis, name: getPathology(row.diagnosis)?.name || row.diagnosis } : null,
        treated: Boolean(row.treated),
        status: row.status,
        statusLabel: STATUS_LABELS[row.status],
        closedAt: row.closed_at || null
    };
}

// Dossier complet (sans la pathologie cachée)
function detail(row) {
    const events = db.prepare("SELECT * FROM hospital_patient_events WHERE file_id = ? ORDER BY id").all(row.id).map(eventView);
    const lastOf = (kind) => [...events].reverse().find((e) => e.kind === kind) || null;
    const diag = row.diagnosis ? getPathology(row.diagnosis) : null;
    return {
        ...summary(row),
        reason: row.reason,
        report: row.report,
        openedBy: nameOf(row.opened_by),
        triagedBy: row.triaged_by ? nameOf(row.triaged_by) : null,
        diagnosedBy: row.diagnosed_by ? nameOf(row.diagnosed_by) : null,
        diagnosedAt: row.diagnosed_at || null,
        // Protocole conseillé pour le diagnostic posé (juste ou faux)
        protocol: diag ? protocolOf(diag) : null,
        closeNote: row.close_note,
        prescription: row.prescription || "",
        given: Object.entries(json(row.given)).map(([id, n]) => ({ id, name: pharmacy.nameOfItem(id), count: n })),
        actsDone: Object.keys(json(row.acts)).map((k) => ACT_LABELS[k] || k),
        exams: { vitals: lastOf("vitals"), scan: lastOf("scan"), interview: lastOf("interview") },
        vitalsHistory: events.filter((e) => e.kind === "vitals").slice(-12).map((e) => ({ at: e.at, ...e.data })),
        events
    };
}

function listFor(companyId, { closedLimit = 15 } = {}) {
    const now = Date.now();
    const open = db.prepare("SELECT * FROM hospital_patients WHERE company_id = ? AND status = 'open' ORDER BY id DESC").all(Number(companyId))
        .map((r) => advance(r, now));
    const closed = db.prepare("SELECT * FROM hospital_patients WHERE company_id = ? AND status != 'open' ORDER BY closed_at DESC LIMIT ?")
        .all(Number(companyId), closedLimit);
    // Les dossiers qui viennent de se fermer (décès) passent dans les dossiers clos
    const stillOpen = open.filter((r) => r.status === "open");
    const justClosed = open.filter((r) => r.status !== "open");
    const order = { critical: 0, unstable: 1, stable: 2 };
    return {
        open: stillOpen.map((r) => summary(r, now)).sort((a, b) => order[a.state] - order[b.state] || a.openedAt - b.openedAt),
        closed: [...justClosed, ...closed.filter((c) => !justClosed.some((j) => j.id === c.id))].map((r) => summary(r, now)),
        deaths: justClosed.filter((r) => r.died)
    };
}

function requireFile(companyId, fileId) {
    const row = getRow(fileId);
    if (!row || row.company_id !== Number(companyId)) throw new CompanyError("Ce dossier n'existe pas.");
    return row;
}

/* ---------- Actions ---------- */

// Qui fait quoi (les droits viennent de hospital.accessOf)
const RULES = {
    open: { test: (a) => Boolean(a.role), error: "Il faut un poste à l'hôpital pour ouvrir un dossier." },
    report: { test: (a) => a.role === "paramedic" || a.can.medical, error: "Le bilan est transmis par l'ambulancier." },
    triage: { test: (a) => a.can.nursing, error: "Le triage est fait par un(e) infirmier(e) autorisé(e) ou un médecin licencié." },
    vitals: { test: (a) => a.can.nursing || a.role === "paramedic", error: "Seuls les soignants prennent les constantes." },
    stabilize: { test: (a) => a.can.nursing || a.role === "paramedic", error: "Seuls les soignants peuvent stabiliser un patient." },
    scan: { test: (a) => a.can.medical, error: "Le scanner est réservé aux médecins licenciés." },
    interview: { test: (a) => a.can.medical, error: "L'interrogatoire médical est fait par un médecin licencié." },
    diagnose: { test: (a) => a.can.medical, error: "Seul un médecin licencié pose un diagnostic." },
    note: { test: (a) => Boolean(a.role), error: "Il faut un poste à l'hôpital." },
    // Médecin : tout ; infirmier : ce qui est prescrit ; ambulancier : sérum (perfusion de base)
    administer: { test: (a) => a.can.medical || a.can.nursing || a.role === "paramedic", error: "Seuls les soignants administrent des médicaments." },
    resuscitate: { test: (a) => a.can.medical, error: "La réanimation est menée par un médecin licencié." },
    // Bloc opératoire : mini-jeu (src/hospital/surgery.js)
    operate: { test: (a) => a.can.medical, error: "Seul un médecin licencié opère." },
    discharge: { test: (a) => a.can.desk || a.can.medical, error: "La sortie est signée par le secrétariat ou un médecin." }
};

// Actions permises (pour afficher les bons boutons)
function allowedActions(access) {
    return Object.fromEntries(Object.entries(RULES).map(([k, r]) => [k, Boolean(access && r.test(access))]));
}

function check(access, action) {
    const rule = RULES[action];
    if (!rule) throw new CompanyError("Action inconnue.");
    if (!rule.test(access)) throw new CompanyError(rule.error);
}

function openFile({ actorId, companyId, patientId, arrival, circumstance, reason, report, random }) {
    const a = hospital.requireAccess(actorId, companyId);
    check(a, "open");
    const pid = String(patientId || "");
    const character = inv.getCharacter(pid);
    if (!character) throw new CompanyError("Choisis un patient qui a un personnage.");
    if (pid === String(actorId)) throw new CompanyError("Tu ne peux pas ouvrir ton propre dossier : demande à un collègue.");
    if (!ARRIVALS[arrival]) throw new CompanyError("Indique comment le patient est arrivé.");
    if (!getCircumstance(circumstance)) throw new CompanyError("Indique les circonstances.");
    return transaction(() => {
        const already = db.prepare("SELECT id FROM hospital_patients WHERE patient_id = ? AND status = 'open'").get(pid);
        if (already) throw new CompanyError(`${inv.fullName(character)} a déjà un dossier ouvert (n° ${already.id}).`);
        const count = db.prepare("SELECT COUNT(*) AS n FROM hospital_patients WHERE company_id = ? AND status = 'open'").get(a.company.id).n;
        if (count >= MAX_OPEN) throw new CompanyError(`Trop de dossiers ouverts (${MAX_OPEN}). Clôture ceux qui sont terminés.`);
        const p = draw(circumstance, random);
        const now = Date.now();
        const level = LEVELS.indexOf(p.start);
        const cleanReport = a.role === "paramedic" || arrival === "ambulance" ? text(report) : "";
        const { lastInsertRowid } = db.prepare(`
            INSERT INTO hospital_patients (company_id, patient_id, patient_name, opened_by, opened_at, arrival, circumstance, reason, report, pathology, level, clock_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(a.company.id, pid, inv.fullName(character), String(actorId), now, arrival, circumstance, text(reason), cleanReport, p.id, level, now);
        addEvent(lastInsertRowid, "open", actorId, { arrival: ARRIVALS[arrival], circumstance: getCircumstance(circumstance).label, state: LEVEL_LABELS[p.start] }, now);
        // Un bon bilan d'ambulancier accélère la prise en charge : le compteur démarre plus tard
        if (cleanReport.length >= 20) {
            db.prepare("UPDATE hospital_patients SET clock_at = ? WHERE id = ?").run(now + 5 * 60_000, lastInsertRowid);
            addEvent(lastInsertRowid, "report", actorId, { text: cleanReport, bonus: "5 min gagnées" }, now);
        }
        return getRow(lastInsertRowid);
    });
}

const ACTION_DONE = {
    report: "Bilan transmis.",
    triage: "Triage enregistré.",
    vitals: "Constantes relevées.",
    stabilize: "Patient stabilisé : le compteur repart de zéro.",
    scan: "Scanner réalisé.",
    interview: "Interrogatoire noté.",
    diagnose: "Diagnostic enregistré.",
    note: "Note ajoutée au dossier.",
    discharge: "Dossier clos.",
    administer: "Médicament administré.",
    resuscitate: "Réanimation notée."
};

function act({ actorId, companyId, fileId, action, body = {} }) {
    const a = hospital.requireAccess(actorId, companyId);
    check(a, action);
    let row = advance(requireFile(a.company.id, fileId));
    if (row.status !== "open") throw new CompanyError(row.status === "dead" ? "Le patient est décédé : le dossier est clos." : "Ce dossier est clos.");
    if (row.patient_id === String(actorId) && action !== "note") throw new CompanyError("Tu ne peux pas te soigner toi-même : demande à un collègue.");
    const now = Date.now();
    const p = getPathology(row.pathology);

    return transaction(() => {
        switch (action) {
        case "report": {
            const t = text(body.text);
            if (t.length < 10) throw new CompanyError("Le bilan est trop court (10 caractères minimum).");
            db.prepare("UPDATE hospital_patients SET report = ? WHERE id = ?").run(t, row.id);
            addEvent(row.id, "report", actorId, { text: t });
            break;
        }
        case "triage": {
            if (!TRIAGE[body.triage]) throw new CompanyError("Choisis : mineur, modéré ou critique.");
            db.prepare("UPDATE hospital_patients SET triage = ?, triaged_by = ? WHERE id = ?").run(body.triage, String(actorId), row.id);
            addEvent(row.id, "triage", actorId, { triage: body.triage, label: TRIAGE[body.triage] });
            break;
        }
        case "vitals": {
            addEvent(row.id, "vitals", actorId, { ...measure(row), state: LEVELS[row.level] });
            // Suivi infirmier (overdose) : une surveillance par un(e) infirmier(e) une fois les médicaments donnés
            const left = remainingOf(row);
            if (a.role === "nurse" && left.doses === 0 && left.acts.includes("followup")) {
                const acts = { ...json(row.acts), followup: true };
                db.prepare("UPDATE hospital_patients SET acts = ? WHERE id = ?").run(JSON.stringify(acts), row.id);
                addEvent(row.id, "act", actorId, { act: "Suivi infirmier", text: "Surveillance infirmière assurée" });
                checkCured(row.id, actorId);
            }
            break;
        }
        case "administer": {
            const med = pharmacy.getMed(body.itemId);
            if (!med) throw new CompanyError("Choisis un médicament.");
            const quality = pharmacy.QUALITIES.includes(body.quality) ? body.quality : "standard";
            const prescribed = (row.diagnosis ? protocolOf(getPathology(row.diagnosis)) : []).some((t) => t.med === med.id);
            if (!a.can.medical) {
                if (a.role === "paramedic" && med.id !== "serum") throw new CompanyError("L'ambulancier ne pose qu'une perfusion de sérum. Le reste est prescrit par un médecin.");
                if (a.role !== "paramedic" && !prescribed) throw new CompanyError("Ce médicament n'est pas prescrit : il faut le diagnostic et l'accord d'un médecin.");
            }
            pharmacy.takeRaw(a.company.id, med.id, 1, quality);
            pharmacy.registryRaw(a.company.id, { direction: "out", itemId: med.id, quality, quantity: 1, reason: `Patient n° ${row.id} (${row.patient_name})`, fileId: row.id, actorId });
            const need = needsOf(row).meds[med.id] || 0;
            const given = json(row.given);
            const useful = (given[med.id] || 0) < need;
            given[med.id] = (given[med.id] || 0) + 1;
            db.prepare("UPDATE hospital_patients SET given = ? WHERE id = ?").run(JSON.stringify(given), row.id);
            let effect;
            const max = Math.min(2, MAX_LEVEL[p.severity] ?? 3);
            const worsen = (why) => {
                const level = getRow(row.id).level;
                if (level < max) {
                    db.prepare("UPDATE hospital_patients SET level = ?, clock_at = ? WHERE id = ?").run(level + 1, now, row.id);
                    addEvent(row.id, "state", "", { from: LEVELS[level], to: LEVELS[level + 1], cause: why });
                }
            };
            if (useful) {
                effect = quality === "excellent" ? "Effet renforcé" : quality === "poor" ? "Effet réduit" : "Effet attendu";
                // Le soin remet le compteur à zéro (excellent : 5 minutes de mieux)
                db.prepare("UPDATE hospital_patients SET clock_at = ? WHERE id = ?").run(now + (quality === "excellent" ? 5 * 60_000 : 0), row.id);
                const left = remainingOf(getRow(row.id));
                if (left.total && left.doses <= left.total / 2 && row.level >= 2) {
                    db.prepare("UPDATE hospital_patients SET level = 1 WHERE id = ?").run(row.id);
                    addEvent(row.id, "state", "", { from: "critical", to: "unstable", cause: "Amélioration grâce au traitement" });
                }
                if (quality === "poor" && Math.random() < 0.35) worsen("Médicament de mauvaise qualité");
            } else {
                effect = "Sans effet utile";
                if (med.narcotic && Math.random() < 0.3) worsen("Produit inadapté");
            }
            addEvent(row.id, "administer", actorId, { item: med.id, name: med.name, quality: pharmacy.QUALITY_LABELS[quality], narcotic: med.narcotic, effect });
            checkCured(row.id, actorId);
            break;
        }
        case "resuscitate": {
            const needed = needsOf(row).acts.includes("reanimation");
            if (needed) {
                const acts = { ...json(row.acts), reanimation: true };
                db.prepare("UPDATE hospital_patients SET acts = ?, clock_at = ? WHERE id = ?").run(JSON.stringify(acts), now, row.id);
                addEvent(row.id, "act", actorId, { act: "Réanimation", text: "Réanimation : le cœur repart" });
                checkCured(row.id, actorId);
            } else {
                addEvent(row.id, "act", actorId, { act: "Réanimation", text: "Réanimation tentée : pas nécessaire" });
            }
            break;
        }
        case "stabilize": {
            // En état critique, la stabilisation ne fait gagner que la moitié du temps
            const clock = row.level >= 2 ? now - STEP_MS / 2 : now;
            db.prepare("UPDATE hospital_patients SET clock_at = ? WHERE id = ?").run(Math.max(clock, row.clock_at), row.id);
            addEvent(row.id, "stabilize", actorId, { gesture: text(body.gesture, 80) || "Stabilisation", partial: row.level >= 2 });
            break;
        }
        case "scan": {
            addEvent(row.id, "scan", actorId, { finding: p.scan });
            break;
        }
        case "interview": {
            // Le patient raconte 2 à 3 symptômes (pas toujours les mêmes)
            const pool = [...p.complaints].sort(() => Math.random() - 0.5);
            addEvent(row.id, "interview", actorId, { complaints: pool.slice(0, Math.min(pool.length, 3)), notes: text(body.notes) });
            break;
        }
        case "diagnose": {
            const d = getPathology(body.pathology);
            if (!d) throw new CompanyError("Choisis la maladie ou la blessure.");
            const exams = db.prepare("SELECT COUNT(*) AS n FROM hospital_patient_events WHERE file_id = ? AND kind IN ('vitals', 'scan', 'interview')").get(row.id).n;
            if (!exams) throw new CompanyError("Fais au moins un examen (constantes, scanner ou interrogatoire) avant de conclure.");
            db.prepare("UPDATE hospital_patients SET diagnosis = ?, diagnosed_by = ?, diagnosed_at = ? WHERE id = ?").run(d.id, String(actorId), now, row.id);
            addEvent(row.id, "diagnose", actorId, { pathology: d.id, name: d.name });
            break;
        }
        case "note": {
            const t = text(body.text);
            if (t.length < 3) throw new CompanyError("La note est vide.");
            addEvent(row.id, "note", actorId, { text: t });
            break;
        }
        case "discharge": {
            const against = Boolean(body.againstAdvice);
            if (!against && row.level > 0) throw new CompanyError("Le patient n'est pas stable : soigne-le d'abord, ou note une sortie contre avis médical.");
            const note = text(body.note, 200);
            if (against && note.length < 3) throw new CompanyError("Indique pourquoi le patient part contre avis médical.");
            const status = against ? "left" : "discharged";
            const prescription = a.can.medical ? text(body.prescription, 400) : "";
            db.prepare("UPDATE hospital_patients SET status = ?, closed_at = ?, closed_by = ?, close_note = ?, prescription = ? WHERE id = ?")
                .run(status, now, String(actorId), note, prescription, row.id);
            addEvent(row.id, "close", actorId, { status, note });
            break;
        }
        default:
            throw new CompanyError("Action inconnue.");
        }
        row = getRow(row.id);
        return { row, message: ACTION_DONE[action] };
    });
}

module.exports = {
    STEP_MS, LEVELS, LEVEL_LABELS, TRIAGE, ARRIVALS, PATHOLOGIES, CIRCUMSTANCES,
    advance, getRow, allowedActions, needsOf, remainingOf, checkCured, json, addEvent, requireFile, listFor, summary, detail, openFile, act, measure
};
