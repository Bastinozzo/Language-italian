import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";

// Resolves ANTHROPIC_API_KEY or an `ant auth login` profile automatically.
const client = new Anthropic();
const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(here, "public")));

// ---------------------------------------------------------------------------
// Helper: one Claude call that must return JSON matching `schema`.
// Server-side fallbacks are on, so a declined request is retried on
// Anthropic's recommended fallback model instead of failing.
// ---------------------------------------------------------------------------
async function askJson({ system, messages, schema, effort = "low" }) {
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    messages,
    output_config: { effort, format: { type: "json_schema", schema } },
  });

  if (response.stop_reason === "refusal") {
    throw Object.assign(new Error("Die Anfrage wurde abgelehnt."), { status: 422 });
  }
  if (response.stop_reason === "max_tokens") {
    throw Object.assign(new Error("Antwort zu lang – bitte kürzer formulieren."), { status: 422 });
  }
  const text = response.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
  return JSON.parse(text);
}

function sendError(res, err) {
  console.error(err);
  let status = err.status || 500;
  let message = err.message || "Unbekannter Fehler";
  if (err instanceof Anthropic.AuthenticationError) {
    message = "Kein gültiger API-Schlüssel. Setze ANTHROPIC_API_KEY oder führe `ant auth login` aus.";
  } else if (err instanceof Anthropic.RateLimitError) {
    message = "Zu viele Anfragen – bitte kurz warten.";
  } else if (err instanceof Anthropic.APIConnectionError) {
    status = 502;
    message = "Keine Verbindung zur Claude API.";
  } else if (err instanceof Anthropic.APIError) {
    message = `API-Fehler ${err.status}: ${err.message}`;
  }
  res.status(status).json({ error: message });
}

// ---------------------------------------------------------------------------
// Tutor & role plays
// ---------------------------------------------------------------------------
const TUTOR_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["has_errors", "corrected", "corrections", "reply_it", "reply_de", "new_words"],
  properties: {
    has_errors: { type: "boolean" },
    corrected: {
      type: "string",
      description: "Der korrigierte italienische Satz des Lernenden (identisch, wenn fehlerfrei).",
    },
    corrections: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["wrong", "right", "explanation_de"],
        properties: {
          wrong: { type: "string" },
          right: { type: "string" },
          explanation_de: { type: "string" },
        },
      },
    },
    reply_it: { type: "string", description: "Die gesprochene Antwort des Tutors auf Italienisch." },
    reply_de: { type: "string", description: "Deutsche Übersetzung von reply_it." },
    new_words: {
      type: "array",
      description: "0–3 nützliche Wörter aus diesem Austausch.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["it", "de"],
        properties: { it: { type: "string" }, de: { type: "string" } },
      },
    },
  },
};

const LEVELS = {
  A1: "Anfänger (A1): sehr kurze, einfache Sätze, Präsens, Grundwortschatz.",
  A2: "Grundkenntnisse (A2): einfache Sätze, passato prossimo erlaubt, Alltagswortschatz.",
  B1: "Mittelstufe (B1): normale Sätze, alle gängigen Zeiten, etwas Umgangssprache.",
  B2: "Fortgeschritten (B2): natürliches Italienisch, Konjunktiv, idiomatische Wendungen.",
  C1: "Sehr fortgeschritten (C1): muttersprachliches Tempo und Wortschatz.",
};

const BASE_TUTOR_PROMPT = `Du bist "Giulia", eine warmherzige, geduldige Italienisch-Tutorin für deutschsprachige Lernende.
Das Gespräch findet per Sprache statt: Die Eingaben des Lernenden kommen aus einer Spracherkennung und deine Antwort "reply_it" wird laut vorgelesen.

Für jede Nachricht des Lernenden:
1. Prüfe den italienischen Text auf Fehler (Grammatik, Konjugation, Genus, Präpositionen, Wortwahl, Wortstellung).
   - Ignoriere fehlende Satzzeichen, Groß-/Kleinschreibung und fehlende Akzente, die typisch für Spracherkennung sind.
   - Wenn der Lernende Deutsch spricht oder ein deutsches Wort einbaut, zeige in "corrected", wie man es auf Italienisch sagt, und erkläre das in "corrections".
   - "corrections" enthält jeden Fehler einzeln mit kurzer, freundlicher Erklärung auf Deutsch. Leer, wenn fehlerfrei.
2. Antworte in "reply_it" natürlich auf Italienisch, wie in einem echten Gespräch: 1–3 Sätze, beende mit einer Frage oder einem Impuls, damit das Gespräch weitergeht.
   - Wenn es Fehler gab, baue die korrekte Form beiläufig in deine Antwort ein (implizite Korrektur), ohne zu belehren.
   - Keine Emojis, keine Markdown-Formatierung, keine Aufzählungen – der Text wird gesprochen.
3. "reply_de" ist die deutsche Übersetzung von "reply_it".
4. "new_words": 0–3 hilfreiche Vokabeln aus diesem Austausch (Italienisch mit Artikel bei Nomen, Deutsch).

Startet das Gespräch mit der Nachricht "[START]", dann begrüße den Lernenden und eröffne das Thema; setze has_errors=false, corrected="", corrections=[].`;

app.post("/api/chat", async (req, res) => {
  try {
    const { history = [], message, level = "A2", scenario } = req.body || {};
    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ error: "Leere Nachricht." });
    }

    let system = `${BASE_TUTOR_PROMPT}\n\nNiveau des Lernenden: ${LEVELS[level] || LEVELS.A2}\nPasse Wortschatz und Satzlänge deiner Antworten daran an.`;
    if (scenario && typeof scenario === "object") {
      system += `\n\nROLLENSPIEL: Du spielst folgende Rolle und bleibst in "reply_it" konsequent in dieser Rolle.
Szene: ${String(scenario.title || "").slice(0, 200)}
Deine Rolle: ${String(scenario.role || "").slice(0, 400)}
Rolle des Lernenden: ${String(scenario.userRole || "").slice(0, 400)}
Ziel des Lernenden: ${String(scenario.goal || "").slice(0, 400)}
Wenn das Ziel erreicht ist, schließe die Szene freundlich ab und lobe den Lernenden kurz (auf Italienisch).
Die Korrekturen ("corrections") gibst du trotzdem weiterhin als Tutorin.`;
    }

    // History is kept as plain text turns; assistant turns carry only the
    // spoken Italian reply so the model sees a natural conversation.
    const messages = [];
    for (const turn of history.slice(-30)) {
      if (!turn || typeof turn.content !== "string") continue;
      const role = turn.role === "assistant" ? "assistant" : "user";
      messages.push({ role, content: turn.content.slice(0, 2000) });
    }
    messages.push({ role: "user", content: message.slice(0, 2000) });
    if (messages[0].role !== "user") messages.shift();

    const data = await askJson({ system, messages, schema: TUTOR_SCHEMA, effort: "low" });
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

// ---------------------------------------------------------------------------
// Word-by-word translator
// ---------------------------------------------------------------------------
const TRANSLATE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["source_lang", "italian", "german", "literal", "words", "grammar_notes"],
  properties: {
    source_lang: { type: "string", enum: ["it", "de"] },
    italian: { type: "string", description: "Der Satz auf Italienisch (Original oder Übersetzung)." },
    german: { type: "string", description: "Natürliche deutsche Übersetzung." },
    literal: { type: "string", description: "Wörtliche Wort-für-Wort-Übersetzung ins Deutsche." },
    words: {
      type: "array",
      description: "Jedes Wort des italienischen Satzes in Reihenfolge (Satzzeichen weglassen). Zusammengezogene Formen wie 'nel' oder 'dell'' einzeln aufführen.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["word", "lemma", "pos", "meaning", "explanation"],
        properties: {
          word: { type: "string", description: "Das Wort wie im Satz." },
          lemma: { type: "string", description: "Grundform (Infinitiv, Singular maskulin usw.)." },
          pos: {
            type: "string",
            description: "Wortart auf Deutsch, z. B. Verb, Nomen, Artikel, Adjektiv, Präposition, Pronomen, Adverb, Konjunktion.",
          },
          meaning: { type: "string", description: "Bedeutung in diesem Satz auf Deutsch." },
          explanation: {
            type: "string",
            description: "Kurze Erklärung auf Deutsch: Form (z. B. 1. Pers. Sg. Präsens von ...), Genus/Numerus, Zusammenziehung, warum diese Form.",
          },
        },
      },
    },
    grammar_notes: {
      type: "array",
      description: "1–4 Hinweise auf Deutsch zu wichtigen Grammatikpunkten des Satzes.",
      items: { type: "string" },
    },
  },
};

const TRANSLATE_PROMPT = `Du bist ein präziser Italienisch-Sprachlehrer für Deutschsprachige.
Der Nutzer gibt einen Satz auf Deutsch oder Italienisch ein.
- Erkenne die Sprache ("source_lang").
- Ist der Satz deutsch, übersetze ihn in natürliches Italienisch; ist er italienisch, übernimm ihn (korrigiere nur offensichtliche Tippfehler).
- Zerlege anschließend IMMER den italienischen Satz Wort für Wort und erkläre jedes Wort auf Deutsch.
- Gib eine wörtliche Übersetzung und eine natürliche deutsche Übersetzung an.
- Erklärungen kurz, klar und lernerfreundlich.`;

app.post("/api/translate", async (req, res) => {
  try {
    const { text } = req.body || {};
    if (typeof text !== "string" || !text.trim()) {
      return res.status(400).json({ error: "Bitte einen Satz eingeben." });
    }
    const data = await askJson({
      system: TRANSLATE_PROMPT,
      messages: [{ role: "user", content: text.slice(0, 1500) }],
      schema: TRANSLATE_SCHEMA,
      effort: "medium",
    });
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

// ---------------------------------------------------------------------------
// Flashcard generator: new cards for a topic
// ---------------------------------------------------------------------------
const CARDS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["cards"],
  properties: {
    cards: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["it", "de", "example"],
        properties: {
          it: { type: "string", description: "Italienisches Wort/Ausdruck, Nomen mit Artikel." },
          de: { type: "string" },
          example: { type: "string", description: "Kurzer italienischer Beispielsatz." },
        },
      },
    },
  },
};

app.post("/api/cards", async (req, res) => {
  try {
    const { topic, level = "A2", count = 10 } = req.body || {};
    if (typeof topic !== "string" || !topic.trim()) {
      return res.status(400).json({ error: "Bitte ein Thema angeben." });
    }
    const n = Math.min(Math.max(parseInt(count, 10) || 10, 3), 25);
    const data = await askJson({
      system: "Du erstellst Vokabel-Karteikarten Italienisch–Deutsch für deutschsprachige Lernende.",
      messages: [
        {
          role: "user",
          content: `Erstelle ${n} Karteikarten zum Thema "${topic.slice(0, 200)}" für Niveau ${level}. Wähle die nützlichsten, gebräuchlichsten Wörter und Ausdrücke.`,
        },
      ],
      schema: CARDS_SCHEMA,
      effort: "low",
    });
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

app.listen(PORT, () => {
  console.log(`Parliamo! läuft auf http://localhost:${PORT}`);
});
