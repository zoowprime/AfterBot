// =========================================
// PNJ DE LEONIDA — leurs journées
// -----------------------------------------
// tick() passe toutes les minutes :
//   - une fois par jour, vers 8 h : salaires, vie courante (loyer, énergie…), et parfois un
//     événement (promotion, licenciement, déménagement, maladie). Un jour manqué n'est pas rattrapé.
//   - de 15 h à 3 h (heure de Paris) : chaque habitant actif sort quelques fois, à des moments
//     différents, et achète dans un commerce de joueur ce qui est en stock, au prix du catalogue.
// Règles d'un achat :
//   - commerce ouvert ET quelqu'un de l'équipe en jeu : activité normale, un peu plus forte quand il y
//     a du monde en ville. Sinon : « Activité d'une entreprise fermée » (25 %), plafond réduit d'autant ;
//   - jamais au-dessus du plafond du jour, jamais les dernières unités (gardées aux joueurs) ;
//   - un prix gonflé fait fuir : sinon un patron pourrait vider les poches des PNJ ;
//   - la taxe de l'État est prise comme sur une facture ; licence suspendue = aucun achat.
// Les clients réservés à la drogue sont payés comme les autres mais n'achètent qu'aux joueurs qui vendent dans la rue (buyers.js).
// Chaque minute aussi : de nouvelles demandes pour les joueurs en service (requests.js).
// Parfois un client se fait rembourser : la caisse baisse, jamais plus que ce que les PNJ ont dépensé ce jour-là.
// random et now sont injectables pour les tests.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const invoices = require("../farm/invoices");
const metal = require("../metal/metal");
const trade = require("../trade/trade");
const market = require("../trade/market");
const publicMoney = require("../government/money");
const presence = require("../session/presence");
const { inParis } = require("../planning/dates");
const cast = require("./cast");
const fund = require("./fund");
const npcs = require("./npcs");
const work = require("./work");
const requests = require("./requests");
const accounts = require("./accounts");
const family = require("./family");
const firms = require("./firms");
const trust = require("./trust");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SETTLE_HOUR = 8;
const LATE = 10 * 60_000;           // sortie manquée (nuit, bot éteint) : replacée au hasard
const PER_TICK = 6;                 // sorties par minute, au plus
const SAVINGS_DAYS = 20;            // au-delà de 20 jours de salaire, le surplus retourne à la réserve
const REFUND = 0.04;
const STREET_LIVING = 0.45;         // un client de la drogue garde plus d'argent pour ses achats
// Produits pour professionnels : un habitant n'en achète pas
const NOT_FOR_HOME = new Set(["ble", "cuir", "laine", "engrais", "fumier", "graines_cannabis", "caisse_garage", "kit_custom", "pistolet_peinture", "cle_choc"]);

function inHours(now) {
    const { hour } = inParis(now);
    const open = npcs.getSetting("open_hour");
    const close = npcs.getSetting("close_hour");
    return open < close ? hour >= open && hour < close : hour >= open || hour < close;
}
function meanGap() {
    const length = (npcs.getSetting("close_hour") - npcs.getSetting("open_hour") + 24) % 24;
    return (length * HOUR) / npcs.getSetting("visits");
}

const pay = (id, delta) => db.prepare("UPDATE npc_people SET wallet = wallet + ? WHERE id = ?").run(delta, id);

/* ---------- La journée : salaires, vie courante, événements ---------- */

function settleDay(now, random) {
    transaction(() => {
        const people = db.prepare("SELECT * FROM npc_people WHERE active = 1").all();
        let wages = 0;
        let taxes = 0;
        // Employés chez un joueur : la part du patron, prise sur les achats des PNJ de la veille et sur ce que ses ouvriers produisent
        const percent = npcs.getSetting("wage_percent");
        for (const shopId of new Set(people.map((p) => p.shop_id).filter(Boolean))) {
            const c = company.getCompany(shopId);
            const team = people.filter((p) => p.shop_id === shopId);
            const value = work.produceRaw(c, team.filter((p) => p.sick_until <= now).length, { output: npcs.getSetting("output"), max: npcs.getSetting("output_max") });
            const share = Math.floor(((netToday(shopId, now - DAY) + value) * percent) / 100);
            const part = c && c.sector !== "hospital" ? Math.min(share, invoices.balanceOf(shopId), team.reduce((s, p) => s + p.salary, 0)) : 0;
            if (part <= 0) continue;
            invoices.moveDaily(shopId, -part, "npc_wage", "Paie des employés PNJ", now);
            fund.record("shopwage", part, now, shopId);
            team.forEach((p, i) => fund.moveCash(p.company_id, Math.floor(part / team.length) + (i === 0 ? part % team.length : 0)));
        }
        for (const c of fund.companies()) {
            const team = people.filter((p) => p.company_id === c.id);
            const need = team.reduce((s, p) => s + p.salary, 0);
            // La réserve complète une caisse trop juste ; si elle est vide aussi, les salaires baissent
            const gap = Math.min(Math.max(0, need - c.cash), fund.reserve());
            fund.moveReserve(-gap);
            fund.moveCash(c.id, gap);
            const ratio = need ? Math.min(1, (c.cash + gap) / need) : 0;
            for (const p of team) {
                const n = Math.floor(p.salary * ratio);
                fund.moveCash(c.id, -n);
                const net = n - publicMoney.incomeTaxOf(n);
                taxes += n - net;
                pay(p.id, net);
                p.wallet += net;
                wages += n;
            }
        }
        if (taxes) publicMoney.collectIncomeRaw(taxes, now);
        if (taxes) fund.record("incometax", taxes, now);
        let living = 0;
        for (const p of people) {
            const share = family.LIVING_CHILD * family.childrenOf(p.id).length;
            const cost = Math.min(fund.spendable(p), Math.round(p.salary * (p.kind === "street" ? STREET_LIVING : cast.PERSONALITIES[p.personality]?.living || 0.7) + p.salary * share));
            fund.payRaw(p, cost);
            living += cost;
            const extra = Math.max(0, fund.spendable(p) - p.salary * SAVINGS_DAYS);
            if (extra) {
                fund.payRaw(p, extra);
                fund.moveReserve(extra);
            }
        }
        fund.shareRaw(living, "living");
        // Une entreprise trop riche rend le surplus à la réserve
        for (const c of fund.companies()) {
            const extra = c.cash - fund.CAPITAL * 2;
            if (extra <= 0) continue;
            fund.moveCash(c.id, -extra);
            fund.moveReserve(extra);
        }
        if (wages) fund.record("wage", wages, now);
        if (living) fund.record("living", living, now);
        for (const p of people) lifeEvent(p, now, random);
        accounts.settleRaw(now);
        family.dayRaw(now, random);
        trust.dayRaw();
        firms.dayRaw(now, random);
        npcs.prune(now);
    });
}

// Environ un événement par mois et par habitant
function lifeEvent(p, now, random) {
    const r = random();
    const say = (text) => npcs.event(p.id, "life", text, { now });
    if (r < 0.01) {
        const salary = Math.min(50_000, Math.round(p.salary * 1.08));
        db.prepare("UPDATE npc_people SET salary = ? WHERE id = ?").run(salary, p.id);
        say(`Augmentation : ${Math.round(salary / 100)} $ par jour`);
    } else if (r < 0.018) {
        const firms = fund.companies().filter((c) => c.id !== p.company_id);
        if (!firms.length) return;
        const next = npcs.newJobRaw(p, random, firms);
        say(`Perd son emploi, puis retrouve : ${next.job}, ${next.company}`);
    } else if (r < 0.025) {
        const district = cast.pick(random, cast.DISTRICTS.filter((d) => d !== p.district));
        db.prepare("UPDATE npc_people SET district = ? WHERE id = ?").run(district, p.id);
        say(`Déménage à ${district}`);
    } else if (r < 0.035) {
        const days = cast.between(random, 1, 3);
        db.prepare("UPDATE npc_people SET sick_until = ? WHERE id = ?").run(now + days * DAY, p.id);
        say(`Malade : reste chez soi ${days} jour${days > 1 ? "s" : ""}`);
    }
}

/* ---------- Les achats ---------- */

// Les commerces de la ville, une fois par passage. staffed : quelqu'un de l'équipe est en jeu
function shopsNow() {
    const online = new Set(presence.activeIds());
    return {
        players: online.size,
        list: company.listCompanies().filter((c) => market.offersOf(c.sector || "").some((o) => o.clients && !o.only)).map((c) => ({
            c, open: Boolean(c.is_open) && [c.boss_id, ...company.getEmployees(c.id).map((e) => e.discord_id)].some((id) => online.has(id))
        }))
    };
}

const { netToday, licensed, weighted } = requests;

function basket(p, c, budget, random) {
    const nature = cast.PERSONALITIES[p.personality] || cast.PERSONALITIES.steady;
    const keep = npcs.getSetting("keep");
    let left = budget;
    const lines = [];
    const shelf = trade.entries(c).filter((e) => e.clients && !e.only && !e.hidden && !NOT_FOR_HOME.has(e.id) && e.price <= e.advised * (1 + nature.tolerance))
        .map((e) => ({ ...e, free: metal.stockCount(c.id, e.id) - keep, w: 1 / (1 + e.price / 40) }));
    for (let n = cast.between(random, 1, 3); n > 0; n--) {
        const choice = shelf.filter((e) => e.free > 0 && e.price <= left && !lines.some((l) => l.id === e.id));
        if (!choice.length) break;
        const e = weighted(choice, random);
        const quantity = Math.min(e.free, Math.floor(left / e.price), cast.between(random, 1, e.price <= 15 ? 3 : e.price <= 60 ? 2 : 1));
        lines.push({ id: e.id, name: e.name, price: e.price, quantity });
        left -= quantity * e.price;
    }
    return lines;
}

// Rend le dernier achat du jour, si le commerce a encore l'argent
function refund(p, now) {
    const since = now - 12 * HOUR;
    const e = db.prepare("SELECT * FROM npc_events WHERE npc_id = ? AND kind IN ('buy', 'refund') ORDER BY id DESC LIMIT 1").get(p.id);
    if (!e || e.kind !== "buy" || e.at < since || fund.dayOf(e.at) !== fund.dayOf(now)) return false;
    const c = company.getCompany(e.shop_id);
    const cents = -e.amount;
    if (!c || invoices.balanceOf(c.id) < cents) return false;
    invoices.moveDaily(c.id, -cents, "npc_refund", "Habitants : remboursements et casse", now);
    pay(p.id, cents);
    fund.record("refund", cents, now, c.id);
    npcs.event(p.id, "refund", `Remboursé par ${c.name}`, { shopId: c.id, amount: cents, now });
    return true;
}

// Une sortie : true si de l'argent a bougé
function outing(p, town, now, random) {
    if (random() < REFUND && refund(p, now)) return true;
    const likes = JSON.parse(p.sectors);
    const known = new Map(db.prepare("SELECT shop_id, COUNT(*) AS n FROM npc_events WHERE npc_id = ? AND kind = 'buy' GROUP BY shop_id").all(p.id).map((r) => [r.shop_id, r.n]));
    // D'abord un secteur, puis un commerce : ses habitudes comptent
    const near = town.list.filter((s) => likes.includes(s.c.sector) && trust.of(p.id, s.c.id) > trust.AVOID && licensed(s.c));
    if (!near.length) return false;
    const sector = cast.pick(random, [...new Set(near.map((s) => s.c.sector))]);
    const shop = weighted(near.filter((s) => s.c.sector === sector).map((s) => ({ ...s, w: (s.open ? 3 : 1) * (1 + Math.min(3, known.get(s.c.id) || 0)) * trust.weight(p.id, s.c.id) })), random);
    const quiet = npcs.getSetting("closed_percent") / 100;
    if (random() >= (shop.open ? Math.min(1, 0.5 + town.players * 0.1) : quiet)) return false;
    const room = npcs.getSetting("cap") * 100 * (shop.open ? 1 : quiet) - netToday(shop.c.id, now);
    const nature = cast.PERSONALITIES[p.personality] || cast.PERSONALITIES.steady;
    const budget = Math.floor(Math.min(room, fund.spendable(p) * nature.spend) / 100);
    if (budget < 1) return false;
    const lines = basket(p, shop.c, budget, random);
    if (!lines.length) return false;
    const cents = lines.reduce((s, l) => s + l.quantity * l.price, 0) * 100;
    for (const l of lines) metal.takeStock(shop.c.id, l.id, l.quantity);
    fund.payRaw(p, cents);
    invoices.moveDaily(shop.c.id, cents, "npc_sale", "Habitants : achats du jour", now);
    const tax = publicMoney.collectDailyRaw(shop.c, cents, now);
    fund.record("sale", cents, now, shop.c.id);
    if (tax) fund.record("tax", tax, now, shop.c.id);
    trust.changeRaw(p.id, shop.c.id, "bought");
    npcs.event(p.id, "buy", `${shop.c.name} : ${lines.map((l) => `${l.quantity} × ${l.name}`).join(", ")}`, { shopId: shop.c.id, amount: -cents, now });
    return true;
}

/* ---------- Horloge ---------- */

function tick(now = Date.now(), random = Math.random) {
    if (npcs.paused()) return 0;
    transaction(() => npcs.reconcileRaw(random));
    const day = Number(fund.dayOf(now).replaceAll("-", ""));
    if (fund.get("settled_day") !== day && inParis(now).hour >= SETTLE_HOUR) {
        settleDay(now, random);
        fund.set("settled_day", day);
    }
    if (!inHours(now)) return 0;
    requests.spawn(now, random);
    const due = db.prepare("SELECT * FROM npc_people WHERE kind = 'resident' AND active = 1 AND next_at <= ? ORDER BY next_at").all(now);
    const gap = meanGap();
    const plan = (p, at) => db.prepare("UPDATE npc_people SET next_at = ? WHERE id = ?").run(Math.round(at), p.id);
    const ready = [];
    for (const p of due) {
        if (p.next_at < now - LATE) plan(p, now + random() * gap);      // ouverture : chacun part à son heure
        else if (ready.length < PER_TICK) ready.push(p);
    }
    if (!ready.length) return 0;
    const town = shopsNow();
    let moved = 0;
    for (const p of ready) {
        transaction(() => {
            if (p.sick_until <= now && !requests.busy(p.id, now) && outing(p, town, now, random)) moved += 1;
            plan(p, now + gap * (0.5 + random()));
        });
    }
    return moved;
}

function startClock(everyMs = 60_000) {
    const timer = setInterval(() => {
        try {
            tick();
        } catch (error) {
            console.error("❌ PNJ :", error);
        }
    }, everyMs);
    timer.unref();
    return timer;
}

module.exports = { inHours, tick, settleDay, startClock };
