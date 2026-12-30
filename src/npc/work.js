// =========================================
// PNJ DE LEONIDA — ouvriers de la ferme et de la métallurgie
// -----------------------------------------
// Demande de Lenzo : les PNJ travaillent aussi dans les grosses entreprises de production.
// Ces secteurs prennent une équipe plus grande (« jobs_big ») et leurs ouvriers produisent vraiment :
// chaque matin, chacun ajoute « output » unités de matière première au stockage.
//   - matières premières seulement : traiter, fondre, cuire ou élever reste aux joueurs ;
//   - ils complètent ce qui manque le plus et s'arrêtent à « output_max » par produit ;
//   - malade ou stockage plein : rien.
// Ils ne créent pas d'argent : seulement de la marchandise, que les joueurs doivent encore vendre.
// Leur paie suit la règle des autres employés PNJ (life.js), avec la valeur de ce qu'ils produisent en plus.
// =========================================

const company = require("../company/company");
const invoices = require("../farm/invoices");
const metal = require("../metal/metal");
const firms = require("./firms");
const { getItem } = require("../inventory/catalogue");

const RAW = {
    farm: ["tomate", "salade", "oignon", "pomme_de_terre", "ble"],
    metallurgy: ["minerai_fer", "minerai_cuivre", "charbon"]
};
const isProduction = (sector) => Object.hasOwn(RAW, sector || "");

// Une journée de travail (dans une transaction) : valeur produite, en centimes
function produceRaw(c, workers, { output, max }) {
    if (!isProduction(c?.sector) || !output) return 0;
    if (firms.workersSlowed(c.sector)) output = Math.ceil(output / 2);     // pénurie : firms.js
    const made = new Map();
    for (let i = 0; i < workers; i++) {
        const [item, have] = RAW[c.sector].map((id) => [id, metal.stockCount(c.id, id)]).sort((a, b) => a[1] - b[1])[0];
        const n = Math.min(output, max - have);
        if (n <= 0) break;
        try {
            company.addToStock(c.id, item, n);
        } catch (error) {
            if (error instanceof company.CompanyError) break;       // stockage plein
            throw error;
        }
        made.set(item, (made.get(item) || 0) + n);
    }
    const prices = new Map(invoices.companyPrices(c).map((p) => [p.itemId, p.advised]));
    let value = 0;
    for (const [item, n] of made) {
        company.log(c.id, "produce", { itemId: item, quantity: n, note: `Ouvriers PNJ : ${getItem(item).name}` });
        value += n * (prices.get(item) || 0) * 100;
    }
    return Math.round(value);
}

module.exports = { RAW, isProduction, produceRaw };
