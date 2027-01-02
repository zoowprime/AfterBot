// =========================================
// JUSTICE DE LEONIDA
// -----------------------------------------
// Tout le monde (Actions, Justice) :
//   GET  /api/panel/justice/public                   la cour, audiences, jugements, avocats, mes affaires, mon casier
//   POST /api/panel/justice/complaints               { kind, targetId, title, facts, claim }
//   POST /api/panel/justice/erasures                 { recordId, reason }
//   GET  /api/panel/justice/cases/:id                le dossier (cour, parties, avocats)
//   POST /api/panel/justice/cases/:id/:op            voir OPS ; les droits sont dans src/justice/
//   GET  /api/panel/justice/hearings/:id?after=      audience en direct, pour tous (attend un changement)
//   GET|POST /api/panel/justice/custody[/:op]        écran de cellule : lawyer | bail { method }   (ouvert en cellule, rpGate)
// Cour (tablette) :
//   GET  /api/panel/justice                          tout l'accueil, selon le poste
//   POST /api/panel/justice/desk/:op                 voir DESK
// Avocats (tablette du cabinet) :
//   GET  /api/panel/justice/lawyer    ·   POST /api/panel/justice/lawyer/:op   bar | counsel { id, accept } | call { id }
// VDPD (tablette, app Justice) :
//   GET  /api/panel/justice/police    ·   POST /api/panel/justice/police/:op   transmit | warrant | done { id } | serve { id }
// Staff (lecture : Modérateur ; annuler : Resp. staff) :
//   GET  /api/panel/staff/justice     ·   POST /api/panel/staff/justice/judgments/:id/cancel { motif }
// Règles : src/justice/.
// =========================================

const company = require("../company/company");
const inv = require("../inventory/inventory");
const bank = require("../economy/bank");
const bus = require("../actions/panelBus");
const police = require("../police/police");
const laws = require("../government/laws");
const news = require("../government/news");
const invoices = require("../farm/invoices");
const calls = require("../phone/calls");
const live = require("./live");
const court = require("../justice/court");
const bar = require("../justice/bar");
const cases = require("../justice/cases");
const judgments = require("../justice/judgments");
const warrants = require("../justice/warrants");
const custody = require("../justice/custody");
const payouts = require("../justice/payouts");
const erasures = require("../justice/erasures");
const { can } = require("./panelAccess");
const panelStaff = require("../staff/panelStaff");
const ui = require("../utils/embeds");
const { sendLog, sendDm } = require("./panelLog");

const COLOR = 0xc9a45c;
const LIVE_MS = 20_000;
const usd = (n) => bank.formatMoney(n * 100);

// « Amende 500 $, prison 20 min… » d'un jugement ou d'un accord
const penaltyText = (p) => [p.fine && `amende de ${usd(p.fine)}`, p.jail && `prison : ${p.jail} min`, p.damages && `dommages et intérêts : ${usd(p.damages)}`, p.extra].filter(Boolean).join(", ") || "aucune peine";

function registerJusticeRoutes(app, { panelAuth, client, directory }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res, req.discordId);
        } catch (error) {
            if (error instanceof company.CompanyError || error instanceof inv.InventoryError || error instanceof bank.BankError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur justice :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const root = "/api/panel/justice";
    const unknown = (res) => res.status(404).json({ error: "Action inconnue." });
    const pick = (table, op) => (Object.hasOwn(table, op) ? table[op] : null);
    const log = (title, actorId, fields = []) => sendLog(client, { title: `⚖️ ${title}`, color: COLOR, memberId: actorId, fields: fields.map(([name, value]) => ({ name, value: String(value || "·").slice(0, 1000), inline: true })) }).catch(() => false);
    const dm = (ids, title, text, except = "") => {
        for (const id of [ids].flat()) if (id && id !== except) sendDm(client, id, { embeds: [ui.info(`⚖️ ${title}`, text)] }).catch(() => false);
    };
    const head = (r) => `**${cases.numberOf(r)}** · ${cases.versusOf(r)}\n${r.title}`;
    const stamp = (ms) => `<t:${Math.floor(ms / 1000)}:F>`;

    /* ---------- Tout le monde ---------- */

    function publicView(id) {
        const c = court.theCompany();
        return {
            now: Date.now(), name: c?.name || null, team: court.team().map(({ name, label, onDuty }) => ({ name, label, onDuty })),
            agenda: cases.agenda(), judgments: judgments.list(), lawyers: bar.lawyers().map(({ id: lawyerId, name, number, firm, onDuty }) => ({ id: lawyerId, name, number, firm, onDuty })),
            cases: cases.mine(id), record: erasures.mine(id), limits: cases.LIMITS
        };
    }
    app.get(`${root}/public`, panelAuth, handle((req, res, id) => res.json(publicView(id))));

    app.post(`${root}/complaints`, panelAuth, handle((req, res, id) => {
        const { kind, targetId, title, facts, claim } = req.body || {};
        const r = cases.file({ actorId: id, kind, targetId, title, facts, claim });
        dm(court.withRight(r.kind === "penal" ? "prosecute" : "desk"), "Nouvelle plainte", head(r), id);
        log("Plainte déposée", id, [["Dossier", cases.numberOf(r)], ["Contre", cases.versusOf(r)], ["Titre", r.title], ["Faits", r.facts]]);
        res.json({ ok: true, message: "Ta plainte est déposée. La cour te répond en message privé.", view: publicView(id) });
    }));
    app.post(`${root}/erasures`, panelAuth, handle((req, res, id) => {
        erasures.ask({ actorId: id, recordId: req.body?.recordId, reason: req.body?.reason });
        dm(court.withRight("judge"), "Demande d'effacement du casier", company.nameOf(id) || "", id);
        res.json({ ok: true, message: "Ta demande est chez le juge.", view: publicView(id) });
    }));

    /* ---------- Un dossier ---------- */

    function announce(r, judgment, actorId) {
        const sum = `${head(r)}\n**${judgment.verdictLabel}** : ${penaltyText(judgment)}.`;
        if (judgment.jailState === "served") {
            calls.dropFor(r.defendant_id);
            live.emit(r.defendant_id, "bank", {});
        }
        bus.notify(r.defendant_id);
        dm(cases.peopleOf(r), `Jugement ${judgment.number}`, `${sum}\nLe jugement complet est dans Actions, Justice.`, actorId);
        log("Jugement", actorId, [["Jugement", judgment.number], ["Affaire", `${cases.numberOf(r)} ${cases.versusOf(r)}`], ["Décision", `${judgment.verdictLabel} : ${penaltyText(judgment)}`], ["Motivation", judgment.reasons]]);
        return `Jugement ${judgment.number} rendu. ${judgment.jailState === "pending" ? "L'accusé n'est pas en jeu : sa peine commencera à son retour." : "Les parties sont prévenues."}`;
    }

    // op → (arguments) => message. a : { actorId, caseId, ...corps }
    const OPS = {
        triage(a) {
            const r = cases.triage(a);
            if (r.status === "dismissed") {
                dm(r.filed_by, "Plainte classée", `${head(r)}\nMotif : ${r.close_reason}`);
                return "Plainte classée. La personne qui l'a déposée est prévenue.";
            }
            dm(cases.peopleOf(r), "Dossier ouvert", `${head(r)}\nSuis-le dans Actions, Justice. Tu peux y choisir un avocat.`, a.actorId);
            log("Dossier ouvert", a.actorId, [["Dossier", cases.numberOf(r)], ["Affaire", cases.versusOf(r)]]);
            return "Dossier ouvert. Les parties sont prévenues.";
        },
        charge(a) {
            const before = cases.need(a.caseId).defendant_id;
            const r = cases.charge(a);
            if (before !== r.defendant_id) dm(r.defendant_id, "Tu es mis en cause", `${head(r)}\nSuis le dossier dans Actions, Justice. Tu peux y choisir un avocat.`);
            return "Charges enregistrées.";
        },
        schedule(a) {
            const r = cases.schedule({ ...a, at: a.at });
            dm(cases.peopleOf(r), "Audience fixée", `${head(r)}\n${stamp(r.hearing_at)}\nLieu : ${r.place}`, a.actorId);
            log("Audience fixée", a.actorId, [["Affaire", `${cases.numberOf(r)} ${cases.versusOf(r)}`], ["Date", stamp(r.hearing_at)], ["Juge", company.nameOf(r.judge_id)]]);
            return "Audience fixée. Les parties et le juge sont prévenus.";
        },
        dismiss(a) {
            const people = cases.peopleOf(cases.need(a.caseId));
            const r = cases.dismiss(a);
            dm(people, "Affaire classée", `${head(r)}\nMotif : ${r.close_reason}`, a.actorId);
            return "Affaire classée.";
        },
        withdraw(a) {
            const r = cases.withdraw(a);
            if (r.opened_at) dm(cases.peopleOf(r), "Plainte retirée", head(r), a.actorId);
            return "Ta plainte est retirée.";
        },
        piece(a) {
            cases.addPiece(a);
            return "Pièce ajoutée au dossier.";
        },
        counsel(a) {
            const { r, lawyerId } = cases.askCounsel(a);
            dm(lawyerId || bar.activeIds(), lawyerId ? "Un client te demande" : "Avocat commis d'office demandé", `${head(r)}\nRéponds dans ta tablette, app Clients.`, a.actorId);
            return lawyerId ? "Demande envoyée à l'avocat." : "Demande envoyée à tous les avocats du barreau.";
        },
        dropCounsel(a) {
            const c = bar.leave({ actorId: a.actorId, counselId: a.counselId });
            dm(c.client_id === a.actorId ? c.lawyer_id : c.client_id, "Fin d'une défense", head(cases.need(c.case_id)));
            return c.status === "asked" ? "Demande retirée." : "C'est noté : cette défense est finie.";
        },
        offer(a) {
            const r = cases.offer(a);
            dm([r.defendant_id, ...bar.counselOf(r.id).filter((c) => c.status === "active" && c.side === "defense").map((c) => c.lawyer_id)], "Le procureur te propose un accord", `${head(r)}\nEn plaidant coupable : ${penaltyText(cases.pleaOf(r))}.\nRéponds dans Actions, Justice.`);
            return "Accord proposé à l'accusé.";
        },
        answerPlea(a) {
            const r = cases.answerPlea(a);
            dm([r.prosecutor_id, ...(a.accept ? court.withRight("judge") : [])], a.accept ? "Accord accepté, à valider par un juge" : "Accord refusé", head(r), a.actorId);
            return a.accept ? "Tu acceptes l'accord. Un juge doit encore le valider." : "Tu refuses l'accord. L'affaire continue.";
        },
        approvePlea(a) {
            const j = judgments.settlePlea(a);
            const r = cases.need(a.caseId);
            if (j) return announce(r, j, a.actorId);
            dm([r.defendant_id, r.prosecutor_id], "Le juge refuse l'accord", `${head(r)}\nL'affaire continue.`, a.actorId);
            return "Accord refusé. L'affaire continue.";
        },
        begin(a) {
            const r = cases.begin(a);
            news.addRaw({ kind: "court", title: "Audience ouverte au tribunal", body: `${cases.versusOf(r)} : ${r.title}. Suis-la en direct dans Actions, Justice.`.slice(0, 500), authorId: a.actorId });
            dm(cases.peopleOf(r), "L'audience commence", `${head(r)}\nLieu : ${r.place}`, a.actorId);
            log("Audience ouverte", a.actorId, [["Affaire", `${cases.numberOf(r)} ${cases.versusOf(r)}`]]);
            return "L'audience est ouverte. Tous les joueurs en jeu sont prévenus.";
        },
        stage(a) {
            cases.setStage(a);
            return "";
        },
        say(a) {
            cases.say(a);
            return "";
        },
        postpone(a) {
            const r = cases.postpone(a);
            dm(cases.peopleOf(r), "Audience renvoyée", `${head(r)}\nMotif : ${a.reason}\nUne nouvelle date sera fixée.`, a.actorId);
            return "Audience renvoyée. Il faut fixer une nouvelle date.";
        },
        judge(a) {
            const j = judgments.pronounce(a);
            return announce(cases.need(a.caseId), j, a.actorId);
        },
        appeal(a) {
            const r = judgments.askAppeal(a);
            dm(court.withRight("judge"), "Appel à étudier", head(r), a.actorId);
            return "Ton appel est déposé. Un juge te répond.";
        },
        decideAppeal(a) {
            const { r, number } = judgments.decideAppeal(a);
            bus.notify(r.defendant_id);
            dm(cases.peopleOf(r), a.accept ? "Appel accepté" : "Appel refusé", `${head(r)}\n${a.accept ? `Le jugement ${number} est annulé. L'affaire sera rejugée.` : `Le jugement ${number} est définitif. ${a.answer}`}`, a.actorId);
            log(a.accept ? "Appel accepté" : "Appel refusé", a.actorId, [["Jugement", number], ["Affaire", cases.versusOf(r)]]);
            return a.accept ? "Appel accepté : fixe une nouvelle audience." : "Appel refusé.";
        }
    };

    app.get(`${root}/cases/:id`, panelAuth, handle((req, res, id) => res.json(cases.view(id, req.params.id))));
    app.post(`${root}/cases/:id/:op`, panelAuth, handle((req, res, id) => {
        const op = pick(OPS, req.params.op);
        if (!op) return unknown(res);
        const message = op({ ...(req.body || {}), actorId: id, caseId: req.params.id });
        const r = cases.need(req.params.id);
        // Un avocat qui se retire ne lit plus le dossier
        res.json({ ok: true, message, case: cases.canRead(r, id) ? cases.view(id, r.id) : null });
    }));

    /* ---------- Audience en direct ---------- */

    const versionOf = (h) => `${h.stage}.${h.minutes.at(-1)?.id || 0}`;
    app.get(`${root}/hearings/:id`, panelAuth, handle(async (req, res, id) => {
        if (req.query.after === versionOf(cases.hearing(req.params.id))) await bus.wait([cases.topic(req.params.id)], res, LIVE_MS);
        if (res.destroyed) return;
        const r = cases.need(req.params.id);
        if (r.status !== "hearing") return res.json({ over: true });
        const h = cases.hearing(r.id);
        res.json({ ...h, version: versionOf(h), mine: cases.canRead(r, id) });
    }));

    /* ---------- En cellule ---------- */

    app.get(`${root}/custody`, panelAuth, handle((req, res, id) => res.json({ custody: custody.stateOf(id) })));
    app.post(`${root}/custody/:op`, panelAuth, handle((req, res, id) => {
        if (req.params.op === "lawyer") {
            const out = custody.callLawyer({ actorId: id });
            dm(out.lawyers, "Une personne en garde à vue demande un avocat", `**${out.name}** est en cellule au VDPD.\nRéponds dans ta tablette, app Clients.`);
            return res.json({ ok: true, message: "Les avocats en jeu sont prévenus.", custody: custody.stateOf(id) });
        }
        if (req.params.op !== "bail") return unknown(res);
        const out = custody.payBail({ actorId: id, method: req.body?.method });
        live.emit(id, "bank", {});
        log("Caution payée", id, [["Montant", usd(out.dollars)]]);
        res.json({ ok: true, message: "Caution payée : tu es libre.", custody: null });
    }));

    /* ---------- La cour ---------- */

    function home(id) {
        const a = court.requireMember(id);
        const c = a.company;
        return {
            now: Date.now(), me: { id: a.id, name: company.nameOf(a.id) || "", post: a.post, label: a.label, isBoss: a.isBoss, can: a.can }, posts: court.POSTS, team: court.team(),
            judges: court.withRight("judge").map((j) => ({ id: j, name: company.nameOf(j) || "" })), cases: cases.list(id), appeals: judgments.appeals(), judgments: judgments.list(),
            laws: laws.articles(), limits: { ...cases.LIMITS, ...judgments.TEXT, fine: judgments.FINE_MAX, damages: judgments.DAMAGES_MAX, jail: judgments.JAIL_MAX, bail: custody.BAIL_MAX, fee: court.FEE_MAX }, verdicts: judgments.VERDICTS,
            warrants: warrants.list(id), held: custody.held(), bails: custody.bails(), pending: judgments.pending(), erasures: erasures.asked(), bar: bar.list(),
            money: a.can.desk ? { balance: invoices.balanceOf(c.id), ledger: invoices.ledger(c.id, 30), due: payouts.due(), fee: court.officeFee() } : null
        };
    }
    app.get(root, panelAuth, handle((req, res, id) => res.json(home(id))));

    const BAR = { accept: ["Tu es inscrit au barreau", "Inscription acceptée"], refuse: ["Inscription au barreau refusée", "Inscription refusée"], suspend: ["Tu es suspendu du barreau", "Avocat suspendu"], restore: ["Tu es de nouveau au barreau", "Avocat rétabli"] };
    const warrantMessage = (w) => {
        dm(w.askedById, `${w.kindLabel} ${w.status === "signed" ? "signé" : "refusé"}`, `**${w.number}** · ${w.target}${w.answer ? `\n${w.answer}` : ""}`);
        if (w.status !== "signed") return "Mandat refusé.";
        log(w.kindLabel, null, [["Mandat", w.number], ["Personne", w.target], ["Juge", w.judge], ["Motif", w.reason]]);
        return `${w.kindLabel} ${w.number} signé. Le VDPD le voit tout de suite.`;
    };
    const DESK = {
        post(a) {
            const out = court.setPost(a);
            dm(out.id, "Nouveau poste à la cour", `Tu es maintenant **${out.label}**.`);
            log("Nouveau poste", a.actorId, [["Membre", out.name], ["Poste", out.label]]);
            return `${out.name} : ${out.label}.`;
        },
        prosecute(a) {
            const r = cases.prosecute(a);
            dm(r.defendant_id, "Le procureur ouvre une affaire contre toi", `${head(r)}\nSuis-la dans Actions, Justice. Tu peux y choisir un avocat.`);
            return `Dossier ${cases.numberOf(r)} ouvert.`;
        },
        warrant(a) {
            const w = warrants.ask(a);
            if (w.status === "signed") return warrantMessage(w);
            dm(court.withRight("judge"), "Mandat à signer", `**${w.number}** · ${w.kindLabel} · ${w.target}`, a.actorId);
            return "Demande envoyée aux juges.";
        },
        warrantDecide: (a) => warrantMessage(warrants.decide({ ...a, warrantId: a.id })),
        warrantCancel: (a) => `Mandat ${warrants.close({ ...a, warrantId: a.id, done: false }).number} annulé.`,
        bail(a) {
            const out = custody.setBail(a);
            log("Caution fixée", a.actorId, [["Personne", out.name], ["Montant", usd(out.dollars)]]);
            return `Caution de ${usd(out.dollars)} fixée pour ${out.name}.`;
        },
        bailSettle(a) {
            const out = custody.settleBail({ ...a, bailId: a.id });
            dm(out.id, out.back ? "Ta caution est rendue" : "Ta caution est gardée par la cour", usd(out.dollars));
            live.emit(out.id, "bank", {});
            return `Caution de ${out.name} ${out.back ? "rendue" : "gardée"}.`;
        },
        free(a) {
            const out = custody.free(a);
            log("Libération par un juge", a.actorId, [["Personne", out.name]]);
            return `${out.name} est libre.`;
        },
        serve: (a) => serve(a),
        erasure(a) {
            const out = erasures.decide({ ...a, erasureId: a.id });
            dm(out.id, out.accept ? "Ligne effacée de ton casier" : "Effacement refusé", `${out.title}${out.answer ? `\n${out.answer}` : ""}`);
            log(out.accept ? "Casier effacé par un juge" : "Effacement refusé", a.actorId, [["Personne", out.name], ["Ligne", out.title]]);
            return out.accept ? `Ligne effacée du casier de ${out.name}.` : "Demande refusée.";
        },
        bar(a) {
            const out = bar.decide({ ...a, op: a.move });
            dm(out.id, BAR[a.move][0], `${out.number}${out.reason ? `\nMotif : ${out.reason}` : ""}`);
            log(BAR[a.move][1], a.actorId, [["Avocat", out.name], ...(out.reason ? [["Motif", out.reason]] : [])]);
            return `${out.name} : ${out.statusLabel.toLowerCase()}.`;
        },
        fee: (a) => `Avocat commis d'office : ${usd(court.setOfficeFee(a))} par affaire.`,
        payout(a) {
            const out = payouts.pay({ ...a, payoutId: a.id });
            live.emit(out.id, "bank", {});
            return `${usd(out.dollars)} versés à ${out.name}.`;
        }
    };
    function serve(a) {
        const out = judgments.serve({ ...a, judgmentId: a.id });
        calls.dropFor(out.id);
        live.emit(out.id, "bank", {});
        log("Peine de prison commencée", a.actorId, [["Personne", out.name], ["Durée", `${out.minutes} min`]]);
        return `${out.name} commence sa peine de ${out.minutes} min.`;
    }
    app.post(`${root}/desk/:op`, panelAuth, handle((req, res, id) => {
        const op = pick(DESK, req.params.op);
        if (!op) return unknown(res);
        court.requireMember(id);
        res.json({ ok: true, message: op({ ...(req.body || {}), actorId: id }), home: home(id) });
    }));

    /* ---------- Avocats ---------- */

    function lawyerView(id) {
        const firm = bar.firmOf(id);
        if (!firm) throw new company.CompanyError("Réservé aux cabinets d'avocats.");
        const mine = bar.mine(id);
        const active = mine?.status === "active";
        return {
            now: Date.now(), court: court.theCompany()?.name || null, bar: mine, lawyers: bar.lawyers(), cases: active ? cases.ofLawyer(id) : [], calls: active ? custody.callsFor(id) : [], fee: court.officeFee(),
            requests: active ? bar.requestsFor(id).map((c) => ({ ...bar.counselOut(c), client: company.nameOf(c.client_id) || "Inconnu", case: cases.caseOut(cases.rowOf(c.case_id)) })) : []
        };
    }
    app.get(`${root}/lawyer`, panelAuth, handle((req, res, id) => res.json(lawyerView(id))));
    app.post(`${root}/lawyer/:op`, panelAuth, handle((req, res, id) => {
        const b = req.body || {};
        let message;
        if (req.params.op === "bar") {
            bar.ask({ actorId: id });
            dm(court.withRight("bar"), "Inscription au barreau demandée", company.nameOf(id) || "");
            message = "Demande envoyée au juge en chef.";
        } else if (req.params.op === "counsel") {
            const c = cases.answerCounsel({ actorId: id, counselId: b.id, accept: Boolean(b.accept) });
            dm(c.client_id, b.accept ? "Tu as un avocat" : "L'avocat refuse ton affaire", `${head(c.r)}\n${b.accept ? `Maître ${company.nameOf(id)} te défend.` : "Choisis un autre avocat dans Actions, Justice."}`);
            message = b.accept ? "Tu prends l'affaire : le dossier est dans Mes affaires." : "Demande refusée.";
        } else if (req.params.op === "call") {
            const out = custody.takeCall({ actorId: id, jailId: b.id });
            message = `${out.name} sait que tu arrives. Rejoins le poste du VDPD.`;
        } else return unknown(res);
        res.json({ ok: true, message, view: lawyerView(id) });
    }));

    /* ---------- VDPD ---------- */

    function policeView(id) {
        const a = police.requireAgent(id);
        return { now: Date.now(), court: court.theCompany()?.name || null, warrants: warrants.list(id), pending: judgments.pending(), sent: cases.sentBy(id), can: { transmit: a.can.record, warrant: a.can.wanted, serve: a.can.jail }, limits: cases.LIMITS };
    }
    app.get(`${root}/police`, panelAuth, handle((req, res, id) => res.json(policeView(id))));
    app.post(`${root}/police/:op`, panelAuth, handle((req, res, id) => {
        police.requireAgent(id);
        const a = { ...(req.body || {}), actorId: id };
        let message;
        if (req.params.op === "transmit") {
            const r = cases.transmit(a);
            dm(court.withRight("prosecute"), "Dossier transmis par le VDPD", head(r), id);
            log("Dossier transmis au procureur", id, [["Dossier", cases.numberOf(r)], ["Accusé", company.nameOf(r.defendant_id)], ["Faits", r.facts]]);
            message = `Dossier ${cases.numberOf(r)} transmis au procureur.`;
        } else if (req.params.op === "warrant") message = DESK.warrant(a);
        else if (req.params.op === "done") message = `Mandat ${warrants.close({ actorId: id, warrantId: a.id, done: true }).number} exécuté.`;
        else if (req.params.op === "serve") message = serve(a);
        else return unknown(res);
        res.json({ ok: true, message, view: policeView(id) });
    }));

    /* ---------- Staff ---------- */

    const need = (permission) => (req, res, next) => (can(req.grade, permission) ? next() : res.status(403).json({ error: "Ton grade ne permet pas cette action.", code: "forbidden" }));
    const staffView = (id) => ({ name: court.theCompany()?.name || null, team: court.team(), cases: cases.list(id), judgments: judgments.list(60), lawyers: bar.list(), due: payouts.due() });
    app.get("/api/panel/staff/justice", panelAuth, need("players"), handle((req, res, id) => res.json(staffView(id))));
    app.post("/api/panel/staff/justice/judgments/:id/cancel", panelAuth, need("company"), handle(async (req, res, id) => {
        const j = judgments.staffCancel({ judgmentId: req.params.id, reason: req.body?.motif, staffId: id });
        bus.notify(...j.people);
        dm(j.people, `Jugement ${j.number} annulé`, `${j.versus}\n${j.cancelledReason}`);
        const m = await directory.member(id).catch(() => null);
        const details = `${j.number} ${j.versus} : ${j.cancelledReason}`;
        panelStaff.record({ staffId: id, staffName: m?.displayName || m?.username || id, action: "court_cancel", details });
        await sendLog(client, { title: "⚖️ Jugement annulé par le staff", staffId: id, color: COLOR, fields: [{ name: "Détails", value: details.slice(0, 1000), inline: false }] });
        res.json({ ok: true, message: `Le jugement ${j.number} n'a plus d'effet.`, ...staffView(id) });
    }));
}

// Pastilles des tablettes : cour et cabinet
function summary(c, actorId) {
    if (c.sector === court.SECTOR) {
        const a = court.memberOf(actorId);
        return { cases: cases.waitingFor(a), warrants: a.can.judge ? warrants.waiting() : 0, appeals: a.can.judge ? judgments.appeals().length + erasures.asked().length : 0, bar: a.can.bar ? bar.waiting() : 0, due: a.can.desk ? payouts.due().length : 0 };
    }
    if (c.sector === bar.SECTOR) return bar.isLawyer(actorId) ? { clients: bar.requestsFor(actorId).length + custody.callsFor(actorId).filter((x) => !x.mine).length } : { clients: 0 };
    return null;
}
const waitingFor = (c, actorId) => Object.values(summary(c, actorId) || {}).reduce((s, n) => s + n, 0);

module.exports = { registerJusticeRoutes, summary, waitingFor };
