// =========================================
// VDPD : ALERTES PRÉCISES SUR LA CARTE
// -----------------------------------------
// Une alerte = un cercle bleu à l'endroit exact. Il clignote chez tous les agents en jeu TANT QU'AUCUN
// agent ne l'a validé (choix de Lenzo) ; validé, il reste fixe DONE_MS puis disparaît.
// Pour brancher une nouvelle action illégale, un seul appel :
//   dispatch.raise({ kind, ref, title, detail, spot: { x, y, name } })
//     kind  sale | heist | burglary | car | call | autre (choisit l'icône du panel)
//     ref   identifiant de l'événement (« heist:12 ») : la même ref met à jour le même cercle
//     spot  point de la carte de Leonida (x et y de 0 à 1024)
// Jamais le nom de l'auteur ni le produit dans une alerte.
// =========================================

const { db } = require("../database/db");
const bus = require("../actions/panelBus");
const police = require("./police");

const DONE_MS = 15 * 60_000;
const NEAR = 1.5;                   // deux ventes à moins de NEAR points de carte : le même cercle
const MAX_SHOWN = 80;

db.exec(`
    CREATE TABLE IF NOT EXISTS police_alerts (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        kind      TEXT NOT NULL,
        ref       TEXT NOT NULL DEFAULT '',
        title     TEXT NOT NULL,
        detail    TEXT NOT NULL DEFAULT '',
        x         REAL NOT NULL,
        y         REAL NOT NULL,
        place     TEXT NOT NULL DEFAULT '',
        count     INTEGER NOT NULL DEFAULT 1,
        at        INTEGER NOT NULL,
        last_at   INTEGER NOT NULL,
        done_by   TEXT NOT NULL DEFAULT '',
        done_at   INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_police_alerts ON police_alerts(done_at, id);
`);

const refresh = () => bus.notify(...police.onDuty());

const inMap = (v) => typeof v === "number" && v >= 0 && v <= 1024;

function raise({ kind, ref = "", title, detail = "", spot, now = Date.now() }) {
    if (!spot || !inMap(spot.x) || !inMap(spot.y) || !police.theCompany()) return null;
    const waiting = db.prepare("SELECT * FROM police_alerts WHERE kind = ? AND done_at = 0 ORDER BY id DESC").all(kind);
    // Même événement, ou vente au même endroit : le cercle est mis à jour
    const same = waiting.find((a) => (ref ? a.ref === ref : false) && (kind !== "sale" || Math.hypot(a.x - spot.x, a.y - spot.y) <= NEAR));
    let id = same?.id;
    if (same) {
        db.prepare("UPDATE police_alerts SET title = ?, detail = ?, count = count + 1, last_at = ? WHERE id = ?").run(title, detail, now, id);
    } else {
        id = Number(db.prepare("INSERT INTO police_alerts (kind, ref, title, detail, x, y, place, at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .run(kind, ref, title, detail, spot.x, spot.y, String(spot.name || "").slice(0, 80), now, now).lastInsertRowid);
    }
    refresh();
    return id;
}

const out = (a) => ({
    id: a.id, kind: a.kind, ref: a.ref, title: a.title, detail: a.detail, x: a.x, y: a.y, place: a.place, count: a.count,
    at: a.at, lastAt: a.last_at, done: Boolean(a.done_at), doneBy: a.done_by ? require("../company/company").nameOf(a.done_by) || "un agent" : ""
});

// Les cercles de la carte, pour un agent seulement
function listFor(discordId, now = Date.now()) {
    if (!police.isPolice(discordId)) return [];
    return db.prepare("SELECT * FROM police_alerts WHERE done_at = 0 OR done_at > ? ORDER BY done_at > 0, last_at DESC LIMIT ?").all(now - DONE_MS, MAX_SHOWN).map(out);
}

const waiting = () => db.prepare("SELECT COUNT(*) AS n FROM police_alerts WHERE done_at = 0").get().n;

function validate({ actorId, alertId, now = Date.now() }) {
    police.requireAgent(actorId, "alerts");
    const a = db.prepare("SELECT * FROM police_alerts WHERE id = ?").get(Number(alertId));
    if (!a) throw new (require("../company/company").CompanyError)("Cette alerte n'existe plus.");
    // Deux agents cliquent en même temps : le premier compte
    if (!a.done_at) db.prepare("UPDATE police_alerts SET done_by = ?, done_at = ? WHERE id = ? AND done_at = 0").run(String(actorId), now, a.id);
    refresh();
    return out(db.prepare("SELECT * FROM police_alerts WHERE id = ?").get(a.id));
}

module.exports = { DONE_MS, raise, listFor, waiting, validate, refresh };
