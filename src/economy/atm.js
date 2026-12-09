// =========================================
// CODE DU DISTRIBUTEUR (/atm)
// -----------------------------------------
// Un code à 4 chiffres par joueur, valable pour Buckme, Buckme Pro et
// Buck Me Imperial. Il se choisit et se revoit (Face ID) dans les apps
// du téléphone. 3 mauvais codes => distributeur bloqué LOCK_MINUTES.
// =========================================

const { db } = require("../database/db");
const { BankError } = require("./bank");

const MAX_FAILS = 3;
const LOCK_MINUTES = 10;

const q = {
    get: db.prepare("SELECT atm_pin, atm_fails, atm_locked_until FROM players WHERE discord_id = ?"),
    setPin: db.prepare("UPDATE players SET atm_pin = ?, atm_fails = 0, atm_locked_until = 0 WHERE discord_id = ?"),
    fail: db.prepare("UPDATE players SET atm_fails = ?, atm_locked_until = ? WHERE discord_id = ?"),
    reset: db.prepare("UPDATE players SET atm_fails = 0, atm_locked_until = 0 WHERE discord_id = ?")
};

function isValidPin(pin) {
    return /^\d{4}$/.test(String(pin ?? ""));
}

function getPin(discordId) {
    return q.get.get(String(discordId))?.atm_pin || null;
}

function setPin(discordId, pin) {
    if (!isValidPin(pin)) throw new BankError("Le code doit contenir exactement 4 chiffres.");
    const row = q.get.get(String(discordId));
    if (!row) throw new BankError("Tu n'as pas encore de téléphone : crée ton personnage sur le panel.");
    q.setPin.run(String(pin), String(discordId));
}

// Minutes restantes de blocage (0 = pas bloqué)
function lockedMinutes(discordId) {
    const row = q.get.get(String(discordId));
    const left = (row?.atm_locked_until || 0) - Date.now();
    return left > 0 ? Math.ceil(left / 60_000) : 0;
}

// Renvoie { ok: true } ou { ok: false, left, lockedMinutes }
function verifyPin(discordId, pin) {
    const id = String(discordId);
    const row = q.get.get(id);
    if (!row?.atm_pin) return { ok: false, left: 0, lockedMinutes: 0, noPin: true };
    const locked = lockedMinutes(id);
    if (locked) return { ok: false, left: 0, lockedMinutes: locked };
    if (String(pin) === row.atm_pin) {
        q.reset.run(id);
        return { ok: true };
    }
    // L'ancien blocage est fini : on repart de zéro
    const fails = (row.atm_locked_until && row.atm_locked_until <= Date.now() ? 0 : row.atm_fails) + 1;
    if (fails >= MAX_FAILS) {
        q.fail.run(0, Date.now() + LOCK_MINUTES * 60_000, id);
        return { ok: false, left: 0, lockedMinutes: LOCK_MINUTES };
    }
    q.fail.run(fails, 0, id);
    return { ok: false, left: MAX_FAILS - fails, lockedMinutes: 0 };
}

module.exports = { MAX_FAILS, LOCK_MINUTES, isValidPin, getPin, setPin, verifyPin, lockedMinutes };
