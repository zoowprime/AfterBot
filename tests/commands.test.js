// Tests des commandes Discord (sans Discord) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const bank = require("../src/economy/bank");

const dir = path.join(__dirname, "..", "src", "commands");

test("toutes les commandes sont valides pour Discord", () => {
    for (const file of fs.readdirSync(dir).filter(f => f.endsWith(".js"))) {
        const command = require(path.join(dir, file));
        const json = command.data.toJSON(); // lance une erreur si une description est trop longue
        assert.ok(json.description.length <= 100, `${file} : description trop longue`);
        // Discord refuse une option obligatoire placée après une option facultative
        const checkOrder = (options = [], where) => {
            let optionalSeen = false;
            for (const o of options) {
                if (o.type === 1 || o.type === 2) { checkOrder(o.options, `${where} ${o.name}`); continue; }
                if (!o.required) optionalSeen = true;
                else assert.ok(!optionalSeen, `${where} : l'option obligatoire « ${o.name} » doit venir avant les facultatives`);
            }
        };
        checkOrder(json.options, `/${json.name}`);
    }
});

// Plus aucune commande RP : tout se passe sur le panel. /session annonce les sessions, /spoiler les nouveautés à venir, /plan-discord et /ranger-discord gèrent le serveur.
test("seules les commandes de modération, /session, /spoiler, /plan-discord et /ranger-discord restent sur Discord", () => {
    const names = fs.readdirSync(dir).filter(f => f.endsWith(".js")).map(f => require(path.join(dir, f)).data.name).sort();
    assert.deepEqual(names, ["ban", "kick", "mute", "plan-discord", "ranger-discord", "session", "spoiler", "warn", "wl"]);
});

test("personnage créé => téléphone attribué automatiquement (ex-/telephone)", () => {
    const inv = require("../src/inventory/inventory");
    const { ensurePhone } = require("../src/phone/ensurePhone");
    assert.equal(ensurePhone(null, "777"), null); // pas de personnage : pas de téléphone
    inv.createCharacter({ discordId: "777", firstName: "Lia", lastName: "Moss", nationality: "Américaine", sex: "Femme", birthplace: "Vice City", age: 25, photo: null });
    const player = ensurePhone(null, "777");
    assert.match(player.phone_number, /^555/);
    assert.equal(bank.fullName(player), "Lia Moss");
    assert.equal(player.buckme_unlocked, 0); // le compte reste à ouvrir par un banquier
    assert.equal(ensurePhone(null, "777").phone_number, player.phone_number); // définitif
});
