// =========================================
// PANEL : ONGLET STAFF
// -----------------------------------------
// Accès : grade staff lu sur Discord (panelAccess.js) :
//   Modérateur  : fiche joueur, historique, inventaire staff, reset téléphone
//   Resp. staff : + banque, + ban Discord (vrai ban du serveur, voir panelModeration.js)
//   Admin       : tout
// Chaque route revérifie le grade côté serveur (le panel cache seulement les boutons).
// Chaque action : fiche dans le salon de logs + ligne dans l'historique du panel.
// Aucune règle n'est recopiée : tout passe par inventory.js, bank.js, panelStaff.js.
//
//   GET  /api/panel/staff/players?q=                 recherche (nom RP, pseudo, @, numéro)
//   GET  /api/panel/staff/players/:id                fiche complète
//   GET  /api/panel/staff/catalogue                  objets qu'on peut donner
//   GET  /api/panel/staff/history?target=            historique des actions
//   POST /api/panel/staff/players/:id/inventory/add       { itemId, quantity, motif }
//   POST /api/panel/staff/players/:id/inventory/remove    { itemId, quantity, motif }
//   POST /api/panel/staff/players/:id/inventory/clear     { motif }
//   POST /api/panel/staff/players/:id/character/reset     { motif }
//   POST /api/panel/staff/players/:id/phone/reset         { motif }
//   POST /api/panel/staff/players/:id/custody/release     { motif }   (sort de cellule, enlève les menottes, met fin au coma)
//   POST /api/panel/staff/players/:id/company/create      { name, sector }   (entreprise RP, le joueur est patron ; sector "" ou un id de company/sectors.js)
//   POST /api/panel/staff/players/:id/licences            { kind, action, motif }  (licences médicales : issue | suspend | restore | revoke)
//   POST /api/panel/staff/players/:id/health-official     { on }     (agent du gouvernement à la Santé)
//   POST /api/panel/staff/players/:id/illegal-manager     { on }     (gérant illégal : tablettes)
//   GET  /api/panel/staff/illegal                         gérants, réglages, journal de l'illégal
//   POST /api/panel/staff/illegal/settings                { values: { tablet_price, … } }  (Resp. staff+)
//   POST /api/panel/staff/illegal/factions/:id/dissolve   { motif }  (Resp. staff+)
//   POST /api/panel/staff/illegal/prices                  { values: { itemId: prix } }  prix d'import des pièces et matières (Resp. staff+)
//   GET  /api/panel/staff/street                          ventes de drogue en cours et récentes ; prix et demande par secteur (Resp. staff+)
//   POST /api/panel/staff/street/cells                    { sector, cells: [{ itemId, price, demand }] }  (Resp. staff+)
//   GET  /api/panel/staff/heists                          braquages en cours et récents, lieux fermés
//   POST /api/panel/staff/heists                          { stop: id }, { stopCar: id } ou { reopen: lieu }  (Resp. staff+)
//   POST /api/panel/staff/street/event                    { sector, kind: police|event, label, pricePct, demand, minutes } ou { sector, end: true }  (Resp. staff+)
//   POST /api/panel/staff/illegal/test                    { on }     mode test de la tablette pour moi (Resp. staff+)
//   POST /api/panel/staff/illegal/test/tablet             me donner une tablette de test
//   POST /api/panel/staff/illegal/test/kit                { business }  me donner les matières d'un business (test)
//   GET  /api/panel/staff/farm                            réglages des fermes (provisoires, économie en cours)
//   GET  /api/panel/staff/trade                           commerce entre entreprises ; POST …/settings { values } et …/prices { sector, values }
//   GET  /api/panel/staff/realestate                      biens et réglages ; POST …/settings { values }, …/properties { id?, … }, …/properties/:id/take-back { motif }
//   GET  /api/panel/staff/metal                           réglages des métallurgies ; POST …/settings et …/prices comme les fermes
//   GET  /api/panel/staff/fastfood                        réglages des fast-foods ; POST …/settings { values }
//   POST /api/panel/staff/farm/settings                   { values: { compost_cooldown, … } }  (Resp. staff+)
//   POST /api/panel/staff/farm/animals                    { companyId, species, count, adult }  donner (ou retirer, count < 0) des bêtes
//   POST /api/panel/staff/farm/prices                     { values: { engrais: 40, … } }  prix conseillés des factures
//   GET  /api/panel/staff/companies/:companyId            entreprise RP en détail (stock, équipe, journal)
//   POST /api/panel/staff/companies/:companyId/close      { motif, confirmName }  (comme /entreprise fermer)
//   POST /api/panel/staff/companies/:companyId/sector     { sector }  (changer de secteur d'activité)
//   POST /api/panel/staff/companies/:companyId/hire       { employeeId }
//   POST /api/panel/staff/companies/:companyId/fire       { employeeId, motif }
//   POST /api/panel/staff/players/:id/bank/buckme         { open }
//   POST /api/panel/staff/players/:id/bank/savings        { open }
//   POST /api/panel/staff/players/:id/bank/move           { credit, amount, reason, account? }
//   POST /api/panel/staff/players/:id/bank/pro            { name }   (le joueur devient patron)
//   POST /api/panel/staff/players/:id/bank/pro-code       {}         (son entreprise)
//   POST /api/panel/staff/players/:id/ban                 { reason, deleteMessageSeconds }
//   POST /api/panel/staff/players/:id/unban               { motif }
//   GET  /api/panel/staff/bans                            bannis du serveur
// =========================================

const fs = require("fs");
const path = require("path");
const { db } = require("../database/db");
const bank = require("../economy/bank");
const inv = require("../inventory/inventory");
const company = require("../company/company");
const { SECTORS, getSector, sectorLabel } = require("../company/sectors");
const licences = require("../hospital/licences");
const illegal = require("../illegal/illegal");
const factions = require("../illegal/factions");
const supply = require("../illegal/supply");
const street = require("../illegal/street");
const heist = require("../heist/heist");
const contacts = require("../heist/contacts");
const { placeOf } = require("../heist/places");
const { ITEMS, GROUPS, getItem, baseId, categoryOf } = require("../inventory/catalogue");
const staffGive = require("../inventory/staffGive");
const panelStaff = require("../staff/panelStaff");
const ui = require("../utils/embeds");
const uiJobs = ui.themed("metiers");
const uiCare = ui.themed("hopital");
const uiNetwork = ui.themed("reseau");
const { can, gradeRank, GRADE_LABELS } = require("./panelAccess");
const { sendLog, sendDm } = require("./panelLog");
const { createModeration } = require("./panelModeration");
const { panelInventory } = require("./panelRoutes");
const presence = require("../session/presence");
const custody = require("../police/custody");
const coma = require("../hospital/coma");
const farm = require("../farm/farm");
const farmInvoices = require("../farm/invoices");
const livestock = require("../farm/livestock");
const metal = require("../metal/metal");
const fastfood = require("../fastfood/fastfood");
const dealership = require("../dealership/dealership");
const vehicles = require("../dealership/vehicles");
const trade = require("../trade/trade");
const realestate = require("../realestate/realestate");

const ICONS = path.join(__dirname, "..", "..", "assets", "inventory", "icons");
const hasIcon = (itemId) => fs.existsSync(path.join(ICONS, `${itemId}.png`));
// Id de l'icône (sans le numéro : « afterphone:12 » => « afterphone »), null sans icône
const iconOf = (itemId) => (hasIcon(baseId(itemId)) ? baseId(itemId) : null);
const spaced = (n) => String(n).match(/.{1,2}/g).join(" ");
const money = (cents) => bank.formatMoney(cents);

// Ce que le reset du personnage a fait à l'entreprise RP du joueur (texte lisible)
function companyResetText(lost) {
    if (!lost) return "";
    if (lost.role === "boss") return `Entreprise « ${lost.company.name} » fermée (${lost.employees.length} employé(s) libéré(s), stock perdu)`;
    return `Retiré de l'entreprise « ${lost.company.name} »`;
}
const MAX_QUANTITY = 1_000_000;

// Erreur lisible renvoyée au staff (400)
const fail = (message) => new panelStaff.StaffError(message);

function motifOf(body, { required = true } = {}) {
    const text = String(body?.motif ?? body?.reason ?? "").trim().slice(0, 200);
    if (required && text.length < 3) throw fail("Indique un motif (3 caractères minimum).");
    return text;
}

function quantityOf(value) {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > MAX_QUANTITY) throw fail("Quantité invalide (nombre entier entre 1 et 1 000 000).");
    return n;
}

// Identifiant Discord (chiffres) ; lettres acceptées pour les tests
const validId = (id) => /^[A-Za-z0-9_]{1,32}$/.test(String(id));

function registerPanelStaffRoutes(app, { panelAuth, client, directory }) {
    const moderation = client.panelModeration || createModeration(client);

    // Grade minimum pour une route (vérifié à chaque appel)
    const need = (permission) => (req, res, next) => {
        if (!can(req.grade, permission)) {
            return res.status(403).json({ error: "Ton grade ne permet pas cette action.", code: "forbidden" });
        }
        next();
    };

    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof panelStaff.StaffError || error instanceof inv.InventoryError || error instanceof bank.BankError
                || error instanceof company.CompanyError || error instanceof licences.LicenceError || error instanceof illegal.IllegalError) {
                return res.status(400).json({ error: error.message });
            }
            console.error("❌ Erreur staff panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };

    // Nom du staff (pseudo du serveur) pour l'historique
    async function staffName(req) {
        const m = await directory.member(req.discordId).catch(() => null);
        return m?.displayName || m?.username || req.discordId;
    }

    // Cible d'une action : l'identifiant doit ressembler à un identifiant Discord
    function targetOf(req) {
        const id = String(req.params.id);
        if (!validId(id)) throw fail("Joueur introuvable.");
        return id;
    }

    // Nom affiché d'un joueur dans l'historique (RP sinon Discord)
    async function targetName(discordId) {
        const character = inv.getCharacter(discordId);
        if (character) return inv.fullName(character);
        const player = bank.getPlayer(discordId);
        if (player) return bank.fullName(player);
        const m = await directory.member(discordId).catch(() => null);
        return m?.displayName || m?.username || String(discordId);
    }

    // Log Discord + historique du panel
    async function done(req, { action, targetId, title, fields = [], details = "", color }) {
        panelStaff.record({
            staffId: req.discordId,
            staffName: await staffName(req),
            action,
            targetId,
            targetName: targetId ? await targetName(targetId) : "",
            details
        });
        await sendLog(client, { title, memberId: targetId, staffId: req.discordId, fields, color });
    }

    // Une ligne de résultat de recherche
    async function playerRow(discordId, member) {
        const m = member === undefined ? await directory.member(discordId).catch(() => null) : member;
        const character = inv.getCharacter(discordId);
        const player = bank.getPlayer(discordId);
        return {
            id: String(discordId),
            displayName: m?.displayName || null,
            username: m?.username || null,
            avatar: m?.avatar || null,
            onServer: Boolean(m),
            rpName: character ? inv.fullName(character) : player ? bank.fullName(player) : null,
            hasCharacter: Boolean(character),
            phone: player?.phone_number || null
        };
    }

    /* ---------- Recherche et fiche ---------- */

    app.get("/api/panel/staff/players", panelAuth, need("players"), handle(async (req, res) => {
        const q = String(req.query.q || "").trim().slice(0, 50);
        const ids = new Map(); // id => membre Discord (ou undefined : à charger)

        if (q.length >= 2) {
            const like = `%${q.replace(/[%_]/g, "")}%`;
            // Nom RP du personnage ou du téléphone, numéro de téléphone
            for (const row of db.prepare(`
                SELECT discord_id FROM characters WHERE (first_name || ' ' || last_name) LIKE ? OR last_name LIKE ?
                LIMIT 25`).all(like, like)) ids.set(row.discord_id, undefined);
            for (const row of db.prepare(`
                SELECT discord_id FROM players WHERE (first_name || ' ' || last_name) LIKE ? OR phone_number LIKE ?
                LIMIT 25`).all(like, like)) ids.set(row.discord_id, undefined);
            // Pseudo du serveur / nom d'utilisateur Discord
            for (const m of await directory.search(q).catch(() => [])) ids.set(m.id, m);
            // Identifiant Discord ou mention collée
            const raw = q.replace(/[<@!>]/g, "");
            if (validId(raw)) ids.set(raw, ids.get(raw));
        } else {
            // Sans recherche : les derniers personnages créés
            for (const row of db.prepare("SELECT discord_id FROM characters ORDER BY created_at DESC LIMIT 20").all()) {
                ids.set(row.discord_id, undefined);
            }
        }

        const rows = await Promise.all([...ids.entries()].slice(0, 30).map(([id, m]) => playerRow(id, m)));
        // Un identifiant inconnu partout n'est pas affiché
        res.json({ players: rows.filter((r) => r.onServer || r.rpName) });
    }));

    app.get("/api/panel/staff/players/:id", panelAuth, need("players"), handle(async (req, res) => {
        const id = targetOf(req);
        const row = await playerRow(id);
        const character = inv.getCharacter(id);
        const player = bank.getPlayer(id);
        const bankLink = bank.getCompanyFor(id);
        const rp = company.membershipOf(id);
        const ban = await moderation.banOf(id).catch(() => null);
        const grade = row.onServer ? await directory.staffGrade(id).catch(() => null) : null;
        const session = presence.stateOf(id);
        res.json({
            ...row,
            grade: grade ? { id: grade, label: GRADE_LABELS[grade] } : null,
            // Pointage « En session » + faim / soif
            session: { active: session.active, since: session.since, needs: session.needs, custody: session.custody, coma: session.coma },
            character: character
                ? {
                    fullName: inv.fullName(character),
                    sex: character.sex,
                    age: character.age,
                    nationality: character.nationality,
                    birthplace: character.birthplace,
                    createdAt: character.created_at
                }
                : null,
            phone: player
                ? {
                    number: player.phone_number,
                    holder: bank.fullName(player),
                    account: player.account_number,
                    buckmeUnlocked: Boolean(player.buckme_unlocked),
                    savingsUnlocked: Boolean(player.savings_unlocked),
                    currentBalance: player.current_balance,
                    savingsBalance: player.savings_balance,
                    createdAt: player.created_at
                }
                : null,
            buckmePro: bankLink
                ? {
                    name: bankLink.company.name,
                    account: bankLink.company.account_number,
                    balance: bankLink.company.balance,
                    role: bankLink.role
                }
                : null,
            company: rp
                ? {
                    id: rp.company.id,
                    name: rp.company.name,
                    role: rp.role,
                    employees: company.getEmployees(rp.company.id).length,
                    createdAt: rp.company.created_at,
                    sector: rp.company.sector || "",
                    sectorLabel: sectorLabel(rp.company.sector)
                }
                : null,
            // Licences médicales (délivrées par le staff au nom du gouvernement)
            licences: character ? licences.licencesOf(id) : null,
            healthOfficial: licences.isOfficial(id),
            illegalManager: illegal.isManager(id),
            inventory: panelInventory(id, { withImages: false }),
            // Ban Discord (null : pas banni)
            ban: ban ? { reason: ban.reason } : null,
            history: panelStaff.history({ targetId: id, limit: 20 }).map(historyOut)
        });
    }));

    app.get("/api/panel/staff/catalogue", panelAuth, need("inventory"), (req, res) => {
        res.json({
            // Familles et catégories dans l'ordre du menu, avec leur nombre d'objets
            groups: GROUPS.map((g) => ({
                id: g.id,
                name: g.name,
                categories: staffGive.categories().filter((c) => c.group === g.id).map((c) => ({ id: c.id, name: c.name, count: c.count }))
            })),
            items: ITEMS.filter((i) => !i.document && !i.serial).map((i) => ({
                id: i.id,
                name: i.name,
                category: categoryOf(i).name,
                categoryId: categoryOf(i).id,
                stackable: Boolean(i.stackable),
                cash: Boolean(i.cash),
                weight: i.weight || 0,
                icon: iconOf(i.id)
            }))
        });
    });

    app.get("/api/panel/staff/history", panelAuth, need("players"), handle(async (req, res) => {
        const target = req.query.target && validId(req.query.target) ? String(req.query.target) : null;
        res.json({ actions: panelStaff.history({ targetId: target, limit: 100 }).map(historyOut) });
    }));

    /* ---------- Inventaire staff (Modérateur et +) ---------- */

    const rpField = (id) => {
        const c = inv.getCharacter(id);
        return c ? { name: "🪪 Identité RP", value: inv.fullName(c), inline: true } : null;
    };
    const bagField = (id) => {
        const s = inv.summary(id);
        return { name: "🎒 Inventaire maintenant", value: `${inv.formatWeight(s.weight)} / ${inv.formatWeight(s.maxWeight)} · ${s.slots.length}/${s.maxSlots} cases`, inline: true };
    };

    app.post("/api/panel/staff/players/:id/inventory/add", panelAuth, need("inventory"), handle(async (req, res) => {
        const id = targetOf(req);
        const motif = motifOf(req.body);
        const item = getItem(String(req.body?.itemId || ""));
        if (!item) throw fail("Cet objet n'existe pas dans le catalogue.");
        const quantity = item.stackable ? quantityOf(req.body?.quantity) : quantityOf(req.body?.quantity ?? 1);
        const check = staffGive.preview(id, item.id, quantity);
        if (check.problem) throw fail(check.problem);
        inv.staffAdd({ discordId: id, itemId: item.id, quantity, staffId: req.discordId });
        const what = staffGive.label(item, quantity);
        await done(req, {
            action: "inventory_add", targetId: id, title: "➕ Objet donné par le staff", details: `${what} · ${motif}`,
            fields: [rpField(id), { name: "➕ Ajouté", value: what, inline: true }, bagField(id), { name: "📝 Motif", value: motif, inline: false }]
        });
        res.json({ ok: true, message: `${what} ajouté.`, inventory: panelInventory(id, { withImages: false }) });
    }));

    app.post("/api/panel/staff/players/:id/inventory/remove", panelAuth, need("inventory"), handle(async (req, res) => {
        const id = targetOf(req);
        const motif = motifOf(req.body);
        const item = getItem(String(req.body?.itemId || ""));
        if (!item) throw fail("Cet objet n'existe pas dans le catalogue.");
        const quantity = quantityOf(req.body?.quantity);
        inv.staffRemove({ discordId: id, itemId: item.id, quantity, staffId: req.discordId });
        const what = staffGive.label(item, quantity);
        await done(req, {
            action: "inventory_remove", targetId: id, title: "➖ Objet retiré par le staff", details: `${what} · ${motif}`,
            fields: [rpField(id), { name: "➖ Retiré", value: what, inline: true }, bagField(id), { name: "📝 Motif", value: motif, inline: false }]
        });
        res.json({ ok: true, message: `${what} retiré.`, inventory: panelInventory(id, { withImages: false }) });
    }));

    app.post("/api/panel/staff/players/:id/inventory/clear", panelAuth, need("inventory"), handle(async (req, res) => {
        const id = targetOf(req);
        const motif = motifOf(req.body);
        const { removed } = inv.staffClear({ discordId: id, staffId: req.discordId });
        const list = removed.length
            ? removed.slice(0, 20).map((s) => staffGive.label(s.item, s.quantity)).join("\n") + (removed.length > 20 ? `\n… et ${removed.length - 20} autres` : "")
            : "Inventaire déjà vide";
        await done(req, {
            action: "inventory_clear", targetId: id, title: "🧹 Inventaire vidé par le staff", details: `${removed.length} case(s) · ${motif}`,
            color: ui.COLORS.warning,
            fields: [rpField(id), { name: "🗑️ Retiré", value: list.slice(0, 1000), inline: false }, { name: "📝 Motif", value: motif, inline: false }]
        });
        res.json({ ok: true, message: `Inventaire vidé (${removed.length} case${removed.length > 1 ? "s" : ""}).`, inventory: panelInventory(id, { withImages: false }) });
    }));

    app.post("/api/panel/staff/players/:id/character/reset", panelAuth, need("inventory"), handle(async (req, res) => {
        const id = targetOf(req);
        const motif = motifOf(req.body);
        const { character: old, company: lost } = company.resetCharacter({ discordId: id, staffId: req.discordId, reason: motif });
        presence.forget(id);
        const companyText = companyResetText(lost);
        await done(req, {
            action: "character_reset", targetId: id, title: "♻️ Personnage réinitialisé",
            details: `${inv.fullName(old)}${companyText ? ` · ${companyText}` : ""} · ${motif}`,
            color: ui.COLORS.warning,
            fields: [
                { name: "🪪 Ancienne identité RP", value: inv.fullName(old), inline: true },
                companyText ? { name: "🏢 Entreprise", value: companyText, inline: false } : null,
                { name: "📝 Motif", value: motif, inline: false }
            ]
        });
        res.json({
            ok: true,
            message: `Personnage réinitialisé : le joueur peut en recréer un.${companyText ? ` ${companyText}.` : ""}`
        });
    }));

    /* ---------- Téléphone (Modérateur et +) ---------- */

    app.post("/api/panel/staff/players/:id/phone/reset", panelAuth, need("phone"), handle(async (req, res) => {
        const id = targetOf(req);
        const motif = motifOf(req.body);
        const { player: old, company: lostCompany } = bank.resetPlayer(id);
        await done(req, {
            action: "phone_reset", targetId: id, title: "♻️ Réinitialisation du téléphone",
            details: `${old.phone_number} · ${money(old.current_balance + old.savings_balance)} perdus · ${motif}`,
            color: ui.COLORS.warning,
            fields: [
                { name: "🪪 Ancienne identité RP", value: bank.fullName(old), inline: true },
                { name: "☎️ Ancien numéro", value: old.phone_number, inline: true },
                { name: "🏦 Ancien compte", value: spaced(old.account_number), inline: false },
                { name: "💸 Argent perdu", value: `${money(old.current_balance)} (courant) + ${money(old.savings_balance)} (épargne)`, inline: false },
                lostCompany ? { name: "🏢 Retiré de l'entreprise", value: lostCompany.name, inline: false } : null,
                { name: "📝 Motif", value: motif, inline: false }
            ]
        });
        res.json({ ok: true, message: "Téléphone remis à zéro. Un nouveau numéro lui sera attribué à sa prochaine connexion au panel." });
    }));

    /* ---------- Cellule, menottes et coma (Modérateur et +) : libérer un joueur bloqué à tort ---------- */

    app.post("/api/panel/staff/players/:id/custody/release", panelAuth, need("phone"), handle(async (req, res) => {
        const id = targetOf(req);
        const motif = motifOf(req.body);
        const cuffed = custody.uncuffByStaff(id);
        const awake = coma.releaseByStaff(id, req.discordId);
        if (custody.jailOf(id)) custody.release({ targetId: id, staffId: req.discordId });
        else if (!cuffed && !awake) throw new company.CompanyError("Ce joueur n'est ni en cellule, ni menotté, ni dans le coma.");
        await done(req, {
            action: "custody_release", targetId: id, title: "🔓 Joueur libéré (cellule, menottes ou coma)", details: motif,
            fields: [{ name: "📝 Motif", value: motif, inline: false }]
        });
        res.json({ ok: true, message: "Le joueur est libre : son panel est débloqué." });
    }));

    /* ---------- Entreprise RP (Resp. staff et +, comme /entreprise creer) ---------- */

    app.post("/api/panel/staff/players/:id/company/create", panelAuth, need("company"), handle(async (req, res) => {
        const id = targetOf(req);
        const created = company.createCompany({ bossId: id, name: req.body?.name, staffId: req.discordId, sector: req.body?.sector || "" });
        const sector = getSector(created.sector);
        const extra = sector?.id === "hospital"
            ? "• l'espace **Hôpital** : attribue un poste à chacun (directeur, médecin, infirmier, ambulancier, secrétaire)\n" +
              "• médecins et infirmiers doivent avoir leur licence pour soigner (délivrée par le gouvernement)\n"
            : "";
        await sendDm(client, id, { embeds: [ui.success(
            `${sector ? sector.emoji : "🏢"} Ton entreprise est ouverte !`,
            `Tu es le patron de **${created.name}**${sector ? ` (secteur : ${sector.name})` : ""}.\n\n` +
            "Gère-la depuis le panel, onglet **Métiers** :\n" +
            "• ouvrir ou fermer le service\n" +
            "• le stock, ton équipe et les candidatures (CV) des joueurs\n" + extra
        )] });
        await done(req, {
            action: "company_create", targetId: id, title: "🏗️ Entreprise créée", details: sector ? `${created.name} · ${sector.name}` : created.name,
            fields: [
                { name: "🏢 Entreprise", value: `${created.name} (#${created.id})`, inline: true },
                { name: "🏷️ Secteur", value: sectorLabel(created.sector), inline: true },
                { name: "📦 Stockage", value: `${inv.formatWeight(company.MAX_WEIGHT)} maximum`, inline: true }
            ]
        });
        res.json({ ok: true, message: `« ${created.name} » est créée (${sectorLabel(created.sector)}) : le joueur en est le patron.` });
    }));

    // Secteurs proposés à la création
    app.get("/api/panel/staff/sectors", panelAuth, need("players"), (req, res) => {
        res.json({ sectors: SECTORS.map((s) => ({ id: s.id, name: s.name, icon: s.icon || "briefcase", description: s.description, unique: Boolean(s.unique) })) });
    });

    /* ---------- Licences médicales (au nom du gouvernement) ---------- */

    app.post("/api/panel/staff/players/:id/licences", panelAuth, need("company"), handle(async (req, res) => {
        const id = targetOf(req);
        const out = licences.apply({ discordId: id, kind: req.body?.kind, action: req.body?.action, motif: req.body?.motif, actorId: req.discordId });
        await sendDm(client, id, { embeds: [ui.info(out.info.title, out.dm)] }).catch(() => false);
        await done(req, {
            action: `licence_${req.body.action}`, targetId: id, title: out.info.title,
            details: `${out.kind.short} n° ${out.lic.number}${out.motif ? ` · ${out.motif}` : ""}`,
            fields: [
                { name: "📄 Document", value: `${out.kind.title} (n° ${out.lic.number})`, inline: false },
                out.motif ? { name: "📝 Motif", value: out.motif, inline: false } : null
            ].filter(Boolean)
        });
        res.json({ ok: true, message: `${out.kind.short} ${out.info.done}.`, licences: licences.licencesOf(id), healthOfficial: licences.isOfficial(id) });
    }));

    // Agent du gouvernement (Département de la Santé) : peut délivrer et retirer les licences depuis Métiers
    app.post("/api/panel/staff/players/:id/health-official", panelAuth, need("company"), handle(async (req, res) => {
        const id = targetOf(req);
        const on = licences.setOfficial({ discordId: id, on: Boolean(req.body?.on), staffId: req.discordId });
        if (on) {
            await sendDm(client, id, { embeds: [uiCare.info("🏛️ Département de la Santé", "Tu es nommé agent du gouvernement à la Santé.\nTu délivres, suspends et retires les licences médicales depuis le panel, onglet **Métiers**.")] }).catch(() => false);
        }
        await done(req, {
            action: on ? "health_official_add" : "health_official_remove", targetId: id,
            title: on ? "🏛️ Agent de la Santé nommé" : "🏛️ Agent de la Santé retiré", details: ""
        });
        res.json({ ok: true, message: on ? "Il est maintenant agent du gouvernement à la Santé." : "Il n'est plus agent du gouvernement.", licences: licences.licencesOf(id), healthOfficial: on });
    }));

    // Gérant illégal : commande les tablettes à l'étranger et les revend (Métiers → Illégal)
    app.post("/api/panel/staff/players/:id/illegal-manager", panelAuth, need("company"), handle(async (req, res) => {
        const id = targetOf(req);
        const on = illegal.setManager({ discordId: id, on: Boolean(req.body?.on), staffId: req.discordId });
        if (on) {
            await sendDm(client, id, { embeds: [uiNetwork.info("🕶️ Gérant illégal", "Tu es nommé **gérant illégal**.\nDepuis le panel, onglet **Métiers → Illégal**, tu commandes des tablettes à l'étranger (payées en liquide) et tu les revends aux joueurs au prix que tu veux.")] }).catch(() => false);
        }
        await done(req, {
            action: on ? "illegal_manager_add" : "illegal_manager_remove", targetId: id,
            title: on ? "🕶️ Gérant illégal nommé" : "🕶️ Gérant illégal retiré", details: ""
        });
        res.json({ ok: true, message: on ? "Il est maintenant gérant illégal." : "Il n'est plus gérant illégal.", illegalManager: on });
    }));

    // Vue staff de l'illégal : gérants, réglages (prix, délais, plafonds), journal
    app.get("/api/panel/staff/illegal", panelAuth, need("players"), handle(async (req, res) => {
        res.json({
            managers: illegal.listManagers(),
            settings: illegal.settings(),
            prices: supply.supplyItems(),
            businesses: require("../illegal/businesses").businessList(),
            factions: factions.listFactions().map((f) => ({ ...f, list: factions.members(f.id) })),
            log: illegal.journal({ limit: 100 }),
            test: illegal.isTest(req.discordId),
            manager: illegal.isManager(req.discordId)
        });
    }));

    app.post("/api/panel/staff/illegal/settings", panelAuth, need("company"), handle(async (req, res) => {
        const changed = illegal.setSettings({ values: req.body?.values, staffId: req.discordId });
        if (changed.length) {
            await done(req, { action: "illegal_settings", title: "🕶️ Réglages de l'illégal modifiés", details: changed.join(" · "),
                fields: [{ name: "Changements", value: changed.join("\n").slice(0, 1000), inline: false }] });
        }
        res.json({ ok: true, message: changed.length ? "Réglages enregistrés." : "Rien n'a changé.", settings: illegal.settings() });
    }));

    app.get("/api/panel/staff/farm", panelAuth, need("players"), handle(async (req, res) => {
        res.json({ settings: farm.settings(), prices: farmInvoices.prices(), farms: livestock.staffFarms(), species: livestock.SPECIES.map((s) => ({ id: s.id, name: s.name, emoji: s.emoji })) });
    }));

    app.post("/api/panel/staff/farm/settings", panelAuth, need("company"), handle(async (req, res) => {
        const changed = farm.setSettings({ values: req.body?.values });
        if (changed.length) {
            await done(req, { action: "farm_settings", title: "🚜 Réglages des fermes modifiés", details: changed.join(" · "),
                fields: [{ name: "Changements", value: changed.join("\n").slice(0, 1000), inline: false }] });
        }
        res.json({ ok: true, message: changed.length ? "Réglages enregistrés." : "Rien n'a changé.", settings: farm.settings() });
    }));

    app.post("/api/panel/staff/farm/animals", panelAuth, need("company"), handle(async (req, res) => {
        const b = req.body || {};
        const out = livestock.staffGive({ companyId: b.companyId, species: b.species, count: b.count, adult: b.adult !== false });
        const n = Number(b.count);
        await done(req, { action: "farm_animals", title: "🐄 Troupeau d'une ferme modifié", details: `${out.company} : ${n > 0 ? "+" : ""}${n} ${out.name.toLowerCase()} (${out.count} maintenant)`,
            fields: [{ name: "Ferme", value: out.company, inline: true }, { name: "Bêtes", value: `${n > 0 ? "+" : ""}${n} ${out.name.toLowerCase()}`, inline: true }] });
        res.json({ ok: true, message: `${out.company} : ${out.count} ${out.name.toLowerCase()} maintenant.`, farms: livestock.staffFarms() });
    }));

    app.post("/api/panel/staff/farm/prices", panelAuth, need("company"), handle(async (req, res) => {
        const changed = farmInvoices.setPrices({ values: req.body?.values });
        if (changed.length) {
            await done(req, { action: "farm_prices", title: "🚜 Prix conseillés des fermes modifiés", details: changed.join(" · "),
                fields: [{ name: "Changements", value: changed.join("\n").slice(0, 1000), inline: false }] });
        }
        res.json({ ok: true, message: changed.length ? "Prix enregistrés." : "Rien n'a changé.", prices: farmInvoices.prices() });
    }));

    app.get("/api/panel/staff/metal", panelAuth, need("players"), handle(async (req, res) => {
        res.json({ settings: metal.settings(), prices: farmInvoices.prices(metal.SECTOR) });
    }));

    app.post("/api/panel/staff/metal/settings", panelAuth, need("company"), handle(async (req, res) => {
        const changed = metal.setSettings({ values: req.body?.values });
        if (changed.length) {
            await done(req, { action: "metal_settings", title: "🏭 Réglages des métallurgies modifiés", details: changed.join(" · "),
                fields: [{ name: "Changements", value: changed.join("\n").slice(0, 1000), inline: false }] });
        }
        res.json({ ok: true, message: changed.length ? "Réglages enregistrés." : "Rien n'a changé.", settings: metal.settings() });
    }));

    app.post("/api/panel/staff/metal/prices", panelAuth, need("company"), handle(async (req, res) => {
        const changed = farmInvoices.setPrices({ values: req.body?.values, sector: metal.SECTOR });
        if (changed.length) {
            await done(req, { action: "metal_prices", title: "🏭 Prix conseillés des métallurgies modifiés", details: changed.join(" · "),
                fields: [{ name: "Changements", value: changed.join("\n").slice(0, 1000), inline: false }] });
        }
        res.json({ ok: true, message: changed.length ? "Prix enregistrés." : "Rien n'a changé.", prices: farmInvoices.prices(metal.SECTOR) });
    }));

    app.get("/api/panel/staff/fastfood", panelAuth, need("players"), handle(async (req, res) => {
        res.json({ settings: fastfood.settings() });
    }));

    app.post("/api/panel/staff/fastfood/settings", panelAuth, need("company"), handle(async (req, res) => {
        const changed = fastfood.setSettings({ values: req.body?.values });
        if (changed.length) {
            await done(req, { action: "fastfood_settings", title: "🍔 Réglages des fast-foods modifiés", details: changed.join(" · "),
                fields: [{ name: "Changements", value: changed.join("\n").slice(0, 1000), inline: false }] });
        }
        res.json({ ok: true, message: changed.length ? "Réglages enregistrés." : "Rien n'a changé.", settings: fastfood.settings() });
    }));

    // Concessionnaires : réglages, prix conseillés, registre des véhicules vendus
    app.get("/api/panel/staff/dealership", panelAuth, need("players"), handle(async (req, res) => {
        res.json({ settings: dealership.settings(), prices: dealership.advisedList() });
    }));

    app.get("/api/panel/staff/dealership/registry", panelAuth, need("players"), handle(async (req, res) => {
        res.json({ vehicles: vehicles.registry({ query: req.query.q }) });
    }));

    app.post("/api/panel/staff/dealership/settings", panelAuth, need("company"), handle(async (req, res) => {
        const changed = dealership.setSettings({ values: req.body?.values });
        if (changed.length) {
            await done(req, { action: "dealer_settings", title: "🚗 Réglages des concessionnaires modifiés", details: changed.join(" · "),
                fields: [{ name: "Changements", value: changed.join("\n").slice(0, 1000), inline: false }] });
        }
        res.json({ ok: true, message: changed.length ? "Réglages enregistrés." : "Rien n'a changé.", settings: dealership.settings() });
    }));

    app.post("/api/panel/staff/dealership/prices", panelAuth, need("company"), handle(async (req, res) => {
        const changed = dealership.setAdvisedPrices({ values: req.body?.values });
        if (changed.length) {
            await done(req, { action: "dealer_prices", title: "🚗 Prix conseillés des véhicules modifiés", details: changed.join(" · ").slice(0, 1000),
                fields: [{ name: "Changements", value: changed.join("\n").slice(0, 1000), inline: false }] });
        }
        res.json({ ok: true, message: changed.length ? "Prix enregistrés." : "Rien n'a changé.", prices: dealership.advisedList() });
    }));

    // Immobilier : tous les biens (à valider, à ajouter, à reprendre) et les réglages
    const estateStaff = () => ({ settings: realestate.settings(), properties: realestate.staffList(), types: Object.entries(realestate.TYPES).map(([id, t]) => ({ id, ...t })) });

    app.get("/api/panel/staff/realestate", panelAuth, need("players"), handle(async (req, res) => {
        res.json(estateStaff());
    }));

    app.post("/api/panel/staff/realestate/settings", panelAuth, need("company"), handle(async (req, res) => {
        const changed = realestate.setSettings({ values: req.body?.values });
        if (changed.length) {
            await done(req, { action: "estate_settings", title: "🏠 Réglages de l'immobilier modifiés", details: changed.join(" · "),
                fields: [{ name: "Changements", value: changed.join("\n").slice(0, 1000), inline: false }] });
        }
        res.json({ ok: true, message: changed.length ? "Réglages enregistrés." : "Rien n'a changé.", ...estateStaff() });
    }));

    // Sans id : nouveau bien. Champs absents = inchangés.
    app.post("/api/panel/staff/realestate/properties", panelAuth, need("company"), handle(async (req, res) => {
        const { id, name, area, type, price, slots, kg, places, confirmed, hidden, note, description } = req.body || {};
        const p = realestate.saveProperty({ id, name, area, type, price, slots, kg, places, confirmed, hidden, note, description });
        const status = `${p.confirmed ? "Validé" : "À vérifier"}${p.hidden ? ", retiré" : ""}`;
        await done(req, { action: p.created ? "estate_add" : "estate_edit", title: p.created ? "🏠 Bien ajouté" : "🏠 Bien modifié", details: `${p.name}, ${p.area} (${status})`,
            fields: [{ name: "Bien", value: `${p.name}, ${p.area}`, inline: true }, { name: "État", value: status, inline: true }] });
        res.json({ ok: true, message: `${p.name} : ${p.created ? "ajouté" : "enregistré"}.`, ...estateStaff() });
    }));

    app.post("/api/panel/staff/realestate/properties/:id/take-back", panelAuth, need("company"), handle(async (req, res) => {
        const motif = motifOf(req.body);
        const out = realestate.takeBack({ propertyId: req.params.id, reason: motif });
        await done(req, { action: "estate_take_back", targetId: out.occupantId || undefined, title: "🏛️ Bien repris par le gouvernement", details: `${out.name} (${out.owner}) : ${motif}`,
            fields: [{ name: "Bien", value: out.name, inline: true }, { name: "Était à", value: out.owner, inline: true }, { name: "Motif", value: motif, inline: false }] });
        res.json({ ok: true, message: `${out.name} est de retour au gouvernement.`, ...estateStaff() });
    }));

    // Commerce entre entreprises : livraisons, grossiste, prix conseillés par secteur
    const tradeStaff = () => ({ settings: trade.settings(), sectors: trade.pricedSectors() });

    app.get("/api/panel/staff/trade", panelAuth, need("players"), handle(async (req, res) => {
        res.json(tradeStaff());
    }));

    app.post("/api/panel/staff/trade/:op", panelAuth, need("company"), handle(async (req, res) => {
        const { sector, values } = req.body || {};
        const prices = req.params.op === "prices";
        if (!prices && req.params.op !== "settings") return res.status(404).json({ error: "Action inconnue." });
        const changed = prices ? trade.setPrices({ sector: String(sector || ""), values }) : trade.setSettings({ values });
        if (changed.length) {
            await done(req, { action: prices ? "trade_prices" : "trade_settings", title: prices ? "🛒 Prix conseillés des entreprises modifiés" : "🚚 Réglages des commandes entre entreprises modifiés",
                details: changed.join(" · ").slice(0, 1000), fields: [{ name: "Changements", value: changed.join("\n").slice(0, 1000), inline: false }] });
        }
        res.json({ ok: true, message: changed.length ? "C'est enregistré." : "Rien n'a changé.", ...tradeStaff() });
    }));

    app.post("/api/panel/staff/illegal/prices", panelAuth, need("company"), handle(async (req, res) => {
        const changed = supply.setPrices({ values: req.body?.values, staffId: req.discordId });
        if (changed.length) {
            await done(req, { action: "illegal_prices", title: "🕶️ Prix d'import modifiés", details: changed.join(" · "),
                fields: [{ name: "Changements", value: changed.join("\n").slice(0, 1000), inline: false }] });
        }
        res.json({ ok: true, message: changed.length ? "Prix enregistrés." : "Rien n'a changé.", prices: supply.supplyItems() });
    }));

    // Vente de drogue par secteur : les ventes pour tout le staff, l'économie pour les responsables
    app.get("/api/panel/staff/street", panelAuth, need("players"), handle(async (req, res) => {
        res.json({ sales: street.recentSales(), ...(can(req.grade, "company") ? street.staffView() : {}) });
    }));

    app.post("/api/panel/staff/street/cells", panelAuth, need("company"), handle(async (req, res) => {
        const changed = street.setCells({ sector: req.body?.sector, cells: req.body?.cells, staffId: req.discordId });
        if (changed.length) {
            await done(req, { action: "street_prices", title: "💊 Prix de rue modifiés", details: changed.join(" · ").slice(0, 1000),
                fields: [{ name: "Changements", value: changed.join("\n").slice(0, 1000), inline: false }] });
        }
        res.json({ ok: true, message: changed.length ? "Secteur enregistré." : "Rien n'a changé.", ...street.staffView() });
    }));

    app.post("/api/panel/staff/street/event", panelAuth, need("company"), handle(async (req, res) => {
        const { sector, end, kind, label, pricePct, demand, minutes } = req.body || {};
        const note = end
            ? street.endEvent({ sector, staffId: req.discordId })
            : street.setEvent({ sector, kind, label, pricePct, demand, minutes, staffId: req.discordId });
        await done(req, { action: end ? "street_event_end" : "street_event", title: end ? "💊 Fin d'événement dans un secteur" : "💊 Événement dans un secteur", details: note,
            fields: [{ name: "Secteur", value: note, inline: false }] });
        res.json({ ok: true, message: end ? "Événement terminé." : "Événement lancé.", ...street.staffView() });
    }));

    // Braquages en cours et récents ; arrêter et rouvrir un lieu (responsables)
    app.get("/api/panel/staff/heists", panelAuth, need("players"), handle(async (req, res) => {
        res.json({ ...heist.staffView(), cars: contacts.staffView() });
    }));

    app.post("/api/panel/staff/heists", panelAuth, need("company"), handle(async (req, res) => {
        const { stop, reopen, stopCar } = req.body || {};
        if (stopCar) {
            const car = contacts.staffStop({ jobId: stopCar, staffId: req.discordId });
            await done(req, { action: "car_stop", title: "🚗 Vol de véhicule arrêté", details: car, fields: [{ name: "Véhicule", value: car, inline: true }] });
            return res.json({ ok: true, message: "Vol arrêté.", cars: contacts.staffView() });
        }
        const place = stop ? placeOf(heist.staffStop({ heistId: stop, staffId: req.discordId }).place).name : heist.staffReopen({ place: reopen, staffId: req.discordId });
        await done(req, { action: stop ? "heist_stop" : "heist_reopen", title: stop ? "🏦 Braquage arrêté" : "🏦 Lieu de braquage rouvert", details: place,
            fields: [{ name: "Lieu", value: place, inline: false }] });
        res.json({ ok: true, message: stop ? "Coup arrêté." : "Lieu rouvert.", ...heist.staffView() });
    }));

    // Mode test : le staff teste la tablette (gérant ou joueur) sans attente ni paiement
    app.post("/api/panel/staff/illegal/test", panelAuth, need("company"), handle(async (req, res) => {
        const out = illegal.setTest({ discordId: req.discordId, on: Boolean(req.body?.on) });
        await done(req, { action: out.on ? "illegal_test_on" : "illegal_test_off", targetId: req.discordId,
            title: out.on ? "🧪 Tablette illégale : mode test activé" : "🧪 Tablette illégale : mode test arrêté",
            details: out.on ? "" : `${out.removed} tablette(s) de test retirée(s)` });
        res.json({ ok: true, message: out.on
            ? "Mode test activé : commandes gratuites et immédiates, tablette ouverte même hors session."
            : `Mode test arrêté${out.removed ? ` : ${out.removed} tablette(s) de test retirée(s)` : ""}.`, test: out.on });
    }));

    app.post("/api/panel/staff/illegal/test/tablet", panelAuth, need("company"), handle(async (req, res) => {
        illegal.giveTestTablet(req.discordId);
        res.json({ ok: true, message: "Tablette de test ajoutée à ton inventaire." });
    }));

    app.post("/api/panel/staff/illegal/test/kit", panelAuth, need("company"), handle(async (req, res) => {
        const out = illegal.giveTestKit(req.discordId, String(req.body?.business || ""));
        res.json({ ok: true, message: `Matières « ${out.business} » ajoutées dans ${out.place}.`, items: out.items });
    }));

    app.post("/api/panel/staff/illegal/factions/:fid/dissolve", panelAuth, need("company"), handle(async (req, res) => {
        const motif = motifOf(req.body);
        const out = factions.staffDissolve({ factionId: req.params.fid, staffId: req.discordId, reason: motif });
        for (const m of out.members) {
            await sendDm(client, m.id, { embeds: [uiNetwork.info("🕶️ Faction dissoute", `Le staff a dissous la faction **${out.faction.name}**.`)] }).catch(() => false);
        }
        await done(req, { action: "illegal_faction_dissolve", title: "🕶️ Faction illégale dissoute", details: `${out.faction.name} · ${motif}`,
            fields: [{ name: "Faction", value: out.faction.name, inline: true }, { name: "Membres", value: String(out.members.length), inline: true }, { name: "Motif", value: motif, inline: false }] });
        res.json({ ok: true, message: `Faction « ${out.faction.name} » dissoute.` });
    }));

    /* ---------- Entreprise RP en détail (Modérateur et + pour voir, Resp. staff et + pour agir) ---------- */

    function companyOf(req) {
        const c = company.getCompany(Number(req.params.companyId));
        if (!c) throw fail("Cette entreprise n'existe plus.");
        return c;
    }

    app.get("/api/panel/staff/companies/:companyId", panelAuth, need("players"), handle(async (req, res) => {
        const c = companyOf(req);
        const stock = company.stockSummary(c.id);
        const employees = company.getEmployees(c.id);
        const names = new Map();
        const nameOf = async (id) => {
            if (!id) return null;
            if (!names.has(id)) names.set(id, await targetName(id));
            return names.get(id);
        };
        const logs = company.getLogs(c.id, 50);
        res.json({
            id: c.id,
            name: c.name,
            sector: c.sector || "",
            sectorLabel: sectorLabel(c.sector),
            boss: { id: c.boss_id, name: await nameOf(c.boss_id) },
            createdAt: c.created_at,
            createdBy: c.created_by ? { id: c.created_by, name: await nameOf(c.created_by) } : null,
            withdrawOpen: Boolean(c.withdraw_open),
            employees: await Promise.all(employees.map(async (e) => ({
                id: e.discord_id,
                name: await nameOf(e.discord_id),
                hiredAt: e.hired_at,
                hiredBy: e.hired_by ? await nameOf(e.hired_by) : null
            }))),
            maxEmployees: company.MAX_EMPLOYEES,
            stock: {
                weight: stock.weight,
                maxWeight: stock.maxWeight,
                slots: stock.slots.map((row) => ({
                    id: row.id,
                    itemId: row.item_id,
                    name: row.item.name,
                    quantity: row.quantity,
                    cash: Boolean(row.item.cash),
                    weight: inv.rowWeight(row.item_id, row.quantity),
                    icon: iconOf(row.item_id)
                }))
            },
            logs: await Promise.all(logs.map(async (l) => ({
                id: l.id,
                action: l.action,
                actor: await nameOf(l.actor_id),
                target: await nameOf(l.target_id),
                item: l.item_id ? getItem(l.item_id)?.name || l.item_id : "",
                quantity: l.quantity,
                note: l.note,
                at: l.at
            })))
        });
    }));

    // Fermer : comme /entreprise fermer (stock perdu, employés licenciés). Le nom doit être retapé.
    app.post("/api/panel/staff/companies/:companyId/close", panelAuth, need("company"), handle(async (req, res) => {
        const c = companyOf(req);
        const motif = motifOf(req.body);
        const typed = String(req.body?.confirmName || "").trim().toLowerCase();
        if (typed !== c.name.toLowerCase()) throw fail("Recopie exactement le nom de l'entreprise pour confirmer.");
        const { company: closed, stock, employees } = company.deleteCompany({ companyId: c.id, staffId: req.discordId, reason: motif });
        const lost = stock.map((row) => `${row.item.emoji || ""} ${row.item.name} x${row.quantity}`.trim()).join("\n").slice(0, 1000) || "Stockage vide";
        const dm = (text) => ({ embeds: [uiJobs.info("🏢 Entreprise fermée", text)] });
        await sendDm(client, closed.boss_id, dm(`Le staff a fermé ton entreprise **${closed.name}**.\nMotif : ${motif}`));
        await Promise.all(employees.map((e) => sendDm(client, e.discord_id,
            dm(`L'entreprise **${closed.name}** a été fermée par le staff : tu n'y travailles plus.`))));
        await done(req, {
            action: "company_close", targetId: closed.boss_id, title: "🗑️ Entreprise fermée",
            details: `${closed.name} · ${employees.length} employé(s) licencié(s) · ${motif}`,
            color: ui.COLORS.warning,
            fields: [
                { name: "🏢 Entreprise", value: `${closed.name} (#${closed.id})`, inline: true },
                { name: "👷 Employés licenciés", value: String(employees.length), inline: true },
                { name: "🗑️ Stock perdu", value: lost, inline: false },
                { name: "📝 Motif", value: motif, inline: false }
            ]
        });
        res.json({ ok: true, message: `« ${closed.name} » est fermée : stock supprimé, ${employees.length} employé(s) licencié(s).` });
    }));

    app.post("/api/panel/staff/companies/:companyId/hire", panelAuth, need("company"), handle(async (req, res) => {
        const c = companyOf(req);
        const employeeId = String(req.body?.employeeId || "");
        if (!validId(employeeId)) throw fail("Choisis un joueur.");
        company.staffHire({ companyId: c.id, employeeId, staffId: req.discordId });
        const who = await targetName(employeeId);
        await sendDm(client, employeeId, { embeds: [uiJobs.success("🏢 Nouvel emploi", `Le staff t'a ajouté à l'entreprise **${c.name}**. Ouvre l'onglet Métiers du panel.`)] });
        await done(req, {
            action: "company_hire", targetId: employeeId, title: "👷 Embauche par le staff", details: c.name,
            fields: [{ name: "🏢 Entreprise", value: `${c.name} (#${c.id})`, inline: true }]
        });
        res.json({ ok: true, message: `${who} travaille maintenant chez « ${c.name} ».` });
    }));

    // Renommer (ex-/entreprise renommer)
    app.post("/api/panel/staff/companies/:companyId/rename", panelAuth, need("company"), handle(async (req, res) => {
        const c = companyOf(req);
        const old = c.name;
        const { company: renamed } = company.renameCompany({ companyId: c.id, name: req.body?.name, staffId: req.discordId });
        await done(req, {
            action: "company_rename", targetId: renamed.boss_id, title: "✏️ Entreprise renommée", details: `${old} → ${renamed.name}`,
            fields: [{ name: "🏢 Entreprise", value: `${old} → ${renamed.name} (#${renamed.id})`, inline: false }]
        });
        res.json({ ok: true, message: `« ${old} » s'appelle maintenant « ${renamed.name} ».` });
    }));

    // Changer de secteur d'activité (ex. une entreprise créée avant que son secteur existe)
    app.post("/api/panel/staff/companies/:companyId/sector", panelAuth, need("company"), handle(async (req, res) => {
        const c = companyOf(req);
        const { old, company: updated } = company.setSector({ companyId: c.id, sector: req.body?.sector || "", staffId: req.discordId });
        await done(req, {
            action: "company_sector", targetId: updated.boss_id, title: "🏷️ Secteur changé",
            details: `${updated.name} · ${sectorLabel(old)} → ${sectorLabel(updated.sector)}`,
            fields: [
                { name: "🏢 Entreprise", value: `${updated.name} (#${updated.id})`, inline: true },
                { name: "🏷️ Secteur", value: `${sectorLabel(old)} → ${sectorLabel(updated.sector)}`, inline: true }
            ]
        });
        res.json({ ok: true, message: `« ${updated.name} » est maintenant dans le secteur ${sectorLabel(updated.sector)}.` });
    }));

    // Changer de patron (ex-/entreprise changer-patron) : l'ancien reste employé par défaut
    app.post("/api/panel/staff/companies/:companyId/boss", panelAuth, need("company"), handle(async (req, res) => {
        const c = companyOf(req);
        const newBossId = String(req.body?.bossId || "");
        if (!validId(newBossId)) throw fail("Choisis le nouveau patron.");
        const keep = req.body?.keepOldBoss !== false;
        const { oldBossId, company: updated } = company.changeBoss({ companyId: c.id, newBossId, staffId: req.discordId, keepOldBoss: keep });
        const [who, oldWho] = [await targetName(newBossId), await targetName(oldBossId)];
        await sendDm(client, newBossId, { embeds: [uiJobs.success("👑 Tu es patron !", `Le staff t'a confié **${updated.name}**. Gère-la depuis l'onglet Métiers du panel.`)] });
        await sendDm(client, oldBossId, { embeds: [uiJobs.info("🏢 Changement de patron", `**${who}** dirige maintenant **${updated.name}**. ${keep ? "Tu restes employé." : "Tu ne fais plus partie de l'entreprise."}`)] });
        await done(req, {
            action: "company_boss", targetId: newBossId, title: "👑 Nouveau patron", details: `${updated.name} · ${oldWho} → ${who}`,
            fields: [
                { name: "🏢 Entreprise", value: `${updated.name} (#${updated.id})`, inline: true },
                { name: "👑 Patron", value: who, inline: true },
                { name: "↩️ Ancien patron", value: `${oldWho} (${keep ? "reste employé" : "parti"})`, inline: true }
            ]
        });
        res.json({ ok: true, message: `${who} dirige maintenant « ${updated.name} ».` });
    }));

    app.post("/api/panel/staff/companies/:companyId/fire", panelAuth, need("company"), handle(async (req, res) => {
        const c = companyOf(req);
        const employeeId = String(req.body?.employeeId || "");
        if (!validId(employeeId)) throw fail("Choisis un employé.");
        const motif = motifOf(req.body);
        company.staffFire({ companyId: c.id, employeeId, staffId: req.discordId, reason: motif });
        const who = await targetName(employeeId);
        await sendDm(client, employeeId, { embeds: [uiJobs.info("🏢 Licenciement", `Le staff t'a retiré de l'entreprise **${c.name}**.\nMotif : ${motif}`)] });
        await done(req, {
            action: "company_fire", targetId: employeeId, title: "🚪 Licenciement par le staff", details: `${c.name} · ${motif}`,
            color: ui.COLORS.warning,
            fields: [
                { name: "🏢 Entreprise", value: `${c.name} (#${c.id})`, inline: true },
                { name: "📝 Motif", value: motif, inline: false }
            ]
        });
        res.json({ ok: true, message: `${who} ne travaille plus chez « ${c.name} ».` });
    }));

    /* ---------- Banque (Resp. staff et +) ---------- */

    app.post("/api/panel/staff/players/:id/bank/buckme", panelAuth, need("bank"), handle(async (req, res) => {
        const id = targetOf(req);
        const open = Boolean(req.body?.open);
        const p = bank.setBuckmeUnlocked(id, open);
        await done(req, {
            action: open ? "buckme_open" : "buckme_close", targetId: id,
            title: open ? "🔓 Ouverture de compte Buckme" : "🔒 Fermeture de compte Buckme",
            fields: [
                { name: "🪪 Identité RP", value: bank.fullName(p), inline: true },
                { name: "🏦 Compte", value: spaced(p.account_number), inline: true }
            ]
        });
        res.json({ ok: true, message: open ? "Compte Buckme ouvert." : "Compte Buckme verrouillé." });
    }));

    app.post("/api/panel/staff/players/:id/bank/savings", panelAuth, need("bank"), handle(async (req, res) => {
        const id = targetOf(req);
        const open = Boolean(req.body?.open);
        const p = bank.setSavingsUnlocked(id, open);
        await done(req, {
            action: open ? "savings_open" : "savings_close", targetId: id,
            title: open ? "🐷 Ouverture de l'épargne" : "🔒 Fermeture de l'épargne",
            fields: [
                { name: "🪪 Identité RP", value: bank.fullName(p), inline: true },
                { name: "🐷 Solde épargne", value: money(p.savings_balance), inline: true }
            ]
        });
        res.json({ ok: true, message: open ? "Épargne déverrouillée." : "Épargne verrouillée." });
    }));

    app.post("/api/panel/staff/players/:id/bank/move", panelAuth, need("bank"), handle(async (req, res) => {
        const id = targetOf(req);
        const credit = Boolean(req.body?.credit);
        const amount = Number(String(req.body?.amount ?? "").replace(",", "."));
        if (!Number.isFinite(amount) || amount <= 0) throw fail("Montant invalide.");
        const cents = Math.round(amount * 100);
        const reason = String(req.body?.reason || "").trim().slice(0, 80) || null;
        // Compte courant du joueur, ou son compte Buckme Pro
        let accountNumber;
        if (req.body?.account === "pro") {
            const link = bank.getCompanyFor(id);
            if (!link) throw fail("Ce joueur n'a pas de compte Buckme Pro.");
            accountNumber = link.company.account_number;
        } else {
            const p = bank.getPlayer(id);
            if (!p) throw fail("Ce joueur n'a pas encore de téléphone : il doit d'abord créer son personnage sur le panel.");
            accountNumber = p.account_number;
        }
        const account = bank.staffMove({
            accountNumber, amountCents: cents, reason,
            staffId: req.discordId, staffName: await staffName(req), credit
        });
        const balance = bank.balanceOf(account);
        const ownerLabel = { player: "🪪 Titulaire", company: "🏢 Entreprise", imperial: "👑 Client Imperial" }[account.kind] || "🏦 Compte";
        await done(req, {
            action: credit ? "bank_credit" : "bank_debit", targetId: id,
            title: credit ? "💰 Dépôt Buckme" : "💸 Retrait Buckme",
            details: `${credit ? "+" : "-"}${money(cents)} · ${account.name}${reason ? ` · ${reason}` : ""}`,
            fields: [
                { name: ownerLabel, value: account.name, inline: true },
                { name: "🏦 Compte", value: spaced(account.row.account_number), inline: true },
                { name: credit ? "💰 Montant déposé" : "💸 Montant retiré", value: `**${money(cents)}**`, inline: false },
                { name: "📊 Nouveau solde", value: money(balance), inline: true },
                { name: "📝 Motif", value: reason || "Aucun motif précisé", inline: false }
            ]
        });
        res.json({ ok: true, message: `${credit ? "Dépôt" : "Retrait"} de ${money(cents)} effectué. Nouveau solde : ${money(balance)}.` });
    }));

    // Code Buckme Pro envoyé en MP au patron (montré au staff seulement si les MP sont fermés)
    async function sendCode(bossId, companyRow, code, title) {
        const embed = ui.themed("banque").card({
            title,
            description: "Ouvre **Buckme Pro** sur ton téléphone et tape ce code. Ne le partage avec personne.",
            fields: [
                { name: "🏢 Entreprise", value: companyRow.name, inline: true },
                { name: "🏦 Compte", value: spaced(companyRow.account_number), inline: true },
                { name: "🔑 Code d'accès", value: `||${code}||`, inline: true }
            ]
        });
        return sendDm(client, bossId, { embeds: [embed] });
    }

    app.post("/api/panel/staff/players/:id/bank/pro", panelAuth, need("bank"), handle(async (req, res) => {
        const id = targetOf(req);
        const name = String(req.body?.name || "").trim();
        if (name.length < 2) throw fail("Indique le nom de l'entreprise.");
        const { company: created, code } = bank.createCompany({ name, ownerId: id });
        const sent = await sendCode(id, created, code, "🏢 Ton compte Buckme Pro est ouvert");
        await done(req, {
            action: "pro_create", targetId: id, title: "🏢 Création d'un compte Buckme Pro", details: created.name,
            fields: [
                { name: "🏢 Entreprise", value: created.name, inline: true },
                { name: "🏦 Compte", value: spaced(created.account_number), inline: true }
            ]
        });
        res.json({
            ok: true,
            message: sent ? "Compte Buckme Pro créé. Code envoyé en MP au patron." : "Compte Buckme Pro créé. MP fermés : donne-lui ce code en privé.",
            code: sent ? null : code
        });
    }));

    app.post("/api/panel/staff/players/:id/bank/pro-code", panelAuth, need("bank"), handle(async (req, res) => {
        const id = targetOf(req);
        const link = bank.getCompanyFor(id);
        if (!link || link.role !== "boss") throw fail("Ce joueur n'est patron d'aucun compte Buckme Pro.");
        const { company: row, code } = bank.regenerateCode(link.company.account_number);
        const sent = await sendCode(row.owner_id, row, code, "🔑 Nouveau code Buckme Pro");
        await done(req, {
            action: "pro_code", targetId: id, title: "🔑 Nouveau code Buckme Pro", details: row.name,
            fields: [{ name: "🏢 Entreprise", value: row.name, inline: true }]
        });
        res.json({
            ok: true,
            message: sent ? "Nouveau code envoyé en MP au patron. L'ancien ne marche plus." : "Nouveau code généré. MP fermés : donne-lui ce code en privé.",
            code: sent ? null : code
        });
    }));

    /* ---------- Ban du panel (Resp. staff et +) ---------- */

    app.post("/api/panel/staff/players/:id/ban", panelAuth, need("ban"), handle(async (req, res) => {
        const id = targetOf(req);
        if (id === req.discordId) throw fail("Tu ne peux pas te bannir toi-même.");
        // Un staff ne bannit pas un staff de grade égal ou supérieur
        const targetGrade = await directory.staffGrade(id).catch(() => null);
        if (targetGrade && gradeRank(targetGrade) >= gradeRank(req.grade)) {
            throw fail(`Impossible : ce joueur est ${GRADE_LABELS[targetGrade]}, un grade égal ou supérieur au tien.`);
        }
        const reason = motifOf(req.body);
        const deleteSeconds = Number(req.body?.deleteMessageSeconds) || 0;
        const name = await staffName(req);

        // MP au joueur avant le ban (après, Discord ne le permet plus), comme /ban
        const dm = ui.themed("sanction").card({
            title: "🔨 Tu as été banni d'After Story",
            fields: [{ name: "📝 Motif", value: reason, inline: false }]
        });
        // Vérifie d'abord que le ban est possible (sinon le joueur recevrait un MP pour rien)
        await moderation.check(id);
        const warned = await sendDm(client, id, { embeds: [dm] });

        await moderation.ban(id, { reason: `${reason} | Staff : ${name} (panel)`, deleteMessageSeconds: deleteSeconds });
        await done(req, {
            action: "ban", targetId: id, title: "🔨 Bannissement", details: reason,
            color: ui.COLORS.moderation,
            fields: [
                rpField(id),
                { name: "📝 Motif", value: reason, inline: false },
                { name: "🗑️ Messages supprimés", value: deleteLabel(deleteSeconds), inline: true },
                { name: "📨 MP", value: warned ? "Prévenu en MP" : "MP fermés", inline: true }
            ]
        });
        res.json({ ok: true, message: `Joueur banni du serveur Discord${warned ? " et prévenu en MP" : ""}. Ses données sont gardées.` });
    }));

    app.post("/api/panel/staff/players/:id/unban", panelAuth, need("ban"), handle(async (req, res) => {
        const id = targetOf(req);
        const motif = motifOf(req.body);
        const name = await staffName(req);
        const old = await moderation.unban(id, `${motif} | Staff : ${name} (panel)`);
        await done(req, {
            action: "unban", targetId: id, title: "✅ Débannissement", details: motif,
            fields: [
                rpField(id),
                old.reason ? { name: "🔨 Ancien motif", value: old.reason.slice(0, 1000), inline: false } : null,
                { name: "📝 Motif", value: motif, inline: false }
            ]
        });
        res.json({ ok: true, message: "Joueur débanni : il peut revenir sur le serveur (il lui faut une nouvelle invitation)." });
    }));

    // Bannis du serveur (pour retrouver quelqu'un qui n'est plus sur le serveur)
    app.get("/api/panel/staff/bans", panelAuth, need("ban"), handle(async (req, res) => {
        const bans = await moderation.list();
        res.json({
            bans: bans.map((b) => {
                const character = inv.getCharacter(b.id);
                return { ...b, rpName: character ? inv.fullName(character) : null };
            })
        });
    }));
}

function deleteLabel(seconds) {
    if (!seconds) return "Aucun";
    if (seconds < 86400) return `${seconds / 3600} h`;
    return `${seconds / 86400} jour${seconds >= 2 * 86400 ? "s" : ""}`;
}

function historyOut(row) {
    return {
        id: row.id,
        at: row.at,
        staffId: row.staff_id,
        staffName: row.staff_name,
        action: row.action,
        targetId: row.target_id,
        targetName: row.target_name,
        details: row.details
    };
}

module.exports = { registerPanelStaffRoutes };
