// =========================================
// TEMPS RÉEL DU PANEL (« longue attente », comme src/api/live.js pour le téléphone)
// -----------------------------------------
// Le panel ouvert garde une requête en attente ; elle répond dès que quelque
// chose change (message RP, invitation au bloc, geste du chirurgien…), ou au
// bout de WAIT_MS sans changement.
// Un « sujet » (topic) = une chose suivie : "rp" (chat des actions RP),
// "player:<id>" (ce qui ne concerne qu'un joueur), "theatre:<id>" (une opération).
// =========================================

const WAIT_MS = 25_000;
const waiters = new Map(); // sujet -> Set(fonction)

function wake(topic) {
    for (const fn of [...(waiters.get(topic) || [])]) fn();
}

// Ce qui ne concerne qu'un joueur (invitation au bloc, fouille) : son numéro change,
// et son panel (GET /api/panel/rp/live) sait qu'il doit se remettre à jour
let count = Date.now();
const versions = new Map(); // discordId -> numéro

function notify(...ids) {
    for (const id of ids) {
        versions.set(String(id), ++count);
        wake(`player:${id}`);
    }
}
const versionOf = (id) => versions.get(String(id)) || 0;

// Attend un changement sur un des sujets, la fin du délai ou le départ du joueur (res fermée)
function wait(topics, res, ms = WAIT_MS) {
    return new Promise((resolve) => {
        const done = () => {
            clearTimeout(timer);
            res?.off?.("close", done);
            for (const t of topics) {
                const set = waiters.get(t);
                set?.delete(done);
                if (set && !set.size) waiters.delete(t);
            }
            resolve();
        };
        const timer = setTimeout(done, ms);
        for (const t of topics) {
            if (!waiters.has(t)) waiters.set(t, new Set());
            waiters.get(t).add(done);
        }
        res?.on?.("close", done);
    });
}

module.exports = { WAIT_MS, wake, wait, notify, versionOf };
