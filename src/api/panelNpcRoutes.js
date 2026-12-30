// =========================================
// PANEL : STAFF → PNJ DE LEONIDA
// -----------------------------------------
//   GET  /api/panel/staff/npcs            tout l'onglet (lecture : Modérateur, sans ce qui touche à la drogue)
//   GET  /api/panel/staff/npcs/:id        la fiche d'un PNJ
//   POST /api/panel/staff/npcs/:op        (Resp. staff et Admin)
//        target { count } · street-target { count } · pause { on } · settings { values }
//        edit { id, firstName, lastName, job, district, salary } · replace { id } · remove { id } · add { kind }
//        firm-rename { id, name } · firm-remove { id }
// Règles : src/npc/npcs.js, journées : src/npc/life.js.
// =========================================

const company = require("../company/company");
const npcs = require("../npc/npcs");
const { can } = require("./panelAccess");
const panelStaff = require("../staff/panelStaff");
const { sendLog } = require("./panelLog");

// op : fait l'action et renvoie [message pour le staff, détails pour les journaux] ; détails vides = rien à noter
const OPS = {
    target: (b) => {
        const out = npcs.setTarget({ count: b.count });
        const missing = out.target - out.active;
        return [missing > 0 ? `${out.active} actifs. Les ${missing} autres arriveront quand de nouveaux secteurs ouvriront.` : `${out.active} habitants actifs.`, `Habitants actifs : ${out.active} (choisi : ${out.target})`];
    },
    "street-target": (b) => {
        const out = npcs.setTarget({ count: b.count, kind: "street" });
        return [out.target ? `${out.active} clients de la drogue actifs. Ils paient avec leur argent.` : "Plus de clients de la drogue : les ventes reviennent à l'ancien système.", `Clients de la drogue actifs : ${out.active}`];
    },
    pause: (b) => {
        npcs.setPaused(Boolean(b.on));
        return b.on ? ["Les PNJ sont en pause.", "Système en pause"] : ["Les PNJ reprennent leur vie.", "Système relancé"];
    },
    settings: (b) => {
        const changed = npcs.setSettings({ values: b.values });
        return [changed.length ? "Réglages enregistrés." : "Rien n'a changé.", changed.join(" · ")];
    },
    edit: (b) => {
        const name = npcs.edit(b);
        return [`${name} : fiche modifiée.`, `Fiche modifiée : ${name}`];
    },
    replace: (b) => {
        const out = npcs.replace({ id: b.id });
        return [`${out.to} remplace ${out.from}.`, `${out.from} remplacé par ${out.to}`];
    },
    remove: (b) => {
        const name = npcs.remove({ id: b.id });
        return [`${name} a quitté Leonida.`, `Supprimé : ${name}`];
    },
    add: (b) => {
        const out = npcs.add({ kind: String(b.kind || "") });
        return [`${out.name} arrive à Leonida.`, `Ajouté : ${out.name}`];
    },
    "firm-rename": (b) => {
        const out = npcs.renameFirm(b);
        return [`L'entreprise s'appelle maintenant ${out.to}.`, `${out.from} devient ${out.to}`];
    },
    "firm-remove": (b) => {
        const out = npcs.removeFirm({ id: b.id });
        return [`${out.name} est supprimée. Ses employés ont retrouvé du travail.`, `Entreprise supprimée : ${out.name}`];
    }
};

function registerPanelNpcRoutes(app, { panelAuth, client, directory }) {
    const need = (permission) => (req, res, next) => (can(req.grade, permission) ? next() : res.status(403).json({ error: "Ton grade ne permet pas cette action.", code: "forbidden" }));
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof company.CompanyError) return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            console.error("❌ Erreur PNJ :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const detail = (req) => can(req.grade, "company");

    app.get("/api/panel/staff/npcs", panelAuth, need("players"), handle((req, res) => {
        res.json(npcs.view({ detail: detail(req) }));
    }));
    app.get("/api/panel/staff/npcs/:id", panelAuth, need("players"), handle((req, res) => {
        res.json(npcs.sheet({ id: req.params.id, detail: detail(req) }));
    }));
    app.post("/api/panel/staff/npcs/:op", panelAuth, need("company"), handle(async (req, res) => {
        if (!Object.hasOwn(OPS, req.params.op)) return res.status(404).json({ error: "Action inconnue." });
        const [message, details] = OPS[req.params.op](req.body || {});
        if (details) {
            const m = await directory.member(req.discordId).catch(() => null);
            panelStaff.record({ staffId: req.discordId, staffName: m?.displayName || m?.username || req.discordId, action: "npcs", details });
            await sendLog(client, { title: "🧍 PNJ de Leonida", staffId: req.discordId, fields: [{ name: "Changement", value: details.slice(0, 1000), inline: false }] });
        }
        res.json({ ok: true, message, ...npcs.view({ detail: true }) });
    }));
}

module.exports = { registerPanelNpcRoutes };
