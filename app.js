/* ==========================================================================
   PeopleDay Assistant — application layer
   --------------------------------------------------------------------------
   100% offline. Loads faq.json (or a user-imported workbook/CSV), renders a
   chat-style FAQ search experience, and exports JSON / TXT.
   No network requests, no LLM, no backend.
   ========================================================================== */

(function () {
  "use strict";

  const SE = window.PeopleDaySearch;

  const SUGGESTED_QUESTIONS = [
    "How do I create a Job Requisition?",
    "How do I initiate onboarding?",
    "Who approves the offer?",
    "How do I review new hire data?",
    "How do I schedule onboarding meetings?",
  ];

  const CATEGORY_META = {
    All: { label: "All categories", icon: "grid" },
    Recruit: { label: "Recruit", icon: "users" },
    Offer: { label: "Offer", icon: "file" },
    Onboard: { label: "Onboard", icon: "userplus" },
  };

  const REQUIRED_COLUMNS = ["ID", "Persona", "Category", "Question", "Answer", "Source", "Keywords", "Intent"];

  const state = {
    payload: null,
    index: null,
    category: "All",
    messages: [], // { role, text, results?, meta? }
    pending: null, // parsed import awaiting confirmation
    exporting: null,
  };

  const $ = (sel) => document.querySelector(sel);
  const el = {
    app: $("#app"),
    thread: $("#thread"),
    conversation: $("#conversation"),
    input: $("#input"),
    send: $("#btnSend"),
    form: $("#composerForm"),
    nav: $("#nav"),
    chips: $("#chipFilters"),
    chipLabel: $("#activeFilterChip"),
    kbStatus: $("#kbStatus"),
    menu: $("#menu"),
    menuKbCount: $("#menuKbCount"),
    fileInput: $("#fileInput"),
    importFiles: $("#importFiles"),
    importNotice: $("#importNotice"),
    btnConfirmImport: $("#btnConfirmImport"),
    dropzone: $("#dropzone"),
    kbStats: $("#kbStats"),
    kbTable: $("#kbTable"),
    kbSources: $("#kbSources"),
    txtPreview: $("#txtPreview"),
    toastHost: $("#toastHost"),
    themeIcon: $("#themeIcon"),
    slideOverlay: $("#slideOverlay"),
    slideImage: $("#slideImage"),
    slideError: $("#slideError"),
    slideTitle: $("#slideTitle"),
    slideSubtitle: $("#slideSubtitle"),
    slideCounter: $("#slideCounter"),
    slidePrev: $("#slidePrev"),
    slideNext: $("#slideNext"),
  };

  /* ------------------------------------------------------------- utilities */

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatTime(date) {
    return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }

  function timestamp(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return (
      date.getFullYear() +
      "-" + pad(date.getMonth() + 1) +
      "-" + pad(date.getDate()) +
      " " + pad(date.getHours()) +
      ":" + pad(date.getMinutes()) +
      ":" + pad(date.getSeconds())
    );
  }

  function fileStamp() {
    const pad = (n) => String(n).padStart(2, "0");
    const d = new Date();
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  }

  function toast(message, variant) {
    const kind = variant || "ok";
    const icon = kind === "err" ? "alert" : kind === "warn" ? "alert" : "check";
    const node = document.createElement("div");
    node.className = "toast " + kind;
    node.innerHTML = `<svg><use href="#i-${icon}"/></svg><span>${escapeHtml(message)}</span>`;
    el.toastHost.appendChild(node);
    window.setTimeout(() => {
      node.classList.add("leaving");
      window.setTimeout(() => node.remove(), 200);
    }, 3200);
  }

  function download(filename, content, mime) {
    const blob = new Blob([content], { type: mime || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function confidenceClass(value) {
    if (value >= 70) return "";
    if (value >= 45) return "mid";
    return "low";
  }

  /* --------------------------------------------------------- theme & menu */

  function initTheme() {
    const stored = localStorage.getItem("peopleday-theme");
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const theme = stored || (prefersDark ? "dark" : "light");
    applyTheme(theme);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    el.themeIcon.innerHTML = `<use href="#i-${theme === "dark" ? "sun" : "moon"}"/>`;
    localStorage.setItem("peopleday-theme", theme);
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme");
    applyTheme(current === "dark" ? "light" : "dark");
  }

  function openMenu() {
    el.menu.classList.add("open");
    $("#btnMenu").setAttribute("aria-expanded", "true");
  }

  function closeMenu() {
    el.menu.classList.remove("open");
    $("#btnMenu").setAttribute("aria-expanded", "false");
  }

  /* -------------------------------------------------------------- modals */

  function openModal(id) {
    document.getElementById(id).classList.add("open");
    const focusable = document.querySelector(`#${id} [tabindex], #${id} button`);
    if (focusable) focusable.focus({ preventScroll: true });
  }

  function closeModal(id) {
    document.getElementById(id).classList.remove("open");
  }

  function closeAllModals() {
    document.querySelectorAll(".overlay.open").forEach((node) => node.classList.remove("open"));
  }

  /* --------------------------------------------------- knowledge base load */

  async function loadFaq() {
    try {
      const response = await fetch("faq.json", { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      applyPayload(payload);
      return true;
    } catch (error) {
      el.kbStatus.textContent = "faq.json unavailable";
      renderLoadError(error);
      return false;
    }
  }

  function applyPayload(payload) {
    const faqs = (payload && payload.faqs) || [];
    if (!faqs.length) throw new Error("faq.json contains no records");

    state.payload = payload;
    state.index = SE.buildIndex(payload);

    const counts = state.index.categoryCounts;
    document.querySelectorAll("[data-count]").forEach((node) => {
      const key = node.getAttribute("data-count");
      node.textContent = key === "All" ? String(state.index.total) : String(counts[key] || 0);
    });

    el.kbStatus.textContent = `Offline · ${state.index.total} FAQs loaded`;
    el.menuKbCount.textContent = String(state.index.total);
  }

  /* ------------------------------------------------------------- rendering */

  function renderWelcome() {
    el.thread.innerHTML = "";
    const hero = document.createElement("div");
    hero.className = "hero";
    hero.innerHTML = `
      <div class="hero-kicker"><svg><use href="#i-spark"/></svg> PeopleDay Knowledge Base</div>
      <h2>Hi! What can I help you <span class="accent">find today?</span></h2>
      <p>Ask about Recruit, Offer or Onboarding processes in PeopleDay. Answers come straight from the
         PeopleDay FAQ workbook and Quick Card guides — no guessing, no AI generated content.</p>
      <div class="suggest-block">
        <div class="suggest-head">
          <h3>Suggested questions</h3>
          <button class="link-btn" id="btnShuffle" type="button">Shuffle</button>
        </div>
        <div class="suggestions" id="suggestions"></div>
      </div>`;
    el.thread.appendChild(hero);
    renderSuggestions(SUGGESTED_QUESTIONS);
    $("#btnShuffle").addEventListener("click", shuffleSuggestions);
  }

  function renderSuggestions(list) {
    const host = $("#suggestions");
    if (!host) return;
    host.innerHTML = list
      .map(
        (question) => `
        <button class="suggestion" type="button" data-question="${escapeHtml(question)}">
          <span class="suggestion-icon"><svg><use href="#i-question"/></svg></span>
          <span class="suggestion-text">${escapeHtml(question)}</span>
          <span class="suggestion-arrow"><svg><use href="#i-arrow"/></svg></span>
        </button>`
      )
      .join("");
    host.querySelectorAll(".suggestion").forEach((btn) => {
      btn.addEventListener("click", () => {
        ask(btn.getAttribute("data-question"));
      });
    });
  }

  function shuffleSuggestions() {
    if (!state.payload) return;
    const pool = state.payload.faqs.map((f) => f.question);
    const picked = new Set(SUGGESTED_QUESTIONS);
    while (picked.size < SUGGESTED_QUESTIONS.length + 3 && picked.size < pool.length) {
      picked.add(pool[Math.floor(Math.random() * pool.length)]);
    }
    const list = Array.from(picked).filter(Boolean).slice(0, 6);
    for (let i = list.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    const host = $("#suggestions");
    host.style.opacity = "0";
    window.setTimeout(() => {
      renderSuggestions(list);
      host.style.opacity = "1";
    }, 120);
  }

  function clearThreadForMessage() {
    const hero = el.thread.querySelector(".hero");
    if (hero) hero.remove();
  }

  function appendUserMessage(text) {
    const hadHero = !!el.thread.querySelector(".hero");
    clearThreadForMessage();
    const node = document.createElement("div");
    node.className = "msg user";
    node.innerHTML = `
      <div class="msg-avatar user" aria-hidden="true">You</div>
      <div class="msg-body">
        <div class="msg-meta"><span class="msg-author">You</span><span class="msg-time">${formatTime(new Date())}</span></div>
        <div class="msg-text">${escapeHtml(text)}</div>
      </div>`;
    el.thread.appendChild(node);
    if (hadHero) {
      const followup = document.createElement("div");
      followup.className = "suggest-block";
      followup.style.marginTop = "4px";
      followup.innerHTML = '<div class="suggest-head"><h3>Try another question</h3></div><div class="suggestions" id="suggestions"></div>';
      el.thread.appendChild(followup);
      renderSuggestions(SUGGESTED_QUESTIONS.slice(0, 4));
    }
    scrollToEnd();
  }

  function appendTyping() {
    const node = document.createElement("div");
    node.className = "msg bot";
    node.id = "typingMsg";
    node.innerHTML = `
      <div class="msg-avatar bot" aria-hidden="true"><svg><use href="#i-shield"/></svg></div>
      <div class="msg-body">
        <div class="msg-meta"><span class="msg-author">PeopleDay Assistant</span></div>
        <div class="typing" aria-label="Searching knowledge base"><i></i><i></i><i></i></div>
      </div>`;
    el.thread.appendChild(node);
    scrollToEnd();
    return node;
  }

  function renderBotAnswer(result) {
    const node = document.createElement("div");
    node.className = "msg bot";

    const category = state.category === "All" ? "All categories" : state.category;
    const summary = `
      <div class="result-summary">
        <strong>${result.results.length}</strong>
        <span>${result.results.length === 1 ? "match" : "matches"}</span>
        <span class="result-chip"><svg><use href="#i-grid"/></svg>${escapeHtml(category)}</span>
        <span class="result-chip"><svg><use href="#i-database"/></svg>${result.total} FAQs searched</span>
      </div>`;

    const cards = result.results.map((item) => renderResultCard(item)).join("");

    node.innerHTML = `
      <div class="msg-avatar bot" aria-hidden="true"><svg><use href="#i-shield"/></svg></div>
      <div class="msg-body">
        <div class="msg-meta">
          <span class="msg-author">PeopleDay Assistant</span>
          <span class="msg-time">${formatTime(new Date())}</span>
        </div>
        ${summary}
        <div class="results">${cards}</div>
      </div>`;

    bindResultActions(node);
    return node;
  }

  function renderResultCard(item) {
    const confClass = confidenceClass(item.confidence);
    const best = item.rank === 1 ? " best" : "";
    const keywords = item.keywords.length
      ? item.keywords.map((keyword) => `<span class="kw">${escapeHtml(keyword)}</span>`).join("")
      : '<span class="kw">—</span>';
    const intent = item.intent ? escapeHtml(item.intent) : "—";
    const persona = item.persona ? `<span class="tag persona">${escapeHtml(item.persona)}</span>` : "";

    return `
      <article class="result-card${best}" data-id="${escapeHtml(item.id)}">
        <div class="result-head">
          <span class="rank-badge">${item.rank}</span>
          <div class="result-titles">
            <h3 class="result-question">${escapeHtml(item.question)}</h3>
            <div class="result-tags">
              <span class="tag cat-${escapeHtml(item.category)}">${escapeHtml(item.category)}</span>
              ${persona}
            </div>
          </div>
          <div class="confidence">
            <div class="conf-value ${confClass}">${item.confidence}%</div>
            <div class="conf-label">match</div>
            <div class="conf-bar"><span style="width:${item.confidence}%"></span></div>
          </div>
        </div>
        <div class="result-body">
          <p class="answer">${escapeHtml(item.answer)}</p>
          <div class="result-detail">
            <div class="detail-row">
              <span class="detail-label">Source</span>
              <span class="detail-value">${renderSource(item)}</span>
            </div>
            <div class="detail-row">
              <span class="detail-label">Keywords</span>
              <span class="detail-value"><span class="kw-list">${keywords}</span></span>
            </div>
            <div class="detail-row">
              <span class="detail-label">Intent</span>
              <span class="detail-value"><span class="intent-pill">${intent}</span></span>
            </div>
            <div class="detail-row">
              <span class="detail-label">Confidence</span>
              <span class="detail-value">${item.confidence}% · relevance score ${item.score.toFixed(2)}</span>
            </div>
          </div>
        </div>
        <div class="result-foot">
          <button class="foot-btn" data-act="copy" type="button"><svg><use href="#i-copy"/></svg>Copy answer</button>
          <button class="foot-btn" data-act="helpful" type="button"><svg><use href="#i-thumbs"/></svg>Helpful</button>
          <span class="foot-spacer"></span>
          <span class="foot-meta">FAQ #${escapeHtml(item.id)}</span>
        </div>
      </article>`;
  }

  function renderSource(item) {
    const refs = item.sourceRefs || [];
    if (refs.length) {
      const list = refs
        .map((ref) => `${escapeHtml(ref.label)}${ref.slide ? " · Slide " + ref.slide : ""}`)
        .join("<br>");
      return `<a class="source-link" href="#" data-source="${escapeHtml(item.source)}"><svg><use href="#i-link"/></svg>${escapeHtml(item.source)}</a><br><span style="font-size:11.5px;color:var(--text-soft)">${list}</span>`;
    }
    return `<span>${escapeHtml(item.source || "PeopleDay knowledge base")}</span>`;
  }

  function bindResultActions(scope) {
    scope.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const action = btn.getAttribute("data-act");
        const card = btn.closest(".result-card");
        if (!card) return;
        if (action === "copy") {
          const question = card.querySelector(".result-question").textContent.trim();
          const answer = card.querySelector(".answer").textContent.trim();
          const text = `${question}\n\n${answer}`;
          try {
            await navigator.clipboard.writeText(text);
            toast("Answer copied to clipboard");
          } catch (_error) {
            toast("Copy failed — select the text manually", "warn");
          }
        } else if (action === "helpful") {
          const already = btn.classList.contains("done");
          btn.classList.toggle("done", !already);
          btn.innerHTML = already
            ? '<svg><use href="#i-thumbs"/></svg>Helpful'
            : '<svg><use href="#i-check"/></svg>Marked helpful';
          if (!already) toast("Thanks — feedback recorded for this session");
        }
      });
    });

    scope.querySelectorAll(".source-link").forEach((link) => {
      link.addEventListener("click", (event) => {
        event.preventDefault();
        const source = link.getAttribute("data-source");
        toast(`Source: ${source}`, "warn");
      });
    });
  }

  function renderNoResult(query) {
    const node = document.createElement("div");
    node.className = "msg bot";
    node.innerHTML = `
      <div class="msg-avatar bot" aria-hidden="true"><svg><use href="#i-shield"/></svg></div>
      <div class="msg-body">
        <div class="msg-meta">
          <span class="msg-author">PeopleDay Assistant</span>
          <span class="msg-time">${formatTime(new Date())}</span>
        </div>
        <div class="empty-result">
          <div class="er-head"><svg><use href="#i-alert"/></svg>No matching FAQ found</div>
          <p>I cannot find this information in the current PeopleDay knowledge base.</p>
          <p>Please contact the <strong>TA Team</strong> or the <strong>PeopleDay Helpdesk</strong>.</p>
          <div class="er-actions">
            <button class="btn btn-sm" data-act="retry-global" type="button">Search all categories</button>
            <button class="btn btn-sm" data-act="reset-chat" type="button">Start a new question</button>
          </div>
        </div>
        <div class="result-summary" style="margin-top:10px">
          <span class="result-chip"><svg><use href="#i-database"/></svg>${state.index ? state.index.total : 0} FAQs searched</span>
          <span class="result-chip">Query: “${escapeHtml(query)}”</span>
        </div>
      </div>`;
    node.querySelector('[data-act="retry-global"]').addEventListener("click", () => {
      setCategory("All");
      ask(query);
    });
    node.querySelector('[data-act="reset-chat"]').addEventListener("click", newConversation);
    return node;
  }

  function renderLoadError(error) {
    el.thread.innerHTML = `
      <div class="hero">
        <div class="hero-kicker" style="background:var(--danger-bg);color:var(--danger)">
          <svg><use href="#i-alert"/></svg> Knowledge base error
        </div>
        <h2>faq.json could not be loaded</h2>
        <p>${escapeHtml(String(error && error.message ? error.message : error))}</p>
        <p>Serve this folder from a local web server (for example <code>python3 -m http.server 8080</code>)
           and reload. Browsers block local file reads when a page is opened directly from disk.</p>
        <div class="suggest-block">
          <button class="btn btn-primary" type="button" onclick="location.reload()">Reload</button>
        </div>
      </div>`;
  }

  function scrollToEnd() {
    window.requestAnimationFrame(() => {
      el.conversation.scrollTop = el.conversation.scrollHeight;
    });
  }

  /* ------------------------------------------------------------- the engine */

  function ask(question) {
    const text = String(question || "").trim();
    if (!text || !state.index) return;

    appendUserMessage(text);
    state.messages.push({ role: "user", text, time: new Date() });
    el.input.value = "";
    autoSize();
    updateSendState();

    const typing = appendTyping();

    // Small delay purely for perceived responsiveness; the search itself is instant.
    window.setTimeout(() => {
      typing.remove();
      const result = SE.search(state.index, text, state.category);
      const meanConfidence = result.results.length
        ? Math.round(result.results.reduce((sum, item) => sum + item.confidence, 0) / result.results.length)
        : 0;

      const node = result.results.length ? renderBotAnswer(result) : renderNoResult(text);
      el.thread.appendChild(node);

      state.messages.push({
        role: "bot",
        text: result.results.length
          ? result.results.map((r) => `${r.question}\n${r.answer}`).join("\n\n")
          : "I cannot find this information in the current PeopleDay knowledge base. Please contact the TA Team or PeopleDay Helpdesk.",
        results: result.results,
        meta: { category: state.category, matched: result.matched, meanConfidence },
        time: new Date(),
      });

      scrollToEnd();
    }, 260);
  }

  /* --------------------------------------------------------------- filters */

  function setCategory(category) {
    if (!CATEGORY_META[category]) return;
    state.category = category;

    el.nav.querySelectorAll(".nav-item[data-category]").forEach((btn) => {
      btn.setAttribute("aria-selected", btn.getAttribute("data-category") === category ? "true" : "false");
    });
    el.chips.querySelectorAll(".filter-chip").forEach((btn) => {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-category") === category ? "true" : "false");
    });

    el.chipLabel.textContent = CATEGORY_META[category].label;
    closeDrawer();
  }

  /* ------------------------------------------------------------- new chat */

  function newConversation() {
    state.messages = [];
    renderWelcome();
    setCategory("All");
    el.conversation.scrollTop = 0;
    el.input.focus();
    closeDrawer();
  }

  /* -------------------------------------------------------------- composer */

  function autoSize() {
    el.input.style.height = "auto";
    el.input.style.height = Math.min(el.input.scrollHeight, 160) + "px";
  }

  function updateSendState() {
    el.send.disabled = el.input.value.trim().length === 0;
  }

  function initComposer() {
    el.input.addEventListener("input", () => {
      autoSize();
      updateSendState();
    });

    el.input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        submit();
      }
    });

    el.form.addEventListener("submit", (event) => {
      event.preventDefault();
      submit();
    });
  }

  function submit() {
    const text = el.input.value.trim();
    if (!text) return;
    ask(text);
  }

  /* --------------------------------------------------------------- drawer */

  function openDrawer() {
    el.app.classList.add("drawer-open");
    $("#btnBurger").setAttribute("aria-expanded", "true");
  }

  function closeDrawer() {
    el.app.classList.remove("drawer-open");
    $("#btnBurger").setAttribute("aria-expanded", "false");
  }

  /* ------------------------------------------------------------- importing */

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;

    const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");

    for (let i = 0; i < normalized.length; i += 1) {
      const char = normalized[i];
      if (inQuotes) {
        if (char === '"') {
          if (normalized[i + 1] === '"') {
            field += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          field += char;
        }
      } else if (char === '"') {
        inQuotes = true;
      } else if (char === ",") {
        row.push(field);
        field = "";
      } else if (char === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else {
        field += char;
      }
    }
    if (field.length || row.length) {
      row.push(field);
      rows.push(row);
    }
    return rows.filter((r) => r.some((cell) => String(cell).trim() !== ""));
  }

  function csvToRecords(text) {
    const rows = parseCsv(text);
    if (!rows.length) throw new Error("CSV file is empty");

    const header = rows[0].map((cell) => String(cell).trim());
    const missing = REQUIRED_COLUMNS.filter((column) => !header.includes(column));
    if (missing.length) throw new Error(`Missing columns: ${missing.join(", ")}`);

    const indexOf = {};
    REQUIRED_COLUMNS.forEach((column) => {
      indexOf[column] = header.indexOf(column);
    });

    const faqs = [];
    for (let i = 1; i < rows.length; i += 1) {
      const cells = rows[i];
      const get = (column) => String(cells[indexOf[column]] || "").trim();
      const question = get("Question");
      const answer = get("Answer");
      if (!question || !answer) continue;
      const keywords = get("Keywords")
        .split(/[,;|]/)
        .map((k) => k.trim())
        .filter(Boolean);
      faqs.push({
        id: get("ID") || String(faqs.length + 1),
        persona: get("Persona") || "Manager",
        category: get("Category") || "Recruit",
        question,
        answer,
        source: get("Source") || "Imported FAQ CSV",
        sourceRefs: [],
        keywords,
        enrichedKeywords: [],
        synonyms: keywords.slice(),
        intent: get("Intent"),
        intentTerms: [],
      });
    }
    if (!faqs.length) throw new Error("No valid FAQ rows found (Question and Answer are required)");
    return faqs;
  }

  /* --- tiny ZIP reader (deflate + stored) using DecompressionStream --- */

  function unzip(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const entries = {};

    // Locate End Of Central Directory.
    let eocd = -1;
    for (let i = bytes.length - 22; i >= 0 && i > bytes.length - 65558; i -= 1) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd === -1) throw new Error("Not a valid .xlsx (zip) file");

    const entryCount = view.getUint16(eocd + 10, true);
    let offset = view.getUint32(eocd + 16, true);

    for (let i = 0; i < entryCount; i += 1) {
      if (view.getUint32(offset, true) !== 0x02014b50) break;
      const method = view.getUint16(offset + 10, true);
      const compressedSize = view.getUint32(offset + 20, true);
      const nameLength = view.getUint16(offset + 28, true);
      const extraLength = view.getUint16(offset + 30, true);
      const commentLength = view.getUint16(offset + 32, true);
      const localOffset = view.getUint32(offset + 42, true);
      const name = decodeUtf8(bytes.subarray(offset + 46, offset + 46 + nameLength));

      // Local header → payload.
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const data = bytes.subarray(dataStart, dataStart + compressedSize);

      entries[name] = { method, data };
      offset += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  }

  /* Decompression is async in browsers; run it lazily and synchronously wait
     by pre-warming before parsing. To keep this simple and dependency-free we
     store inflated results on a promise that xlsxToRecords awaits. */

  async function inflateAll(entries) {
    const out = {};
    const names = Object.keys(entries);
    for (const name of names) {
      const entry = entries[name];
      if (entry.method === 0) {
        out[name] = entry.data;
      } else if (entry.method === 8) {
        if (typeof DecompressionStream === "undefined") {
          throw new Error("This browser cannot decompress .xlsx files. Please import a CSV export instead.");
        }
        const stream = new Blob([entry.data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        const buffer = await new Response(stream).arrayBuffer();
        out[name] = new Uint8Array(buffer);
      }
    }
    return out;
  }

  async function readXlsx(arrayBuffer) {
    const entries = unzip(new Uint8Array(arrayBuffer));
    const inflated = await inflateAll(entries);
    return xlsxToRecordsFromEntries(inflated);
  }

  function xlsxToRecordsFromEntries(entries) {
    const sharedStrings = entries["xl/sharedStrings.xml"]
      ? parseSharedStrings(decodeUtf8(entries["xl/sharedStrings.xml"]))
      : [];

    const sheetName = Object.keys(entries)
      .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
      .sort()[0];
    if (!sheetName) throw new Error("No worksheet found in the .xlsx file");

    const sheetRows = parseSheet(decodeUtf8(entries[sheetName]), sharedStrings);
    if (!sheetRows.length) throw new Error("Worksheet is empty");

    const header = sheetRows[0].map((cell) => String(cell || "").trim());
    const missing = REQUIRED_COLUMNS.filter((column) => !header.includes(column));
    if (missing.length) throw new Error(`Missing columns: ${missing.join(", ")}`);

    const faqs = [];
    sheetRows.slice(1).forEach((row) => {
      const record = {};
      header.forEach((column, index) => {
        record[column] = String(row[index] == null ? "" : row[index]).trim();
      });
      if (!record.Question || !record.Answer) return;
      const keywords = String(record.Keywords || "")
        .split(/[,;|]/)
        .map((k) => k.trim())
        .filter(Boolean);
      faqs.push({
        id: record.ID || String(faqs.length + 1),
        persona: record.Persona || "Manager",
        category: record.Category || "Recruit",
        question: record.Question,
        answer: record.Answer,
        source: record.Source || "Imported FAQ Excel",
        sourceRefs: [],
        keywords,
        enrichedKeywords: [],
        synonyms: keywords.slice(),
        intent: record.Intent || "",
        intentTerms: [],
      });
    });
    if (!faqs.length) throw new Error("No valid FAQ rows found (Question and Answer are required)");
    return faqs;
  }

  const XML_ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };

  function unescapeXml(text) {
    return String(text).replace(/&(amp|lt|gt|quot|apos);/g, (m) => XML_ENTITIES[m] || m)
      .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)));
  }

  function decodeUtf8(bytes) {
    return new TextDecoder("utf-8").decode(bytes);
  }

  function parseSharedStrings(xml) {
    const out = [];
    const items = xml.match(/<si[\s>][\s\S]*?<\/si>/g) || [];
    items.forEach((item) => {
      const parts = item.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [];
      out.push(parts.map((p) => unescapeXml(p.replace(/<[^>]+>/g, ""))).join(""));
    });
    return out;
  }

  function columnIndex(ref) {
    const letters = String(ref).replace(/[^A-Z]/g, "");
    let value = 0;
    for (let i = 0; i < letters.length; i += 1) {
      value = value * 26 + (letters.charCodeAt(i) - 64);
    }
    return value - 1;
  }

  function parseSheet(xml, sharedStrings) {
    const rows = [];
    const rowNodes = xml.match(/<row[\s>][\s\S]*?<\/row>/g) || [];
    rowNodes.forEach((rowXml) => {
      const row = [];
      const cells = rowXml.match(/<c[\s>][\s\S]*?<\/c>|<c[^>]*\/>/g) || [];
      cells.forEach((cellXml) => {
        const refMatch = cellXml.match(/r="([A-Z]+\d+)"/);
        const typeMatch = cellXml.match(/\st="([^"]+)"/);
        const index = refMatch ? columnIndex(refMatch[1]) : row.length;
        let value = "";

        if (typeMatch && typeMatch[1] === "inlineStr") {
          const inline = cellXml.match(/<is>([\s\S]*?)<\/is>/);
          if (inline) {
            const parts = inline[1].match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [];
            value = parts.map((p) => unescapeXml(p.replace(/<[^>]+>/g, ""))).join("");
          }
        } else {
          const valueMatch = cellXml.match(/<v>([\s\S]*?)<\/v>/);
          const raw = valueMatch ? unescapeXml(valueMatch[1]) : "";
          if (typeMatch && typeMatch[1] === "s") {
            value = sharedStrings[Number(raw)] != null ? sharedStrings[Number(raw)] : "";
          } else {
            value = raw;
          }
        }
        while (row.length < index) row.push("");
        row[index] = value;
      });
      rows.push(row);
    });
    return rows.filter((r) => r.some((cell) => String(cell).trim() !== ""));
  }

  /* --- import flow --- */

  async function handleFile(file) {
    if (!file) return;

    el.importFiles.innerHTML = "";
    el.importNotice.innerHTML = "";
    el.btnConfirmImport.disabled = true;
    state.pending = null;

    const row = document.createElement("div");
    row.className = "file-row";
    row.innerHTML = `<span class="fr-name">${escapeHtml(file.name)}</span><span class="fr-meta">${Math.max(1, Math.round(file.size / 1024))} KB</span><span class="fr-badge warn">reading</span>`;
    el.importFiles.appendChild(row);
    const badge = row.querySelector(".fr-badge");

    try {
      let faqs;
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".csv")) {
        faqs = csvToRecords(await file.text());
      } else if (lower.endsWith(".xlsx")) {
        faqs = await readXlsx(await file.arrayBuffer());
      } else {
        throw new Error("Unsupported file type. Use .xlsx or .csv");
      }

      badge.className = "fr-badge ok";
      badge.textContent = `${faqs.length} records`;

      const counts = faqs.reduce((acc, item) => {
        acc[item.category] = (acc[item.category] || 0) + 1;
        return acc;
      }, {});

      el.importNotice.innerHTML = `
        <div class="notice ok">
          <svg><use href="#i-check"/></svg>
          <span>Parsed <strong>${faqs.length} FAQ records</strong> — ${Object.keys(counts)
            .map((c) => `${escapeHtml(c)}: ${counts[c]}`)
            .join(" · ")}. Apply to rebuild the search index.</span>
        </div>`;

      state.pending = {
        meta: {
          name: "PeopleDay Assistant",
          faqVersion: "imported",
          generatedFrom: file.name,
          primarySource: file.name,
          secondarySources: (state.payload && state.payload.meta && state.payload.meta.secondarySources) || [],
          totalRecords: faqs.length,
          categoryCounts: counts,
          categories: ["All", "Recruit", "Offer", "Onboard"],
          searchConfig: (state.payload && state.payload.meta && state.payload.meta.searchConfig) || undefined,
          disclaimer: "Imported at runtime from " + file.name,
        },
        faqs,
      };

      el.btnConfirmImport.disabled = false;
    } catch (error) {
      badge.className = "fr-badge err";
      badge.textContent = "error";
      el.importNotice.innerHTML = `
        <div class="notice err">
          <svg><use href="#i-alert"/></svg>
          <span>${escapeHtml(error.message || String(error))}</span>
        </div>`;
    }
  }

  function applyImport() {
    if (!state.pending) return;
    try {
      applyPayload(state.pending);
      state.messages = [];
      renderWelcome();
      setCategory("All");
      closeModal("importOverlay");
      toast(`${state.pending.faqs.length} FAQs imported — index rebuilt`);
      state.pending = null;
      el.importFiles.innerHTML = "";
      el.importNotice.innerHTML = "";
      el.btnConfirmImport.disabled = true;
    } catch (error) {
      toast(error.message || "Import failed", "err");
    }
  }

  /* ------------------------------------------------------------- exporting */

  function exportFaqJson() {
    if (!state.payload) {
      toast("Knowledge base not loaded", "err");
      return;
    }
    const content = JSON.stringify(state.payload, null, 2);
    download(`faq-${fileStamp()}.json`, content, "application/json;charset=utf-8");
    toast("FAQ JSON exported");
  }

  function buildTranscript() {
    const lines = [];
    const meta = (state.payload && state.payload.meta) || {};
    lines.push("=".repeat(72));
    lines.push("PEOPLEDAY ASSISTANT — CONVERSATION TRANSCRIPT");
    lines.push("=".repeat(72));
    lines.push(`Exported:        ${timestamp(new Date())}`);
    lines.push(`Knowledge base:  ${meta.primarySource || "faq.json"}`);
    lines.push(`FAQ records:     ${state.index ? state.index.total : 0}`);
    lines.push(`Filter:          ${state.category}`);
    lines.push(`Exchanges:       ${state.messages.filter((m) => m.role === "user").length}`);
    lines.push("");

    if (!state.messages.length) {
      lines.push("[No questions were asked in this session.]");
      lines.push("");
    }

    state.messages.forEach((message) => {
      if (message.role === "user") {
        lines.push("-".repeat(72));
        lines.push(`YOU  ·  ${formatTime(message.time)}`);
        lines.push(message.text);
        lines.push("");
      } else {
        lines.push(`PEOPLEDAY ASSISTANT  ·  ${formatTime(message.time)}`);
        if (message.results && message.results.length) {
          message.results.forEach((item) => {
            lines.push(`  [${item.rank}] ${item.question}`);
            lines.push(`      Answer:     ${item.answer}`);
            lines.push(`      Source:     ${item.source}`);
            lines.push(`      Category:   ${item.category}  |  Persona: ${item.persona}`);
            lines.push(`      Keywords:   ${item.keywords.join(", ") || "—"}`);
            lines.push(`      Intent:     ${item.intent || "—"}`);
            lines.push(`      Confidence: ${item.confidence}%`);
            lines.push("");
          });
        } else {
          lines.push("  I cannot find this information in the current PeopleDay knowledge base.");
          lines.push("  Please contact the TA Team or PeopleDay Helpdesk.");
          lines.push("");
        }
      }
    });

    lines.push("=".repeat(72));
    lines.push("End of transcript. Answers are sourced from the PeopleDay FAQ workbook.");
    lines.push("=".repeat(72));
    return lines.join("\n");
  }

  function exportTranscript() {
    if (!state.messages.length) {
      toast("Ask a question before exporting the conversation", "warn");
      return;
    }
    const text = buildTranscript();
    el.txtPreview.textContent = text;
    openModal("txtOverlay");
  }

  function downloadTranscript() {
    const text = el.txtPreview.textContent || buildTranscript();
    download(`peopleday-conversation-${fileStamp()}.txt`, text);
    toast("Conversation TXT downloaded");
  }

  /* --------------------------------------------------------- KB modal view */

  function openKnowledgeBase() {
    if (!state.index) return;
    const meta = (state.payload && state.payload.meta) || {};
    el.kbStats.innerHTML = `
      <div class="stat"><div class="stat-label">Total FAQs</div><div class="stat-value">${state.index.total}</div></div>
      <div class="stat"><div class="stat-label">Recruit</div><div class="stat-value">${state.index.categoryCounts.Recruit || 0}</div></div>
      <div class="stat"><div class="stat-label">Offer</div><div class="stat-value">${state.index.categoryCounts.Offer || 0}</div></div>
      <div class="stat"><div class="stat-label">Onboard</div><div class="stat-value">${state.index.categoryCounts.Onboard || 0}</div></div>
      <div class="stat"><div class="stat-label">Source</div><div class="stat-value sm">${escapeHtml(meta.primarySource || "faq.json")}</div></div>`;

    el.kbTable.innerHTML = state.payload.faqs
      .map(
        (faq) => `
        <tr>
          <td>${escapeHtml(faq.id)}</td>
          <td><span class="tag cat-${escapeHtml(faq.category)}">${escapeHtml(faq.category)}</span></td>
          <td>${escapeHtml(faq.persona)}</td>
          <td class="q">${escapeHtml(faq.question)}</td>
          <td><span class="intent-pill">${escapeHtml(faq.intent || "—")}</span></td>
          <td>${escapeHtml(faq.source)}</td>
        </tr>`
      )
      .join("");

    const sources = (meta.secondarySources || []).join(" · ");
    el.kbSources.textContent = sources
      ? `Validated against: ${sources}. Answers are reproduced verbatim from the FAQ workbook.`
      : "Answers are reproduced verbatim from the FAQ workbook.";

    openModal("kbOverlay");
  }

  /* ---------------------------------------------------------------- wiring */

  function bindEvents() {
    // Categories
    el.nav.querySelectorAll(".nav-item[data-category]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setCategory(btn.getAttribute("data-category"));
        const active = state.messages.length > 0;
        if (active) toast(`Filtered to ${CATEGORY_META[state.category].label}`);
      });
    });

    el.chips.querySelectorAll(".filter-chip").forEach((btn) => {
      btn.addEventListener("click", () => setCategory(btn.getAttribute("data-category")));
    });

    // Topbar
    $("#btnNewChat").addEventListener("click", newConversation);
    $("#btnTheme").addEventListener("click", toggleTheme);
    $("#btnBurger").addEventListener("click", () => {
      el.app.classList.contains("drawer-open") ? closeDrawer() : openDrawer();
    });
    $("#backdrop").addEventListener("click", closeDrawer);

    $("#btnMenu").addEventListener("click", (event) => {
      event.stopPropagation();
      el.menu.classList.contains("open") ? closeMenu() : openMenu();
    });

    document.addEventListener("click", (event) => {
      if (!el.menu.contains(event.target) && event.target.closest("#btnMenu") === null) closeMenu();
    });

    el.menu.querySelectorAll("[data-action]").forEach((item) => {
      item.addEventListener("click", () => {
        const action = item.getAttribute("data-action");
        closeMenu();
        if (action === "admin") openKnowledgeBase();
        else if (action === "import-excel" || action === "import-csv") {
          el.fileInput.setAttribute("accept", action === "import-csv" ? ".csv" : ".xlsx");
          el.fileInput.click();
        } else if (action === "export-json") exportFaqJson();
        else if (action === "export-txt") exportTranscript();
        else if (action === "reset") reloadFaq();
      });
    });

    $("#btnAdmin").addEventListener("click", () => {
      openKnowledgeBase();
      closeDrawer();
    });
    $("#btnExportJsonSide").addEventListener("click", exportFaqJson);
    $("#btnExportTxtSide").addEventListener("click", () => {
      exportTranscript();
      closeDrawer();
    });
    $("#btnKbExport").addEventListener("click", exportFaqJson);

    // Import
    el.fileInput.addEventListener("change", (event) => {
      const file = event.target.files && event.target.files[0];
      if (file) {
        openModal("importOverlay");
        handleFile(file);
      }
      el.fileInput.value = "";
    });

    el.dropzone.addEventListener("click", () => {
      el.fileInput.setAttribute("accept", ".xlsx,.csv");
      el.fileInput.click();
    });
    el.dropzone.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        el.fileInput.click();
      }
    });
    ["dragenter", "dragover"].forEach((type) => {
      el.dropzone.addEventListener(type, (event) => {
        event.preventDefault();
        el.dropzone.classList.add("drag");
      });
    });
    ["dragleave", "drop"].forEach((type) => {
      el.dropzone.addEventListener(type, (event) => {
        event.preventDefault();
        el.dropzone.classList.remove("drag");
      });
    });
    el.dropzone.addEventListener("drop", (event) => {
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (file) handleFile(file);
    });

    el.btnConfirmImport.addEventListener("click", applyImport);

    // Transcript
    $("#btnDownloadTxt").addEventListener("click", downloadTranscript);
    $("#btnCopyTxt").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(el.txtPreview.textContent);
        toast("Transcript copied to clipboard");
      } catch (_error) {
        toast("Copy failed — select the text manually", "warn");
      }
    });

    // Modals
    document.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close")));
    });
    document.querySelectorAll(".overlay").forEach((overlay) => {
      overlay.addEventListener("mousedown", (event) => {
        if (event.target === overlay) overlay.classList.remove("open");
      });
    });

    // Keyboard
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        closeAllModals();
        closeMenu();
        closeDrawer();
      }
      const typingTarget = /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
      if (event.key === "/" && !typingTarget) {
        event.preventDefault();
        el.input.focus();
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        el.input.focus();
      }
    });

    // Responsive: close drawer on resize to desktop
    window.addEventListener("resize", () => {
      if (window.innerWidth > 768) closeDrawer();
    });
  }

  async function reloadFaq() {
    el.kbStatus.textContent = "Reloading…";
    state.messages = [];
    const ok = await loadFaq();
    if (ok) {
      renderWelcome();
      setCategory("All");
      toast("faq.json reloaded");
    }
  }

  /* ----------------------------------------------------------------- boot */

  async function boot() {
    initTheme();
    initComposer();
    bindEvents();
    renderWelcome();
    updateSendState();
    const ok = await loadFaq();
    if (ok) {
      renderWelcome();
      el.input.focus();
    }
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
