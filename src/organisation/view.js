// Ce que voit le staff avec /ranger-discord : l'aperçu, les résultats et les boutons

const { AttachmentBuilder, ButtonStyle } = require("discord.js");
const ui = require("../utils/embeds");
const { button } = require("../tickets/view");
const store = require("./store");
const { preview, doomed } = require("./organizer");

const plural = (n, word) => `${n} ${word}${n > 1 ? "s" : ""}`;
const some = (list, max = 12) => `${list.slice(0, max).join(", ")}${list.length > max ? `… et ${list.length - max} de plus` : ""}`;

function details(p, groups) {
    const block = (title, lines) => (lines.length ? [title, ...lines.map((l) => `- ${l}`), ""] : []);
    return [
        "RANGEMENT DU DISCORD : APERÇU", "",
        ...block("RÔLES CRÉÉS", p.roles),
        ...block("SALONS ET CATÉGORIES CRÉÉS", p.create),
        ...block("SALONS CHANGÉS", p.change.map((c) => `${c.from}${c.to !== c.from ? ` -> ${c.to}` : ""}${c.moved ? " [déplacé]" : ""}${c.rights ? " [droits]" : ""}`)),
        ...block("RANGÉS DANS LES ARCHIVES (avec leurs messages)", p.archive),
        ...block("INTROUVABLES (ignorés)", p.missing),
        ...(p.name ? [`NOM DU SERVEUR : ${p.name}`, ""] : []),
        ...block("À SUPPRIMER, SEULEMENT AVEC LE BOUTON ROUGE", groups.flatMap((g) => [g.label, ...g.channels.map((c) => `  ${c.name}`)]))
    ].join("\n");
}

async function panel(guild) {
    const p = preview(guild);
    const groups = doomed(guild);
    const todo = p.roles.length + p.create.length + p.change.length + p.archive.length + (p.name ? 1 : 0);
    const active = store.isActive();
    const lines = todo ? [
        "Rien n'est encore modifié. Le détail complet est dans le fichier.", "",
        p.roles.length ? `🎭 **${plural(p.roles.length, "rôle")} à créer** : ${some(p.roles)}` : null,
        p.create.length ? `✨ **À créer** : ${some(p.create)}` : null,
        p.change.length ? `🔁 **${plural(p.change.length, "salon")} ou catégories à renommer, déplacer ou régler**` : null,
        p.archive.length ? `📦 **${plural(p.archive.length, "salon")} vers les archives** : ${some(p.archive)}` : null,
        p.name ? `🏷️ **Nom du serveur** : ${p.name}` : null,
        p.missing.length ? `⚠️ **Introuvables, ignorés** : ${some(p.missing)}` : null
    ].filter((l) => l !== null) : ["Tout est déjà en place."];

    const buttons = [];
    if (todo) buttons.push(button("organise_apply", "Ranger le Discord", "✨", ButtonStyle.Success));
    if (active && groups.length) buttons.push(button("organise_purge", "Supprimer les salons RP", "🗑️", ButtonStyle.Danger));
    if (store.backup()) buttons.push(button("organise_undo", "Revenir en arrière", "↩️"));

    const embed = ui.info("🧹 Ranger le Discord", lines.join("\n"));
    return { message: await ui.toMessage(embed, { buttons }), file: new AttachmentBuilder(Buffer.from(details(p, groups), "utf8"), { name: "apercu-rangement.txt" }) };
}

function result(title, { done, failed, kept = [] }, next = "") {
    const lines = [
        `${plural(done, "changement")} fait${done > 1 ? "s" : ""}.`,
        kept.length ? `\n📌 **Gardées, car un salon y a été ajouté** : ${kept.join(", ")}` : null,
        failed.length ? `\n⚠️ **${plural(failed.length, "étape")} en échec**\n${some(failed.map((f) => `\n- ${f}`), 8)}\nRelance \`/ranger-discord\` pour réessayer.` : null,
        next ? `\n${next}` : null
    ].filter(Boolean).join("\n");
    return failed.length ? ui.warning(title, lines) : ui.success(title, lines);
}

async function confirmPurge(guild) {
    const groups = doomed(guild);
    const channels = groups.flatMap((g) => g.channels);
    const written = channels.filter((c) => c.lastMessageId);
    const embed = ui.warning("🗑️ Supprimer ces salons ?", [
        "**C'est définitif : les messages partent avec les salons, et « Revenir en arrière » ne les rend pas.**", "",
        ...groups.map((g) => `**${g.label}** : ${g.channels.length ? plural(g.channels.length, "salon") : "catégorie vide"}`),
        written.length ? `\n📝 **Ces salons contiennent des messages. Copie ce que tu veux garder avant** : ${written.map((c) => `<#${c.id}>`).join(" ")}` : null
    ].filter((l) => l !== null).join("\n"));
    return ui.toMessage(embed, { buttons: [button("organise_purge_yes", "Oui, supprimer", "🗑️", ButtonStyle.Danger)] });
}

module.exports = { panel, result, confirmPurge };
