// =========================================
// PNJ DE LEONIDA — leurs demandes aux joueurs en jeu
// -----------------------------------------
// Un habitant a besoin d'un service : réparation, course, soins, plainte, démarche…
//   spawn()   chaque minute, de 15 h à 3 h : une entreprise avec quelqu'un en jeu peut recevoir une demande.
//             Toute l'équipe en jeu la voit (carte en direct du panel) ; le premier qui accepte la prend.
//   Trois cas à part : ouvrir un compte à la banque (accounts.js, banquiers autorisés seulement), les
//   démarches de la vie (naissance, décès, mariage : family.js) chez le gouvernement, et une amende
//   prévue par une loi en vigueur au VDPD.
//   counter   négocier, une seule fois : le PNJ accepte, garde son prix, ou s'en va
//   finish    après le temps du service (à jouer en RP) : le PNJ paie
// L'argent sort toujours du portefeuille du PNJ et compte dans le plafond du jour de l'entreprise.
// La taxe de l'État est prise comme sur une facture. Une plainte ne rapporte rien ; une amende va au VDPD.
// Brancher un service : une ligne dans NEEDS, et son secteur dans cast.SERVICES ou cast.PUBLIC.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const invoices = require("../farm/invoices");
const hospitalFunds = require("../hospital/finance");
const permits = require("../government/permits");
const publicMoney = require("../government/money");
require("../government/laws");      // table des lois
const presence = require("../session/presence");
const bus = require("../actions/panelBus");
const cast = require("./cast");
const fund = require("./fund");
const npcs = require("./npcs");
const accounts = require("./accounts");
const family = require("./family");
const trust = require("./trust");

const { CompanyError } = company;
const MIN = 60_000;
const OPEN_MS = 8 * MIN;            // sans réponse, le PNJ renonce
const DONE_MS = 60 * MIN;           // demande acceptée mais jamais terminée
const PER_COMPANY = 2;              // demandes à la fois
const RAISE_MAX = 30;               // % : on ne demande pas plus
const BANK_WAITING = 3;             // demandes de compte à la fois
const BANK_OPEN_MS = 20 * MIN;
const OLD = 30 * 24 * 60 * MIN;

// [titre, ce que dit le PNJ, prix min, prix max ($), minutes]. sick : pour les malades d'abord
const NEEDS = {
    garage: [
        ["Voiture en panne", "Elle fait un bruit bizarre et je dois aller travailler demain.", 90, 260, 5],
        ["Vidange", "Ça fait un an que je repousse. Vous pouvez me la faire ?", 55, 110, 3],
        ["Pneu crevé", "J'ai roulé sur un clou. Vous avez un pneu pour moi ?", 60, 130, 3],
        ["Freins qui grincent", "Tout le quartier m'entend arriver, il faut faire quelque chose.", 110, 240, 5]
    ],
    taxi: [
        ["Course en ville", "Je sors du boulot et j'ai raté le dernier bus.", 20, 45, 4],
        ["Trajet pour l'aéroport", "Mon vol part bientôt, il ne faut pas traîner.", 40, 80, 6],
        ["Retour de soirée", "Je ne suis pas en état de conduire. Vous me ramenez ?", 25, 60, 4]
    ],
    realestate: [
        ["Estimer un logement", "Je voudrais savoir ce que vaut mon appartement.", 80, 180, 5],
        ["Conseil avant de louer", "On me propose un bail, vous pouvez le relire avec moi ?", 60, 140, 4]
    ],
    dealership: [
        ["Avis avant un achat", "Un voisin me vend sa voiture. Vous pouvez l'inspecter ?", 60, 150, 5],
        ["Essai sur route", "Je veux essayer un modèle avant de me décider.", 40, 90, 4]
    ],
    metallurgy: [
        ["Portail à souder", "La charnière a lâché, le portail tient avec une corde.", 90, 240, 5],
        ["Barbecue sur mesure", "Je veux une cuve en acier pour mes grillades du dimanche.", 120, 280, 6]
    ],
    gunshop: [
        ["Leçon de tir", "Je n'ai jamais tenu une arme. Vous donnez des cours ?", 70, 160, 5],
        ["Arme à réviser", "Elle vient de mon grand-père, elle s'enraye.", 60, 140, 4]
    ],
    lawfirm: [
        ["Bail à relire", "Mon propriétaire veut que je signe demain et je n'y comprends rien.", 80, 190, 5],
        ["Litige avec un garage", "On m'a facturé une réparation jamais faite. J'ai un recours ?", 100, 240, 5],
        ["Lettre de mise en demeure", "Un ami me doit de l'argent depuis six mois.", 70, 160, 4]
    ],
    hospital: [
        ["Forte fièvre", "Je grelotte depuis hier soir et je tiens à peine debout.", 90, 220, 5, "sick"],
        ["Mal au ventre", "Ça ne passe pas depuis deux jours, je m'inquiète.", 90, 200, 5, "sick"],
        ["Poignet foulé", "Je suis tombé de vélo, il a doublé de volume.", 110, 260, 5],
        ["Visite de contrôle", "Mon patron demande un certificat pour mon poste.", 60, 130, 4]
    ],
    police: [
        ["Vol de vélo", "On a coupé l'antivol devant chez moi. Je veux porter plainte.", 0, 0, 4],
        ["Voisin trop bruyant", "La musique ne s'arrête jamais, il faut que quelqu'un vienne.", 0, 0, 4],
        ["Portefeuille volé", "Un gamin me l'a pris à l'arrêt de bus. Je peux le décrire.", 0, 0, 5],
        ["Excès de vitesse", "D'accord, je roulais un peu vite. C'est combien ?", 60, 180, 4],
        ["Stationnement interdit", "J'en avais pour deux minutes, je vous jure.", 40, 90, 3]
    ],
    government: [
        ["Acte de naissance", "J'en ai besoin pour un dossier, le mien est perdu.", 15, 35, 3],
        ["Changement d'adresse", "Je viens de déménager et mes papiers ne sont plus à jour.", 15, 40, 3],
        ["Autorisation de travaux", "Je veux refaire ma clôture sans avoir d'ennuis.", 40, 110, 4]
    ]
};

db.exec(`
    CREATE TABLE IF NOT EXISTS npc_requests (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        npc_id     INTEGER NOT NULL,
        company_id INTEGER NOT NULL,
        title      TEXT NOT NULL,
        text       TEXT NOT NULL,
        price      INTEGER NOT NULL,                -- $
        minutes    INTEGER NOT NULL,
        status     TEXT NOT NULL DEFAULT 'open',    -- open | taken | done | refused | lost
        countered  INTEGER NOT NULL DEFAULT 0,
        actor_id   TEXT NOT NULL DEFAULT '',
        at         INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        ready_at   INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_npc_requests ON npc_requests(status, company_id);
`);

const has = new Set(db.prepare("PRAGMA table_info(npc_requests)").all().map((c) => c.name));
if (!has.has("kind")) db.exec("ALTER TABLE npc_requests ADD COLUMN kind TEXT NOT NULL DEFAULT ''");          // '' | account | errand
if (!has.has("errand_id")) db.exec("ALTER TABLE npc_requests ADD COLUMN errand_id INTEGER NOT NULL DEFAULT 0");

const one = (id) => db.prepare("SELECT * FROM npc_requests WHERE id = ?").get(Number(id)) || null;
const live = (now) => db.prepare("SELECT * FROM npc_requests WHERE status IN ('open', 'taken') AND expires_at > ? ORDER BY id").all(now);
const busy = (npcId, now = Date.now()) => live(now).some((r) => r.npc_id === npcId);
const person = (id) => db.prepare("SELECT * FROM npc_people WHERE id = ?").get(id) || null;
const setStatus = (id, status) => db.prepare("UPDATE npc_requests SET status = ? WHERE id = ?").run(status, id);
const teamOf = (c) => [c.boss_id, ...company.getEmployees(c.id).map((e) => e.discord_id)].filter(Boolean);
const tell = (companyId) => {
    const c = company.getCompany(companyId);
    if (c) bus.notify(...teamOf(c));
};
// Le PNJ quitte la ville (suppression, dans une transaction)
const dropRaw = (npcId) => db.prepare("UPDATE npc_requests SET status = 'lost' WHERE npc_id = ? AND status IN ('open', 'taken')").run(npcId);

/* ---------- Partagé avec life.js ---------- */

const { weighted } = cast;
const netToday = (shopId, now) => fund.dayTotal("sale", shopId, now) - fund.dayTotal("refund", shopId, now);
const licensed = (c) => {
    try {
        permits.requireValid(c);
        return true;
    } catch (error) {
        if (error instanceof CompanyError) return false;
        throw error;
    }
};

/* ---------- Nouvelles demandes ---------- */

function spawn(now, random) {
    const perHour = npcs.getSetting("requests");
    const online = new Set(presence.activeIds());
    if (!online.size) return 0;
    expireRaw(now);
    const running = live(now);
    let made = 0;
    for (const c of company.listCompanies()) {
        if (c.sector === accounts.SECTOR) {
            made += spawnAccount(c, online, running, now, random);
            continue;
        }
        const needs = Object.hasOwn(NEEDS, c.sector || "") ? NEEDS[c.sector] : null;
        if (!needs || random() >= perHour / 60) continue;
        // Un commerce doit être ouvert ; un service public répond dès qu'un membre est en jeu
        if (!teamOf(c).some((id) => online.has(id)) || (!c.is_open && !cast.PUBLIC.includes(c.sector))) continue;
        if (running.filter((r) => r.company_id === c.id).length >= PER_COMPANY || !licensed(c)) continue;
        const people = db.prepare("SELECT * FROM npc_people WHERE active = 1 AND kind = 'resident'").all().filter((p) => !running.some((r) => r.npc_id === p.id));
        const errand = c.sector === "government" ? family.errands().find((e) => people.some((p) => p.id === e.npc_id)) : null;
        if (errand) {
            running.push(addRaw({ npcId: errand.npc_id, c, title: errand.title, text: errand.text, price: errand.price, minutes: 3, kind: "errand", errandId: errand.id, now }));
            made += 1;
            continue;
        }
        const sick = c.sector === "hospital" ? people.filter((p) => p.sick_until > now) : [];
        const pool = sick.length ? sick : people.filter((p) => p.sick_until <= now && trust.of(p.id, c.id) > trust.AVOID && (cast.PUBLIC.includes(c.sector) || cast.servicesOf(p).includes(c.sector)));
        if (!pool.length) continue;
        const p = weighted(pool.map((x) => ({ ...x, w: trust.weight(x.id, c.id) })), random);
        const [title, text, min, max, minutes] = (c.sector === "police" && lawBroken(p, random)) || cast.pick(random, needs.filter((n) => Boolean(n[5]) === sick.length > 0));
        const price = cast.between(random, min, max);
        if (fund.spendable(p) < price * 100 || netToday(c.id, now) + price * 100 > npcs.getSetting("cap") * 100) continue;
        running.push(addRaw({ npcId: p.id, c, title, text, price, minutes, now }));
        made += 1;
    }
    db.prepare("DELETE FROM npc_requests WHERE at < ?").run(now - OLD);
    return made;
}

// Personne n'a répondu, ou la scène n'a jamais été terminée
function expireRaw(now) {
    for (const r of db.prepare("SELECT * FROM npc_requests WHERE status IN ('open', 'taken') AND expires_at <= ?").all(now)) {
        setStatus(r.id, "lost");
        if (!r.kind) trust.changeRaw(r.npc_id, r.company_id, r.status === "open" ? "ignored" : "dropped");
    }
}

function addRaw({ npcId, c, title, text, price, minutes, kind = "", errandId = 0, now, openMs = OPEN_MS }) {
    const { lastInsertRowid } = db.prepare("INSERT INTO npc_requests (npc_id, company_id, title, text, price, minutes, kind, errand_id, at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(npcId, c.id, title, text, price, minutes, kind, errandId, now, now + openMs);
    tell(c.id);
    return one(lastInsertRowid);
}

// La banque est ouverte et un banquier qui a le droit d'ouvrir des comptes est en jeu
function spawnAccount(c, online, running, now, random) {
    if (!c.is_open || random() >= npcs.getSetting("accounts") / 60) return 0;
    if (running.filter((r) => r.company_id === c.id).length >= BANK_WAITING || !teamOf(c).some((id) => online.has(id) && accounts.canOpen(id))) return 0;
    const list = accounts.waiting(now).filter((p) => !running.some((r) => r.npc_id === p.id));
    if (!list.length) return 0;
    const p = cast.pick(random, list);
    running.push(addRaw({ npcId: p.id, c, title: "Ouvrir un compte", text: cast.pick(random, accounts.REASONS), price: 0, minutes: 2, kind: "account", now, openMs: BANK_OPEN_MS }));
    return 1;
}

// Une loi votée par le gouvernement s'applique aussi aux habitants, si l'amende est à leur portée
function lawBroken(p, random) {
    if (random() < 0.5) return null;
    const list = db.prepare("SELECT title, fine FROM gov_laws WHERE status = 'active' AND code IN ('route', 'civil', 'commerce') AND fine > 0 AND fine <= ?").all(Math.floor(fund.spendable(p) / 200));
    if (!list.length) return null;
    const law = cast.pick(random, list);
    return [law.title.slice(0, 80), "Je ne savais pas que c'était dans la loi. Je suis obligé de payer ?", law.fine, law.fine, 4];
}

/* ---------- Ce que voit l'équipe ---------- */

function out(r) {
    const p = person(r.npc_id);
    return {
        id: r.id, kind: r.kind, trust: trust.word(r.npc_id, r.company_id), title: r.title, text: r.text, price: r.price, minutes: r.minutes, status: r.status, countered: Boolean(r.countered), raiseMax: RAISE_MAX, negotiable: r.price > 0 && company.getCompany(r.company_id)?.sector !== "police",
        expiresAt: r.expires_at, readyAt: r.ready_at, name: p ? npcs.fullName(p) : "Un habitant", job: p?.job || "", district: p?.district || "", avatar: p ? JSON.parse(p.avatar) : null
    };
}

// Les demandes à prendre dans mon entreprise, et celles que j'ai prises
function liveFor(discordId, now = Date.now()) {
    const c = company.membershipOf(discordId)?.company;
    if (!c || (c.sector === accounts.SECTOR && !accounts.canOpen(discordId))) return [];
    return live(now).filter((r) => r.company_id === c.id && (r.status === "open" || r.actor_id === String(discordId))).map(out);
}

/* ---------- Réponses ---------- */

function requireOne(actorId, id, status, now) {
    const r = one(id);
    const c = company.membershipOf(actorId)?.company;
    if (!r || !c || c.id !== r.company_id) throw new CompanyError("Cette demande n'est pas pour ton entreprise.");
    if (r.kind === "account" && !accounts.canOpen(actorId)) throw new CompanyError("Ton rang à la banque ne permet pas d'ouvrir un compte.");
    if (status === "taken" && r.status === "taken" && r.actor_id !== String(actorId)) throw new CompanyError("C'est un collègue qui s'en occupe.");
    if (r.status === "taken" && status === "open") throw new CompanyError("Un collègue vient de prendre cette demande.");
    if (r.status !== status || r.expires_at <= now || !person(r.npc_id)) throw new CompanyError("Cette personne est déjà partie.");
    return { r, c, p: person(r.npc_id) };
}

function accept({ actorId, id, now = Date.now() }) {
    const { r, p } = requireOne(actorId, id, "open", now);
    if (live(now).some((x) => x.status === "taken" && x.actor_id === String(actorId))) throw new CompanyError("Termine d'abord la demande que tu as déjà acceptée.");
    db.prepare("UPDATE npc_requests SET status = 'taken', actor_id = ?, ready_at = ?, expires_at = ? WHERE id = ?").run(String(actorId), now + r.minutes * MIN, now + DONE_MS, r.id);
    tell(r.company_id);
    return `Tu t'occupes de ${npcs.fullName(p)}. Joue la scène, puis termine.`;
}

function refuse({ actorId, id, now = Date.now() }) {
    const { r, p } = requireOne(actorId, id, "open", now);
    setStatus(r.id, "refused");
    if (r.kind === "account") accounts.refused({ actorId, npc: p, now });
    else trust.changeRaw(p.id, r.company_id, "refused");
    tell(r.company_id);
    return `${npcs.fullName(p)} repart.`;
}

function counter({ actorId, id, price, now = Date.now(), random = Math.random }) {
    const { r, c, p } = requireOne(actorId, id, "open", now);
    const n = Number(price);
    const max = Math.floor(r.price * (1 + RAISE_MAX / 100));
    if (!r.price || c.sector === "police") throw new CompanyError("Rien à négocier ici.");
    if (r.countered) throw new CompanyError("Tu as déjà négocié : accepte ou refuse.");
    if (!Number.isInteger(n) || n <= r.price || n > max) throw new CompanyError(`Demande un prix entre ${r.price + 1} et ${max} $.`);
    const limit = r.price * (1 + (cast.PERSONALITIES[p.personality]?.tolerance || 0) + trust.of(p.id, c.id) / 1000 + random() * 0.12);
    const agreed = n <= limit && fund.spendable(p) >= n * 100;
    const leaves = !agreed && random() < 0.35;
    db.prepare("UPDATE npc_requests SET countered = 1, price = ?, status = ? WHERE id = ?").run(agreed ? n : r.price, leaves ? "refused" : "open", r.id);
    if (leaves) trust.changeRaw(p.id, c.id, "greedy");
    tell(r.company_id);
    const name = npcs.fullName(p);
    return agreed ? `${name} accepte ${n} $.` : leaves ? `Trop cher : ${name} s'en va.` : `${name} ne mettra pas plus de ${r.price} $.`;
}

function finish({ actorId, id, now = Date.now() }) {
    return transaction(() => {
        const { r, c, p } = requireOne(actorId, id, "taken", now);
        if (now < r.ready_at) throw new CompanyError("Prends le temps de jouer la scène : ce n'est pas encore terminé.");
        const name = npcs.fullName(p);
        if (r.kind === "account") {
            const number = accounts.openRaw({ actorId, npc: p, now });
            setStatus(r.id, "done");
            tell(c.id);
            return `Compte ouvert pour ${name} : ${number}.`;
        }
        const cents = Math.min(r.price * 100, fund.spendable(p));
        setStatus(r.id, "done");
        if (r.errand_id) family.errandDoneRaw(r.errand_id, now);
        if (cents > 0) {
            fund.payRaw(p, cents);
            if (c.sector === "hospital") hospitalFunds.moveRaw(c.id, cents, "bill", `Soins de ${name}, habitant`, actorId);
            else invoices.moveDaily(c.id, cents, "npc_service", c.sector === "police" ? "Amendes des habitants" : "Habitants : services rendus", now);
            const tax = publicMoney.collectDailyRaw(c, cents, now);
            fund.record("sale", cents, now, c.id);
            if (tax) fund.record("tax", tax, now, c.id);
        }
        if (c.sector === "hospital") db.prepare("UPDATE npc_people SET sick_until = 0 WHERE id = ?").run(p.id);
        if (c.sector !== "police" || !cents) trust.changeRaw(p.id, c.id, "served");       // une amende ne fait pas plaisir
        npcs.event(p.id, "service", `${c.name} : ${r.title.toLowerCase()}`, { shopId: c.id, amount: -cents, now });
        tell(c.id);
        return cents ? `${name} paie ${(cents / 100).toLocaleString("fr-FR")} $. L'argent est dans la caisse.` : `Affaire réglée : ${name} te remercie.`;
    });
}

function drop({ actorId, id, now = Date.now() }) {
    const { r, p } = requireOne(actorId, id, "taken", now);
    setStatus(r.id, "refused");
    if (!r.kind) trust.changeRaw(p.id, r.company_id, "dropped");
    tell(r.company_id);
    return `Tu laisses ${npcs.fullName(p)} repartir.`;
}

module.exports = { NEEDS, spawn, busy, dropRaw, liveFor, accept, refuse, counter, finish, drop, netToday, licensed, weighted };
