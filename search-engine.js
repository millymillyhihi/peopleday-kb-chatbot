/* ==========================================================================
   PeopleDay Assistant — offline FAQ search engine
   --------------------------------------------------------------------------
   Reads ONLY from faq.json. No network calls, no LLM, no backend.
   Signals: question / keyword / intent / category / synonym / fuzzy.
   ========================================================================== */

(function (global) {
  "use strict";

  /* ---------------------------------------------------------------- config */

  const DEFAULT_CONFIG = {
    topK: 5,
    minimumScore: 0.18,
    weights: {
      question: 0.34,
      keyword: 0.22,
      intent: 0.18,
      category: 0.08,
      synonym: 0.1,
      fuzzy: 0.08,
    },
  };

  const STOPWORDS = new Set([
    "a", "an", "the", "is", "are", "am", "was", "were", "be", "been", "being",
    "do", "does", "did", "doing", "how", "what", "when", "where", "who", "whom",
    "which", "why", "can", "could", "should", "would", "will", "shall", "may",
    "might", "must", "i", "me", "my", "mine", "we", "our", "us", "you", "your",
    "it", "its", "to", "of", "in", "on", "at", "for", "from", "by", "with",
    "and", "or", "but", "if", "as", "that", "this", "these", "those", "there",
    "please", "tell", "show", "give", "need", "want", "let", "know", "about",
    "after", "before", "then", "so", "up", "out", "any", "all", "some", "into",
    "than", "also", "just", "like", "get", "got", "have", "has", "had", "im",
    "ive", "id", "dont", "doesnt", "cant", "wont", "isnt", "pm", "ok", "okay",
    "now", "step", "steps", "exactly", "again", "here", "there", "someone",
    "request", "requests", "one", "way", "possible", "able", "happen",
    "happens", "happened", "use", "used", "using", "via",
  ]);

  /* ==============================================================
     SYNONYM DICTIONARY
     --------------------------------------------------------------
     Built from two inputs:
       1. The FAQ workbook (question + keyword columns)
       2. Every slide of the PeopleDay Quick Card decks, which supply
          the real UI labels users paraphrase (buttons, tiles, fields).

     Each row is a single concept expressed as interchangeable surface
     forms. Matching is bidirectional: "create req" and "create
     requisition" resolve to the same concept pool, and "PP" resolves
     to the same pool as "people partner" / "HRBP".
     ================================================================= */

  const SYNONYM_DICTIONARY = {
    /* ---- Recruit: requisition lifecycle ---- */
    requisition: [
      "requisition", "requisiton", "req", "reqs", "job requisition",
      "hiring request", "hiring requisition", "opening", "job opening",
      "vacancy", "vacancy request", "headcount request", "headcount",
      "create requisition", "create job requisition", "create req",
      "raise requisition", "new requisition", "open requisition",
    ],
    position: [
      "position", "post", "role", "seat", "position code", "position title",
      "open position", "open role", "filled position",
    ],
    orgChart: [
      "org chart", "position org chart", "organisation chart",
      "organizational chart", "hierarchy", "company structure",
      "company info", "company information",
    ],
    createRequisition: [
      "create requisition", "create job requisition", "create req",
      "new requisition", "start requisition", "initiate requisition",
      "raise requisition", "open requisition", "action button",
    ],
    submitRequisition: [
      "submit requisition", "send requisition", "send to hrbp",
      "send to local hrbp", "approve and send to local hrbp",
      "submit for approval", "validate requisition", "forward requisition",
    ],
    sendToHrLeader: [
      "send to hr leader", "send to hr lead", "approve and send to hr leader",
      "escalate to hr leader", "forward to hr leader", "hr leader approval",
    ],
    startDate: [
      "start date", "expected job start date", "expected start date",
      "job start date", "joining date", "target start date", "hire date",
    ],
    businessReason: [
      "business reason", "business case", "business justification",
      "justification", "reason for hire", "business need",
    ],
    hiringTeam: [
      "hiring team", "recruiter hrbp local", "assign recruiter",
      "assign hr leader", "hiring team section", "team assignment",
    ],
    sendBack: [
      "send back", "return", "reject", "correction", "rework", "bounce back",
      "send to previous step", "return to manager", "send back to manager",
    ],
    comment: ["comment", "comments", "note", "notes", "remark", "message", "justification"],

    /* ---- People & roles ---- */
    peoplePartner: [
      "people partner", "pp", "hrbp", "hr business partner", "local hrbp",
      "hr bp", "business partner", "people partner pp",
    ],
    hrLeader: ["hr leader", "hr lead", "head of hr", "hr director", "hr leadership"],
    cpoCfo: ["cpo", "cfo", "chief people officer", "chief financial officer", "final approver"],
    recruiter: [
      "recruiter", "ta", "talent acquisition", "recruiting team",
      "talent team", "sourcer", "recruitment team",
    ],
    hiringManager: ["hiring manager", "hm", "manager", "line manager", "people manager", "direct manager"],

    /* ---- Offer ---- */
    offerApproval: [
      "offer approval", "approve offer", "offer signoff", "offer sign off",
      "offer sign-off", "offer authorisation", "offer authorization",
      "start offer approval", "initiate offer approval", "approval request",
    ],
    declineOffer: [
      "decline offer", "reject offer", "turn down offer", "decline",
      "reject", "disapprove", "offer rejection", "reason for rejection",
    ],
    prepareOffer: [
      "prepare offer", "offer preparation", "draft offer", "build offer",
      "offer details", "move to offer", "offer stage",
    ],
    sendOffer: [
      "send offer", "issue offer", "offer letter", "send offer to candidate",
      "share offer", "offer documents", "contract", "contracts",
    ],
    candidateList: [
      "view all candidates", "all candidates", "candidate list",
      "candidate record", "candidate profile", "candidate number",
    ],
    postingLink: [
      "external private posting", "posting link", "application link",
      "invite to apply", "invite candidate", "cv upload",
    ],
    compensation: ["compensation", "salary", "package", "pay", "remuneration", "ctc"],

    /* ---- Onboard ---- */
    onboarding: [
      "onboarding", "onboard", "new hire onboarding", "new hire process",
      "induction", "orientation", "day one", "first day", "newcomer",
      "new hire", "new employee", "welcome process",
    ],
    initiateOnboarding: [
      "initiate onboarding", "start onboarding", "begin onboarding",
      "launch onboarding", "trigger onboarding", "move to onboarding",
      "hands off", "hand off", "kick off onboarding",
    ],
    reviewNewHireData: [
      "review new hire data", "new hire data", "new hire review",
      "verify new hire", "check new hire data", "data review",
      "new hire information",
    ],
    onboardingTasks: [
      "onboarding tasks", "new hire tasks", "assigned tasks", "to do",
      "pending tasks", "my tasks", "onboarding checklist",
    ],
    welcomeMessage: ["welcome message", "welcome note", "greeting", "welcome text", "welcome email"],
    scheduleMeeting: [
      "schedule onboarding meetings", "schedule meetings", "book meetings",
      "onboarding meetings", "day one meeting", "first day meeting",
      "first day lunch", "welcome meeting", "meeting template",
    ],
    nudge: ["nudge", "remind", "reminder", "follow up", "chase", "ping", "prompt"],
    onboardingDashboard: [
      "onboarding dashboard", "task dashboard", "onboarding tasks page",
      "onboarding menu", "complete now",
    ],

    /* ---- Navigation & actions ---- */
    needsAttention: [
      "needs attention", "needs my attention", "action required",
      "pending action", "homepage tile", "tile", "inbox", "my queue",
    ],
    approval: ["approve", "approval", "accept", "validate", "sign off", "signoff", "authorise", "authorize"],
    login: ["log in", "login", "sign in", "signin", "access", "open peopleday", "peopleday"],
    eligibility: ["eligible", "eligibility", "onboarding yes no", "onboarding setting", "onboarding flag"],
    onboardingYes: ["onboarding yes", "onboarding eligible", "initiate from candidate profile"],
    onboardingNo: ["onboarding no", "not eligible", "excluded from onboarding"],
  };

  /**
   * Build bidirectional concept pools. Rows that share at least one surface
   * form are merged (connected components), so overlapping concepts such as
   * `requisition` / `createRequisition` reinforce instead of conflict.
   */
  const PHRASE_EXPANSIONS = (function buildPools() {
    const groups = Object.keys(SYNONYM_DICTIONARY)
      .map((concept) => Array.from(new Set(SYNONYM_DICTIONARY[concept].map(normalise).filter(Boolean))))
      .filter((group) => group.length > 0);

    const parent = new Map();
    function find(key) {
      if (!parent.has(key)) parent.set(key, key);
      let root = key;
      while (parent.get(root) !== root) root = parent.get(root);
      parent.set(key, root);
      return root;
    }
    function union(a, b) {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    }

    groups.forEach((group) => {
      group.forEach((term) => find(term));
      group.slice(1).forEach((term) => union(group[0], term));
    });

    const pools = new Map();
    parent.forEach((_value, term) => {
      const root = find(term);
      const bucket = pools.get(root) || new Set();
      bucket.add(term);
      pools.set(root, bucket);
    });

    const lookup = new Map();
    pools.forEach((bucket) => {
      const list = Array.from(bucket);
      list.forEach((term) => lookup.set(term, bucket));
    });
    return lookup;
  })();

  /** Reverse index: concept name for a surface form (used for explainability). */
  const CONCEPT_OF_TERM = new Map();
  Object.keys(SYNONYM_DICTIONARY).forEach((concept) => {
    SYNONYM_DICTIONARY[concept].forEach((term) => {
      CONCEPT_OF_TERM.set(normalise(term), concept);
    });
  });

  /* ------------------------------------------------------------- utilities */

  function normalise(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/[\u2018\u2019\u201B]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[^a-z0-9']+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function singular(word) {
    if (word.length <= 3) return word;
    if (word.endsWith("ies")) return word.slice(0, -3) + "y";
    if (word.endsWith("sses") || word.endsWith("shes") || word.endsWith("ches") || word.endsWith("xes")) {
      return word.slice(0, -2);
    }
    if (word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("us") && !word.endsWith("is")) {
      return word.slice(0, -1);
    }
    return word;
  }

  function tokenize(text, keepStopwords) {
    const words = normalise(text).split(" ").filter(Boolean);
    const out = [];
    words.forEach((word) => {
      if (!keepStopwords && STOPWORDS.has(word)) return;
      const canon = singular(word);
      if (!keepStopwords && STOPWORDS.has(canon)) return;
      out.push(canon);
    });
    return out;
  }

  function uniqueTokens(text) {
    return Array.from(new Set(tokenize(text)));
  }

  function allTokens(text) {
    return tokenize(text, true);
  }

  /** Damerau–Levenshtein distance with an early-exit ceiling. */
  function editDistance(a, b, ceiling) {
    const max = ceiling === undefined ? Infinity : ceiling;
    if (a === b) return 0;
    const la = a.length;
    const lb = b.length;
    if (!la) return lb;
    if (!lb) return la;
    if (Math.abs(la - lb) > max) return max + 1;

    let prevPrev = null;
    let prev = new Array(lb + 1);
    let curr = new Array(lb + 1);
    for (let j = 0; j <= lb; j += 1) prev[j] = j;

    for (let i = 1; i <= la; i += 1) {
      curr[0] = i;
      let rowMin = curr[0];
      for (let j = 1; j <= lb; j += 1) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        let value = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
        if (prevPrev && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          value = Math.min(value, prevPrev[j - 2] + 1);
        }
        curr[j] = value;
        if (value < rowMin) rowMin = value;
      }
      if (rowMin > max) return max + 1;
      prevPrev = prev;
      prev = curr;
      curr = new Array(lb + 1);
    }
    return prev[lb];
  }

  /** Fuzzy similarity in [0,1] between two words, length-aware. */
  function fuzzyWordScore(a, b) {
    if (a === b) return 1;
    if (a.length < 4 || b.length < 4) return 0;
    const ceiling = a.length > 7 || b.length > 7 ? 2 : 1;
    const dist = editDistance(a, b, ceiling);
    if (dist > ceiling) return 0;
    const longest = Math.max(a.length, b.length);
    return 1 - dist / longest;
  }

  /* --------------------------------------------------- phrase-match helpers */

  function phraseInPhrase(needle, haystack) {
    if (!needle) return false;
    if (needle === haystack) return true;
    return new RegExp("(^| )" + escapeRegex(needle) + "( |$)").test(haystack);
  }

  function escapeRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function expandPhrase(phrase) {
    const key = normalise(phrase);
    const bucket = PHRASE_EXPANSIONS.get(key);
    return bucket ? Array.from(bucket) : [key];
  }

  /* -------------------------------------------------------- index building */

  function buildRecord(doc) {
    const questionText = normalise(doc.question);
    const answerText = normalise(doc.answer);
    const keywordPhrases = (doc.keywords || []).map(normalise).filter(Boolean);
    const enrichedPhrases = (doc.enrichedKeywords || []).map(normalise).filter(Boolean);
    const synonymPhrases = (doc.synonyms || []).map(normalise).filter(Boolean);
    const intentText = normalise((doc.intent || "").replace(/_/g, " "));
    const intentPhrases = (doc.intentTerms || []).map(normalise).filter(Boolean);
    const categoryText = normalise(doc.category);
    const personaText = normalise(doc.persona);

    const weightText = {
      question: 3,
      keywords: 2.2,
      intent: 2,
      answer: 1,
      category: 1.1,
      persona: 0.8,
    };

    const termWeight = new Map();
    function addTerms(text, weight) {
      uniqueTokens(text).forEach((token) => {
        termWeight.set(token, (termWeight.get(token) || 0) + weight);
      });
    }
    addTerms(doc.question, weightText.question);
    addTerms(doc.question, weightText.question * 0.35); // double weight for question
    keywordPhrases.forEach((p) => addTerms(p, weightText.keywords));
    enrichedPhrases.forEach((p) => addTerms(p, weightText.keywords * 0.8));
    intentPhrases.forEach((p) => addTerms(p, weightText.intent));
    addTerms(intentText, weightText.intent * 0.7);
    addTerms(doc.answer, weightText.answer);
    addTerms(doc.category, weightText.category);
    addTerms(doc.persona, weightText.persona);

    const vocab = new Set();
    termWeight.forEach((_w, token) => vocab.add(token));
    allTokens(doc.question + " " + doc.answer + " " + (doc.synonyms || []).join(" "))
      .forEach((token) => vocab.add(token));

    let maxWeight = 1;
    termWeight.forEach((w) => {
      if (w > maxWeight) maxWeight = w;
    });

    return {
      doc,
      questionText,
      questionTokens: new Set(allTokens(doc.question)),
      answerText,
      keywordPhrases,
      enrichedPhrases,
      synonymPhrases,
      intentText,
      intentPhrases,
      intentSlug: doc.intent || "",
      categoryText,
      categorySlug: doc.category || "",
      personaText,
      termWeight,
      maxWeight,
      vocab: Array.from(vocab),
      bumpers: Array.from(doc.questionBumpers || []),
    };
  }

  function buildIndex(payload) {
    const meta = Object.assign({}, DEFAULT_CONFIG, (payload && payload.meta && payload.meta.searchConfig) || {});
    meta.weights = Object.assign({}, DEFAULT_CONFIG.weights, (meta.weights || {}));

    const docs = ((payload && payload.faqs) || []).filter(
      (d) => d && d.question && d.answer
    );

    const indexed = docs.map(buildRecord);

    // Global inverse document frequency for question/keyword vocabulary.
    const df = new Map();
    indexed.forEach((record) => {
      record.questionTokens.forEach((token) => df.set(token, (df.get(token) || 0) + 1));
      record.keywordPhrases.forEach((phrase) => {
        uniqueTokens(phrase).forEach((token) => df.set(token, (df.get(token) || 0) + 1));
      });
    });

    const total = indexed.length || 1;
    const idf = new Map();
    df.forEach((count, token) => {
      idf.set(token, Math.log(1 + total / (1 + count)) + 0.15);
    });

    // Build long-phrase synonym list once, used by the synonym signal.
    indexed.forEach((record) => {
      const phrases = new Set();
      record.keywordPhrases.forEach((p) => phrases.add(p));
      record.enrichedPhrases.forEach((p) => phrases.add(p));
      record.synonymPhrases.forEach((p) => phrases.add(p));
      record.intentPhrases.forEach((p) => phrases.add(p));
      uniqueTokens(record.doc.question).forEach((t) => phrases.add(t));
      record.phrases = Array.from(phrases).filter(Boolean);
    });

    return {
      meta,
      docs: indexed,
      idf,
      total: indexed.length,
      categoryCounts: indexed.reduce((acc, record) => {
        const key = record.categorySlug || "Unknown";
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {}),
    };
  }

  /* ------------------------------------------------------- query analysis */

  function analyseQuery(query, activeCategory) {
    const raw = normalise(query);
    const tokens = uniqueTokens(query);
    const all = allTokens(query);

    const expanded = new Set(tokens);
    const conceptSeeds = new Set();
    const tokenWeight = new Map();

    const GENERIC_VERBS = new Set([
      "create", "start", "send", "open", "view", "add", "new", "set", "get",
      "give", "make", "find", "see", "check", "edit", "write", "finish",
    ]);

    // Longest-first phrase expansion over the synonym dictionary.
    const sortedPhrases = Array.from(PHRASE_EXPANSIONS.keys())
      .filter((phrase) => phrase.indexOf(" ") !== -1)
      .sort((a, b) => b.length - a.length);

    let matchFound = false;
    sortedPhrases.forEach((phrase) => {
      if (!phraseInPhrase(phrase, raw)) return;
      matchFound = true;
      expandPhrase(phrase).forEach((peer) => {
        uniqueTokens(peer).forEach((t) => expanded.add(t));
      });
    });

    // Single-word dictionary entries (req, pp, ta, opening, nudge, cpo...)
    // expand on their own, not only as part of a longer phrase.
    tokens.forEach((token) => {
      const pool = PHRASE_EXPANSIONS.get(token);
      if (!pool) return;
      matchFound = true;
      pool.forEach((peer) => {
        uniqueTokens(peer).forEach((t) => expanded.add(t));
      });
    });

    // Seed concept anchors from what the user actually typed (plus its direct
    // synonyms). Anchors are nouns specific enough to disambiguate intent.
    const ANCHOR_BLOCKLIST = new Set([
      "create", "start", "send", "open", "view", "add", "new", "set", "get",
      "task", "tasks", "email", "page", "form", "field", "fields", "click",
      "how", "what", "when", "where", "who", "why", "which", "message", "data",
      "detail", "details", "information", "process", "action", "button", "step",
      "meeting", "meetings", "review", "approve", "approval", "onboarding",
    ]);

    function seedFrom(text) {
      uniqueTokens(text).forEach((token) => {
        if (token.length < 4 || ANCHOR_BLOCKLIST.has(token)) return;
        conceptSeeds.add(token);
      });
    }

    if (matchFound) {
      // Only the concepts the user's own phrasing belongs to.
      const typedTokens = uniqueTokens(raw);
      typedTokens.forEach((token) => {
        const pool = PHRASE_EXPANSIONS.get(token);
        if (pool) seedFrom(token);
      });
      // Multi-word typed phrases that are themselves dictionary entries.
      sortedPhrases.forEach((phrase) => {
        if (phraseInPhrase(phrase, raw) && phrase.split(" ").length >= 2) seedFrom(phrase);
      });
    }

    // Token salience: concept nouns 1.0, specific nouns 0.8, generic verbs 0.35.
    tokens.forEach((token) => {
      let weight = 0.8;
      if (conceptSeeds.has(token)) weight = 1;
      else if (GENERIC_VERBS.has(token)) weight = 0.35;
      else if (token.length <= 3) weight = 0.5;
      tokenWeight.set(token, weight);
    });

    return {
      raw,
      tokens,
      tokenWeight,
      allTokens: all,
      expandedTokens: Array.from(expanded),
      conceptTokens: conceptSeeds,
      hasCategoryCue: detectCategoryCue(raw, activeCategory),
      category: activeCategory && activeCategory !== "All" ? activeCategory : "",
    };
  }

  function detectCategoryCue(rawText, activeCategory) {
    if (activeCategory && activeCategory !== "All") return activeCategory;
    if (/\b(onboard|onboarding|new hire|newcomer|welcome|day one|induction)\b/.test(rawText)) return "Onboard";
    if (/\b(offer|compensation|salary|package|approval of offer|sign off)\b/.test(rawText)) return "Offer";
    if (/\b(recruit|requisition|req|vacancy|headcount|org chart|position|hiring team)\b/.test(rawText)) return "Recruit";
    return "";
  }

  /* ------------------------------------------------------------ signals */

  function questionScore(record, query, idf) {
    const qTokens = query.tokens;
    if (!qTokens.length) return 0;

    let matched = 0;
    let weight = 0;
    let totalWeight = 0;

    qTokens.forEach((token) => {
      const salience = query.tokenWeight ? query.tokenWeight.get(token) || 0.8 : 0.8;
      const w = ((idf.get(token) || 0.4) + 0.3) * salience;
      totalWeight += w;
      if (record.questionTokens.has(token)) {
        matched += 1;
        weight += w;
      }
    });

    let coverage = totalWeight ? weight / totalWeight : 0;

    // Exact full-question match is a strong signal.
    if (record.questionText === query.raw) return 1;

    // Substring containment of the query inside the question.
    if (query.raw.length > 8 && record.questionText.indexOf(query.raw) !== -1) {
      coverage = Math.max(coverage, 0.9);
    }

    // Bigram coverage of the question.
    const qBigrams = bigrams(query.raw);
    if (qBigrams.length) {
      const hits = qBigrams.filter((bg) => record.questionText.indexOf(bg) !== -1).length;
      const bgCoverage = hits / qBigrams.length;
      coverage = Math.max(coverage, bgCoverage * 0.85);
      if (bgCoverage >= 0.75) coverage = Math.min(1, coverage + 0.1);
    }

    const density = matched / Math.max(record.questionTokens.size, 1);
    return Math.min(1, coverage * 0.82 + density * 0.18);
  }

  function bigrams(text) {
    const words = text.split(" ").filter(Boolean);
    const out = [];
    for (let i = 0; i < words.length - 1; i += 1) out.push(words[i] + " " + words[i + 1]);
    return out;
  }

  function keywordScore(record, query) {
    const tokens = query.expandedTokens;
    if (!tokens.length) return 0;

    let hit = 0;
    let total = 0;
    const phrases = record.keywordPhrases.concat(record.enrichedPhrases);

    // Token-level coverage over keyword vocabulary, weighted by salience so a
    // concept noun ("req") counts more than a generic verb ("create").
    tokens.forEach((token) => {
      const salience = query.tokenWeight ? query.tokenWeight.get(token) || 0.7 : 1;
      total += salience;
      const inVocab = record.termWeight.has(token);
      if (inVocab) hit += salience;
      else if (record.vocab.some((v) => fuzzyWordScore(token, v) >= 0.78)) hit += salience * 0.6;
    });

    let score = total ? hit / total : 0;

    // Phrase-level bonus: query contains a canonical keyword phrase.
    phrases.forEach((phrase) => {
      if (!phrase) return;
      if (phraseInPhrase(phrase, query.raw)) {
        score = Math.min(1, score + 0.28);
      }
    });

    // Concept-level bonus: a distinctive noun from the query's synonym concept
    // appears in this record's question or keywords. This keeps "create req"
    // (concept: requisition) from drifting toward every record containing
    // the generic verb "create".
    if (query.conceptTokens && query.conceptTokens.size) {
      let bestHit = 0;
      query.conceptTokens.forEach((token) => {
        if (token.length < 4) return;
        const inQuestion = record.questionTokens.has(token);
        const inKeywords = record.termWeight.has(token);
        if (inQuestion && inKeywords) bestHit = Math.max(bestHit, 1);
        else if (inQuestion) bestHit = Math.max(bestHit, 0.7);
        else if (inKeywords) bestHit = Math.max(bestHit, 0.55);
      });
      if (bestHit > 0) score = Math.min(1, score + bestHit * 0.22);
    }

    return Math.min(1, score);
  }

  function intentScore(record, query) {
    if (!record.intentText && !record.intentPhrases.length) return 0;

    let best = 0;

    // Direct slug match (user typed the intent words).
    const slugWords = record.intentText.split(" ").filter(Boolean).map(singular);
    if (slugWords.length) {
      const hits = slugWords.filter((w) => query.expandedTokens.indexOf(w) !== -1).length;
      best = Math.max(best, hits / slugWords.length);
    }

    // Intent term-list phrase match.
    record.intentPhrases.forEach((phrase) => {
      if (!phrase) return;
      if (phraseInPhrase(phrase, query.raw)) best = Math.max(best, 1);
      else {
        const words = uniqueTokens(phrase);
        if (words.length) {
          const hits = words.filter((w) => query.expandedTokens.indexOf(w) !== -1).length;
          const ratio = hits / words.length;
          if (ratio >= 0.6) best = Math.max(best, ratio * 0.85);
        }
      }
    });

    return Math.min(1, best);
  }

  function categoryScore(record, query, index) {
    const target = query.category || query.hasCategoryCue;
    if (target) {
      return record.categorySlug === target ? 1 : 0;
    }
    // No explicit filter — reward a soft category mention in the query.
    const catTokens = uniqueTokens(record.categorySlug);
    const mentioned = catTokens.some((t) => query.expandedTokens.indexOf(t) !== -1);
    return mentioned ? 0.9 : 0.45;
  }

  function synonymScore(record, query) {
    if (!query.tokens.length) return 0;
    let best = 0;
    record.phrases.forEach((phrase) => {
      if (!phrase) return;
      // Whole-phrase containment in the query.
      if (phrase.indexOf(" ") !== -1 && phraseInPhrase(phrase, query.raw)) {
        best = Math.max(best, 1);
        return;
      }
      const words = uniqueTokens(phrase);
      if (!words.length || words.length > 3) return;
      const hits = words.filter((w) => query.expandedTokens.indexOf(w) !== -1).length;
      best = Math.max(best, hits / words.length);
    });
    return Math.min(1, best);
  }

  function fuzzyScore(record, query) {
    const tokens = query.tokens.filter((t) => t.length >= 3);
    if (!tokens.length) return 0;

    let best = 0;
    tokens.forEach((token) => {
      if (record.questionTokens.has(token)) {
        best = Math.max(best, 0.55);
        return;
      }
      // Compare against question vocabulary only for speed and precision.
      let local = 0;
      record.questionTokens.forEach((word) => {
        if (Math.abs(word.length - token.length) > 2) return;
        const sim = fuzzyWordScore(token, word);
        if (sim > local) local = sim;
      });
      best = Math.max(best, local * 0.95);
    });
    return Math.min(1, best);
  }

  /* -------------------------------------------------------------- scoring */

  function confidenceFromScore(score) {
    // Map raw blended score onto a readable, calibrated confidence.
    if (!Number.isFinite(score) || score <= 0) return 0;
    const clamped = Math.max(0, Math.min(1, score));
    const scaled = Math.pow(clamped, 0.72) * 100;
    return Math.round(Math.min(99, scaled));
  }

  function search(index, query, activeCategory, options) {
    const opts = options || {};
    const q = analyseQuery(query, activeCategory);
    if (!q.raw) return { query: q, results: [], total: index.total, matched: 0 };

    const w = index.meta.weights;
    const minScore = opts.minimumScore !== undefined ? opts.minimumScore : index.meta.minimumScore;
    const topK = opts.topK !== undefined ? opts.topK : index.meta.topK;

    const scored = [];

    index.docs.forEach((record) => {
      // Hard category filter.
      if (q.category && record.categorySlug !== q.category) return;

      const signals = {
        question: questionScore(record, q, index.idf),
        keyword: keywordScore(record, q),
        intent: intentScore(record, q),
        category: categoryScore(record, q, index),
        synonym: synonymScore(record, q),
        fuzzy: fuzzyScore(record, q),
      };

      const blended =
        signals.question * w.question +
        signals.keyword * w.keyword +
        signals.intent * w.intent +
        signals.category * w.category +
        signals.synonym * w.synonym +
        signals.fuzzy * w.fuzzy;

      // Require at least one meaningful lexical anchor; guards against
      // category-only matches surfacing unrelated content.
      const anchor = signals.question > 0.12 || signals.keyword > 0.34 || signals.intent > 0.5;
      if (!anchor || blended < minScore) return;

      scored.push({ record, signals, score: blended });
    });

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.signals.question !== a.signals.question) return b.signals.question - a.signals.question;
      return String(a.record.doc.id).localeCompare(String(b.record.doc.id), undefined, { numeric: true });
    });

    const results = scored.slice(0, topK).map((entry, i) => {
      const doc = entry.record.doc;
      return {
        rank: i + 1,
        id: doc.id,
        persona: doc.persona,
        category: doc.category,
        question: doc.question,
        answer: doc.answer,
        source: doc.source,
        sourceRefs: doc.sourceRefs || [],
        keywords: doc.keywords || [],
        intent: doc.intent,
        confidence: confidenceFromScore(entry.score),
        score: Math.round(entry.score * 1000) / 1000,
        signals: {
          question: round2(entry.signals.question),
          keyword: round2(entry.signals.keyword),
          intent: round2(entry.signals.intent),
          category: round2(entry.signals.category),
          synonym: round2(entry.signals.synonym),
          fuzzy: round2(entry.signals.fuzzy),
        },
      };
    });

    return {
      query: q,
      results,
      total: index.total,
      matched: scored.length,
      category: q.category || "All",
    };
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  global.PeopleDaySearch = {
    buildIndex,
    search,
    analyseQuery,
    confidenceFromScore,
    normalise,
    tokenize,
    editDistance,
    SYNONYM_DICTIONARY,
    CONCEPT_OF_TERM,
    PHRASE_EXPANSIONS,
    DEFAULT_CONFIG,
  };
})(typeof window !== "undefined" ? window : globalThis);
