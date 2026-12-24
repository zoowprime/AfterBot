// =========================================
// GARAGE : les outils de l'atelier, qui s'usent à chaque custom
// -----------------------------------------
// Les outils viennent de la métallurgie (commande depuis la tablette, app Fournisseurs) et arrivent
// dans le stockage du garage. L'outil EN SERVICE est sorti du stockage : il a une barre d'usure.
// À zéro il casse, et le suivant du stockage le remplace tout seul.
// uses : nombre de poses avant la casse (une pose = une catégorie de custom).
// =========================================

const { db } = require("../database/db");
const company = require("../company/company");
const metal = require("../metal/metal");
const { getItem } = require("../inventory/catalogue");

const { CompanyError } = company;
const TOOLS = { jeu_cles: 40, tournevis: 30, cle_choc: 30, cric: 40, pistolet_peinture: 15 };
const SUPPLIES = ["boulonnerie", "kit_custom"];     // consommés à la pose, sans usure

db.exec(`
    CREATE TABLE IF NOT EXISTS garage_tools (
        company_id INTEGER NOT NULL,
        item_id    TEXT NOT NULL,
        uses_left  INTEGER NOT NULL CHECK (uses_left >= 0),
        PRIMARY KEY (company_id, item_id)
    );
`);

const nameOf = (id) => getItem(id)?.name || id;
const leftOf = (companyId, id) => db.prepare("SELECT uses_left FROM garage_tools WHERE company_id = ? AND item_id = ?").get(Number(companyId), id)?.uses_left || 0;
const save = (companyId, id, left) => db.prepare(`INSERT INTO garage_tools (company_id, item_id, uses_left) VALUES (?, ?, ?)
    ON CONFLICT(company_id, item_id) DO UPDATE SET uses_left = excluded.uses_left`).run(Number(companyId), id, left);

// needs : { outil: poses }, supplies : { objet: quantité }. À appeler dans une transaction.
// Renvoie les noms des outils cassés.
function spend(companyId, needs, supplies) {
    const missing = [
        ...Object.entries(needs).filter(([id, n]) => leftOf(companyId, id) + metal.stockCount(companyId, id) * TOOLS[id] < n).map(([id]) => nameOf(id)),
        ...Object.entries(supplies).filter(([id, n]) => metal.stockCount(companyId, id) < n).map(([id]) => nameOf(id))
    ];
    if (missing.length) throw new CompanyError(`Il manque à l'atelier : ${missing.join(", ")}. Commande à la métallurgie, app Fournisseurs.`);
    const broken = [];
    for (const [id, n] of Object.entries(needs)) {
        let left = leftOf(companyId, id);
        for (let i = 0; i < n; i++) {
            if (left === 0) {
                metal.takeStock(companyId, id, 1);
                left = TOOLS[id];
            }
            left -= 1;
            if (left === 0) broken.push(nameOf(id));
        }
        save(companyId, id, left);
    }
    for (const [id, n] of Object.entries(supplies)) metal.takeStock(companyId, id, n);
    return broken;
}

// Travail annulé : l'usure est rendue (un outil déjà cassé revient avec ce qu'il lui restait)
function giveBack(companyId, needs, supplies) {
    for (const [id, n] of Object.entries(needs)) save(companyId, id, Math.min(TOOLS[id], leftOf(companyId, id) + n));
    const back = Object.entries(supplies);
    if (back.length) company.putBack(companyId, back);
}

const view = (companyId) => ({
    tools: Object.entries(TOOLS).map(([id, max]) => ({ id, name: nameOf(id), category: getItem(id).category, max, left: leftOf(companyId, id), spare: metal.stockCount(companyId, id) })),
    supplies: SUPPLIES.map((id) => ({ id, name: nameOf(id), category: getItem(id).category, stock: metal.stockCount(companyId, id) }))
});

module.exports = { TOOLS, SUPPLIES, spend, giveBack, view };
