// Parliamo! – Frontend
// Spracherkennung & Sprachausgabe laufen im Browser (Web Speech API),
// Tutor/Übersetzer laufen über den eigenen Server (Claude API).

// ===========================================================================
// Utilities
// ===========================================================================
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function toast(text, ms = 2200) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add("hidden"), ms);
}

async function api(path, body) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
  return data;
}

const getLevel = () => $("#level").value;
$("#level").value = localStorage.getItem("parliamo.level") || "A2";
$("#level").addEventListener("change", () => localStorage.setItem("parliamo.level", getLevel()));

// ===========================================================================
// Speech: recognition (STT) and synthesis (TTS)
// ===========================================================================
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
if (!SR) $("#speech-warning").classList.remove("hidden");

const Speech = {
  recognizer: null,
  voices: [],

  loadVoices() {
    this.voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
  },

  pickVoice(lang) {
    const prefix = lang.slice(0, 2);
    const candidates = this.voices.filter((v) => v.lang.toLowerCase().startsWith(prefix));
    const score = (v) =>
      (v.lang.replace("_", "-") === lang ? 4 : 0) +
      (/natural|neural|premium|enhanced|google|online/i.test(v.name) ? 2 : 0) +
      (v.localService ? 0 : 1);
    return candidates.sort((a, b) => score(b) - score(a))[0] || null;
  },

  /** Speak text; resolves when finished (or cancelled). */
  speak(text, lang = "it-IT") {
    return new Promise((resolve) => {
      if (!window.speechSynthesis || !text) return resolve();
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      const voice = this.pickVoice(lang);
      if (voice) u.voice = voice;
      const lvl = getLevel();
      u.rate = lvl === "A1" ? 0.82 : lvl === "A2" ? 0.9 : lvl === "B1" ? 0.97 : 1.03;
      u.onend = u.onerror = () => resolve();
      speechSynthesis.speak(u);
    });
  },

  stopSpeaking() {
    if (window.speechSynthesis) speechSynthesis.cancel();
  },

  get speaking() {
    return !!window.speechSynthesis && speechSynthesis.speaking;
  },

  /**
   * Listen once. Resolves with the final transcript ("" if nothing heard).
   * onInterim receives partial text while the user speaks.
   */
  listen(lang = "it-IT", onInterim = () => {}) {
    return new Promise((resolve, reject) => {
      if (!SR) return reject(new Error("Spracherkennung wird von diesem Browser nicht unterstützt."));
      this.stopListening();
      const rec = new SR();
      rec.lang = lang;
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      let finalText = "";
      rec.onresult = (e) => {
        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) finalText += r[0].transcript;
          else interim += r[0].transcript;
        }
        onInterim(finalText + interim);
      };
      rec.onerror = (e) => {
        if (e.error === "no-speech" || e.error === "aborted") return; // handled in onend
        if (e.error === "not-allowed" || e.error === "service-not-allowed") {
          reject(new Error("Mikrofon-Zugriff verweigert. Bitte im Browser erlauben."));
        } else {
          reject(new Error(`Spracherkennung: ${e.error}`));
        }
      };
      rec.onend = () => {
        this.recognizer = null;
        resolve(finalText.trim());
      };
      this.recognizer = rec;
      rec.start();
    });
  },

  stopListening() {
    if (this.recognizer) {
      try { this.recognizer.stop(); } catch { /* already stopped */ }
    }
  },

  abortListening() {
    if (this.recognizer) {
      try { this.recognizer.abort(); } catch { /* already stopped */ }
      this.recognizer = null;
    }
  },
};
Speech.loadVoices();
if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => Speech.loadVoices();

// ===========================================================================
// Flashcards – spaced repetition store (localStorage)
// ===========================================================================
const STARTER_DECK = [
  ["ciao", "hallo / tschüss", "Ciao, come stai?"],
  ["grazie mille", "vielen Dank", "Grazie mille per l'aiuto!"],
  ["per favore", "bitte (Bitte um etwas)", "Un caffè, per favore."],
  ["prego", "bitte (gern geschehen)", "Grazie! – Prego."],
  ["scusi", "Entschuldigung (formell)", "Scusi, dov'è la stazione?"],
  ["il conto", "die Rechnung", "Il conto, per favore."],
  ["la stazione", "der Bahnhof", "La stazione è vicina."],
  ["il biglietto", "die Fahrkarte / das Ticket", "Vorrei un biglietto per Roma."],
  ["vorrei", "ich hätte gern / ich möchte", "Vorrei un gelato al limone."],
  ["quanto costa?", "wie viel kostet das?", "Quanto costa questa borsa?"],
  ["dove", "wo", "Dove abiti?"],
  ["quando", "wann", "Quando parte il treno?"],
  ["perché", "warum / weil", "Perché studi l'italiano?"],
  ["oggi", "heute", "Oggi fa caldo."],
  ["domani", "morgen", "Ci vediamo domani."],
  ["ieri", "gestern", "Ieri sono andato al mare."],
  ["la colazione", "das Frühstück", "Faccio colazione alle otto."],
  ["il pranzo", "das Mittagessen", "Il pranzo è pronto."],
  ["la cena", "das Abendessen", "Andiamo a cena fuori?"],
  ["l'acqua (f.)", "das Wasser", "Un bicchiere d'acqua, per favore."],
  ["essere", "sein", "Io sono tedesco."],
  ["avere", "haben", "Ho due fratelli."],
  ["andare", "gehen / fahren", "Vado al lavoro in bici."],
  ["fare", "machen / tun", "Che cosa fai stasera?"],
  ["volere", "wollen", "Voglio imparare l'italiano."],
  ["potere", "können / dürfen", "Posso pagare con la carta?"],
  ["capire", "verstehen", "Non capisco, può ripetere?"],
  ["parlare", "sprechen", "Parli inglese?"],
  ["la settimana", "die Woche", "La settimana prossima vado a Milano."],
  ["d'accordo", "einverstanden", "Va bene, sono d'accordo."],
];

const DAY = 24 * 60 * 60 * 1000;

const Cards = {
  key: "parliamo.cards",
  list: [],

  load() {
    try {
      this.list = JSON.parse(localStorage.getItem(this.key)) || null;
    } catch {
      this.list = null;
    }
    if (!Array.isArray(this.list)) {
      this.list = [];
      STARTER_DECK.forEach(([it, de, example]) => this.add({ it, de, example }, false));
      this.save();
    }
  },

  save() {
    localStorage.setItem(this.key, JSON.stringify(this.list));
  },

  has(it) {
    const norm = it.trim().toLowerCase();
    return this.list.some((c) => c.it.trim().toLowerCase() === norm);
  },

  add({ it, de, example = "" }, persist = true) {
    if (!it || !de || this.has(it)) return false;
    this.list.push({
      id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()),
      it: it.trim(), de: de.trim(), example: (example || "").trim(),
      ease: 2.5, interval: 0, reps: 0, due: Date.now(), lapses: 0,
    });
    if (persist) this.save();
    return true;
  },

  remove(id) {
    this.list = this.list.filter((c) => c.id !== id);
    this.save();
  },

  due() {
    const now = Date.now();
    return this.list.filter((c) => c.due <= now).sort((a, b) => a.due - b.due);
  },

  /** q: 0 = again, 1 = hard, 2 = good, 3 = easy (SM-2 variant). */
  rate(card, q) {
    if (q === 0) {
      card.reps = 0;
      card.lapses++;
      card.interval = 0;
      card.ease = Math.max(1.3, card.ease - 0.2);
      card.due = Date.now() + 60 * 1000; // in 1 Minute nochmal
    } else {
      if (q === 1) {
        card.interval = card.reps === 0 ? 0.5 : Math.max(1, card.interval * 1.2);
        card.ease = Math.max(1.3, card.ease - 0.15);
      } else if (q === 2) {
        card.interval = card.reps === 0 ? 1 : card.reps === 1 ? 3 : card.interval * card.ease;
      } else {
        card.interval = card.reps === 0 ? 3 : card.interval * card.ease * 1.3;
        card.ease += 0.15;
      }
      card.reps++;
      card.due = Date.now() + card.interval * DAY;
    }
    this.save();
  },
};
Cards.load();

function addCardWithToast(card) {
  if (Cards.add(card)) {
    toast(`„${card.it}“ zu den Karteikarten hinzugefügt`);
    CardsView.refresh();
    return true;
  }
  toast(`„${card.it}“ ist schon in deinen Karten`);
  return false;
}

// ===========================================================================
// Chat controller (used by Tutor and Rollenspiele)
// ===========================================================================
class Chat {
  constructor(root, { scenario = null } = {}) {
    this.root = root;
    this.scenario = scenario;
    this.history = [];
    this.busy = false;
    this.active = false;
    this.loopRunning = false;

    this.messagesEl = $(".messages", root);
    this.micBtn = $(".mic", root);
    this.interimEl = $(".interim", root);
    this.input = $(".text-input", root);
    this.handsfree = $(".opt-handsfree", root);
    this.showDe = $(".opt-showde", root);

    this.micBtn.addEventListener("click", () => this.onMic());
    $(".text-form", root).addEventListener("submit", (e) => {
      e.preventDefault();
      const text = this.input.value.trim();
      if (!text || this.busy) return;
      this.input.value = "";
      this.stopAll();
      this.send(text);
    });
    $(".btn-restart", root).addEventListener("click", () => this.restart());
    this.showDe.addEventListener("change", () => {
      this.root.classList.toggle("show-de", this.showDe.checked);
      $$(".bubble .de", this.root).forEach((el) => el.classList.toggle("hidden", !this.showDe.checked));
    });
  }

  setMicState(state) {
    this.micBtn.className = `mic ${state}`;
    const icon = { listening: "⏹", speaking: "🔊", busy: "…" }[state] || "🎤";
    $(".mic-icon", this.micBtn).textContent = icon;
    this.micBtn.title = {
      listening: "Ich höre zu – klicken zum Beenden",
      speaking: "Giulia spricht – klicken zum Unterbrechen",
      busy: "Einen Moment…",
    }[state] || "Klicken und Italienisch sprechen";
  }

  activate() {
    this.active = true;
    if (!this.started) this.start();
  }

  deactivate() {
    this.active = false;
    this.stopAll();
  }

  stopAll() {
    this.loopRunning = false;
    Speech.abortListening();
    Speech.stopSpeaking();
    this.interimEl.textContent = "";
    if (!this.busy) this.setMicState("");
  }

  restart() {
    if (this.busy) return;
    this.stopAll();
    this.history = [];
    this.start();
  }

  start() {
    this.started = true;
    this.messagesEl.innerHTML = "";
    this.send("[START]", { hidden: true });
  }

  async onMic() {
    if (!this.active) return this.activate();
    if (this.busy) return;
    if (this.micBtn.classList.contains("speaking")) {
      // Interrupt the tutor and let the user speak right away.
      Speech.stopSpeaking();
      return;
    }
    if (this.micBtn.classList.contains("listening")) {
      this.loopRunning = false;
      Speech.stopListening();
      return;
    }
    this.loopRunning = this.handsfree.checked;
    await this.listenAndSend();
  }

  async listenAndSend() {
    if (!this.active) return;
    this.setMicState("listening");
    this.interimEl.textContent = "Ich höre zu… sprich Italienisch.";
    let text = "";
    try {
      text = await Speech.listen("it-IT", (t) => (this.interimEl.textContent = t));
    } catch (err) {
      this.loopRunning = false;
      this.setMicState("");
      this.interimEl.textContent = "";
      toast(err.message, 3500);
      return;
    }
    this.interimEl.textContent = "";
    if (!text) {
      // Nothing heard – end the hands-free loop quietly.
      this.loopRunning = false;
      this.setMicState("");
      return;
    }
    await this.send(text);
  }

  addBubble(role, html) {
    const wrap = document.createElement("div");
    wrap.className = `msg ${role}`;
    wrap.innerHTML = html;
    this.messagesEl.appendChild(wrap);
    this.scroll();
    return wrap;
  }

  scroll() {
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  async send(text, { hidden = false } = {}) {
    if (this.busy) return;
    this.busy = true;
    this.setMicState("busy");

    let userMsg = null;
    if (!hidden) {
      userMsg = this.addBubble("user", `<div class="bubble">${esc(text)}</div>`);
    }
    const typing = this.addBubble("tutor", `<div class="bubble typing"><span></span><span></span><span></span></div>`);

    let data;
    try {
      data = await api("/api/chat", {
        history: this.history,
        message: text,
        level: getLevel(),
        scenario: this.scenario,
      });
    } catch (err) {
      typing.remove();
      this.addBubble("tutor", `<div class="error">${esc(err.message)}</div>`);
      this.busy = false;
      this.loopRunning = false;
      this.setMicState("");
      return;
    }
    typing.remove();

    this.history.push({ role: "user", content: text });
    this.history.push({ role: "assistant", content: data.reply_it });

    if (userMsg) userMsg.appendChild(this.renderCorrection(data));
    this.renderTutor(data);

    this.busy = false;
    if (!this.active) return this.setMicState("");

    this.setMicState("speaking");
    await Speech.speak(data.reply_it);
    if (!this.active) return;
    this.setMicState("");

    // Hands-free: listen again right after the tutor finished speaking.
    if (this.loopRunning && this.handsfree.checked && !this.busy) {
      await this.listenAndSend();
    }
  }

  renderCorrection(data) {
    const box = document.createElement("div");
    if (!data.has_errors || !data.corrections?.length) {
      box.className = "correction ok";
      box.textContent = "✓ Perfetto! Keine Fehler.";
      return box;
    }
    box.className = "correction";
    box.innerHTML = `
      <div>Besser: <span class="fixed">${esc(data.corrected)}</span>
        <button class="icon-btn" title="Korrektur anhören">🔊</button></div>
      <ul>${data.corrections
        .map((c) => `<li><del>${esc(c.wrong)}</del> → <ins>${esc(c.right)}</ins> – ${esc(c.explanation_de)}</li>`)
        .join("")}</ul>`;
    $(".icon-btn", box).addEventListener("click", () => Speech.speak(data.corrected));
    return box;
  }

  renderTutor(data) {
    const showDe = this.showDe.checked;
    const msg = this.addBubble(
      "tutor",
      `<div class="bubble">
         <div class="it">${esc(data.reply_it)}</div>
         <div class="de ${showDe ? "" : "hidden"}">${esc(data.reply_de)}</div>
       </div>
       <div class="bubble-actions">
         <button class="icon-btn act-speak" title="Nochmal anhören">🔊</button>
         <button class="icon-btn act-de" title="Übersetzung zeigen/verbergen">🇩🇪</button>
         <button class="icon-btn act-explain" title="Im Übersetzer Wort für Wort erklären">🔍</button>
       </div>
       ${data.new_words?.length ? `<div class="vocab-chips">${data.new_words
         .map((w, i) => `<button class="chip ${Cards.has(w.it) ? "added" : ""}" data-i="${i}" title="Als Karteikarte speichern">＋ ${esc(w.it)} – ${esc(w.de)}</button>`)
         .join("")}</div>` : ""}`
    );
    $(".act-speak", msg).addEventListener("click", () => Speech.speak(data.reply_it));
    $(".act-de", msg).addEventListener("click", () => $(".de", msg).classList.toggle("hidden"));
    $(".act-explain", msg).addEventListener("click", () => {
      this.stopAll();
      Translator.explain(data.reply_it);
    });
    $$(".chip", msg).forEach((chip) =>
      chip.addEventListener("click", () => {
        const w = data.new_words[+chip.dataset.i];
        addCardWithToast({ it: w.it, de: w.de, example: data.reply_it });
        chip.classList.add("added");
      })
    );
    this.scroll();
  }
}

// ===========================================================================
// Navigation
// ===========================================================================
const tutorChat = new Chat($('[data-chat="tutor"]'));
let roleplayChat = null;
let currentView = "tutor";

function showView(name) {
  currentView = name;
  $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === name));
  $$(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));

  if (name === "tutor") tutorChat.activate();
  else tutorChat.deactivate();

  if (name === "roleplay" && roleplayChat) roleplayChat.activate();
  else if (roleplayChat) roleplayChat.deactivate();

  if (name === "cards") CardsView.refresh(true);
  if (name !== "tutor" && name !== "roleplay") {
    Speech.abortListening();
    Speech.stopSpeaking();
  }
}
$$(".tab").forEach((t) => t.addEventListener("click", () => showView(t.dataset.view)));

// ===========================================================================
// Rollenspiele
// ===========================================================================
const SCENARIOS = [
  { emoji: "☕", title: "Im Café", level: "A1", role: "Barista in einer Bar in Rom, freundlich und schnell", userRole: "Gast", goal: "Einen Cappuccino und ein Cornetto bestellen und bezahlen" },
  { emoji: "🍝", title: "Im Restaurant", level: "A2", role: "Kellner in einer Trattoria in Florenz", userRole: "Gast", goal: "Einen Tisch bekommen, Vorspeise und Hauptgericht bestellen, nach der Rechnung fragen" },
  { emoji: "🚆", title: "Am Bahnhof", level: "A2", role: "Mitarbeiterin am Fahrkartenschalter in Mailand Centrale", userRole: "Reisender", goal: "Eine Fahrkarte nach Venedig kaufen, nach Abfahrtszeit und Gleis fragen" },
  { emoji: "🏨", title: "Im Hotel", level: "A2", role: "Rezeptionist in einem Hotel in Neapel", userRole: "Gast", goal: "Einchecken, nach Frühstückszeiten und WLAN fragen, ein Problem mit dem Zimmer melden" },
  { emoji: "🗺️", title: "Nach dem Weg fragen", level: "A1", role: "Ältere Passantin in Bologna, sehr hilfsbereit", userRole: "Tourist", goal: "Den Weg zum Dom erfragen und verstehen" },
  { emoji: "🍅", title: "Auf dem Markt", level: "A2", role: "Gemüsehändler auf dem Markt in Palermo, gesprächig", userRole: "Kunde", goal: "Obst und Gemüse kaufen, nach Preisen fragen, etwas handeln" },
  { emoji: "🩺", title: "In der Apotheke", level: "B1", role: "Apothekerin in Turin", userRole: "Kunde mit Erkältung", goal: "Symptome beschreiben und ein passendes Mittel bekommen" },
  { emoji: "🏠", title: "Wohnung besichtigen", level: "B1", role: "Vermieter einer Wohnung in Rom", userRole: "Wohnungssuchender", goal: "Nach Miete, Nebenkosten, Lage und Einzugsdatum fragen" },
  { emoji: "💼", title: "Vorstellungsgespräch", level: "B2", role: "Personalchefin einer Firma in Mailand", userRole: "Bewerber", goal: "Sich vorstellen, Erfahrungen und Stärken beschreiben, Fragen zur Stelle stellen" },
  { emoji: "👋", title: "Neue Bekanntschaft", level: "A1", role: "Gleichaltrige Italienerin auf einer Party", userRole: "Partygast", goal: "Sich vorstellen, über Herkunft, Beruf und Hobbys sprechen" },
  { emoji: "📞", title: "Telefonische Reservierung", level: "B1", role: "Mitarbeiter eines Agriturismo in der Toskana am Telefon", userRole: "Anrufer", goal: "Ein Zimmer für zwei Nächte reservieren und nach Abendessen fragen" },
  { emoji: "🚗", title: "Auto mieten", level: "B1", role: "Angestellte einer Autovermietung am Flughafen Catania", userRole: "Kunde", goal: "Ein Auto mieten, Versicherung und Tankregelung klären" },
];

function renderScenarios() {
  $("#scenario-grid").innerHTML = SCENARIOS.map(
    (s, i) => `<button class="scenario" data-i="${i}">
      <div class="emoji">${s.emoji}</div>
      <span class="lvl">${s.level}</span>
      <h4>${esc(s.title)}</h4>
      <p>${esc(s.goal)}</p>
    </button>`
  ).join("");
  $$(".scenario").forEach((btn) => btn.addEventListener("click", () => startScenario(SCENARIOS[+btn.dataset.i])));
}

function startScenario(scenario) {
  if (roleplayChat) roleplayChat.deactivate();
  const root = $('[data-chat="roleplay"]');
  // Replace the shell to drop old listeners.
  const fresh = root.cloneNode(true);
  root.replaceWith(fresh);
  $(".messages", fresh).innerHTML = "";
  $(".rp-title", fresh).textContent = `${scenario.emoji || "🎭"} ${scenario.title}`;
  $(".rp-goal", fresh).textContent = `Deine Rolle: ${scenario.userRole} · Ziel: ${scenario.goal}`;
  $("#rp-back", fresh).addEventListener("click", () => {
    roleplayChat?.deactivate();
    roleplayChat = null;
    $("#roleplay-chat").classList.add("hidden");
    $("#scenario-picker").classList.remove("hidden");
  });
  $("#scenario-picker").classList.add("hidden");
  $("#roleplay-chat").classList.remove("hidden");
  roleplayChat = new Chat(fresh, { scenario });
  roleplayChat.activate();
}

$("#custom-scenario-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  startScenario({
    emoji: "🎭",
    title: f.get("title"),
    role: f.get("role"),
    userRole: f.get("userRole"),
    goal: f.get("goal"),
  });
});
renderScenarios();

// ===========================================================================
// Karteikarten view
// ===========================================================================
const CardsView = {
  current: null,
  flipped: false,
  practiceAll: false,

  refresh(pickNew = false) {
    this.renderStats();
    this.renderList();
    if (pickNew || !this.current || !Cards.list.includes(this.current)) this.next();
  },

  renderStats() {
    const due = Cards.due().length;
    const learned = Cards.list.filter((c) => c.reps >= 2).length;
    const fresh = Cards.list.filter((c) => c.reps === 0 && c.lapses === 0).length;
    $("#cards-stats").innerHTML = `
      <span class="stat">Fällig: <b>${due}</b></span>
      <span class="stat">Neu: <b>${fresh}</b></span>
      <span class="stat">Gefestigt: <b>${learned}</b></span>
      <span class="stat">Gesamt: <b>${Cards.list.length}</b></span>`;
  },

  renderList() {
    const now = Date.now();
    $("#card-count").textContent = `(${Cards.list.length})`;
    $("#card-list").innerHTML = [...Cards.list]
      .sort((a, b) => a.due - b.due)
      .map(
        (c) => `<li>
          <span class="due ${c.due <= now ? "" : "later"}" title="${c.due <= now ? "fällig" : "fällig am " + new Date(c.due).toLocaleDateString("de-DE")}"></span>
          <span style="flex:1"><b>${esc(c.it)}</b> – ${esc(c.de)}</span>
          <button class="icon-btn" data-del="${c.id}" title="Löschen">🗑</button>
        </li>`
      )
      .join("");
    $$("#card-list [data-del]").forEach((b) =>
      b.addEventListener("click", () => {
        Cards.remove(b.dataset.del);
        this.refresh();
      })
    );
  },

  next() {
    const due = Cards.due();
    this.flipped = false;
    $("#flashcard").classList.remove("flipped");
    $("#card-rate").classList.add("hidden");
    $("#card-reveal").classList.remove("hidden");

    if (due.length) {
      // Avoid showing the same card twice in a row when possible.
      this.current = due.find((c) => c !== this.current) || due[0];
    } else if (this.practiceAll && Cards.list.length) {
      this.current = Cards.list[Math.floor(Math.random() * Cards.list.length)];
    } else {
      this.current = null;
    }
    this.renderCard();
  },

  renderCard() {
    const front = $("#flashcard .front");
    const back = $("#flashcard .back");
    const c = this.current;
    if (!c) {
      front.innerHTML = `<div class="word">🎉 Bravo!</div>
        <div class="hint">Keine Karten fällig. Komm später wieder.</div>
        <button class="btn ghost" id="practice-all">Trotzdem üben</button>`;
      back.innerHTML = "";
      $("#card-reveal").classList.add("hidden");
      $("#practice-all").addEventListener("click", (e) => {
        e.stopPropagation();
        this.practiceAll = true;
        this.next();
      });
      return;
    }
    const reverse = $("#cards-reverse").checked;
    const itSide = `<div class="word">${esc(c.it)}</div>${c.example ? `<div class="example">${esc(c.example)}</div>` : ""}`;
    const deSide = `<div class="word">${esc(c.de)}</div>`;
    front.innerHTML = (reverse ? deSide : `<div class="word">${esc(c.it)}</div>`) +
      `<div class="hint">${reverse ? "Wie sagt man das auf Italienisch?" : "Was bedeutet das?"}</div>`;
    back.innerHTML = reverse ? itSide : deSide + (c.example ? `<div class="example">${esc(c.example)}</div>` : "");
    if (!reverse && currentView === "cards") Speech.speak(c.it);
  },

  flip() {
    if (!this.current) return;
    this.flipped = !this.flipped;
    $("#flashcard").classList.toggle("flipped", this.flipped);
    if (this.flipped) {
      $("#card-reveal").classList.add("hidden");
      $("#card-rate").classList.remove("hidden");
      if ($("#cards-reverse").checked) Speech.speak(this.current.it);
    }
  },

  rate(q) {
    if (!this.current || !this.flipped) return;
    Cards.rate(this.current, q);
    this.renderStats();
    this.renderList();
    this.next();
  },
};

$("#flashcard").addEventListener("click", () => CardsView.flip());
$("#card-flip").addEventListener("click", () => CardsView.flip());
$("#card-speak").addEventListener("click", () => CardsView.current && Speech.speak(CardsView.current.it));
$("#cards-reverse").addEventListener("change", () => CardsView.renderCard());
$$("#card-rate .rate").forEach((b) => b.addEventListener("click", () => CardsView.rate(+b.dataset.q)));

document.addEventListener("keydown", (e) => {
  if (currentView !== "cards" || ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
  if (e.code === "Space") {
    e.preventDefault();
    if (!CardsView.flipped) CardsView.flip();
  } else if (["1", "2", "3", "4"].includes(e.key)) {
    CardsView.rate(+e.key - 1);
  }
});

$("#card-add-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  if (addCardWithToast({ it: f.get("it"), de: f.get("de"), example: f.get("example") })) e.target.reset();
});

$("#card-gen-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const btn = $("button", form);
  const topic = new FormData(form).get("topic");
  btn.disabled = true;
  btn.textContent = "Erzeuge…";
  try {
    const { cards } = await api("/api/cards", { topic, level: getLevel(), count: 10 });
    const added = cards.filter((c) => Cards.add(c, false)).length;
    Cards.save();
    toast(`${added} neue Karten zum Thema „${topic}“`);
    form.reset();
    CardsView.refresh(true);
  } catch (err) {
    toast(err.message, 3500);
  } finally {
    btn.disabled = false;
    btn.textContent = "10 Karten erzeugen";
  }
});

// ===========================================================================
// Übersetzer
// ===========================================================================
const Translator = {
  async explain(text) {
    showView("translate");
    $("#translate-input").value = text;
    await this.run(text);
  },

  async run(text) {
    const out = $("#translate-result");
    out.innerHTML = `<div class="loading"><div class="spinner"></div> Analysiere Satz Wort für Wort…</div>`;
    try {
      const data = await api("/api/translate", { text });
      this.render(data);
    } catch (err) {
      out.innerHTML = `<div class="error">${esc(err.message)}</div>`;
    }
  },

  render(d) {
    const out = $("#translate-result");
    out.innerHTML = `
      <div class="tr-card">
        <div class="tr-line"><span class="label">Italienisch</span><span class="it">${esc(d.italian)}</span>
          <span><button class="icon-btn" id="tr-speak" title="Anhören">🔊</button>
          <button class="btn small ghost" id="tr-card" title="Satz als Karteikarte">＋ Karte</button></span></div>
        <div class="tr-line"><span class="label">Deutsch</span><span>${esc(d.german)}</span><span></span></div>
        <div class="tr-line"><span class="label">Wörtlich</span><span class="muted">${esc(d.literal)}</span><span></span></div>
      </div>
      <div class="tr-card">
        <h3 style="margin-top:0">Wort für Wort</h3>
        <div class="word-row">${d.words
          .map((w, i) => `<button class="word-tile" data-i="${i}"><span class="w">${esc(w.word)}</span><span class="m">${esc(w.meaning)}</span></button>`)
          .join("")}</div>
        <table class="word-table">
          <thead><tr><th>Wort</th><th>Grundform</th><th>Wortart</th><th>Bedeutung</th><th>Erklärung</th><th></th></tr></thead>
          <tbody>${d.words
            .map((w, i) => `<tr data-i="${i}">
              <td class="w">${esc(w.word)} <button class="icon-btn" data-speak="${i}" title="Anhören">🔊</button></td>
              <td>${esc(w.lemma)}</td>
              <td><span class="pos">${esc(w.pos)}</span></td>
              <td>${esc(w.meaning)}</td>
              <td>${esc(w.explanation)}</td>
              <td><button class="btn small ghost" data-add="${i}" title="Als Karteikarte speichern">＋</button></td>
            </tr>`)
            .join("")}</tbody>
        </table>
      </div>
      ${d.grammar_notes?.length ? `<div class="tr-card"><h3 style="margin-top:0">Grammatik</h3>
        <ul class="notes">${d.grammar_notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div>` : ""}`;

    $("#tr-speak").addEventListener("click", () => Speech.speak(d.italian));
    $("#tr-card").addEventListener("click", () => addCardWithToast({ it: d.italian, de: d.german }));
    const highlight = (i) => {
      $$(".word-tile", out).forEach((t) => t.classList.toggle("active", +t.dataset.i === i));
      $$(".word-table tr[data-i]", out).forEach((r) => r.classList.toggle("active", +r.dataset.i === i));
    };
    $$(".word-tile", out).forEach((t) =>
      t.addEventListener("click", () => {
        const i = +t.dataset.i;
        highlight(i);
        Speech.speak(d.words[i].word);
        $(`.word-table tr[data-i="${i}"]`, out)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      })
    );
    $$("[data-speak]", out).forEach((b) =>
      b.addEventListener("click", () => {
        highlight(+b.dataset.speak);
        Speech.speak(d.words[+b.dataset.speak].word);
      })
    );
    $$("[data-add]", out).forEach((b) =>
      b.addEventListener("click", () => {
        const w = d.words[+b.dataset.add];
        const it = w.lemma && w.lemma !== w.word ? w.lemma : w.word;
        addCardWithToast({ it, de: w.meaning, example: d.italian });
      })
    );
  },
};

$("#translate-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("#translate-input").value.trim();
  if (text) Translator.run(text);
});
$("#translate-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $("#translate-form").requestSubmit();
  }
});

async function dictate(lang, btn) {
  const label = btn.textContent;
  btn.textContent = "⏹ Höre…";
  try {
    const text = await Speech.listen(lang, (t) => ($("#translate-input").value = t));
    if (text) {
      $("#translate-input").value = text;
      Translator.run(text);
    }
  } catch (err) {
    toast(err.message, 3500);
  } finally {
    btn.textContent = label;
  }
}
$("#translate-mic").addEventListener("click", (e) => dictate("it-IT", e.currentTarget));
$("#translate-mic-de").addEventListener("click", (e) => dictate("de-DE", e.currentTarget));

// ===========================================================================
// Boot
// ===========================================================================
CardsView.refresh(false);
// The tutor greeting is spoken, so wait for the first user interaction
// (browsers block audio until then).
const boot = () => {
  if (currentView === "tutor" && !tutorChat.active) tutorChat.activate();
};
document.addEventListener("click", boot, { once: true });
$("#view-tutor .messages").innerHTML =
  `<div class="muted" style="margin:auto;text-align:center">Klicke irgendwo oder auf das Mikrofon, um das Gespräch mit Giulia zu starten.</div>`;
