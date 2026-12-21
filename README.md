# Parliamo! – Italienisch lernen

Eine Web-App zum Italienischlernen mit:

- **🎙️ Sprach-Tutor:** Du sprichst per Mikrofon Italienisch mit „Giulia“. Jede Antwort wird sofort korrigiert (mit Erklärung auf Deutsch). Dann antwortet Giulia laut und führt das Gespräch weiter. Im Modus *Freihändig* hört sie nach ihrer Antwort automatisch wieder zu.
- **🎭 Rollenspiele:** 12 Alltagsszenen (Café, Restaurant, Bahnhof, Hotel, Apotheke, Vorstellungsgespräch …) oder eine eigene Szene. Auch hier werden deine Fehler korrigiert.
- **🗂️ Karteikarten:** Wiederholung in wachsenden Abständen (SM-2-Variante) mit Aussprache. Neue Karten kannst du von Hand anlegen, per KI zu einem Thema erzeugen oder mit einem Klick aus Tutor und Übersetzer übernehmen.
- **🔍 Übersetzer:** Deutsch oder Italienisch eingeben oder einsprechen. Du bekommst die Übersetzung, eine wörtliche Übersetzung und eine Tabelle, die jedes Wort erklärt: Grundform, Wortart, Bedeutung und grammatische Form.

Das Sprachniveau (A1–C1) oben rechts steuert, wie schwer und wie schnell der Tutor spricht.

## Direkt öffnen (ohne Installation)

Die Datei `artifact/index.html` ist eine eigenständige Version für claude.ai. Dort läuft Claude über das eigene Claude-Konto, also ohne API-Schlüssel und ohne Server. Spracherkennung, Sprachausgabe und das Speichern der Karteikarten stellt claude.ai bereit.

## Selbst hosten (mit eigenem Server)

Voraussetzung: Node.js 18 oder neuer und ein Zugang zur Claude API.

```bash
npm install
ant auth login            # oder: export ANTHROPIC_API_KEY=sk-ant-...
npm start
```

Dann **http://localhost:3000** in **Chrome oder Edge** öffnen (Safari geht auch) und das Mikrofon erlauben.

Optionale Umgebungsvariablen:

| Variable | Standard | Bedeutung |
|---|---|---|
| `PORT` | `3000` | Port des Servers |
| `CLAUDE_MODEL` | `claude-opus-5-5` | Verwendetes Claude-Modell |

## So funktioniert's

- **Spracherkennung und Sprachausgabe** laufen direkt im Browser (Web Speech API, `it-IT`). Firefox unterstützt keine Spracherkennung; dort kannst du tippen.
- **Tutor, Rollenspiele, Übersetzer und Kartengenerator** laufen über `server.js`. Der Server ruft die Claude API mit strukturierter JSON-Ausgabe auf. Der API-Schlüssel bleibt auf dem Server.
- **Karteikarten und Lernfortschritt** speichert der Browser (`localStorage`).

Für bessere Aussprache kannst du im Betriebssystem eine hochwertige italienische Stimme installieren, z. B. unter macOS *Alice (Premium)*. Die App wählt automatisch die beste verfügbare Stimme.

```
server.js          Express-Server + Claude-API-Endpunkte (/api/chat, /api/translate, /api/cards)
public/index.html  Oberfläche
public/app.js      Sprache, Chat, Rollenspiele, Karteikarten, Übersetzer
public/styles.css  Design
```
