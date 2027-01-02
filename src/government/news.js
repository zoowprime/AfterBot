// =========================================
// ANNONCES OFFICIELLES DU GOUVERNEMENT
// -----------------------------------------
// Une annonce s'affiche dans le coin de l'écran de tous les joueurs en jeu (panel : live/LiveLayer.jsx), aussi
// pour ceux qui arrivent dans les SHOW_MS. Elle reste ensuite dans Actions, Gouvernement.
// Une loi signée ou abrogée fait sa propre annonce, sans compter dans la limite du jour.
// =========================================

const { db } = require("../database/db");
const company = require("../company/company");
const bus = require("../actions/panelBus");
const presence = require("../session/presence");
const gov = require("./government");

const { CompanyError } = company;
const PER_DAY = 2;
const DAY_MS = 24 * 3600_000;
const SHOW_MS = 6 * 3600_000;
const ECONOMY_MS = 20 * 3600_000;   // crises des entreprises de PNJ, annoncées le matin : visibles le soir
const COURT_MS = 3600_000;            // audience ouverte (src/justice/cases.js) : une heure
const TITLE_MAX = 80;
const BODY_MAX = 500;
const KINDS = ["info", "urgent"];   // « law », « tax », « election », « court » et « economy » (src/npc/firms.js) : écrites toutes seules

db.exec(`
    CREATE TABLE IF NOT EXISTS gov_news (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        kind      TEXT NOT NULL,
        title     TEXT NOT NULL,
        body      TEXT NOT NULL DEFAULT '',
        author_id TEXT NOT NULL,
        at        INTEGER NOT NULL
    );
`);

const out = (r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, author: company.nameOf(r.author_id) || "", at: r.at });
const list = () => db.prepare("SELECT * FROM gov_news WHERE kind != 'court' ORDER BY id DESC LIMIT 30").all().map(out);
const fresh = (now = Date.now()) => db.prepare("SELECT * FROM gov_news WHERE at > CASE kind WHEN 'economy' THEN ? WHEN 'court' THEN ? ELSE ? END ORDER BY id DESC LIMIT 3").all(now - ECONOMY_MS, now - COURT_MS, now - SHOW_MS).map(out);
const leftToday = (now = Date.now()) => Math.max(0, PER_DAY - db.prepare("SELECT COUNT(*) AS n FROM gov_news WHERE kind IN ('info', 'urgent') AND at > ?").get(now - DAY_MS).n);

function addRaw({ kind, title, body, authorId }) {
    db.prepare("INSERT INTO gov_news (kind, title, body, author_id, at) VALUES (?, ?, ?, ?, ?)").run(kind, title, body, String(authorId), Date.now());
    bus.notify(...presence.activeIds());
}

function publish({ actorId, kind, title, body }) {
    gov.requireMember(actorId, "news");
    const t = String(title ?? "").replace(/\s+/g, " ").trim();
    const text = String(body ?? "").replace(/\r/g, "").trim();
    if (!KINDS.includes(kind)) throw new CompanyError("Choisis le type d'annonce.");
    if (t.length < 3 || t.length > TITLE_MAX) throw new CompanyError(`Titre : 3 à ${TITLE_MAX} caractères.`);
    if (text.length < 3 || text.length > BODY_MAX) throw new CompanyError(`Annonce : 3 à ${BODY_MAX} caractères.`);
    if (!leftToday()) throw new CompanyError(`${PER_DAY} annonces par jour au plus.`);
    addRaw({ kind, title: t, body: text, authorId: actorId });
}

module.exports = { PER_DAY, TITLE_MAX, BODY_MAX, list, fresh, leftToday, addRaw, publish };
