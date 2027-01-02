// =========================================
// SERVEUR DU TÉLÉPHONE (AfterPhone)
// -----------------------------------------
// Tourne dans le même programme qu'AfterBot et lit la même base.
// Toutes les adresses commencent par /api.
//
// Connexion : « Se connecter avec Discord » (OAuth2). Discord confirme
// l'identité du joueur, puis on pose un cookie de session sécurisé.
// =========================================

const crypto = require("crypto");
const express = require("express");
const { db } = require("../database/db");
const bank = require("../economy/bank");
const atm = require("../economy/atm");
const imperial =require("../economy/imperial");
const imperialCards = require("../economy/imperialCards");
const imperialBankers = require("../economy/imperialBankers");
const imperialContracts = require("../economy/imperialContracts");
const imperialMessages = require("../economy/imperialMessages");
const { contractOut, messageOut } = require("./imperialOut");
const { registerImperialBankerRoutes } = require("./imperialBankerRoutes");
const { registerImperialCompanyRoutes, companiesListOut } = require("./imperialCompanyRoutes");
const imperialCompanies = require("../economy/imperialCompanies");
const ui = require("../utils/embeds");
const { useLoginLink } = require("./loginLinks");
const live = require("./live");
const { PhoneError } = require("../phone/common");
const { registerMessagesRoutes } = require("../phone/messages");
const { registerCallRoutes } = require("../phone/calls");
const { registerMediaRoutes } = require("../phone/media");
const { registerSnapRoutes } = require("../phone/snapmatic");
const { registerPictureRoutes } = require("../phone/pictures");
const { registerPanelRoutes } = require("./panelRoutes");
const { createDirectory } = require("./panelAccess");
const { registerPanelStaffRoutes } = require("./panelStaffRoutes");
const { registerPanelNpcRoutes } = require("./panelNpcRoutes");
const { registerPanelBankRoutes } = require("./panelBankRoutes");
const { registerPhoneBankRoutes } = require("./phoneBankRoutes");
const { registerPanelJobRoutes } = require("./panelJobRoutes");
const { registerPanelAtmRoutes } = require("./panelAtmRoutes");
const { registerPanelHospitalRoutes } = require("./panelHospitalRoutes");
const { registerPanelIllegalRoutes } = require("./panelIllegalRoutes");
const { registerPanelStreetRoutes } = require("./panelStreetRoutes");
const { registerPanelHeistRoutes } = require("./panelHeistRoutes");
const { registerPanelFarmRoutes } = require("./panelFarmRoutes");
const { registerPanelActionRoutes } = require("./panelActionRoutes");
const { registerPanelMetalRoutes } = require("./panelMetalRoutes");
const { registerPanelFastfoodRoutes } = require("./panelFastfoodRoutes");
const { registerPanelDealershipRoutes } = require("./panelDealershipRoutes");
const { registerPanelAccountRoutes } = require("./panelAccountRoutes");
const { registerPanelTradeRoutes } = require("./panelTradeRoutes");
const { registerVitrineRoutes } = require("./vitrineRoutes");
const { registerTaxiRoutes } = require("./taxiRoutes");
const trade = require("../trade/trade");
const { registerPanelVehicleRoutes } = require("./panelVehicleRoutes");
const { registerPanelGarageRoutes } = require("./panelGarageRoutes");
const { registerPanelRealestateRoutes } = require("./panelRealestateRoutes");
const { registerPanelMapRoutes } = require("./panelMapRoutes");
const realestate = require("../realestate/realestate");
const { sendLog } = require("./panelLog");
const { ensurePhone } = require("../phone/ensurePhone");
const handsets = require("../phone/handsets");
const tablets = require("../phone/tablets");
const rpGate = require("./rpGate");
const { registerPoliceRoutes } = require("./policeRoutes");
const { registerPanelComaRoutes } = require("./panelComaRoutes");
const { registerGovernmentRoutes } = require("./governmentRoutes");
const { registerJusticeRoutes } = require("./justiceRoutes");
const { registerApplicationRoutes, createPortalAccess } = require("./applicationRoutes");
const { registerHallRoutes } = require("./hallRoutes");
const { registerPanelSessionRoutes, startPresenceSweep } = require("./panelSessionRoutes");

const SESSION_COOKIE = "ap_session";
const STATE_COOKIE = "ap_oauth_state";
const SESSION_DAYS = 30;

// ---------- Petits outils ----------

function parseCookies(header) {
    const out = {};
    for (const part of String(header || "").split(";")) {
        const i = part.indexOf("=");
        if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    }
    return out;
}

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

// Limite simple : n essais par fenêtre de temps (en mémoire)
function makeLimiter(max, windowMs) {
    const hits = new Map();
    return (key) => {
        const now = Date.now();
        const entry = hits.get(key);
        if (!entry || entry.resetAt < now) {
            hits.set(key, { count: 1, resetAt: now + windowMs });
            return true;
        }
        entry.count += 1;
        return entry.count <= max;
    };
}

// ---------- Mise en forme envoyée au téléphone ----------

function txOut(t) {
    return {
        id: t.id,
        at: t.at,
        type: t.type,
        amount: t.amount,
        label: t.label,
        counterpart: { name: t.counterpart_name, accountNumber: t.counterpart_account },
        note: t.note,
        by: t.by_name ? { name: t.by_name, role: t.by_role || undefined } : undefined,
        cardId: t.card_id || undefined,
        balanceAfter: t.balance_after
    };
}

function profileOut(p) {
    return {
        discordId: p.discord_id,
        firstName: p.first_name,
        lastName: p.last_name,
        phone: p.phone_number,
        accountNumber: p.account_number,
        // false = nouveau joueur (ou téléphone réinitialisé) : configuration de bienvenue
        phoneClaimed: Boolean(p.phone_claimed)
    };
}

function createApiServer(client) {
    const config = client.config;
    const { phoneUrl, clientSecret } = config.api;
    const redirectUri = `${phoneUrl}/api/auth/callback`;
    const secureCookies = phoneUrl.startsWith("https://");
    const phoneOrigin = new URL(phoneUrl).origin;

    const app = express();
    app.set("trust proxy", 1);
    app.disable("x-powered-by");
    // Téléphone d'un autre joueur (volé, prêté) : les mêmes adresses, précédées de
    // /api/p/<n° d'appareil>. auth vérifie que le joueur a bien cet appareil sur lui.
    // AfterPad (le sien ou celui d'un autre) : pareil avec /api/t/<n° de tablette>.
    app.use((req, res, next) => {
        const match = /^\/api\/([pt])\/(\d{1,12})(\/.*)$/.exec(req.url);
        if (match) {
            req[match[1] === "t" ? "tabletId" : "handsetId"] = Number(match[2]);
            req.url = `/api${match[3]}`;
        }
        next();
    });
    // Données du téléphone (fond d'écran perso, contacts avec photo) : plus lourdes
    const stateJson = express.json({ limit: "4mb" });
    app.use((req, res, next) => (req.path === "/api/phone/state" ? stateJson(req, res, next) : next()));
    // 512 ko : fiches AirDrop et photos de profil (les photos/vidéos passent par /api/media)
    app.use(express.json({ limit: "512kb" }));
    // Jamais de cache sur les réponses du serveur (sessions, soldes…)
    app.use((req, res, next) => {
        res.setHeader("Cache-Control", "no-store");
        next();
    });

    const cookie = (name, value, maxAgeSeconds) =>
        `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secureCookies ? "; Secure" : ""}`;

    // Protection : une action (POST/DELETE) doit venir du téléphone lui-même
    app.use((req, res, next) => {
        if (req.method === "GET") return next();
        const origin = req.get("origin");
        if (origin && origin !== phoneOrigin) {
            return res.status(403).json({ error: "Origine refusée." });
        }
        next();
    });

    // ---------- Session ----------

    const findSession = db.prepare("SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?");

    function sessionOf(req) {
        const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
        return token ? findSession.get(sha256(token), Date.now()) : null;
    }


    // Téléphone : session ET téléphone (attribué à la création du personnage) obligatoires
    function auth(req, res, next) {
        const session = sessionOf(req);
        let player = session ? bank.getPlayer(session.discord_id) : null;
        // Personnage créé sur le panel mais téléphone pas encore attribué : on l'attribue
        if (session && !player) {
            try {
                player = ensurePhone(client, session.discord_id);
            } catch {
                player = null;
            }
        }
        if (!player) return res.status(401).json({ error: "Non connecté." });
        req.session = session;
        req.player = player;
        // Verrou RP : téléphone fermé tant que le joueur n'est pas pointé en jeu
        if (!rpGate.allow(req, res, player.discord_id)) return;

        // Téléphone d'un autre, ou AfterPad : tout se passe comme si son propriétaire l'utilisait
        if (req.handsetId || req.tabletId) {
            const device = req.tabletId ? "AfterPad" : "Téléphone";
            try {
                const opened = req.tabletId
                    ? tablets.open({ session, tabletId: req.tabletId })
                    : handsets.openStolen({ session, handsetId: req.handsetId });
                req.stolen = opened.player.discord_id !== session.discord_id;
                req.player = opened.player;
                req.session = opened.session;
                if (opened.first && req.stolen) {
                    sendLog(client, {
                        title: `📱 ${device} d'un autre joueur ouvert`, memberId: session.discord_id,
                        fields: [{ name: `📱 ${device} de`, value: `${bank.fullName(opened.player)} (<@${opened.player.discord_id}>)`, inline: true }]
                    });
                }
            } catch (error) {
                if (error instanceof PhoneError) return res.status(error.status).json({ error: error.message, code: error.code });
                console.error("❌ Ouverture d'un appareil :", error);
                return res.status(500).json({ error: "Erreur du serveur, réessayez." });
            }
            return next();
        }

        // Son propre téléphone : il doit l'avoir sur lui
        handsets.ensureHandset(player.discord_id);
        if (handsets.statusOf(player.discord_id) !== "held") {
            return res.status(423).json({ error: "Tu n'as plus ton téléphone sur toi.", code: "phone_lost" });
        }
        next();
    }

    // Panel : session + rôle whitelist (ou grade staff) sur le serveur Discord, vérifiés à chaque appel.
    // Personnage et téléphone pas obligatoires : req.player vaut null sans /telephone.
    // req.grade : grade staff ("moderateur" | "respStaff" | "admin") ou null.
    const directory = client.panelDirectory || createDirectory(client);
    const isWhitelisted = (id) => directory.isWhitelisted(id);
    async function panelAuth(req, res, next) {
        const session = sessionOf(req);
        if (!session) return res.status(401).json({ error: "Non connecté." });
        let ok;
        try {
            req.grade = await directory.staffGrade(session.discord_id);
            ok = Boolean(req.grade) || await isWhitelisted(session.discord_id);
        } catch (error) {
            console.error("❌ Panel : vérification whitelist impossible :", error?.message || error);
            return res.status(503).json({ error: "Discord ne répond pas, réessaie dans un instant." });
        }
        if (!ok) {
            return res.status(403).json({
                error: "Tu dois être whitelisté sur le serveur Discord pour accéder au panel.",
                code: "not_whitelisted"
            });
        }
        req.session = session;
        req.discordId = session.discord_id;
        // Personnage créé => téléphone attribué automatiquement (plus de /telephone)
        try {
            req.player = ensurePhone(client, session.discord_id);
        } catch (error) {
            console.error("❌ Téléphone automatique impossible :", error?.message || error);
            req.player = bank.getPlayer(session.discord_id);
        }
        // Verrou RP : tout sauf l'accueil, le pointage et le Staff demande d'être en jeu
        if (!rpGate.allow(req, res, req.discordId)) return;
        next();
    }

    // Wiki et candidatures : ouverts aussi aux arrivants (voir applicationRoutes.js)
    const portalAccess = createPortalAccess({ directory, config });

    // Transforme les erreurs de la banque en message lisible
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof bank.BankError) {
                return res.status(400).json({ error: error.message });
            }
            if (error instanceof PhoneError) {
                return res.status(error.status).json({ error: error.message });
            }
            console.error("❌ Erreur API :", error);
            res.status(500).json({ error: "Erreur du serveur, réessayez." });
        }
    };

    // ---------- Connexion Discord ----------

    app.get("/api/auth/login", (req, res) => {
        if (!clientSecret) {
            return res.status(500).send("CLIENT_SECRET manquant dans le .env d'AfterBot.");
        }
        const state = crypto.randomBytes(16).toString("hex");
        const url = new URL("https://discord.com/oauth2/authorize");
        url.search = new URLSearchParams({
            client_id: config.discord.clientId,
            response_type: "code",
            redirect_uri: redirectUri,
            scope: "identify",
            state,
            prompt: "none"
        });
        res.setHeader("Set-Cookie", cookie(STATE_COOKIE, state, 600));
        res.redirect(url.toString());
    });

    // Ouvre une session pour ce joueur (cookie) puis renvoie sur le téléphone
    function openSession(res, discordId) {
        const token = crypto.randomBytes(32).toString("hex");
        db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
            .run(sha256(token), discordId, Date.now() + SESSION_DAYS * 86400_000);
        db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
        res.setHeader("Set-Cookie", [
            cookie(SESSION_COOKIE, token, SESSION_DAYS * 86400),
            cookie(STATE_COOKIE, "", 0)
        ]);
        res.setHeader("Cache-Control", "no-store");
        res.redirect(`${phoneUrl}/?login=ok`);
    }

    // Lien personnel de connexion (créé par createLoginLink ; plus envoyé par une commande depuis la fin de /telephone)
    app.get("/api/auth/link", (req, res) => {
        const discordId = useLoginLink(req.query.t);
        if (!discordId || !bank.getPlayer(discordId)) {
            console.warn("⚠️ Connexion téléphone : lien invalide ou expiré.");
            return res.redirect(`${phoneUrl}/?login=link_expired`);
        }
        openSession(res, discordId);
    });

    app.get("/api/auth/callback", handle(async (req, res) => {
        const back = (reason, detail) => {
            console.warn(`⚠️ Connexion Discord refusée (${reason}) : ${detail}`);
            return res.redirect(`${phoneUrl}/?login=${reason}`);
        };
        const { code, state } = req.query;
        const expected = parseCookies(req.headers.cookie)[STATE_COOKIE];
        if (!code || !state) return back("error", "code ou state absent");
        if (!expected || state !== expected) return back("error", "cookie de state absent ou différent (autre navigateur ?)");

        const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                client_id: config.discord.clientId,
                client_secret: clientSecret,
                grant_type: "authorization_code",
                code: String(code),
                redirect_uri: redirectUri
            })
        });
        if (!tokenRes.ok) return back("error", `échange du code refusé par Discord (${tokenRes.status})`);
        const { access_token: accessToken } = await tokenRes.json();

        const userRes = await fetch("https://discord.com/api/users/@me", {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        if (!userRes.ok) return back("error", `profil Discord illisible (${userRes.status})`);
        const user = await userRes.json();

        // Avec un téléphone (/telephone) : connexion comme avant.
        // Sans téléphone : whitelisté, staff ou arrivant (qui ne voit que l'espace candidature).
        if (!bank.getPlayer(user.id)) {
            const access = await portalAccess(user.id).catch(() => null);
            if (!access) return back("not_whitelisted", `${user.id} n'est ni arrivant, ni whitelisté, ni staff`);
        }

        openSession(res, user.id);
    }));

    app.post("/api/auth/logout", (req, res) => {
        const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
        if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
        res.setHeader("Set-Cookie", cookie(SESSION_COOKIE, "", 0));
        res.json({ ok: true });
    });

    app.get("/api/me", auth, (req, res) => {
        res.json({ player: profileOut(req.player), own: !req.stolen });
    });

    // Le téléphone a été remis à neuf pour ce joueur : on ne l'effacera plus
    app.post("/api/me/claim", auth, (req, res) => {
        if (req.stolen) return res.json({ player: profileOut(req.player) });
        db.prepare("UPDATE players SET phone_claimed = 1 WHERE discord_id = ?").run(req.player.discord_id);
        res.json({ player: profileOut(bank.getPlayer(req.player.discord_id)) });
    });

    // ---------- Code ATM (le même dans Buckme, Buckme Pro et Imperial) ----------
    // Le code n'est envoyé que sur demande (après le Face ID de l'app)

    app.get("/api/atm", auth, (req, res) => {
        res.json({ hasPin: Boolean(atm.getPin(req.player.discord_id)) });
    });

    app.get("/api/atm/pin", auth, (req, res) => {
        res.json({ pin: atm.getPin(req.player.discord_id) });
    });

    app.post("/api/atm/pin", auth, handle((req, res) => {
        atm.setPin(req.player.discord_id, String(req.body?.pin ?? ""));
        res.json({ hasPin: true });
    }));

    // ---------- Buckme ----------

    // Le téléphone qui reçoit un virement se met à jour tout de suite
    function notifyAccount(accountNumber) {
        const found = bank.findAccount(accountNumber);
        if (!found) return;
        if (found.kind === "company") {
            const c = found.row;
            live.emit([c.owner_id, ...bank.getMembers(c.id).map((m) => m.discord_id)], "bank", {});
        } else if (found.kind === "imperial_company") {
            live.emit(imperialCompanies.peopleOf(found.row.id), "imperial", {});
        } else if (found.row.discord_id) {
            live.emit(found.row.discord_id, "bank", {});
        }
    }

    function buckmeOut(p) {
        return {
            accountNumber: p.account_number,
            holder: bank.fullName(p),
            unlocked: Boolean(p.buckme_unlocked),
            savingsUnlocked: Boolean(p.savings_unlocked),
            currentBalance: p.current_balance,
            savingsBalance: p.savings_balance,
            // Même forme que l'ancien stockage du téléphone : un dépôt sur
            // l'épargne n'apparaît qu'une fois (côté épargne, montant positif)
            transactions: p.buckme_unlocked
                ? [
                    ...bank.getTransactions(p.account_number, "current")
                        .filter((t) => t.type !== "savings_deposit")
                        .map((t) => ({ ...txOut(t), account: "current" })),
                    ...bank.getTransactions(p.account_number, "savings").map((t) => ({ ...txOut(t), account: "savings" }))
                ].sort((a, b) => b.at - a.at || b.id - a.id)
                : []
        };
    }

    app.get("/api/buckme", auth, (req, res) => {
        res.json(buckmeOut(req.player));
    });

    app.post("/api/buckme/transfer", auth, handle((req, res) => {
        const { toAccount, amountCents, note } = req.body || {};
        bank.transfer({ discordId: req.player.discord_id, toAccount, amountCents, note });
        notifyAccount(toAccount);
        res.json(buckmeOut(bank.getPlayer(req.player.discord_id)));
    }));

    app.post("/api/buckme/savings", auth, handle((req, res) => {
        const { amountCents } = req.body || {};
        const player = bank.depositToSavings({ discordId: req.player.discord_id, amountCents });
        res.json(buckmeOut(player));
    }));

    // Nom du titulaire d'un compte (pour confirmer avant un virement)
    app.get("/api/accounts/:number", auth, (req, res) => {
        const found = bank.findAccount(req.params.number);
        if (!found) return res.status(404).json({ error: "Ce numéro de compte n'existe pas." });
        res.json({ accountNumber: found.row.account_number, name: found.name, kind: found.kind });
    });

    // ---------- Buckme Pro ----------

    const unlockLimiter = makeLimiter(5, 10 * 60_000);

    function proOut(req) {
        const link = bank.getCompanyFor(req.player.discord_id);
        if (!link) return { hasCompany: false };
        // Le patron tape son code ; les membres entrent directement
        const unlocked = link.role === "member" || Boolean(req.session.pro_unlocked);
        if (!unlocked) return { hasCompany: true, role: link.role, unlocked: false };
        const c = link.company;
        const owner = bank.getPlayer(c.owner_id);
        return {
            hasCompany: true,
            role: link.role,
            unlocked: true,
            company: {
                name: c.name,
                accountNumber: c.account_number,
                balance: c.balance,
                owner: { name: bank.fullName(owner), phone: owner.phone_number },
                createdAt: c.created_at
            },
            members: bank.getMembers(c.id).map((m) => ({
                id: m.discord_id,
                name: `${m.first_name} ${m.last_name}`.trim(),
                phone: m.phone_number,
                addedAt: m.added_at
            })),
            transactions: bank.getTransactions(c.account_number, "company").map(txOut)
        };
    }

    app.get("/api/pro", auth, (req, res) => {
        res.json(proOut(req));
    });

    app.post("/api/pro/unlock", auth, handle((req, res) => {
        const link = bank.getCompanyFor(req.player.discord_id);
        if (!link) throw new bank.BankError("Aucun compte entreprise.");
        if (!unlockLimiter(req.player.discord_id)) {
            throw new bank.BankError("Trop d'essais. Réessayez dans 10 minutes.");
        }
        if (link.role === "boss" && !bank.verifyAccessCode(link.company.id, String(req.body?.code || ""))) {
            throw new bank.BankError("Code incorrect.");
        }
        db.prepare("UPDATE sessions SET pro_unlocked = 1 WHERE token_hash = ?").run(req.session.token_hash);
        req.session.pro_unlocked = 1;
        res.json(proOut(req));
    }));

    app.post("/api/pro/lock", auth, (req, res) => {
        db.prepare("UPDATE sessions SET pro_unlocked = 0 WHERE token_hash = ?").run(req.session.token_hash);
        req.session.pro_unlocked = 0;
        res.json(proOut(req));
    });

    // Les actions Pro demandent que l'app soit ouverte (code tapé pour le patron)
    function proOpen(req, res, next) {
        const link = bank.getCompanyFor(req.player.discord_id);
        if (!link) return res.status(400).json({ error: "Aucun compte entreprise." });
        if (link.role === "boss" && !req.session.pro_unlocked) {
            return res.status(403).json({ error: "Tapez d'abord le code d'accès." });
        }
        next();
    }

    app.post("/api/pro/transfer", auth, proOpen, handle((req, res) => {
        const { toAccount, amountCents, note } = req.body || {};
        bank.transfer({ discordId: req.player.discord_id, fromCompany: true, toAccount, amountCents, note });
        notifyAccount(toAccount);
        res.json(proOut(req));
    }));

    app.post("/api/pro/members", auth, proOpen, handle((req, res) => {
        bank.addMember({ bossId: req.player.discord_id, phone: String(req.body?.phone || "") });
        res.json(proOut(req));
    }));

    app.delete("/api/pro/members/:id", auth, proOpen, handle((req, res) => {
        bank.removeMember({ bossId: req.player.discord_id, memberId: req.params.id });
        res.json(proOut(req));
    }));

    // ---------- Buck Me Imperial (Banque Winchester) ----------
    // Accès activé par un banquier (/imperial activer) ; le client tape
    // son code une fois par téléphone. Suspendu ou révoqué : tout est refusé.

    const imperialLimiter = makeLimiter(5, 10 * 60_000);

    function imperialOut(req) {
        const client = imperial.getClient(req.player.discord_id);
        const status = client?.status || "none";
        const unlocked = status === "active" && Boolean(req.session.imperial_unlocked);
        // banker : ce joueur peut ouvrir l'espace banquier (avec son propre code)
        const banker = imperialBankers.isBanker(req.player.discord_id);
        // companies : entreprises Imperial dont ce joueur fait partie (accès séparé, code à elles)
        const companies = companiesListOut(req);
        if (!unlocked) return { status, unlocked: false, banker, companies };
        const p = req.player;
        return {
            status,
            unlocked: true,
            banker,
            companies,
            client: {
                firstName: p.first_name,
                lastName: p.last_name,
                holder: bank.fullName(p),
                activatedAt: client.activated_at,
                advisor: client.activated_by_name
            },
            // Compte Imperial, séparé du compte Buckme
            account: {
                number: client.account_number,
                balance: client.balance,
                bank: "Winchester Bank"
            },
            transactions: imperial.getAccountTransactions(p.discord_id).map(txOut),
            cards: imperialCards.cardsOfOwner(p.discord_id).map(cardOut),
            // Contrats négociés (épargne, crédit, placement) et messagerie avec la banque
            contracts: imperialContracts.contractsOf(p.discord_id).map((c) => contractOut(c)),
            messages: imperialMessages.thread(p.discord_id).map(messageOut),
            unreadMessages: imperialMessages.unreadForClient(p.discord_id),
            requests: imperialCards.requestsOf(p.discord_id).map((r) => ({
                id: r.id,
                kind: r.kind,
                label: imperialCards.REQUEST_LABELS[r.kind],
                status: r.status,
                createdAt: r.created_at,
                response: r.response,
                payload: r.payload
            }))
        };
    }

    function cardOut(c) {
        const holder = bank.getPlayer(c.holder_id);
        const u = imperialCards.usage(c);
        return {
            id: c.id,
            kind: c.kind,
            holder: holder ? bank.fullName(holder) : "",
            relation: c.relation,
            last4: imperialCards.last4(c),
            expires: c.expires,
            status: c.status,
            statusLabel: imperialCards.STATUS_LABELS[c.status],
            payLimit: c.pay_limit,
            withdrawLimit: c.withdraw_limit,
            paid30: u.paid,
            withdrawn30: u.withdrawn,
            payLeft: u.payLeft,
            withdrawLeft: u.withdrawLeft,
            createdAt: c.created_at
        };
    }

    // Les actions Imperial demandent un accès actif ET le code tapé sur ce téléphone
    function imperialOpen(req, res, next) {
        if (imperial.getStatus(req.player.discord_id) !== "active") {
            return res.status(403).json({ error: "Votre accès Buck Me Imperial n'est pas actif." });
        }
        if (!req.session.imperial_unlocked) {
            return res.status(403).json({ error: "Tapez d'abord votre code d'accès." });
        }
        next();
    }

    app.get("/api/imperial", auth, (req, res) => {
        res.json(imperialOut(req));
    });

    app.post("/api/imperial/unlock", auth, handle((req, res) => {
        const status = imperial.getStatus(req.player.discord_id);
        if (status === "none") throw new bank.BankError("Aucun accès Buck Me Imperial.");
        if (status !== "active") throw new bank.BankError("Votre accès Buck Me Imperial n'est pas actif.");
        if (!imperialLimiter(req.player.discord_id)) {
            throw new bank.BankError("Trop d'essais. Réessayez dans 10 minutes.");
        }
        if (!imperial.verifyCode(req.player.discord_id, String(req.body?.code || ""))) {
            throw new bank.BankError("Code incorrect.");
        }
        db.prepare("UPDATE sessions SET imperial_unlocked = 1 WHERE token_hash = ?").run(req.session.token_hash);
        req.session.imperial_unlocked = 1;
        res.json(imperialOut(req));
    }));

    // Virement gratuit depuis le compte Imperial vers n'importe quel compte
    app.post("/api/imperial/transfer", auth, imperialOpen, handle((req, res) => {
        const { toAccount, amountCents, note } = req.body || {};
        bank.transfer({ discordId: req.player.discord_id, fromImperial: true, toAccount, amountCents, note });
        notifyAccount(toAccount);
        res.json(imperialOut(req));
    }));

    // Cartes : blocage temporaire par le client, carte perdue
    app.post("/api/imperial/cards/:id/block", auth, imperialOpen, handle((req, res) => {
        imperialCards.clientBlock({ ownerId: req.player.discord_id, cardId: req.params.id, blocked: Boolean(req.body?.blocked) });
        res.json(imperialOut(req));
    }));

    app.post("/api/imperial/cards/:id/lost", auth, imperialOpen, handle((req, res) => {
        imperialCards.reportLost({ ownerId: req.player.discord_id, cardId: req.params.id });
        notifyBankers(req.player, "Carte perdue ou compromise : remplacement demandé");
        res.json(imperialOut(req));
    }));

    // Demandes au banquier (nouvelle carte, carte secondaire, plafonds, désactivation)
    app.post("/api/imperial/requests", auth, imperialOpen, handle((req, res) => {
        const { kind, ...data } = req.body || {};
        const request = imperialCards.createRequest({ ownerId: req.player.discord_id, kind: String(kind || ""), data });
        notifyBankers(req.player, imperialCards.REQUEST_LABELS[request.kind] + " (demande #" + request.id + ")");
        res.json(imperialOut(req));
    }));

    // Contrats : versement sur une épargne ou un placement, remboursement de crédit
    app.post("/api/imperial/contracts/:id/op", auth, imperialOpen, handle((req, res) => {
        const contract = imperialContracts.getContract(req.params.id);
        if (!contract || contract.client_id !== req.player.discord_id) throw new bank.BankError("Contrat introuvable.");
        imperialContracts.operate({
            contractId: contract.id,
            type: String(req.body?.type || ""),
            amountCents: req.body?.amountCents,
            by: { id: req.player.discord_id, name: bank.fullName(req.player), banker: false }
        });
        live.emit(imperialBankers.activeBankerIds(), "imperialBanker", {});
        res.json(imperialOut(req));
    }));

    // Messagerie avec la Banque Winchester
    app.post("/api/imperial/messages", auth, imperialOpen, handle((req, res) => {
        imperialMessages.send({
            clientId: req.player.discord_id,
            fromBank: false,
            author: { id: req.player.discord_id, name: bank.fullName(req.player) },
            body: req.body?.body
        });
        const ids = imperialBankers.activeBankerIds().filter((id) => id !== req.player.discord_id);
        live.emit(ids, "imperialBanker", {});
        live.emit(ids, "imperialNotice", { title: "Message client Imperial", body: `${bank.fullName(req.player)} vous a écrit.`, banker: true });
        res.json(imperialOut(req));
    }));

    app.post("/api/imperial/messages/read", auth, imperialOpen, (req, res) => {
        imperialMessages.markRead(req.player.discord_id, "client");
        res.json(imperialOut(req));
    });

    // Prévient les banquiers dans le salon de logs (ne bloque jamais la réponse)
    function notifyBankers(player, text) {
        live.emit(imperialBankers.activeBankerIds(), "imperialBanker", {});
        ui.sendLog(client, ui.logEmbed({
            title: "📥 Nouvelle demande Buck Me Imperial",
            color: 0xC9A45C,
            description: `${bank.fullName(player)} : ${text}\nÀ traiter dans l'espace banquier ou dans la Banque du panel.`
        })).catch(() => {});
    }

    app.post("/api/imperial/lock", auth, (req, res) => {
        db.prepare("UPDATE sessions SET imperial_unlocked = 0 WHERE token_hash = ?").run(req.session.token_hash);
        req.session.imperial_unlocked = 0;
        res.json(imperialOut(req));
    });

    // ---------- Apps entre joueurs ----------

    const tools = { auth, handle };
    live.registerLiveRoutes(app, tools);
    registerImperialBankerRoutes(app, { auth, handle, client, txOut, cardOut });
    registerImperialCompanyRoutes(app, { auth, handle, txOut, notifyAccount });
    registerPhoneBankRoutes(app, { auth, handle, notifyAccount });
    handsets.registerHandsetRoutes(app, tools);
    tablets.registerTabletRoutes(app, {
        ...tools,
        onBought: (discordId, pay) => {
            notifyAccount(bank.getPlayer(discordId).account_number);
            sendLog(client, {
                title: "📱 AfterPad acheté", memberId: discordId,
                fields: [{ name: "💵 Prix", value: `${bank.formatMoney(tablets.PRICE * 100)} (${pay === "cash" ? "liquide" : "Buckme"})`, inline: true }]
            });
        }
    });
    registerMessagesRoutes(app, tools);
    registerCallRoutes(app, tools);
    registerMediaRoutes(app, tools);
    registerSnapRoutes(app, tools);
    // Photo de profil et Memoji (panel + téléphone)
    registerPictureRoutes(app, { auth, panelAuth, handle });
    // Panel After Story (même connexion que le téléphone)
    registerPanelRoutes(app, { panelAuth, handle, client, directory, portalAccess });
    registerPanelStaffRoutes(app, { panelAuth, client, directory });
    registerPanelNpcRoutes(app, { panelAuth, client, directory });
    registerPanelBankRoutes(app, { panelAuth, client, directory });
    registerPanelJobRoutes(app, { panelAuth, client });
    registerPanelAtmRoutes(app, { panelAuth, client });
    registerPanelHospitalRoutes(app, { panelAuth, client });
    registerPanelIllegalRoutes(app, { panelAuth, client });
    registerPanelStreetRoutes(app, { panelAuth, client });
    registerPanelHeistRoutes(app, { panelAuth, client });
    registerPanelFarmRoutes(app, { panelAuth, client });
    registerPanelActionRoutes(app, { panelAuth, client });
    registerPanelMetalRoutes(app, { panelAuth });
    registerPanelFastfoodRoutes(app, { panelAuth });
    registerPanelDealershipRoutes(app, { panelAuth });
    registerPanelTradeRoutes(app, { panelAuth, client });
    registerPanelAccountRoutes(app, { panelAuth, txOut, notifyAccount, makeLimiter });
    registerVitrineRoutes(app, { auth, panelAuth, client });
    registerTaxiRoutes(app, { auth, panelAuth, client });
    registerPanelVehicleRoutes(app, { panelAuth });
    registerPanelGarageRoutes(app, { panelAuth });
    registerPanelRealestateRoutes(app, { panelAuth, client });
    registerPoliceRoutes(app, { panelAuth, client });
    registerPanelComaRoutes(app, { panelAuth, client });
    registerGovernmentRoutes(app, { panelAuth, client, directory });
    registerJusticeRoutes(app, { panelAuth, client, directory });
    registerApplicationRoutes(app, { sessionOf, portalAccess, client, directory });
    registerHallRoutes(app, { sessionOf, client, directory });
    registerPanelSessionRoutes(app, { panelAuth, client });
    registerPanelMapRoutes(app, { panelAuth, client, directory });

    app.get("/api/health", (req, res) => res.json({ ok: true }));
    app.use("/api", (req, res) => res.status(404).json({ error: "Adresse inconnue." }));

    // Fichier trop lourd ou JSON illisible : réponse claire au lieu d'une page d'erreur
    app.use((error, req, res, next) => {
        if (res.headersSent) return next(error);
        if (error.type === "entity.too.large") return res.status(413).json({ error: "Fichier trop lourd." });
        if (error.type === "entity.parse.failed") return res.status(400).json({ error: "Requête illisible." });
        console.error("❌ Erreur API :", error);
        res.status(500).json({ error: "Erreur du serveur, réessayez." });
    });

    return app;
}

function startApiServer(client) {
    const app = createApiServer(client);
    const { port } = client.config.api;
    startPresenceSweep(client);
    require("../government/money").startSweep();
    require("../government/elections").startSweep();
    require("../npc/life").startClock();   // PNJ : salaires, sorties, achats
    trade.startClock();   // livraisons entre entreprises
    realestate.startClock();   // loyers du vendredi, fins de bail
    return app.listen(port, () => {
        console.log(`🌐 Serveur du téléphone prêt sur le port ${port}`);
    });
}

module.exports = { createApiServer, startApiServer };
