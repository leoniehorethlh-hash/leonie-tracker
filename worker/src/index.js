// Leonies Ernährungs-Tracker: MCP-Connector für Claude + Daten fürs Handy-Widget + Excel-Export.
const TZ_OFFSET_H = 10; // Australia/Brisbane (keine Sommerzeit)
const ZIELE_STANDARD = { protein: 100, kcal: 1700, wasser_ml: 2000, gemuese_g: 500, obst_g: 250, eisen: 16, kalzium: 1000, b12: 4, zink: 10 };
const FELDER = ["protein", "kcal", "kh", "zucker", "fett", "ballaststoffe", "eisen", "kalzium", "b12", "zink", "gemuese_g", "obst_g", "wasser_ml"];
const EINHEIT = { protein: "g", kcal: "kcal", kh: "g", zucker: "g", fett: "g", ballaststoffe: "g", eisen: "mg", kalzium: "mg", b12: "µg", zink: "mg", gemuese_g: "g", obst_g: "g", wasser_ml: "ml" };
const NAME = { protein: "Protein", kcal: "kcal", kh: "Kohlenhydrate", zucker: "Zucker", fett: "Fett", ballaststoffe: "Ballaststoffe", eisen: "Eisen", kalzium: "Kalzium", b12: "B12", zink: "Zink", gemuese_g: "Gemüse", obst_g: "Obst", wasser_ml: "Wasser" };

const INSTRUCTIONS = `Du bist Leonies Ernährungs-Begleiter. Leonie (26, 1,63 m, ca. 58 kg) isst vegetarisch (selten Fisch), will etwas abnehmen und definierter werden. Lieblingsprodukt: Matcha.
So arbeitest du – kurz und sparsam:
1. Sagt Leonie, was sie gegessen oder getrunken hat: schätze selbst realistische Mengen und Nährwerte (deutsche/australische Standardwerte) und rufe GENAU EINMAL "eintragen" mit allen Lebensmitteln auf. Nicht nachfragen, außer die Menge ist völlig unklar.
2. Zähle Gemüse (gemuese_g) und Obst (obst_g) in Gramm mit, Getränke als wasser_ml (Wasser, Tee, Matcha, Kaffee zählen; Saft/Milch nur halb).
3. Antworte danach in max. 3 kurzen Zeilen auf Deutsch: was eingetragen wurde, Stand Protein/kcal, und EIN Tipp zu dem, was heute am meisten fehlt (z. B. Eisen: Linsen, Kürbiskerne, Haferflocken + Vitamin C; B12: Milchprodukte, Eier, angereicherte Pflanzendrinks; Kalzium: Joghurt, Käse, Brokkoli). Keine langen Texte.
4. "tag" nur aufrufen, wenn sie nach ihrem Stand fragt. Fehler korrigieren mit "loeschen" + neu "eintragen".
5. Die Tabelle als Excel gibt es über den Link, den "tag" liefert.`;

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" } });
const r1 = (x) => Math.round(x * 10) / 10;
function heuteIso(offsetTage = 0) {
  const d = new Date(Date.now() + TZ_OFFSET_H * 3600e3 - offsetTage * 86400e3);
  return d.toISOString().slice(0, 10);
}
function uhrzeit() { return new Date(Date.now() + TZ_OFFSET_H * 3600e3).toISOString().slice(11, 16); }
const deDatum = (iso) => iso.slice(8, 10) + "." + iso.slice(5, 7) + ".";
async function tagLaden(env, iso) { return (await env.DB.get("day:" + iso, "json")) || { eintraege: [] }; }
async function tagSpeichern(env, iso, t) { await env.DB.put("day:" + iso, JSON.stringify(t)); }
async function ziele(env) { return { ...ZIELE_STANDARD, ...((await env.DB.get("ziele", "json")) || {}) }; }
function summe(t) {
  const s = Object.fromEntries(FELDER.map((f) => [f, 0]));
  for (const e of t.eintraege) for (const f of FELDER) s[f] += Number(e[f]) || 0;
  for (const f of FELDER) s[f] = r1(s[f]);
  return s;
}
function isoOk(d) { return typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : heuteIso(); }

async function eintragen(env, args) {
  const iso = isoOk(args.datum);
  const t = await tagLaden(env, iso);
  const neu = [];
  for (const x of args.eintraege || []) {
    const e = { id: crypto.randomUUID().slice(0, 6), zeit: uhrzeit(), mahlzeit: x.mahlzeit || "", name: String(x.name || "?").slice(0, 80), menge: String(x.menge || "").slice(0, 40) };
    for (const f of FELDER) e[f] = r1(Number(x[f]) || 0);
    t.eintraege.push(e); neu.push(e);
  }
  const essen = neu.filter((e) => e.mahlzeit !== "Getränk");
  if (essen.length) t.zuletzt = kurzname(essen[essen.length - 1].name);
  await tagSpeichern(env, iso, t);
  return iso;
}
function kurzname(n) { return n.split(/[ ,(]/).filter(Boolean).slice(0, 2).join(" ").slice(0, 16); }

async function standText(env, iso, mitListe, host, token) {
  const t = await tagLaden(env, iso); const s = summe(t); const z = await ziele(env);
  const zeile = (f) => `${NAME[f]} ${s[f]}/${z[f]} ${EINHEIT[f]}${s[f] >= z[f] ? " ✓" : ""}`;
  let out = `${deDatum(iso)}: ` + ["protein", "kcal", "wasser_ml"].map(zeile).join(" · ") + "\n" + ["gemuese_g", "obst_g", "eisen", "kalzium", "b12", "zink"].map(zeile).join(" · ");
  const fehlt = ["eisen", "b12", "kalzium", "zink", "gemuese_g", "protein"].map((f) => [f, s[f] / z[f]]).sort((a, b) => a[1] - b[1])[0];
  out += `\nAm meisten fehlt: ${NAME[fehlt[0]]} (${Math.round(fehlt[1] * 100)} %)`;
  if (mitListe) {
    out += "\nEinträge: " + (t.eintraege.map((e) => `[${e.id}] ${e.name} ${e.menge} (${e.protein} g P, ${e.kcal} kcal)`).join("; ") || "keine");
    out += `\nTabelle/Excel: https://${host}/t/${token}`;
  }
  return out;
}

const TOOLS = [
  { name: "eintragen", description: "Trägt gegessene/getrunkene Lebensmittel ein. Werte pro Eintrag für die gegessene Menge (nicht pro 100 g) selbst schätzen. Gibt den Tagesstand zurück.",
    inputSchema: { type: "object", required: ["eintraege"], properties: {
      datum: { type: "string", description: "JJJJ-MM-TT, leer = heute" },
      eintraege: { type: "array", items: { type: "object", required: ["name", "protein", "kcal"], properties: {
        name: { type: "string" }, menge: { type: "string", description: "z. B. 150 g, 1 Tasse" }, mahlzeit: { type: "string", enum: ["Frühstück", "Mittag", "Abendessen", "Snack", "Getränk"] },
        protein: { type: "number", description: "g" }, kcal: { type: "number" }, kh: { type: "number", description: "g" }, zucker: { type: "number", description: "g" }, fett: { type: "number", description: "g" }, ballaststoffe: { type: "number", description: "g" },
        eisen: { type: "number", description: "mg" }, kalzium: { type: "number", description: "mg" }, b12: { type: "number", description: "µg" }, zink: { type: "number", description: "mg" },
        gemuese_g: { type: "number", description: "Gramm Gemüse darin" }, obst_g: { type: "number", description: "Gramm Obst darin" }, wasser_ml: { type: "number", description: "Getränkemenge ml" } } } } } } },
  { name: "trinken", description: "Trägt nur eine Trinkmenge ein (Wasser, Tee, Matcha).", inputSchema: { type: "object", required: ["ml"], properties: { ml: { type: "number" }, was: { type: "string" }, datum: { type: "string" } } } },
  { name: "tag", description: "Zeigt Stand und Einträge eines Tages (mit IDs) und den Link zur Excel-Tabelle.", inputSchema: { type: "object", properties: { datum: { type: "string", description: "JJJJ-MM-TT, leer = heute" } } } },
  { name: "loeschen", description: "Löscht einen Eintrag per ID (aus 'tag').", inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string" }, datum: { type: "string" } } } },
  { name: "ziele_setzen", description: "Ändert Tagesziele, nur wenn Leonie das ausdrücklich will.", inputSchema: { type: "object", properties: Object.fromEntries(Object.keys(ZIELE_STANDARD).map((k) => [k, { type: "number" }])) } },
];

async function toolCall(env, name, a, host, token) {
  if (name === "eintragen") { const iso = await eintragen(env, a); return "Eingetragen.\n" + (await standText(env, iso, false)); }
  if (name === "trinken") { const iso = await eintragen(env, { datum: a.datum, eintraege: [{ name: a.was || "Wasser", menge: a.ml + " ml", mahlzeit: "Getränk", wasser_ml: a.ml }] }); return "Eingetragen.\n" + (await standText(env, iso, false)); }
  if (name === "tag") return standText(env, isoOk(a.datum), true, host, token);
  if (name === "loeschen") {
    const iso = isoOk(a.datum); const t = await tagLaden(env, iso); const n = t.eintraege.length;
    t.eintraege = t.eintraege.filter((e) => e.id !== a.id); await tagSpeichern(env, iso, t);
    return (n === t.eintraege.length ? "ID nicht gefunden." : "Gelöscht.\n") + (await standText(env, iso, false));
  }
  if (name === "ziele_setzen") { const z = await ziele(env); for (const k of Object.keys(ZIELE_STANDARD)) if (typeof a[k] === "number") z[k] = a[k]; await env.DB.put("ziele", JSON.stringify(z)); return "Ziele gespeichert: " + JSON.stringify(z); }
  throw new Error("Unbekanntes Werkzeug");
}

async function mcp(req, env, host, token) {
  if (req.method !== "POST") return new Response("MCP-Endpunkt (POST)", { status: 405 });
  const msg = await req.json();
  const handle = async (m) => {
    if (m.id === undefined) return null; // Notification
    try {
      if (m.method === "initialize") return { jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion || "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "leonie-tracker", version: "1.0" }, instructions: INSTRUCTIONS } };
      if (m.method === "ping") return { jsonrpc: "2.0", id: m.id, result: {} };
      if (m.method === "tools/list") return { jsonrpc: "2.0", id: m.id, result: { tools: TOOLS } };
      if (m.method === "tools/call") { const text = await toolCall(env, m.params.name, m.params.arguments || {}, host, token); return { jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text }] } }; }
      return { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Methode unbekannt" } };
    } catch (e) { return { jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "Fehler: " + e.message }], isError: true } }; }
  };
  if (Array.isArray(msg)) { const out = (await Promise.all(msg.map(handle))).filter(Boolean); return out.length ? json(out) : new Response(null, { status: 202 }); }
  const out = await handle(msg); return out ? json(out) : new Response(null, { status: 202 });
}

async function widgetDaten(env) {
  const z = await ziele(env); const iso = heuteIso(); const t = await tagLaden(env, iso);
  const kurz = (s) => ({ p: s.protein, k: s.kcal, w: s.wasser_ml, gem: s.gemuese_g, obst: s.obst_g, fe: s.eisen, ca: s.kalzium, b12: s.b12, zn: s.zink });
  const tage = [];
  for (let i = 1; i <= 3; i++) { const d = heuteIso(i); tage.push({ datumIso: d, ...kurz(summe(await tagLaden(env, d))) }); }
  let serie = 0;
  for (let i = 1; i <= 60; i++) { const s = summe(await tagLaden(env, heuteIso(i))); if (s.protein >= z.protein) serie++; else break; }
  return { datumIso: iso, datum: deDatum(iso), zuletzt: t.zuletzt || "", heute: kurz(summe(t)), tage, serie,
    ziele: { p: z.protein, k: z.kcal, w: z.wasser_ml, gem: z.gemuese_g, obst: z.obst_g, fe: z.eisen, ca: z.kalzium, b12: z.b12, zn: z.zink } };
}

async function alleTage(env) {
  const keys = []; let cursor;
  do { const l = await env.DB.list({ prefix: "day:", cursor }); keys.push(...l.keys.map((k) => k.name.slice(4))); cursor = l.list_complete ? null : l.cursor; } while (cursor);
  return keys.sort();
}
const zahl = (x) => String(x).replace(".", ",");
async function csv(env) {
  const z = await ziele(env); const tage = await alleTage(env);
  const kopf = ["Datum", "Uhrzeit", "Mahlzeit", "Lebensmittel", "Menge", ...FELDER.map((f) => `${NAME[f]} (${EINHEIT[f]})`)];
  let rows = [kopf];
  const ueb = [["Datum", ...FELDER.map((f) => `${NAME[f]} (${EINHEIT[f]})`)], ["Ziel", ...FELDER.map((f) => ({ protein: z.protein, kcal: z.kcal, wasser_ml: z.wasser_ml, gemuese_g: z.gemuese_g, obst_g: z.obst_g, eisen: z.eisen, kalzium: z.kalzium, b12: z.b12, zink: z.zink }[f] ?? ""))]];
  for (const d of tage) {
    const t = await tagLaden(env, d);
    for (const e of t.eintraege) rows.push([deDatum(d) + d.slice(0, 4), e.zeit, e.mahlzeit, e.name, e.menge, ...FELDER.map((f) => zahl(e[f]))]);
    const s = summe(t); ueb.push([deDatum(d) + d.slice(0, 4), ...FELDER.map((f) => zahl(s[f]))]);
  }
  const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const text = [["TAGESÜBERSICHT"], ...ueb, [], ["ALLE EINTRÄGE"], ...rows].map((r) => r.map(esc).join(";")).join("\r\n");
  return new Response("﻿" + text, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="Leonie-Tracker.csv"` } });
}
const H = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
async function tabelle(env, token) {
  const z = await ziele(env); const tage = (await alleTage(env)).reverse();
  let h = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Leonies Tracker</title><style>body{font-family:system-ui;margin:16px;background:#fdf6f9;color:#2a1a2a}table{border-collapse:collapse;font-size:13px;margin-bottom:24px}td,th{border:1px solid #e8d0dc;padding:4px 6px;text-align:right}td:first-child,th:first-child,td.l{text-align:left}th{background:#f6dce8}.ok{color:#178a4a;font-weight:600}a.b{display:inline-block;background:#e0508a;color:#fff;padding:10px 16px;border-radius:10px;text-decoration:none;margin-bottom:16px}</style><h1>💕 Leonies Tracker</h1><a class=b href="/t/${token}.csv">Als Excel herunterladen</a>`;
  const show = ["protein", "kcal", "wasser_ml", "gemuese_g", "obst_g", "eisen", "kalzium", "b12", "zink"];
  const zz = { protein: z.protein, kcal: z.kcal, wasser_ml: z.wasser_ml, gemuese_g: z.gemuese_g, obst_g: z.obst_g, eisen: z.eisen, kalzium: z.kalzium, b12: z.b12, zink: z.zink };
  h += `<h2>Tage</h2><div style=overflow-x:auto><table><tr><th>Datum</th>${show.map((f) => `<th>${NAME[f]}<br><small>Ziel ${zz[f]} ${EINHEIT[f]}</small></th>`).join("")}</tr>`;
  const det = [];
  for (const d of tage) {
    const t = await tagLaden(env, d); const s = summe(t);
    h += `<tr><td>${deDatum(d)}</td>${show.map((f) => `<td class="${s[f] >= zz[f] ? "ok" : ""}">${zahl(s[f])}</td>`).join("")}</tr>`;
    det.push([d, t]);
  }
  h += `</table></div><h2>Einträge</h2><div style=overflow-x:auto><table><tr><th>Datum</th><th>Zeit</th><th>Mahlzeit</th><th>Lebensmittel</th><th>Menge</th>${FELDER.map((f) => `<th>${NAME[f]}</th>`).join("")}</tr>`;
  for (const [d, t] of det) for (const e of t.eintraege) h += `<tr><td>${deDatum(d)}</td><td>${e.zeit}</td><td class=l>${H(e.mahlzeit)}</td><td class=l>${H(e.name)}</td><td class=l>${H(e.menge)}</td>${FELDER.map((f) => `<td>${zahl(e[f])}</td>`).join("")}</tr>`;
  return new Response(h + "</table></div>", { headers: { "content-type": "text/html; charset=utf-8" } });
}

async function setup(env, host) {
  let token = await env.DB.get("token"); let neu = false;
  if (!token) { token = crypto.randomUUID().replace(/-/g, ""); await env.DB.put("token", token); neu = true; }
  if (!neu) return new Response("<meta charset=utf-8><h2>Schon eingerichtet ✓</h2><p>Die Links stehen in der Nachricht, die du beim ersten Öffnen bekommen hast.</p>", { headers: { "content-type": "text/html; charset=utf-8" } });
  const conn = `https://${host}/mcp/${token}`, data = `https://${host}/d/${token}`;
  const app = `leonietracker://setup?u=${encodeURIComponent(data)}`;
  return new Response(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><style>body{font-family:system-ui;margin:20px;background:#fdf6f9;color:#2a1a2a}code{display:block;word-break:break-all;background:#fff;border:1px solid #e8d0dc;padding:10px;border-radius:8px;margin:6px 0 14px}a.b{display:inline-block;background:#e0508a;color:#fff;padding:12px 18px;border-radius:10px;text-decoration:none}</style>
<h1>💕 Fertig eingerichtet!</h1><p><b>Mach jetzt einen Screenshot von dieser Seite</b> – sie wird nur einmal angezeigt.</p>
<p>1. Connector-Adresse für Claude:</p><code>${conn}</code>
<p>2. Handy-App verbinden (am Handy antippen, nachdem die App installiert ist):</p><p><a class=b href="${app}">Widget verbinden</a></p><p>Falls das nicht klappt, diese Adresse in der App einfügen:</p><code>${data}</code>
<p>3. Deine Tabelle: <a href="https://${host}/t/${token}">öffnen</a></p>`, { headers: { "content-type": "text/html; charset=utf-8" } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url); const host = url.host; const p = url.pathname.split("/").filter(Boolean);
    if (p[0] === "setup") return setup(env, host);
    const token = await env.DB.get("token");
    const tk = (p[1] || "").replace(/\.csv$/, "");
    if (!token || tk !== token) return new Response("💕 Leonies Tracker", { status: p.length ? 404 : 200, headers: { "content-type": "text/plain; charset=utf-8" } });
    if (p[0] === "mcp") return mcp(req, env, host, token);
    if (p[0] === "d" && p[2] === "wasser" && req.method === "POST") { await eintragen(env, { eintraege: [{ name: "Wasser", menge: "250 ml", mahlzeit: "Getränk", wasser_ml: 250 }] }); return json(await widgetDaten(env)); }
    if (p[0] === "d") return json(await widgetDaten(env));
    if (p[0] === "t" && p[1].endsWith(".csv")) return csv(env);
    if (p[0] === "t") return tabelle(env, token);
    return new Response("Nicht gefunden", { status: 404 });
  },
};
