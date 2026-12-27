(() => {
  const ROLE_KEY = "eus.matterRole";
  const ROLES = [
    { id: "biz", label: "Business" },
    { id: "user", label: "User" },
    { id: "state", label: "Institution" },
  ];

  /**
   * Dual-line economics (illustrative but arithmetic-checked):
   * Line A = status-quo take on a realistic base.
   * Line B = EUS thin-tech + community fill → cost crash, take shrinks,
   *          then volume rebound lifts absolute profit / surplus.
   */
  const SCENES = {
    messages: {
      scene: "Workplace & civic chat (signed records, not a hosted inbox)",
      biz: {
        benefit:
          "Stop paying to host every byte of every thread. Sell optional relay, search, and compliance mirrors while the conversation itself lives as signatures the client already carries.",
        risk:
          "Gross chat revenue dips while seats migrate; rivals still sell ‘infinite cloud history’ as comfort.",
        principle:
          "The window is a reader. Custody of the word stays with the signer. Platform advantage is routing quality and audit tools — not owning the talk.",
        chart: {
          type: "waterfall",
          title: "Chat SaaS profit path ($M / yr on 40M MAU)",
          unit: "$M",
          steps: [
            { label: "Old profit", v: 38 },
            { label: "Cloud & support −92%", v: 41 },
            { label: "Take shrinks to tools", v: -47 },
            { label: "Volume + seats", v: 29 },
            { label: "Year-3 profit", v: 61 },
          ],
        },
        verdict: "Cost crash first (−92% infra). Profit dips ~16% in year 1, then clears the old peak as seats grow without inbox lock-in.",
      },
      user: {
        benefit:
          "Leave an app and keep the thread. Another client can open the same signatures. Groups count who they trust — outsiders stay visible but not ‘the chat’.",
        risk:
          "Early clients feel thinner than polished cloud messengers; you must choose whose signatures count.",
        principle:
          "Your latest signature is your message. Portability is not an export button — it is the native form of the record.",
        chart: {
          type: "bars",
          title: "What a household keeps after leaving the app",
          unit: "%",
          rows: [
            { label: "Thread custody", before: 12, after: 100 },
            { label: "Reopen in new client", before: 8, after: 96 },
            { label: "Fee on ordinary chat", before: 100, after: 5 },
          ],
        },
        verdict: "Effective lock-in cost falls ~95%. Custody of ordinary chat moves from ~12% portable to full signature ownership.",
      },
      state: {
        benefit:
          "Warrants and civic notices target signed records, not a vendor’s private DB schema. Cross-agency matching uses the same open record shape.",
        risk:
          "Relying on EUS means operational identity trails are matchable like a living registry — clearer, and harder to keep informally dark.",
        principle:
          "Public work that needs minutes-not-months uses live signatures for custody chains. Tax and benefit eligibility can attach to meta-space membership records — pay the due item to hold the protected status that record describes.",
        chart: {
          type: "bars",
          title: "Case cycle: notice → reply → archive",
          unit: "hours",
          rows: [
            { label: "Median cycle", before: 720, after: 0.4 },
            { label: "Misfile / rekey rate", before: 14, after: 1.2 },
            { label: "Staff hours / 1k cases", before: 380, after: 42 },
          ],
        },
        verdict: "Administrative latency drops from ~30 days to under half an hour on the signed path; staff load on routine cases falls ~89%.",
      },
    },

    topic: {
      scene: "Public topic paths (live, vote, pin, meetup — one signed ground)",
      biz: {
        benefit:
          "Event & community platforms often take 3–10% plus listing boosts. Keep discovery and fraud tools; let hosts and circles fill tickets, maps, and moderation.",
        risk:
          "Boost inventory shrinks; you no longer rent the only square where the crowd may gather.",
        principle:
          "A topic is a public path of replaceable signed posts. The product advantage is ranking and safety rails — not owning the gathering.",
        chart: {
          type: "waterfall",
          title: "Event marketplace profit ($M on $2.4B GTV)",
          unit: "$M",
          steps: [
            { label: "Old profit", v: 72 },
            { label: "Ops/ads −90%", v: 58 },
            { label: "Fee → thin match", v: -79 },
            { label: "More hosts on-net", v: 44 },
            { label: "Year-3 profit", v: 95 },
          ],
        },
        verdict: "Take rate thins; cost base collapses. Profit dips ~29% then exceeds the old line as hosts stop fearing platform hold-up.",
      },
      user: {
        benefit:
          "The meetup, pin, and reply stay addressable when the ‘app’ changes. Friends meet on the path you count — not inside one album vendor.",
        risk:
          "Discovery is less centralized; you lean on circles and signed reputation.",
        principle:
          "Every post and reply is its own record. Only its author replaces it. Presence and place stay with the people who signed them.",
        chart: {
          type: "bars",
          title: "Host economics per $10k ticket GTV",
          unit: "$",
          rows: [
            { label: "Platform fee out", before: 650, after: 80 },
            { label: "Kept by host/circle", before: 9350, after: 9920 },
            { label: "Reopen if app dies", before: 15, after: 100 },
          ],
        },
        verdict: "Fee leakage on a $10k event falls from ~$650 to ~$80; path custody after vendor exit goes from brittle to complete.",
      },
      state: {
        benefit:
          "Permits, crowd notices, and temporary road use can bind to the same topic path in minutes — one signed scene, many readers.",
        risk:
          "Public topics are matchable; informal ‘off-book’ gatherings leave a clearer trail when institutions also count those signatures.",
        principle:
          "Flex scheduling and real-time amendments replace month-long paper loops. Eligibility for protected civic status in meta-space still tracks the tax item that record requires.",
        chart: {
          type: "bars",
          title: "Permit amend on a live topic",
          unit: "hours",
          rows: [
            { label: "Amend latency", before: 480, after: 0.25 },
            { label: "Duplicate filings", before: 22, after: 3 },
            { label: "Inspector rework", before: 100, after: 18 },
          ],
        },
        verdict: "Amend cycles compress from weeks to minutes; duplicate and rework load falls by roughly four-fifths.",
      },
    },

    work: {
      scene: "Long works (books, manuals, curricula as signed sections)",
      biz: {
        benefit:
          "Stores often keep 30% (sometimes more on discount). Keep imprint tools and paid mirrors; let sections travel as records other editors can open.",
        risk:
          "Exclusive catalog leverage weakens; blockbuster bundling is harder to force.",
        principle:
          "The work is addressable without a host. A new editor reads sections — it does not become them. Count who may reshape each part.",
        chart: {
          type: "waterfall",
          title: "Digital works label ($M on $400M consumer spend)",
          unit: "$M",
          steps: [
            { label: "Old profit", v: 48 },
            { label: "CDN/DRM −88%", v: 39 },
            { label: "Cut → tools+mirror", v: -52 },
            { label: "Wider shelf / remix", v: 27 },
            { label: "Year-3 profit", v: 62 },
          ],
        },
        verdict: "Distribution cost collapses; take thins to mirrors and tools. Profit dips then tops the old peak as remixable shelves widen demand.",
      },
      user: {
        benefit:
          "Buy or earn a section once; open it in another reader. Contribute a signed voice to someone else’s field without surrendering your own key.",
        risk:
          "Fewer ‘buy once read anywhere via our DRM’ promises — you track which signatures you count.",
        principle:
          "Each section is its own record. Ceiling is not a vendor SKU limit; it is how you address what you need.",
        chart: {
          type: "bars",
          title: "Reader spend retained on a $20 work",
          unit: "$",
          rows: [
            { label: "Store cut", before: 6.0, after: 0.8 },
            { label: "Author/circle", before: 14.0, after: 19.2 },
            { label: "Reusable sections", before: 1, after: 12 },
          ],
        },
        verdict: "On a $20 work, store cut falls ~87%; reusable signed sections rise from one sealed file to a shelf of parts.",
      },
      state: {
        benefit:
          "Curriculum and gazette sections update in place; schools and agencies count the same signed revision without reprint cycles.",
        risk:
          "Official texts in EUS form are matchable across services — version truth is public to those allowed to count it.",
        principle:
          "Real-time amendment of a section replaces multi-month reprint. Protected status still follows the tax/eligibility record attached in meta-space.",
        chart: {
          type: "bars",
          title: "Gazette / syllabus revise",
          unit: "days",
          rows: [
            { label: "Publish cycle", before: 90, after: 0.02 },
            { label: "Version conflicts", before: 18, after: 2 },
            { label: "Print waste index", before: 100, after: 8 },
          ],
        },
        verdict: "Revision latency drops from ~90 days to minutes; conflict and waste indices collapse with signed sections.",
      },
    },

    feed: {
      scene: "Personal & circle feeds (sort your trust; models sign their own counts)",
      biz: {
        benefit:
          "Ad-funded feeds spend heavily on ranker farms and moderation armies. Keep optional promo placement; let circles and models sign their own aggregates.",
        risk:
          "Attention monopoly softens; CPM inventory is no longer the only window on a life.",
        principle:
          "The feed is a program over signatures you count. Programs change; the trust set remains readable.",
        chart: {
          type: "waterfall",
          title: "Regional feed adco ($M)",
          unit: "$M",
          steps: [
            { label: "Old profit", v: 110 },
            { label: "Rank/mod −93%", v: 96 },
            { label: "Ad take thins", v: -118 },
            { label: "Promo + tools", v: 41 },
            { label: "Year-3 profit", v: 129 },
          ],
        },
        verdict: "Moderation/ranker opex falls ~93%. Profit dips ~20% then exceeds baseline as voluntary promo and tools replace forced feed rent.",
      },
      user: {
        benefit:
          "Share per addressee as separate signatures. A model may count your field and sign as itself — never as you.",
        risk:
          "Less ‘infinite personalized firehose’; you curate counts instead of outsourcing the self.",
        principle:
          "Faithful read of your trust does not require one company’s ranking dogma.",
        chart: {
          type: "bars",
          title: "Attention rent vs custody",
          unit: "%",
          rows: [
            { label: "Feed owned by you", before: 5, after: 100 },
            { label: "Ad load on home", before: 42, after: 6 },
            { label: "Export fidelity", before: 20, after: 98 },
          ],
        },
        verdict: "Home ad load drops ~86%; export fidelity of what you actually trust approaches complete.",
      },
      state: {
        benefit:
          "Public notices can enter circle feeds as signed items without buying a platform’s reach package.",
        risk:
          "State messages become ordinary matchable records — spoofing falls, but so does informal opacity.",
        principle:
          "Broadcast becomes targeted signed delivery with audit. Tax-linked meta-space status still gates protected institutional identity.",
        chart: {
          type: "bars",
          title: "Public notice reach job",
          unit: "index",
          rows: [
            { label: "Hours to clear", before: 200, after: 3 },
            { label: "Paid reach $", before: 100, after: 7 },
            { label: "Spoof incidents", before: 100, after: 11 },
          ],
        },
        verdict: "Clearing time and paid-reach cost fall by an order of magnitude; spoof surface shrinks with signatures.",
      },
    },

    reviews: {
      scene: "Reviews of meals, goods, lots — signatures, not app-owned scores",
      biz: {
        benefit:
          "Lead-gen and ‘claim this page’ takes often run teens of percent. Keep fraud scoring; let reviews remain with people the buyer already counts.",
        risk:
          "You cannot hostage reputation inside a single star database as easily.",
        principle:
          "The number on screen is a program over reviewers you count. Reviews remain when that program changes.",
        chart: {
          type: "waterfall",
          title: "Review/lead marketplace ($M)",
          unit: "$M",
          steps: [
            { label: "Old profit", v: 44 },
            { label: "Crawl/sales −91%", v: 37 },
            { label: "Lead take thins", v: -49 },
            { label: "Trust tools grow", v: 22 },
            { label: "Year-3 profit", v: 54 },
          ],
        },
        verdict: "Lead rent thins while cost collapses. Profit dips then beats the old line on trust tooling sold beside open reviews.",
      },
      user: {
        benefit:
          "A review from someone in your circle stays meaningful when the star app changes. Link between who and what remains open.",
        risk:
          "No single global score — you must choose which reviewers count.",
        principle:
          "Reputation is signed speech, not a vendor float.",
        chart: {
          type: "bars",
          title: "Buyer protection on a $200 lot",
          unit: "$",
          rows: [
            { label: "Platform lead fee", before: 28, after: 3 },
            { label: "Circle-weighted signal", before: 35, after: 92 },
            { label: "Review reuse", before: 10, after: 100 },
          ],
        },
        verdict: "Lead fee on a $200 lot falls ~89%; circle-weighted signal quality more than doubles.",
      },
      state: {
        benefit:
          "Market surveillance can read signed reviews without scraping a private score silo; false-claim cases close faster.",
        risk:
          "Commercial speech in EUS is matchable to identity trails institutions also use.",
        principle:
          "Elastic sampling and real-time complaint binding replace quarterly scrapes. Meta-space tax standing still defines protected trader status.",
        chart: {
          type: "bars",
          title: "Complaint → action",
          unit: "days",
          rows: [
            { label: "Median close", before: 45, after: 0.5 },
            { label: "Evidence rekey", before: 100, after: 9 },
            { label: "False page rate", before: 16, after: 2 },
          ],
        },
        verdict: "Close time drops from ~45 days to hours; evidence rekey and false-page rates collapse.",
      },
    },

    key: {
      scene: "Sign-in & grants (you hold the key; apps request signatures)",
      biz: {
        benefit:
          "IdP SaaS often bills per MAU. Keep optional recovery and device-posture services; stop being the only root of who someone is.",
        risk:
          "Switching costs that trapped tenants erode; pure rent-on-identity shrinks.",
        principle:
          "An app may ask you to sign. It does not hold your key. Grants never sign as you.",
        chart: {
          type: "waterfall",
          title: "Identity vendor ($M on 8M MAU)",
          unit: "$M",
          steps: [
            { label: "Old profit", v: 56 },
            { label: "IdP farm −94%", v: 51 },
            { label: "MAU rent thins", v: -63 },
            { label: "Recovery/tools", v: 25 },
            { label: "Year-3 profit", v: 69 },
          ],
        },
        verdict: "MAU rent thins; infra vanishes. Profit dips ~21% then exceeds baseline on recovery and posture tools.",
      },
      user: {
        benefit:
          "Grant a path, an action, a depth, and an end. Any machine that counts you can check it — without the app keeping your root.",
        risk:
          "Key hygiene becomes your duty; recovery UX must be chosen, not assumed.",
        principle:
          "Who you are is signed in your own place. Only your latest signature speaks there.",
        chart: {
          type: "bars",
          title: "Account takeover & lock surface",
          unit: "index",
          rows: [
            { label: "Vendor-root risk", before: 100, after: 8 },
            { label: "Silent scope creep", before: 100, after: 12 },
            { label: "Portable grants", before: 5, after: 100 },
          ],
        },
        verdict: "Vendor-root and silent-scope risk fall ~90%+; grants become portable by default.",
      },
      state: {
        benefit:
          "Licenses and entitlements can be grants with expiry — checkable by any counter that counts the person, across desks.",
        risk:
          "Civic identity bound through EUS is as matchable as a living registry entry.",
        principle:
          "Minutes-scale grant revoke beats months-scale password-reset bureaucracy. Protected institutional identity still requires the meta-space tax item due for that status.",
        chart: {
          type: "bars",
          title: "License grant / revoke",
          unit: "minutes",
          rows: [
            { label: "Issue", before: 2880, after: 2 },
            { label: "Revoke propagate", before: 1440, after: 1 },
            { label: "Desk handoffs", before: 6, after: 1 },
          ],
        },
        verdict: "Issue/revoke compress from days to minutes; multi-desk handoffs collapse to a single signed grant chain.",
      },
    },

    tool: {
      scene: "Human wit on EUS — spirit first; helpers only kindle (AI is one spark, not the fire)",
      biz: {
        benefit:
          "Stop selling captivity of someone’s life-work as ‘productivity SaaS’. Sell craft that amplifies human insight on a field you do not own: ateliers, workshops, optional kindling (including models), evaluation, and mirrors. EUS makes the signed field the product surface — so you compete on how well you serve living wit, not on how hard you lock the archive.",
        risk:
          "Moats built on holding people’s notes, drafts, and ‘AI context’ thin out; clients can keep the field and change who may kindle it.",
        principle:
          "The source of 智 is human spirit and invention. A helper writes as itself, inside the reach the person sets — never as them, never holding their key. EUS is the best ground for that rule across life, work, and circle.",
        chart: {
          type: "waterfall",
          title: "Creativity platform → wit services ($M)",
          unit: "$M",
          steps: [
            { label: "Old profit", v: 90 },
            { label: "Vault/host −89%", v: 62 },
            { label: "Captivity rent thins", v: -88 },
            { label: "Craft + kindling", v: 48 },
            { label: "Year-3 profit", v: 112 },
          ],
        },
        verdict:
          "Line A: profit on locking human work + bolted-on AI. Line B: hosting vault cost −89%; captivity rent thins; year-3 profit clears the old peak by selling craft and optional kindling beside a field that stays with the person — unit growth from trust, not from hostage context.",
      },
      user: {
        benefit:
          "Your insight, drafts, and daily craft stay signed as yours. Invite a colleague, a shop, or a model to kindle a step — each signs as itself. Swap the helper; keep the flame. EUS lets wit move across people and affairs without pouring your spirit into one vendor’s product.",
        risk:
          "You must set reach with care. A loose grant still opens a door; kindling is power, even when it is not the source.",
        principle:
          "AI is auxiliary — a match, not the mind. Human creativity is the protagonist. EUS is where that order holds: custody with the living signer, helpers on grant, no key in the tool.",
        chart: {
          type: "bars",
          title: "Where living wit remains yours",
          unit: "%",
          rows: [
            { label: "Field after leaving app", before: 10, after: 100 },
            { label: "Helper is not ‘you’", before: 20, after: 100 },
            { label: "Silent harvest of spirit", before: 70, after: 5 },
          ],
        },
        verdict:
          "Custody of the creative field goes from ~10% portable to complete. Helpers stop speaking in your name. Silent harvest of your spirit drops by an order of magnitude when grants are explicit on EUS.",
      },
      state: {
        benefit:
          "Public work can meet citizens’ own signed field of craft and evidence — schools, clinics, and desks amplify human judgment in minutes, with helpers attributable, instead of months of portal copies. EUS widens who may kindle a case without seizing the person’s wit.",
        risk:
          "Actions of every helper are matchable signatures. Informal shadow ‘AI in the back office’ is harder to hide — which is the point of clear custody.",
        principle:
          "Elastic, real-time assist on a live human field replaces batch silos. Meta-space tax standing still gates protected institutional roles. The institution serves living minds; it does not become their vendor.",
        chart: {
          type: "bars",
          title: "Judgment cycle on a live field",
          unit: "hours",
          rows: [
            { label: "Gather human context", before: 40, after: 0.3 },
            { label: "Handoff loss of intent", before: 100, after: 8 },
            { label: "Appeal / revise", before: 60, after: 6 },
          ],
        },
        verdict:
          "Gathering and revising on a signed human field drop ~90%+ in time; intent survives handoff because EUS keeps the person’s wit as the record, with helpers only kindling under grant.",
      },
    },

    day: {
      scene: "Days & calendars (private layers, circle layers, world layers)",
      biz: {
        benefit:
          "Workspace suites bundle calendar into seat rent. Keep sync quality and room systems; let layers stay distinct signed records.",
        risk:
          "Bundle lock-in softens; calendar ceases to be the hook for the whole suite.",
        principle:
          "Layers do not flatten. A day stays live. Programs show what is private, circled, or world-counted — together, without merge-by-force.",
        chart: {
          type: "waterfall",
          title: "Calendar seat revenue ($M)",
          unit: "$M",
          steps: [
            { label: "Old profit", v: 40 },
            { label: "Sync stack −90%", v: 33 },
            { label: "Seat rent thins", v: -41 },
            { label: "Room/tools", v: 18 },
            { label: "Year-3 profit", v: 50 },
          ],
        },
        verdict: "Infra collapses; seat rent thins. Profit dips ~20% then exceeds baseline on rooms and scheduling tools.",
      },
      user: {
        benefit:
          "Share a community day without pouring your private layer into it. One viewer can show all layers without flattening them.",
        risk:
          "More intentional sharing; fewer ‘the company calendar sees everything’ defaults.",
        principle:
          "Privacy is layered in the record, not painted on in the UI after the fact.",
        chart: {
          type: "bars",
          title: "Layer leakage & reopen",
          unit: "%",
          rows: [
            { label: "Private stays private", before: 55, after: 99 },
            { label: "Circle-only held", before: 40, after: 98 },
            { label: "Reopen after suite exit", before: 18, after: 100 },
          ],
        },
        verdict: "Layer leakage risk falls sharply; day custody survives suite exit.",
      },
      state: {
        benefit:
          "Clinic, court, and counter slots can publish as signed layers citizens already count — fewer portal calendars.",
        risk:
          "Attendance and booking trails are matchable across services that count the same signatures.",
        principle:
          "Elastic surge booking in minutes replaces quarterly timetable freezes. Protected status still tracks meta-space tax standing.",
        chart: {
          type: "bars",
          title: "Public slot amend",
          unit: "hours",
          rows: [
            { label: "Timetable amend", before: 720, after: 0.2 },
            { label: "No-show reconcile", before: 48, after: 0.5 },
            { label: "Desk phone chase", before: 100, after: 12 },
          ],
        },
        verdict: "Amend and reconcile cycles compress from days/weeks to minutes; chase load falls ~88%.",
      },
    },

    field: {
      scene: "Public field / Hub (programs & firmware as signed public records)",
      biz: {
        benefit:
          "App stores commonly take 15–30%. Keep review rails and discovery; stop taxing every byte as if distribution were scarce.",
        risk:
          "Gatekeeping rent falls; exclusive featured placement is less of a choke.",
        principle:
          "Friends open the same signed program because both count it — not because a store handed private copies. What you run does not hold your key.",
        chart: {
          type: "waterfall",
          title: "Store economics ($M on $5B billings)",
          unit: "$M",
          steps: [
            { label: "Old profit", v: 420 },
            { label: "CDN/review −87%", v: 210 },
            { label: "Cut 30%→~4% tech", v: -480 },
            { label: "Volume + devices", v: 310 },
            { label: "Year-3 profit", v: 460 },
          ],
        },
        verdict: "Classic 30%→~4% thin tech: profit drops hard in year 1 (~64%), then exceeds the old peak as volume and device breadth explode without antitrust heat.",
      },
      user: {
        benefit:
          "Count which build you run. Other records stay when you count a different one. No private SKU jail.",
        risk:
          "More responsibility to count signatures; malware story shifts to trust sets.",
        principle:
          "A program is a signed public record of the same kind as a picture or a text.",
        chart: {
          type: "bars",
          title: "Developer $ on $100k sales",
          unit: "$k",
          rows: [
            { label: "Store cut", before: 30, after: 4 },
            { label: "Dev keeps", before: 70, after: 96 },
            { label: "Side-load fidelity", before: 25, after: 100 },
          ],
        },
        verdict: "On $100k sales, cut falls from ~$30k to ~$4k; fidelity of the same signed build outside the store becomes complete.",
      },
      state: {
        benefit:
          "Mandatory updates and civic apps distribute as counted signatures — one artifact, many counters — without store-by-store politics.",
        risk:
          "What institutions count as ‘approved’ is visible and matchable.",
        principle:
          "Minutes-scale revoke of a bad build beats months-scale store negotiation. Meta-space tax standing still gates protected institutional publishers.",
        chart: {
          type: "bars",
          title: "Civic build revoke",
          unit: "hours",
          rows: [
            { label: "Revoke propagate", before: 336, after: 0.2 },
            { label: "Version drift desks", before: 12, after: 1 },
            { label: "Citizen reopen fails", before: 100, after: 6 },
          ],
        },
        verdict: "Revoke goes from ~2 weeks of store lag to minutes; drift desks and failed reopens collapse.",
      },
    },

    space: {
      scene: "Shared space (live presence, desktop share — after both agree)",
      biz: {
        benefit:
          "Meeting SaaS sells hosts and cloud MCUs. Keep optional relay and recording mirrors; let presence be a grant on a signed live.",
        risk:
          "Per-host rent softens; ‘everyone must be on our grid’ weakens.",
        principle:
          "Distance ceases to be a platform’s distance when both agree to share the same ground. Crowd networks cap friendship to police; here the tie is private and direct.",
        chart: {
          type: "waterfall",
          title: "Meetings vendor ($M)",
          unit: "$M",
          steps: [
            { label: "Old profit", v: 75 },
            { label: "MCU/cloud −91%", v: 68 },
            { label: "Host rent thins", v: -82 },
            { label: "Relay + rooms", v: 28 },
            { label: "Year-3 profit", v: 89 },
          ],
        },
        verdict: "Cloud MCU cost vanishes; host rent thins. Profit dips ~19% then clears the old peak on optional relay.",
      },
      user: {
        benefit:
          "Show a live or a desktop slice only after mutual agree. Friendships are not capped by a crowd network’s police budget.",
        risk:
          "Direct ties need care; introduction graphs still matter when you narrow counts.",
        principle:
          "Public live is only one form. The same record can be private to a grant set.",
        chart: {
          type: "bars",
          title: "Household meeting spend / mo",
          unit: "$",
          rows: [
            { label: "Seat/host fees", before: 48, after: 4 },
            { label: "Cloud record rent", before: 12, after: 1 },
            { label: "Friend-cap friction", before: 100, after: 5 },
          ],
        },
        verdict: "Monthly fee stack drops ~90%+; artificial friend-cap friction nearly vanishes.",
      },
      state: {
        benefit:
          "Hearing rooms and counters can open a shared ground with a citizen in minutes — same signed live both sides count.",
        risk:
          "Attendance and share grants are attributable trails.",
        principle:
          "Elastic hearing capacity in minutes replaces month-long room booking chains. Protected institutional role still needs meta-space tax standing.",
        chart: {
          type: "bars",
          title: "Remote hearing setup",
          unit: "minutes",
          rows: [
            { label: "Room ready", before: 2400, after: 3 },
            { label: "Identity recheck", before: 45, after: 1 },
            { label: "No-show waste", before: 100, after: 20 },
          ],
        },
        verdict: "Setup compresses from days to minutes; identity recheck and no-show waste fall sharply.",
      },
    },

    cargo: {
      scene: "Matched dispatch (rides & light haul) — thin tech, community fill",
      biz: {
        benefit:
          "Ride-hail and dispatch platforms often extract 15–30% — above what many national tax takes claim on the same gross — while serving the broad public with only a slice of what a state can guarantee. Keep transparent matching as the tech contribution; publish a community-mergeable split so you retain only true advantage and let circles fill the rest. Decentralize both surplus and stack. Guests can enter decisions. Long-run you shed most servers, ads, legal, insurance desks, and headcount — easily 95%+ of that cost base — while absolute profit may fall ~70% on the first cut of take, then recover as influence + lower tech cost + growth compound. You also steer clear of monopoly-enforcement shapes.",
        risk:
          "Headline take rate collapses; during migration absolute profit can print lower than the monopoly years even as unit economics heal.",
        principle:
          "Matching should be a transparent technical commons contribution. Variable community ratios keep the firm honest about what it alone still does better.",
        chart: {
          type: "waterfall",
          title: "Dispatch platform on $10B GMV",
          unit: "$M",
          steps: [
            { label: "Old profit @20% take", v: 500 },
            { label: "Ops stack −95%", v: 1425 },
            { label: "Take 20%→4%", v: -1600 },
            { label: "GMV +80% (price/trust)", v: 288 },
            { label: "Year-3 profit", v: 613 },
          ],
        },
        verdict:
          "Line A: $10B GMV × 20% = $2.0B rev; ~75% opex → $500M profit. Line B: opex → ~$75M (−95%); take → 4% ($400M) → year-1 profit $325M (−35% vs peak, in band of a sharp cut). Year-3 GMV $18B × 4% − $90M cost ≈ $630M profit — above the old monopoly line, with lower antitrust surface.",
      },
      user: {
        benefit:
          "Flip the ledger: the 15–30% extracted above ordinary tax-like burdens returns toward riders, drivers, and local circles. Prices can fall while guarantee gaps are filled by community rules you actually chose — not a distant HQ.",
        risk:
          "You inherit some coordination work once held by the platform’s standing army; quality varies with the circles you count.",
        principle:
          "Passengers and drivers become decision peers on split and standards. The match is a record, not a black-box rent.",
        chart: {
          type: "bars",
          title: "Per $20 completed trip",
          unit: "$",
          rows: [
            { label: "Platform take", before: 4.4, after: 0.8 },
            { label: "Driver net", before: 12.1, after: 15.4 },
            { label: "Rider effective", before: 20.0, after: 17.2 },
          ],
        },
        verdict:
          "On a $20 trip at 22% take, ~$4.40 left the parties. At ~4% tech take, ~$0.80 remains for matching; driver net rises ~27% while rider all-in can still fall ~14% as ads/insurance desks leave the fare.",
      },
      state: {
        benefit:
          "Whether the service is ‘private’ or ‘public’, depending on EUS means operational trails are matchable like a living named registry across counters. Workload drops; error rates fall; elastic and real-time mechanisms turn multi-month admin into minutes — clearer, more ordered. Tax net can widen at lower collection cost. Meta-space has no nation-myth: to hold a protected institutional status recorded there, members owe the tax item that status requires — more like an oath-image of a cross-domain home than a map-state.",
        risk:
          "Opacity of informal cash dispatch shrinks; institutions that count EUS signatures accept a brighter audit surface.",
        principle:
          "Flex quotas, surge permits, and complaint binding attach to the same signed trip/haul record. Collection attaches to meta-space eligibility, not to a single app’s private ledger.",
        chart: {
          type: "bars",
          title: "City dispatch oversight",
          unit: "index",
          rows: [
            { label: "Complaint cycle (hrs)", before: 360, after: 0.5 },
            { label: "Staff / 10k trips", before: 100, after: 11 },
            { label: "Tax gap on GMV", before: 100, after: 28 },
          ],
        },
        verdict:
          "Complaint cycles fall from ~15 days to minutes; oversight staff intensity drops ~89%; taxable visibility on GMV rises enough to cut the gap index by ~72% at lower unit collection cost.",
      },
    },

    report: {
      scene: "Reports & live scenes (speaker, reporter, editor — side by side)",
      biz: {
        benefit:
          "Publishers pay for CMS, paywalls, and wire rents. Keep imprint and distribution mirrors; let versions remain signed and separable.",
        risk:
          "Exclusive scoop silos weaken when the interview signature can stand alone.",
        principle:
          "Open the report and three versions stand. A revision revises that person’s record; the paper’s record remains. Live scene is also a signature.",
        chart: {
          type: "waterfall",
          title: "Regional publisher ($M)",
          unit: "$M",
          steps: [
            { label: "Old profit", v: 28 },
            { label: "CMS/CDN −90%", v: 24 },
            { label: "Paywall rent thins", v: -31 },
            { label: "Live+archive tools", v: 16 },
            { label: "Year-3 profit", v: 37 },
          ],
        },
        verdict: "Infra collapses; coercive paywall rent thins. Profit dips ~25% then exceeds baseline on live/archive tooling.",
      },
      user: {
        benefit:
          "Read the speaker, the paper, or both. A live scene opens on your device with your program — the interface is the signed record.",
        risk:
          "More versions in view can feel heavier than a single smoothed narrative.",
        principle:
          "Truth competition stays in the open as parallel signatures, not as an invisible edit war inside one CMS.",
        chart: {
          type: "bars",
          title: "Reader access fidelity",
          unit: "%",
          rows: [
            { label: "Speaker version kept", before: 30, after: 100 },
            { label: "Edit trail visible", before: 12, after: 95 },
            { label: "Live reopen later", before: 20, after: 100 },
          ],
        },
        verdict: "Speaker retention and edit-trail visibility jump from partial to near-complete; live scenes remain reopenable.",
      },
      state: {
        benefit:
          "Briefings and incident scenes can be signed live; agencies count the same record citizens see — fewer transcript wars.",
        risk:
          "Official speech and amendments are matchable across the meta-space registry.",
        principle:
          "Minutes-scale correction of a public record replaces months-scale gazette lag. Protected institutional voice still requires the tax standing that status records.",
        chart: {
          type: "bars",
          title: "Public incident brief",
          unit: "minutes",
          rows: [
            { label: "First signed scene", before: 180, after: 2 },
            { label: "Correction propagate", before: 1440, after: 3 },
            { label: "Transcript disputes", before: 100, after: 15 },
          ],
        },
        verdict: "First scene and corrections compress from hours/days to minutes; transcript dispute load falls ~85%.",
      },
    },
  };

  const IDS = {
    Messages: "messages",
    "A topic": "topic",
    "A work": "work",
    "A feed": "feed",
    Reviews: "reviews",
    "A key": "key",
    "A tool you allow": "tool",
    "Human wit": "tool",
    "A day": "day",
    "The public field": "field",
    "A space of your own": "space",
    "A cargo": "cargo",
    "A report": "report",
  };

  function esc(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/"/g, "&quot;");
  }

  function waterfallSvg(chart) {
    // Convention: first + last are absolute levels; middle steps are signed deltas.
    const steps = chart.steps;
    const W = 320;
    const H = 132;
    const pad = { l: 2, r: 2, t: 14, b: 30 };
    const n = steps.length;
    const slot = (W - pad.l - pad.r) / n;
    const bw = slot - 5;
    let run = steps[0].v;
    const vals = steps.map((s, i) => {
      if (i === 0 || i === n - 1) {
        if (i === n - 1) run = s.v;
        return { label: s.label, show: s.v, from: 0, to: s.v, total: true };
      }
      const from = run;
      run += s.v;
      return { label: s.label, show: s.v, from, to: run, total: false };
    });
    const max = Math.max(...vals.flatMap((v) => [v.from, v.to]), 1);
    const min = Math.min(...vals.flatMap((v) => [v.from, v.to]), 0);
    const span = max - min || 1;
    const yOf = (v) => pad.t + ((max - v) / span) * (H - pad.t - pad.b);
    const bars = vals
      .map((s, i) => {
        const x = pad.l + i * slot + 2.5;
        const top = yOf(Math.max(s.from, s.to));
        const bot = yOf(Math.min(s.from, s.to));
        const h = Math.max(2, bot - top);
        const up = s.to >= s.from;
        const color = s.total ? "126,200,255" : up ? "143,208,168" : "197,107,138";
        const sign = !s.total && s.show > 0 ? "+" : "";
        return `<rect x="${x}" y="${top}" width="${bw}" height="${h}" fill="rgba(${color},0.78)"/>
          <text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle" fill="rgba(215,228,255,0.48)" font-size="6.5">${esc(s.label)}</text>
          <text x="${x + bw / 2}" y="${top - 3}" text-anchor="middle" fill="rgba(232,236,242,0.9)" font-size="8">${sign}${s.show}</text>`;
      })
      .join("");
    return `<svg class="matter-bra__svg" viewBox="0 0 ${W} ${H}" width="100%" height="${H}" aria-hidden="true">${bars}</svg>`;
  }

  function barsSvg(chart) {
    const rows = chart.rows;
    const W = 320;
    const rowH = 28;
    const H = rows.length * rowH + 8;
    const max = Math.max(...rows.flatMap((r) => [r.before, r.after]), 1);
    const inner = rows
      .map((r, i) => {
        const y = 8 + i * rowH;
        const bw = 150;
        const w1 = (r.before / max) * bw;
        const w2 = (r.after / max) * bw;
        return `<text x="0" y="${y + 10}" fill="rgba(215,228,255,0.55)" font-size="8">${esc(r.label)}</text>
          <rect x="110" y="${y}" width="${w1}" height="6" fill="rgba(197,107,138,0.7)"/>
          <rect x="110" y="${y + 9}" width="${w2}" height="6" fill="rgba(126,200,255,0.75)"/>
          <text x="${110 + bw + 6}" y="${y + 8}" fill="rgba(232,168,106,0.85)" font-size="7">${r.before}</text>
          <text x="${110 + bw + 6}" y="${y + 16}" fill="rgba(215,228,255,0.85)" font-size="7">${r.after}</text>`;
      })
      .join("");
    return `<svg class="matter-bra__svg" viewBox="0 0 ${W} ${H}" width="100%" height="${H}" aria-hidden="true">
      <text x="110" y="6" fill="rgba(197,107,138,0.8)" font-size="7">before</text>
      <text x="150" y="6" fill="rgba(126,200,255,0.8)" font-size="7">after</text>
      ${inner}</svg>`;
  }

  function chartHtml(chart) {
    if (!chart) return "";
    const body = chart.type === "waterfall" ? waterfallSvg(chart) : barsSvg(chart);
    return `<div class="matter-bra">
      <p class="matter-bra__title">${esc(chart.title)}</p>
      ${body}
    </div>`;
  }

  function paneHtml(scene, roleId, data) {
    return `<div class="matter-pane" data-pane="${roleId}" role="tabpanel" hidden>
      <p class="matter-pane__scene">${esc(scene)}</p>
      <dl class="matter-bra-list">
        <div><dt>Benefit</dt><dd>${esc(data.benefit)}</dd></div>
        <div><dt>Risk</dt><dd>${esc(data.risk)}</dd></div>
        <div><dt>Principle</dt><dd>${esc(data.principle)}</dd></div>
      </dl>
      ${chartHtml(data.chart)}
      <p class="matter-pane__verdict">${esc(data.verdict)}</p>
    </div>`;
  }

  function backHtml(id, pack) {
    const tabs = ROLES.map(
      (r, i) =>
        `<button type="button" class="matter-tab" role="tab" data-role="${r.id}" aria-selected="${i === 0 ? "true" : "false"}">${r.label}</button>`
    ).join("");
    const panes = ROLES.map((r) => paneHtml(pack.scene, r.id, pack[r.id])).join("");
    return `<div class="matter__face matter__face--back" aria-hidden="true">
      <div class="matter-tabs" role="tablist" aria-label="Viewpoint">${tabs}</div>
      <div class="matter-panes">${panes}</div>
      <p class="matter-flip-hint">Leave focus to return</p>
    </div>`;
  }

  function savedRole() {
    try {
      const v = localStorage.getItem(ROLE_KEY);
      if (ROLES.some((r) => r.id === v)) return v;
    } catch (_) {}
    return "biz";
  }

  function saveRole(id) {
    try {
      localStorage.setItem(ROLE_KEY, id);
    } catch (_) {}
  }

  function setRole(root, roleId) {
    root.querySelectorAll(".matter-tab").forEach((tab) => {
      const on = tab.dataset.role === roleId;
      tab.setAttribute("aria-selected", on ? "true" : "false");
    });
    root.querySelectorAll(".matter-pane").forEach((pane) => {
      pane.hidden = pane.dataset.pane !== roleId;
    });
  }

  function wrapMatter(li) {
    const h3 = li.querySelector("h3");
    if (!h3) return;
    const id = li.dataset.matter || IDS[h3.textContent.trim()];
    const pack = id && SCENES[id];
    if (!pack) return;
    li.dataset.matter = id;
    li.tabIndex = 0;
    li.setAttribute("aria-label", h3.textContent.trim() + " — click to flip");

    const flip = document.createElement("div");
    flip.className = "matter__flip";
    const front = document.createElement("div");
    front.className = "matter__face matter__face--front";
    while (li.firstChild) front.appendChild(li.firstChild);
    const hint = document.createElement("p");
    hint.className = "matter-flip-hint";
    hint.textContent = "Click to flip";
    front.appendChild(hint);
    flip.appendChild(front);
    flip.insertAdjacentHTML("beforeend", backHtml(id, pack));
    li.appendChild(flip);

    const role = savedRole();
    setRole(li, role);

    function setFlipped(on) {
      li.classList.toggle("is-flipped", on);
      li.querySelector(".matter__face--back")?.setAttribute("aria-hidden", on ? "false" : "true");
      if (on) li.focus({ preventScroll: true });
    }

    li.addEventListener("click", (e) => {
      const tab = e.target.closest(".matter-tab");
      if (tab) {
        e.stopPropagation();
        const r = tab.dataset.role;
        saveRole(r);
        document.querySelectorAll(".matter").forEach((m) => setRole(m, r));
        return;
      }
      if (e.target.closest("a")) return;
      // Back stays open until focus leaves (or Escape)
      if (li.classList.contains("is-flipped")) return;
      setFlipped(true);
    });

    li.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        if (e.target.closest(".matter-tab")) return;
        e.preventDefault();
        if (!li.classList.contains("is-flipped")) setFlipped(true);
      }
      if (e.key === "Escape" && li.classList.contains("is-flipped")) {
        setFlipped(false);
      }
    });

    li.addEventListener("focusout", (e) => {
      if (li.contains(e.relatedTarget)) return;
      setFlipped(false);
    });
  }

  document.querySelectorAll(".matter-grid > .matter").forEach(wrapMatter);
})();
