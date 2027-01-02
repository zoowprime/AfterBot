// =========================================
// PANEL AFTER STORY
// -----------------------------------------
// Connexion Discord + rôle whitelist (panelAuth, voir panelAccess.js).
// Ne recopie aucune règle : tout vient de bank.js, inventory.js, company.js
// et characterService.js (le même code que /personnage).
//   GET  /api/panel/me                  personnage, téléphone, compte Buckme, entreprise
//   GET  /api/panel/inventory           cases, poids, liquide
//   GET  /api/panel/icons/:id           icône d'un objet (assets/inventory/icons/<id>.png)
//   GET  /api/panel/documents/:kind     carte d'identité / permis du joueur (WebP)
//   POST /api/panel/character/preview   aperçu des papiers (rien n'est enregistré)
//   POST /api/panel/character           création du personnage (une seule fois)
//   GET  /api/panel/players?q=          joueurs à qui donner (whitelist + personnage)
//   POST /api/panel/inventory/give      { slotId, quantity, toId }  (MP au receveur)
//   POST /api/panel/inventory/drop      { slotId, quantity }        (récupérable 10 min)
//   POST /api/panel/inventory/move      { slotId, to }              (changer de case, échange si occupée)
//   POST /api/panel/inventory/rename    { from, id, name }          (from : inv | bag | worn ; nom vide : nom d'origine)
//   POST /api/panel/inventory/use       { slotId }                  (nourriture, boissons…)
//   POST /api/panel/inventory/recover   { dropId }
//   POST /api/panel/inventory/show      { slotId, toId }            (papiers montrés, voir panelShows.js)
//   GET  /api/panel/phone                téléphone perdu : prix d'un nouveau (+ POST /replace { pay })
//   GET  /api/panel/shown               papiers qu'on me montre (+ /:id/image, /:id/dismiss)
// =========================================

const fs = require("fs");
const path = require("path");
const bank = require("../economy/bank");
const inv = require("../inventory/inventory");
const company = require("../company/company");
const characters = require("../inventory/characterService");
const { renderDocument } = require("../inventory/render");
const equipment = require("../inventory/equipment");
const { getItem, baseId, categoryOf } = require("../inventory/catalogue");
const ui = require("../utils/embeds");
const { GRADE_LABELS, permissionsOf } = require("./panelAccess");
const bankOffice = require("../economy/bankOffice");
const { db } = require("../database/db");
const { sendLog, sendDm } = require("./panelLog");
const panelShows = require("./panelShows");
const { ensurePhone } = require("../phone/ensurePhone");
const licences = require("../hospital/licences");
const { renderLicence } = require("../hospital/render");
const vehicles = require("../dealership/vehicles");
const realestate = require("../realestate/realestate");
const { renderRegistration } = require("../dealership/render");
const presence = require("../session/presence");
const handsets = require("../phone/handsets");
const tablets = require("../phone/tablets");
const applications = require("../applications/applications");
const { memojiUrl, bodyPhotoUrl } = require("../phone/pictures");

const ICONS = path.join(__dirname, "..", "..", "assets", "inventory", "icons");
const DOCUMENTS = ["carte_identite", "permis", "licence_medecin", "autorisation_infirmier"];

// Version de l'image d'un papier : change quand le personnage est recréé,
// et pour une licence quand elle est suspendue ou rétablie
function documentVersion(discordId, itemId, character) {
    const lic = licences.licenceForItem(discordId, itemId);
    return lic?.licence ? `${character.created_at}-${lic.licence.status_at}` : `${character.created_at}`;
}

// Une icône existe-t-elle pour cet objet ? (le panel affiche le nom sinon)
const hasIcon = (itemId) => fs.existsSync(path.join(ICONS, `${itemId}.png`));
// Id de l'icône (sans le numéro : « afterphone:12 » => « afterphone »), null sans icône
const iconOf = (itemId) => (hasIcon(baseId(itemId)) ? baseId(itemId) : null);

// Description affichée dans le panel : celle du catalogue si elle existe,
// sinon une phrase tirée de la catégorie et de l'usage de l'objet
function describe(item) {
    if (item.description) return item.description;
    if (item.cash) return "Argent liquide. Ne pèse rien jusqu'à 2 500 $, puis 0,1 kg par tranche de 1 000 $.";
    if (item.document) return "Papiers officiels de ton personnage. Ils se montrent, mais ne se donnent pas et ne se jettent pas.";
    const category = categoryOf(item).name;
    const use = item.use?.kind === "consume"
        ? `Se consomme avec « Utiliser » (1 unité).`
        : "";
    const stack = item.stackable ? "S'empile dans une seule case." : "Prend une case par objet.";
    return `${category}. ${use ? `${use} ` : ""}${stack}`;
}

function characterOut(c) {
    if (!c) return null;
    return {
        firstName: c.first_name,
        lastName: c.last_name,
        fullName: inv.fullName(c),
        sex: c.sex,
        age: c.age,
        nationality: c.nationality,
        birthplace: c.birthplace,
        createdAt: c.created_at
    };
}

// grade : grade staff lu sur Discord (null pour un joueur)
function panelMe(discordId, player, grade = null) {
    const link = company.membershipOf(discordId);
    const unlocked = Boolean(player?.buckme_unlocked);
    return {
        // null = pas encore de personnage (création dans le panel ou /personnage)
        character: characterOut(inv.getCharacter(discordId)),
        // Adresse de son Memoji (petit rond de l'accueil), null s'il n'en a pas créé
        memoji: memojiUrl(discordId),
        // null = pas encore de téléphone (/telephone sur Discord)
        phone: player ? player.phone_number : null,
        // Compte Buckme : null sans téléphone ; soldes seulement si le banquier l'a ouvert
        account: player
            ? {
                number: player.account_number,
                holder: bank.fullName(player),
                unlocked,
                currentBalance: unlocked ? player.current_balance : null,
                savingsBalance: unlocked ? player.savings_balance : null
            }
            : null,
        // Entreprise RP (/entreprise) : null si le joueur n'en fait pas partie
        company: link ? { id: link.company.id, name: link.company.name, role: link.role } : null,
        cash: inv.countOf(discordId, "argent"),
        // Règles de création (le formulaire du panel suit les mêmes limites que /personnage)
        characterRules: { limits: characters.LIMITS, sexes: characters.SEXES, photoMax: characters.PHOTO_MAX },
        // Onglet Staff : visible seulement avec un grade (et seulement les actions permises)
        staff: grade ? { grade, label: GRADE_LABELS[grade], can: permissionsOf(grade), bank: bankOffice.staffAccessOf(grade) } : null,
        // Pointage « En session » + faim et soif (le RP est fermé hors session)
        session: presence.stateOf(discordId),
        // Poste RP à la banque (l'accès du staff est dans staff.bank)
        bank: bankOffice.accessOf(discordId)
    };
}

// Nom affiché. Objet renommé : le joueur voit son nom (et realName en petit), le staff voit les deux ensemble
const naming = (item, short) => ({
    name: short && item.label ? item.label : item.name,
    label: item.label || "",
    realName: item.realName || item.name
});

// withImages : papiers du joueur connecté (le staff voit l'icône seulement)
function panelInventory(discordId, { withImages = true } = {}) {
    const data = inv.summary(discordId);
    const character = withImages ? inv.getCharacter(discordId) : null;
    return {
        items: data.slots.map((s) => ({
            id: s.id,
            // Numéro de la case (0 = en haut à gauche), choisi par le joueur
            cell: s.cell,
            itemId: s.item_id,
            ...naming(s.item, withImages),
            // Plusieurs téléphones sur soi : on reconnaît le sien
            ...(withImages && !s.item.label && (handsets.describeFor(discordId, s.item_id) || tablets.describeFor(discordId, s.item_id))?.own ? { name: `Mon ${s.item.name}` } : {}),
            quantity: s.quantity,
            // poids de la case en grammes (même calcul que le bot)
            weight: inv.rowWeight(s.item_id, s.quantity),
            unitWeight: s.item.weight,
            icon: iconOf(s.item_id),
            category: categoryOf(s.item).name,
            description: describe(s.item),
            cash: Boolean(s.item.cash),
            document: Boolean(s.item.document),
            // Téléphone : { id, own, blocked } (own : le sien ; blocked : remplacé, ne s'ouvre plus)
            phone: handsets.describeFor(discordId, s.item_id),
            // AfterPad : { id, color, own, blocked }
            tablet: tablets.describeFor(discordId, s.item_id),
            stackable: Boolean(s.item.stackable),
            // « Utiliser » depuis le panel : nourriture, boissons, soins (les papiers se montrent sur Discord)
            usable: ["consume", "pack"].includes(s.item.use?.kind),
            // Caisse : « Ouvrir » au lieu de « Utiliser »
            opens: s.item.use?.kind === "pack",
            useText: s.item.use?.kind === "consume" ? s.item.use.text : null,
            // Points de faim / soif rendus en le consommant
            hunger: s.item.use?.hunger || 0,
            thirst: s.item.use?.thirst || 0,
            // Drogue : bouton « Vendre dans la rue » (src/illegal/street.js)
            sellable: Boolean(s.item.drug),
            // Se porte sur le personnage : l'emplacement (sac, gilet, parachute, accessoire)
            wearSlot: equipment.isWearable(s.item) ? s.item.wear.slot : null,
            wearSlotName: equipment.isWearable(s.item) ? equipment.slotName(s.item.wear.slot) : null,
            bag: s.item.wear?.bag || null,
            // Clé ou carte grise : { id, plate, label } du véhicule
            vehicle: vehicles.describeItem(s.item_id),
            // Clé d'un logement : { id, label } du bien
            property: realestate.describeItem(s.item_id),
            // Papiers : l'image dessinée par le bot (version = date de création du personnage)
            image: s.item.document && character ? `/api/panel/documents/${s.item_id}?v=${documentVersion(discordId, s.item_id, character)}` : null
        })),
        weight: data.weight,
        maxWeight: data.maxWeight,
        slots: data.slots.length,
        maxSlots: data.maxSlots,
        // Personnage (homme ou femme selon la carte d'identité) et objets portés
        body: (() => {
            const body = equipment.bodyOf(discordId);
            return {
                sex: body.sex,
                // Photo du personnage détouré, à la place de la silhouette (null = silhouette)
                photo: withImages ? bodyPhotoUrl(discordId) : null,
                slots: body.slots.map((sl) => ({
                    id: sl.id,
                    name: sl.name,
                    item: sl.item ? {
                        itemId: sl.item.id,
                        ...naming(sl.item, withImages),
                        icon: iconOf(sl.item.id),
                        category: categoryOf(sl.item).name,
                        description: describe(sl.item),
                        unitWeight: sl.item.weight,
                        bag: sl.item.wear?.bag || null
                    } : null
                }))
            };
        })(),
        // Sac de sport porté : ses cases à lui (null sans sac)
        bag: (() => {
            const bag = equipment.bagOf(discordId);
            if (!bag) return null;
            return {
                itemId: bag.item.id,
                ...naming(bag.item, withImages),
                weight: bag.weight,
                maxWeight: bag.maxWeight,
                maxSlots: bag.maxSlots,
                // Vider d'un coup dans le stockage : seulement si le joueur a une entreprise
                hasCompany: Boolean(require("../company/company").membershipOf(discordId)),
                items: bag.slots.map((s) => ({
                    id: s.id,
                    cell: s.cell,
                    itemId: s.item_id,
                    ...naming(s.item, withImages),
                    quantity: s.quantity,
                    weight: inv.rowWeight(s.item_id, s.quantity),
                    unitWeight: s.item.weight,
                    icon: iconOf(s.item_id),
                    category: categoryOf(s.item).name,
                    description: describe(s.item),
                    cash: Boolean(s.item.cash),
                    stackable: Boolean(s.item.stackable)
                }))
            };
        })(),
        cash: inv.countOf(discordId, "argent"),
        // Faim et soif (ne baissent que pendant la session, voir src/session/presence.js)
        needs: presence.stateOf(discordId).needs,
        // Objets jetés, récupérables 10 minutes par celui qui les a jetés
        drops: inv.getDrops(discordId).map((d) => ({
            id: d.id,
            itemId: d.item_id,
            name: d.item.name,
            quantity: d.quantity,
            cash: Boolean(d.item.cash),
            icon: iconOf(d.item_id),
            expiresAt: d.expires_at
        }))
    };
}

// Photo envoyée par le panel : « data:image/…;base64,… » (déjà réduite par le navigateur)
function photoBufferOf(dataUrl) {
    if (!dataUrl) return null;
    const match = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
    if (!match) throw new inv.InventoryError("La photo doit être une image (PNG, JPG ou WebP).");
    return Buffer.from(match[2], "base64");
}

const dataUrl = (buffer) => `data:image/webp;base64,${buffer.toString("base64")}`;

// Limite simple en mémoire : n essais par minute et par joueur
function makeLimiter(max) {
    const hits = new Map();
    return (key) => {
        const now = Date.now();
        const entry = hits.get(key);
        if (!entry || entry.resetAt < now) {
            hits.set(key, { count: 1, resetAt: now + 60_000 });
            return true;
        }
        entry.count += 1;
        return entry.count <= max;
    };
}

// « 3 × Pain » ou « 150,00 $ » (comme sur Discord)
const qtyText = (item, qty) => item.cash ? bank.formatMoney(qty * 100) : `${inv.formatCount(qty)} × ${item.name}`;

function registerPanelRoutes(app, { panelAuth, client, directory, portalAccess }) {
    const previewLimiter = makeLimiter(20);
    const createLimiter = makeLimiter(5);

    // Papiers déjà dessinés (dessiner une carte prend du temps) : 200 au plus
    const documentCache = new Map();
    async function documentImage(discordId, kind, character) {
        const lic = licences.licenceForItem(discordId, kind);
        if (lic && !lic.licence) throw new inv.InventoryError("Cette licence n'existe plus.");
        const vehicle = vehicles.ofPaper(kind);
        const key = `${discordId}:${kind}:${documentVersion(discordId, kind, character)}`;
        if (!documentCache.has(key)) {
            if (documentCache.size >= 200) documentCache.delete(documentCache.keys().next().value);
            documentCache.set(key, vehicle ? renderRegistration(vehicle, character) : lic ? renderLicence(lic.kind, lic.licence, character) : renderDocument(kind, character));
        }
        try {
            return await documentCache.get(key);
        } catch (error) {
            documentCache.delete(key);
            throw error;
        }
    }

    // Erreurs « normales » (champ invalide, déjà créé…) => message lisible
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof inv.InventoryError || error instanceof bank.BankError) {
                return res.status(400).json({ error: error.message });
            }
            console.error("❌ Erreur panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };

    app.get("/api/panel/me", panelAuth, async (req, res) => {
        // Candidatures et dossiers à lire (pastille de l'onglet Wiki) : null si on n'en traite pas
        const review = (await portalAccess(req.discordId).catch(() => null))?.review || [];
        res.json({ ...panelMe(req.discordId, req.player, req.grade), applications: review.length ? applications.waiting(review) : null });
    });

    app.get("/api/panel/inventory", panelAuth, (req, res) => {
        res.json(panelInventory(req.discordId));
    });

    // Seuls les objets du catalogue : impossible de lire un autre fichier
    app.get("/api/panel/icons/:id", panelAuth, (req, res) => {
        const item = getItem(String(req.params.id).replace(/\.png$/, ""));
        const icon = item && iconOf(item.id);
        if (!icon) return res.status(404).json({ error: "Icône introuvable." });
        res.setHeader("Cache-Control", "private, max-age=86400");
        res.sendFile(path.join(ICONS, `${icon}.png`));
    });

    // Carte d'identité / permis du joueur connecté, dessinés comme sur Discord
    app.get("/api/panel/documents/:kind", panelAuth, handle(async (req, res) => {
        const kind = String(req.params.kind).replace(/\.webp$/, "");
        const character = inv.getCharacter(req.discordId);
        // Papiers du personnage, ou carte grise qu'il a sur lui
        const known = DOCUMENTS.includes(kind) || (vehicles.ofPaper(kind) && inv.countOf(req.discordId, kind));
        if (!known || !character) return res.status(404).json({ error: "Document introuvable." });
        const image = await documentImage(req.discordId, kind, character);
        res.setHeader("Cache-Control", "private, max-age=3600");
        res.type("image/webp").send(image);
    }));

    app.post("/api/panel/character/preview", panelAuth, handle(async (req, res) => {
        if (!previewLimiter(req.discordId)) throw new inv.InventoryError("Trop d'aperçus d'un coup. Attends une minute.");
        const { photo, ...input } = req.body || {};
        const docs = await characters.previewCharacter({ input, photoBuffer: photoBufferOf(photo) });
        res.json({ idCard: dataUrl(docs.idCard), licence: dataUrl(docs.licence) });
    }));

    app.post("/api/panel/character", panelAuth, handle(async (req, res) => {
        if (!createLimiter(req.discordId)) throw new inv.InventoryError("Trop d'essais. Attends une minute.");
        const { photo, ...input } = req.body || {};
        const photoBuffer = photoBufferOf(photo);
        if (!photoBuffer) throw new inv.InventoryError("Ajoute une photo de ton personnage.");
        const character = await characters.createCharacter({ discordId: req.discordId, input, photoBuffer });

        // Log dans le salon staff, comme /personnage (ne bloque jamais la réponse)
        const member = client.users?.fetch ? await client.users.fetch(req.discordId).catch(() => null) : null;
        characters.logNewCharacter(client, { member, character, source: "Panel After Story" }).catch(() => {});

        // Le téléphone (numéro 555, compte Buckme) est débloqué tout de suite
        const player = ensurePhone(client, req.discordId);
        res.json(panelMe(req.discordId, player, req.grade));
    }));

    /* ---------- Actions sur l'inventaire (mêmes règles que /inventaire) ---------- */

    const actionLimiter = makeLimiter(40);
    // Ranger ses cases va vite : limite à part, plus large
    const moveLimiter = makeLimiter(150);
    const searchLimiter = makeLimiter(60);
    const rpField = (id) => {
        const c = inv.getCharacter(id);
        return c ? { name: "🪪 Identité RP", value: inv.fullName(c), inline: true } : null;
    };
    const quantityOf = (value) => {
        const n = Number(value ?? 1);
        if (!Number.isInteger(n) || n < 1) throw new inv.InventoryError("Quantité invalide.");
        return n;
    };
    const idOf = (value, message) => {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 1) throw new inv.InventoryError(message);
        return n;
    };
    // Case visée par le joueur ; null = la première libre
    const cellOf = (value) => (Number.isInteger(value) && value >= 0 ? value : null);
    const busy = (req) => {
        if (!actionLimiter(req.discordId)) throw new inv.InventoryError("Doucement : trop d'actions d'un coup. Attends une minute.");
        if (!inv.getCharacter(req.discordId)) throw new inv.InventoryError("Crée d'abord ton personnage.");
    };

    // Peut-on recevoir un objet ? Personnage + whitelist (ou staff) sur le serveur
    async function canReceive(discordId) {
        if (!inv.getCharacter(discordId)) return false;
        if (await directory.isWhitelisted(discordId).catch(() => false)) return true;
        return Boolean(await directory.staffGrade(discordId).catch(() => null));
    }

    // Joueurs à qui donner : nom RP, pseudo du serveur ou nom d'utilisateur Discord
    app.get("/api/panel/players", panelAuth, handle(async (req, res) => {
        if (!searchLimiter(req.discordId)) throw new inv.InventoryError("Trop de recherches d'un coup. Attends un peu.");
        const q = String(req.query.q || "").trim().slice(0, 50);
        const found = new Map(); // id => membre Discord (undefined : à charger)
        if (q.length >= 2) {
            const like = `%${q.replace(/[%_]/g, "")}%`;
            for (const row of db.prepare(`
                SELECT discord_id FROM characters WHERE (first_name || ' ' || last_name) LIKE ? OR last_name LIKE ?
                ORDER BY first_name, last_name LIMIT 25`).all(like, like)) found.set(row.discord_id, undefined);
            for (const m of await directory.search(q).catch(() => [])) found.set(m.id, m);
        } else {
            for (const row of db.prepare("SELECT discord_id FROM characters ORDER BY first_name, last_name LIMIT 40").all()) {
                found.set(row.discord_id, undefined);
            }
        }
        found.delete(req.discordId);

        const rows = await Promise.all([...found.entries()].map(async ([id, m]) => {
            if (!(await canReceive(id))) return null;
            const member = m === undefined ? await directory.member(id).catch(() => null) : m;
            return {
                id,
                rpName: inv.fullName(inv.getCharacter(id)),
                displayName: member?.displayName || null,
                username: member?.username || null,
                avatar: member?.avatar || null
            };
        }));
        res.json({ players: rows.filter(Boolean).sort((a, b) => a.rpName.localeCompare(b.rpName, "fr")).slice(0, 25) });
    }));

    app.post("/api/panel/inventory/give", panelAuth, handle(async (req, res) => {
        busy(req);
        const toId = String(req.body?.toId || "");
        if (!/^[A-Za-z0-9_]{1,32}$/.test(toId)) throw new inv.InventoryError("Choisis le joueur à qui donner.");
        if (toId === req.discordId) throw new inv.InventoryError("Tu ne peux pas te donner un objet à toi-même.");
        if (!(await canReceive(toId))) {
            throw new inv.InventoryError("Ce joueur ne peut pas recevoir d'objet (pas de personnage, ou plus d'accès au serveur).");
        }

        const result = inv.give({
            fromId: req.discordId, toId,
            slotId: idOf(req.body?.slotId, "Objet introuvable dans ton inventaire."),
            quantity: quantityOf(req.body?.quantity)
        });
        const what = qtyText(result.item, result.quantity);
        const giver = inv.getCharacter(req.discordId);
        sendDm(client, toId, { embeds: [ui.success(
            "🎁 Tu as reçu un objet",
            `**${giver ? inv.fullName(giver) : "Quelqu'un"}** t'a donné **${what}**. Ouvre ton inventaire sur le panel pour le voir.`
        )] });
        sendLog(client, {
            title: "🤝 Objet donné", memberId: req.discordId,
            fields: [
                rpField(req.discordId),
                { name: "📦 Objet", value: `${result.item.emoji} ${what}`, inline: true },
                { name: "🎯 À", value: `<@${toId}> (${inv.fullName(result.receiver)})`, inline: true }
            ]
        });
        res.json({ ok: true, message: `Tu as donné ${what} à ${inv.fullName(result.receiver)}.`, inventory: panelInventory(req.discordId) });
    }));

    app.post("/api/panel/inventory/drop", panelAuth, handle(async (req, res) => {
        busy(req);
        const result = inv.drop({
            discordId: req.discordId,
            slotId: idOf(req.body?.slotId, "Objet introuvable dans ton inventaire."),
            quantity: quantityOf(req.body?.quantity)
        });
        const what = qtyText(result.item, result.quantity);
        sendLog(client, {
            title: "🗑️ Objet jeté", memberId: req.discordId,
            fields: [
                rpField(req.discordId),
                { name: "📦 Objet", value: `${result.item.emoji} ${what}`, inline: true },
                { name: "⏳ Disparaît", value: `<t:${Math.floor(result.expiresAt / 1000)}:R>`, inline: true }
            ]
        });
        res.json({
            ok: true,
            message: `Tu as jeté ${what}. Tu peux le récupérer pendant ${inv.DROP_MINUTES} minutes.`,
            inventory: panelInventory(req.discordId)
        });
    }));

    app.post("/api/panel/inventory/use", panelAuth, handle(async (req, res) => {
        busy(req);
        const slotId = idOf(req.body?.slotId, "Objet introuvable dans ton inventaire.");
        if (inv.getSlot(req.discordId, slotId).item.use?.kind === "pack") {
            const out = inv.openPack({ discordId: req.discordId, slotId });
            const content = out.content.map((c) => `${c.quantity} × ${c.item.name}`).join(", ");
            sendLog(client, {
                title: "📦 Caisse ouverte", memberId: req.discordId,
                fields: [rpField(req.discordId), { name: "📦 Caisse", value: out.item.name, inline: true }, { name: "Contenu", value: content, inline: false }]
            });
            return res.json({ ok: true, message: `${out.item.name} ouverte : ${content}.`, inventory: panelInventory(req.discordId) });
        }
        const result = inv.consume({ discordId: req.discordId, slotId });
        sendLog(client, {
            title: "✋ Objet utilisé", memberId: req.discordId,
            fields: [rpField(req.discordId), { name: "📦 Objet", value: `${result.item.emoji} ${result.item.name}`, inline: true }]
        });
        const fed = presence.nourish(req.discordId, result.item.use);
        const gauges = fed ? ` Faim ${fed.hunger} %, soif ${fed.thirst} %.` : "";
        const left = result.left > 0 ? ` Il t'en reste ${inv.formatCount(result.left)}.` : "";
        res.json({ ok: true, message: `Tu ${result.item.use.text} : ${result.item.name}.${gauges}${left}`, inventory: panelInventory(req.discordId) });
    }));

    /* ---------- Téléphone perdu ou volé : en racheter un (src/phone/handsets.js) ---------- */

    app.get("/api/panel/phone", panelAuth, (req, res) => res.json(handsets.replacementOffer(req.discordId)));

    app.post("/api/panel/phone/replace", panelAuth, handle(async (req, res) => {
        busy(req);
        const pay = String(req.body?.pay || "");
        handsets.replace({ discordId: req.discordId, pay });
        sendLog(client, {
            title: "📱 Nouvel AfterPhone acheté", memberId: req.discordId,
            fields: [
                rpField(req.discordId),
                { name: "💵 Prix", value: `${bank.formatMoney(handsets.PRICE * 100)} (${pay === "cash" ? "liquide" : "Buckme"})`, inline: true },
                { name: "🔒 Ancien téléphone", value: "Bloqué à distance", inline: true }
            ]
        });
        res.json({
            ok: true,
            message: "Ton nouvel AfterPhone est dans ton inventaire, avec toutes tes données. L'ancien est bloqué.",
            session: presence.stateOf(req.discordId)
        });
    }));

    /* ---------- Ranger ses cases (inventaire et sac) ---------- */

    const checkMove = (req) => {
        if (!moveLimiter(req.discordId)) throw new inv.InventoryError("Doucement : trop d'objets déplacés d'un coup. Attends une minute.");
    };

    app.post("/api/panel/inventory/move", panelAuth, handle(async (req, res) => {
        checkMove(req);
        inv.move({ discordId: req.discordId, slotId: idOf(req.body?.slotId, "Objet introuvable dans ton inventaire."), to: cellOf(req.body?.to) });
        res.json({ ok: true, inventory: panelInventory(req.discordId) });
    }));

    app.post("/api/panel/inventory/bag/move", panelAuth, handle(async (req, res) => {
        checkMove(req);
        equipment.moveInBag({ discordId: req.discordId, bagSlotId: idOf(req.body?.bagSlotId, "Objet introuvable dans ton sac."), to: cellOf(req.body?.to) });
        res.json({ ok: true, inventory: panelInventory(req.discordId) });
    }));

    /* ---------- Renommer un objet (src/inventory/labels.js) ---------- */

    app.post("/api/panel/inventory/rename", panelAuth, handle(async (req, res) => {
        busy(req);
        const from = String(req.body?.from || "inv");
        if (!["inv", "bag", "worn"].includes(from)) throw new inv.InventoryError("Objet introuvable.");
        const { before, item } = inv.rename({ discordId: req.discordId, from, id: req.body?.id, name: req.body?.name });
        if (before.name !== item.name) {
            sendLog(client, {
                title: "✏️ Objet renommé", memberId: req.discordId,
                fields: [
                    rpField(req.discordId),
                    { name: "📦 Avant", value: `${item.emoji} ${before.name}`, inline: true },
                    { name: "✏️ Après", value: item.name, inline: true }
                ]
            });
        }
        res.json({
            ok: true,
            message: item.label ? `${item.realName} s'appelle maintenant « ${item.label} ».` : `${item.name} a repris son nom d'origine.`,
            inventory: panelInventory(req.discordId)
        });
    }));

    /* ---------- Silhouette : porter / retirer un objet ---------- */

    app.post("/api/panel/inventory/equip", panelAuth, handle(async (req, res) => {
        busy(req);
        const result = equipment.equip({ discordId: req.discordId, slotId: idOf(req.body?.slotId, "Objet introuvable dans ton inventaire.") });
        const where = equipment.slotName(result.slot).toLowerCase();
        sendLog(client, {
            title: "🧍 Objet équipé", memberId: req.discordId,
            fields: [
                rpField(req.discordId),
                { name: "📦 Objet", value: `${result.item.emoji} ${result.item.name} (${where})`, inline: true },
                ...(result.replaced ? [{ name: "↩️ Remis dans l'inventaire", value: `${result.replaced.emoji} ${result.replaced.name}`, inline: true }] : [])
            ]
        });
        const swap = result.replaced ? ` ${result.replaced.name} retourne dans ton inventaire.` : "";
        res.json({ ok: true, message: `Tu portes maintenant : ${result.item.name}.${swap}`, inventory: panelInventory(req.discordId) });
    }));

    app.post("/api/panel/inventory/unequip", panelAuth, handle(async (req, res) => {
        busy(req);
        const slot = String(req.body?.slot || "");
        if (!equipment.SLOTS.some((s) => s.id === slot)) throw new inv.InventoryError("Emplacement inconnu.");
        const result = equipment.unequip({ discordId: req.discordId, slot, to: cellOf(req.body?.to) });
        sendLog(client, {
            title: "🧍 Objet retiré", memberId: req.discordId,
            fields: [rpField(req.discordId), { name: "📦 Objet", value: `${result.item.emoji} ${result.item.name}`, inline: true }]
        });
        res.json({ ok: true, message: `Tu as retiré : ${result.item.name}. Il est dans ton inventaire.`, inventory: panelInventory(req.discordId) });
    }));

    /* ---------- Sac de sport : ranger, ressortir, tout vider dans le stockage ---------- */

    app.post("/api/panel/inventory/bag/put", panelAuth, handle(async (req, res) => {
        busy(req);
        const result = equipment.putInBag({
            discordId: req.discordId,
            slotId: idOf(req.body?.slotId, "Objet introuvable dans ton inventaire."),
            quantity: quantityOf(req.body?.quantity),
            to: cellOf(req.body?.to)
        });
        res.json({ ok: true, message: `${qtyText(result.item, result.quantity)} rangé dans ton sac.`, inventory: panelInventory(req.discordId) });
    }));

    app.post("/api/panel/inventory/bag/take", panelAuth, handle(async (req, res) => {
        busy(req);
        const result = equipment.takeFromBag({
            discordId: req.discordId,
            bagSlotId: idOf(req.body?.bagSlotId, "Objet introuvable dans ton sac."),
            quantity: quantityOf(req.body?.quantity),
            to: cellOf(req.body?.to)
        });
        res.json({ ok: true, message: `${qtyText(result.item, result.quantity)} sorti du sac.`, inventory: panelInventory(req.discordId) });
    }));

    app.post("/api/panel/inventory/bag/empty", panelAuth, handle(async (req, res) => {
        busy(req);
        const result = equipment.emptyBagToCompany({ discordId: req.discordId });
        const list = result.items.map((r) => qtyText(r.item, r.quantity)).join(", ");
        sendLog(client, {
            title: "🎒 Sac vidé dans le stockage", memberId: req.discordId,
            fields: [rpField(req.discordId), { name: "🏢 Entreprise", value: result.company.name, inline: true }, { name: "📦 Objets", value: list.slice(0, 1000), inline: false }]
        });
        res.json({ ok: true, message: `Ton sac est vidé dans le stockage de ${result.company.name}.`, inventory: panelInventory(req.discordId) });
    }));

    /* ---------- Montrer ses papiers (comme « Montrer » sur Discord) ---------- */

    const DOC_TITLES = {
        carte_identite: "Carte d'identité", permis: "Permis de conduire",
        licence_medecin: "Licence d'exercer la médecine", autorisation_infirmier: "Autorisation d'exercer (infirmier)",
        carte_grise: "Carte grise"
    };
    const DOC_NAMES = {
        carte_identite: "sa carte d'identité", permis: "son permis de conduire",
        licence_medecin: "sa licence d'exercer la médecine", autorisation_infirmier: "son autorisation d'exercer",
        carte_grise: "la carte grise de son véhicule"
    };
    const MY_DOC_NAMES = {
        carte_identite: "ta carte d'identité", permis: "ton permis de conduire",
        licence_medecin: "ta licence d'exercer la médecine", autorisation_infirmier: "ton autorisation d'exercer",
        carte_grise: "la carte grise de ton véhicule"
    };

    app.post("/api/panel/inventory/show", panelAuth, handle(async (req, res) => {
        busy(req);
        const slot = inv.getSlot(req.discordId, idOf(req.body?.slotId, "Document introuvable dans ton inventaire."));
        if (slot.item.use?.kind !== "show") throw new inv.InventoryError("Ce n'est pas un document.");
        const toId = String(req.body?.toId || "");
        if (!/^[A-Za-z0-9_]{1,32}$/.test(toId)) throw new inv.InventoryError("Choisis le joueur à qui montrer.");
        if (toId === req.discordId) throw new inv.InventoryError("Choisis un autre joueur que toi.");
        if (!(await canReceive(toId))) throw new inv.InventoryError("Ce joueur ne peut pas voir de document (pas de personnage, ou plus d'accès au serveur).");

        const owner = inv.getCharacter(req.discordId);
        const target = inv.getCharacter(toId);
        panelShows.add({ targetId: toId, docId: slot.item_id, ownerId: req.discordId, ownerName: inv.fullName(owner) });
        sendDm(client, toId, { embeds: [ui.info(
            `${slot.item.emoji} Document montré`,
            `**${inv.fullName(owner)}** te montre ${DOC_NAMES[baseId(slot.item_id)] || slot.item.name}. Ouvre le panel After Story pour le voir (10 minutes).`
        )] });
        sendLog(client, {
            title: "🪪 Papiers montrés", memberId: req.discordId,
            fields: [
                rpField(req.discordId),
                { name: "📄 Document", value: slot.item.name, inline: true },
                { name: "👀 À", value: `<@${toId}> (${inv.fullName(target)})`, inline: true }
            ]
        });
        res.json({ ok: true, message: `Tu montres ${MY_DOC_NAMES[baseId(slot.item_id)] || slot.item.name} à ${inv.fullName(target)}. Le document s'affiche sur son panel.` });
    }));

    // Documents qu'on me montre (le panel vérifie toutes les quelques secondes)
    app.get("/api/panel/shown", panelAuth, (req, res) => {
        res.json({
            shown: panelShows.pending(req.discordId).map((s) => ({
                id: s.id,
                docId: s.docId,
                title: `${DOC_TITLES[baseId(s.docId)] || "Document"} de ${s.ownerName}`,
                ownerName: s.ownerName,
                at: s.at,
                image: `/api/panel/shown/${s.id}/image`
            }))
        });
    });

    // Image du document montré (seulement pour le joueur visé, tant qu'il est valable)
    app.get("/api/panel/shown/:id/image", panelAuth, handle(async (req, res) => {
        const show = panelShows.find(req.discordId, req.params.id);
        const owner = show ? inv.getCharacter(show.ownerId) : null;
        if (!show || !owner || !inv.countOf(show.ownerId, show.docId)) {
            return res.status(404).json({ error: "Ce document n'existe plus." });
        }
        const image = await documentImage(show.ownerId, show.docId, owner);
        res.setHeader("Cache-Control", "private, max-age=600");
        res.type("image/webp").send(image);
    }));

    app.post("/api/panel/shown/:id/dismiss", panelAuth, (req, res) => {
        panelShows.dismiss(req.discordId, req.params.id);
        res.json({ ok: true });
    });

    app.post("/api/panel/inventory/recover", panelAuth, handle(async (req, res) => {
        busy(req);
        const result = inv.recover({ discordId: req.discordId, dropId: idOf(req.body?.dropId, "Trop tard : cet objet a disparu.") });
        const what = qtyText(result.item, result.quantity);
        sendLog(client, {
            title: "↩️ Objet récupéré", memberId: req.discordId,
            fields: [rpField(req.discordId), { name: "📦 Objet", value: `${result.item.emoji} ${what}`, inline: true }]
        });
        res.json({ ok: true, message: `Tu as récupéré ${what}.`, inventory: panelInventory(req.discordId) });
    }));
}

module.exports = { registerPanelRoutes, panelMe, panelInventory, describe };
