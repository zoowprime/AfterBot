// =========================================
// BUCK ME IMPERIAL — FORMAT DES RÉPONSES (contrats, messages)
// Partagé entre l'espace client et l'espace banquier.
// =========================================

const contracts = require("../economy/imperialContracts");

// source : module de contrats (particuliers par défaut, ou entreprises)
function contractOut(c, opsLimit = 30, source = contracts) {
    return {
        id: c.id,
        kind: c.kind,
        kindLabel: contracts.KIND_LABELS[c.kind],
        title: c.title,
        conditions: c.conditions,
        endDate: c.end_date || undefined,
        status: c.status,
        principal: c.principal,
        balance: c.balance,
        openedAt: c.opened_at,
        openedBy: c.opened_by,
        closedAt: c.closed_at || undefined,
        closedBy: c.closed_by || undefined,
        ops: source.opsOf(c.id, opsLimit).map((o) => ({
            id: o.id,
            at: o.at,
            type: o.type,
            label: contracts.OP_LABELS[o.type] || o.type,
            amount: o.amount,
            balanceAfter: o.balance_after,
            by: o.by_name,
            note: o.note || undefined
        }))
    };
}

function messageOut(m) {
    return {
        id: m.id,
        at: m.at,
        fromBank: Boolean(m.from_bank),
        author: m.author_name,
        body: m.body,
        read: Boolean(m.from_bank ? m.read_client : m.read_bank)
    };
}

module.exports = { contractOut, messageOut };
