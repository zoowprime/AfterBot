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

// Faux utilisateur / fausse interaction, juste assez pour les commandes
const fakeUser = (id, name) => ({
    id, username: name, tag: name, bot: false,
    toString: () => `<@${id}>`,
    displayAvatarURL: () => `https://cdn.discordapp.com/embed/avatars/0.png`,
    send: async () => {}
});

function fakeInteraction({ user, options = {}, sub, click }) {
    const replies = [];
    const logs = [];
    const interaction = {
        user,
        member: { displayName: user.username },
        replied: false,
        deferred: false,
        client: {
            config: { channels: { logs: "LOGS" }, api: { phoneUrl: "http://phone" } },
            channels: { fetch: async () => ({ send: async (m) => logs.push(m) }) },
            users: { fetch: async (id) => fakeUser(id, "u" + id) }
        },
        options: {
            getUser: (n) => options[n] ?? null,
            getString: (n) => options[n] ?? null,
            getNumber: (n) => options[n] ?? null,
            getSubcommand: () => sub
        },
        reply: async (payload) => {
            interaction.replied = true;
            replies.push(payload);
            return {
                resource: {
                    message: {
                        awaitMessageComponent: async () => ({
                            customId: click,
                            update: async (p) => replies.push(p)
                        })
                    }
                }
            };
        },
        followUp: async (payload) => replies.push(payload),
        editReply: async (payload) => replies.push(payload)
    };
    return { interaction, replies, logs };
}

const embedOf = (payload) => payload.embeds[0].toJSON();
const staff = fakeUser("900", "Banquier");
const joueur = fakeUser("901", "Joueur");

test("/telephone puis /banque crediter : réponses et logs en embeds verts", async () => {
    const tel = require("../src/commands/telephone");
    // Sans personnage : on demande /personnage d'abord
    let r = fakeInteraction({ user: joueur });
    await tel.execute(r.interaction);
    assert.match(embedOf(r.replies[0]).description, /\/personnage/);
    assert.equal(bank.getPlayer(joueur.id), null);

    require("../src/inventory/inventory").createCharacter({
        discordId: joueur.id, firstName: "Ana", lastName: "Diaz", nationality: "Américaine",
        sex: "Femme", birthplace: "Vice City", age: 25, photo: null
    });
    r = fakeInteraction({ user: joueur });
    await tel.execute(r.interaction);
    assert.equal(bank.fullName(bank.getPlayer(joueur.id)), "Ana Diaz");
    assert.equal(embedOf(r.replies[0]).title, "📱 Ton téléphone est prêt !");
    assert.equal(embedOf(r.logs[0]).color, 0x2ECC71);
    assert.equal(embedOf(r.logs[0]).footer.text, "AfterBot • After Story");

    const banque = require("../src/commands/banque");
    r = fakeInteraction({ user: staff, sub: "ouvrir-compte", options: { joueur } });
    await banque.execute(r.interaction);
    r = fakeInteraction({ user: staff, sub: "crediter", options: { joueur, montant: 1234.5, raison: "Salaire" } });
    await banque.execute(r.interaction);
    const reply = embedOf(r.replies[0]);
    assert.equal(reply.title, "💰 Dépôt effectué");
    assert.ok(r.replies[0].flags, "réponse éphémère");
    const log = embedOf(r.logs[0]);
    assert.equal(log.title, "💰 Dépôt Buckme");
    assert.equal(log.color, 0x2ECC71);
    const names = log.fields.map(f => f.name);
    assert.deepEqual(names, ["👤 Membre", "🪪 Titulaire", "🏦 Compte", "💰 Montant déposé", "📊 Nouveau solde", "📝 Motif", "👮 Staff", "📅 Date"]);
    assert.ok(log.thumbnail);

    // Erreur : en embed rouge
    r = fakeInteraction({ user: staff, sub: "debiter", options: { joueur, montant: 999999 } });
    await banque.execute(r.interaction);
    assert.equal(embedOf(r.replies[0]).color, 0xE74C3C);
});

test("/reset-telephone : annuler ne change rien, confirmer efface tout", async () => {
    const reset = require("../src/commands/reset-telephone");
    let r = fakeInteraction({ user: staff, options: { joueur, motif: "Test" }, click: "phonereset_no" });
    await reset.execute(r.interaction);
    assert.ok(bank.getPlayer(joueur.id));
    assert.equal(r.logs.length, 0);

    r = fakeInteraction({ user: staff, options: { joueur, motif: "Recommence à zéro" }, click: "phonereset_yes" });
    await reset.execute(r.interaction);
    assert.equal(bank.getPlayer(joueur.id), null);
    assert.equal(embedOf(r.replies[1]).title, "♻️ Téléphone réinitialisé");
    const log = embedOf(r.logs[0]);
    assert.equal(log.title, "♻️ Réinitialisation du téléphone");
    assert.ok(log.fields.some(f => f.name === "💸 Argent perdu" && f.value.includes("1 234,5")));

    // Plus de téléphone : message d'erreur clair
    r = fakeInteraction({ user: staff, options: { joueur, motif: "x" } });
    await reset.execute(r.interaction);
    assert.match(embedOf(r.replies[0]).description, /rien à réinitialiser/);
});
