// ==================================================================
//  Codice comune a tutte le pagine: collegamento a Supabase,
//  testata con menu e social, scelta della centralina, funzioni utili.
// ==================================================================

// --- CONFIGURAZIONE ---
// Sul sito pubblicato i dati passano da astrobricchi.it/dati (vedi vercel.json),
// così le reti che bloccano supabase.co funzionano lo stesso. In prova sul Mac si va diretti.
const IN_PROVA = ["localhost", "127.0.0.1"].includes(location.hostname);
const SUPABASE_URL = IN_PROVA ? "https://vwqrpwijdxynbdnpgonh.supabase.co" : location.origin + "/dati";
const METEO_URL = IN_PROVA ? "https://api.open-meteo.com" : location.origin + "/meteo";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZ3cXJwd2lqZHh5bmJkbnBnb25oIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODc3MzM3ODEsImV4cCI6MjEwMzMwOTc4MX0.ITL7a8eud3EWwwHPjTr7JmosFjLJMGYrFRjRiL-Mi7E";

const SOCIAL = [
  ["Astrobricchi", "https://www.instagram.com/astrobricchi/"],
  ["Media Montagna", "https://www.instagram.com/mediamontagna/"],
];

const PAGINE = [
  ["index.html", "Stanotte"],
  ["cielo.html", "Cosa vede il buiometro"],
  ["storico.html", "Storico"],
  ["satellite.html", "Dal satellite"],
  ["ospita.html", "Ospita un buiometro"],
  // ["mappa-inquinamento.html", "Mappa dell'inquinamento luminoso"],  // tolta dal menu per ora
];
// Avvisi per le centraline (per toglierne uno basta cancellare la riga)
const AVVISI = {
  crocefieschi: "Centralina in prova: per ora è montata sotto un lampione, quindi misura un cielo più chiaro di quello vero di Crocefieschi.",
};
// -----------------------

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
let stazioni = [];
let stazione = null;
let quandoCambia = null;  // funzione della pagina da richiamare quando cambia centralina o tema

const ICONA_INSTAGRAM =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
  '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/>' +
  '<circle cx="17.5" cy="6.5" r="1" fill="currentColor"/></svg>';

// Testata (nome, social, menu) e piede, uguali su tutte le pagine.
function disegnaTestata() {
  const pagina = location.pathname.split("/").pop() || "index.html";
  const social = SOCIAL.map(([nome, url]) =>
    `<a href="${url}" target="_blank" rel="noopener">${ICONA_INSTAGRAM}${nome}</a>`).join("");
  const menu = PAGINE.map(([file, nome]) =>
    `<a href="${file}"${file === pagina ? ' aria-current="page"' : ""}>${nome}</a>`).join("");

  document.getElementById("testata").innerHTML = `
    <div class="testata">
      <a class="marchio" href="index.html"><img src="static/logo-simbolo.svg" alt="" width="72" height="72">Buiometri Astrobricchi</a>
      <div class="social">${social}<button class="tema" id="tema"></button></div>
    </div>
    <nav class="menu">${menu}</nav>`;

  document.getElementById("piede").innerHTML = `
    <p>Una rete di buiometri in Liguria, curata da Chiara Righi e Federico Ciprietti di Media Montagna.
       Ogni centralina usa un Sky Quality Meter Unihedron SQM-LU.</p>
    <div class="social">${social}<a href="privacy.html">Privacy</a></div>`;

  aggiornaPulsanteTema();
  document.getElementById("tema").addEventListener("click", () => {
    const nuovo = document.documentElement.dataset.tema === "giorno" ? "notte" : "giorno";
    document.documentElement.dataset.tema = nuovo;
    try { localStorage.setItem("tema", nuovo); } catch (e) { /* niente */ }
    aggiornaPulsanteTema();
    if (quandoCambia && stazione) quandoCambia(stazione);  // ridisegna i grafici con i nuovi colori
  });
}

function aggiornaPulsanteTema() {
  const giorno = document.documentElement.dataset.tema === "giorno";
  const b = document.getElementById("tema");
  b.textContent = giorno ? "☾" : "☀";
  b.title = giorno ? "Passa alla versione notte" : "Passa alla versione giorno";
  b.setAttribute("aria-label", b.title);
}

// Legge un colore dalle variabili di stile.css (cambia tra giorno e notte)
function colore(nome) {
  return getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
}

// Carica le centraline attive e disegna i pulsanti per sceglierle.
// onCambio(stazione) viene chiamata ogni volta che si sceglie una centralina.
async function avviaPagina(onCambio) {
  quandoCambia = onCambio;
  disegnaTestata();

  const { data, error } = await sb
    .from("stations")
    .select("id, name, lat, lon, elevation_m, active")
    .eq("active", true)
    .order("name");

  const box = document.getElementById("stazioni");
  if (error || !data || !data.length) {
    console.error(error);
    box.textContent = "Non riesco a caricare le centraline. Riprova tra qualche minuto.";
    return;
  }
  stazioni = data;

  // Centralina iniziale: quella nell'indirizzo (?stazione=oag), poi l'ultima scelta, poi la prima
  const richiesta = new URLSearchParams(location.search).get("stazione") || leggiMemoria();
  stazione = stazioni.find(s => s.id === richiesta) || stazioni[0];

  stazioni.forEach(s => {
    const b = document.createElement("button");
    b.textContent = s.name;
    b.dataset.id = s.id;
    b.addEventListener("click", () => {
      stazione = s;
      scriviMemoria(s.id);
      aggiornaPulsanti();
      onCambio(s);
    });
    box.appendChild(b);
  });

  aggiornaPulsanti();
  onCambio(stazione);
}

function aggiornaPulsanti() {
  document.querySelectorAll("#stazioni button").forEach(b =>
    b.setAttribute("aria-pressed", b.dataset.id === stazione.id ? "true" : "false"));
  const dove = document.getElementById("dove");
  if (dove) {
    dove.textContent =
      (stazione.elevation_m ? `${stazione.elevation_m} m di quota, ` : "") +
      `${stazione.lat.toFixed(3)}° N, ${stazione.lon.toFixed(3)}° E`;
    // avviso sotto la posizione, se la centralina ne ha uno
    let avviso = document.getElementById("avviso");
    if (!avviso) {
      avviso = document.createElement("p");
      avviso.id = "avviso";
      avviso.className = "avviso";
      dove.after(avviso);
    }
    avviso.textContent = AVVISI[stazione.id] || "";
    avviso.hidden = !AVVISI[stazione.id];
  }
  // tiene la centralina scelta anche nei link del menu
  document.querySelectorAll(".menu a").forEach(a => {
    const file = a.getAttribute("href").split("?")[0];
    if (file !== "mappa-inquinamento.html") a.href = `${file}?stazione=${stazione.id}`;
  });
}

function leggiMemoria() {
  try { return localStorage.getItem("stazione"); } catch (e) { return null; }
}
function scriviMemoria(id) {
  try { localStorage.setItem("stazione", id); } catch (e) { /* niente */ }
}

// ------------------------------------------------------------------
//  Funzioni utili
// ------------------------------------------------------------------

function formatTime(date) {
  return date.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
}

function moonPhaseName(phase) {
  if (phase < 0.03 || phase >= 0.97) return "Luna nuova";
  if (phase < 0.22) return "Luna crescente";
  if (phase < 0.28) return "Primo quarto";
  if (phase < 0.47) return "Gibbosa crescente";
  if (phase < 0.53) return "Luna piena";
  if (phase < 0.72) return "Gibbosa calante";
  if (phase < 0.78) return "Ultimo quarto";
  return "Luna calante";
}

// Fasce Bortle in base al valore SQM
const bortleZones = [
  [21.75, 23.00, "Classe 1", "cielo eccellente"],
  [21.60, 21.75, "Classe 2", "cielo buio"],
  [21.30, 21.60, "Classe 3", "cielo rurale"],
  [20.30, 21.30, "Classe 4", "tra campagna e periferia"],
  [19.25, 20.30, "Classe 5", "periferia"],
  [18.50, 19.25, "Classe 6", "periferia illuminata"],
  [18.00, 18.50, "Classe 7", "periferia di città"],
  [10.00, 18.00, "Classe 8–9", "città"],
];

function bortle(sqm) {
  return bortleZones.find(([y0, y1]) => sqm >= y0 && sqm < y1) || bortleZones[bortleZones.length - 1];
}

// La notte "di riferimento": quella in corso se è buio,
// altrimenti la notte scorsa (dal tramonto all'alba).
function finestraNotte(st) {
  const ora = new Date();
  const oggi = SunCalc.getTimes(ora, st.lat, st.lon);
  const ieri = SunCalc.getTimes(new Date(ora.getTime() - 86400000), st.lat, st.lon);
  if (ora >= oggi.sunset) return { inizio: oggi.sunset, fine: ora, inCorso: true };
  if (ora < oggi.sunrise) return { inizio: ieri.sunset, fine: ora, inCorso: true };
  return { inizio: ieri.sunset, fine: oggi.sunrise, inCorso: false };
}

// Il valore più buio (SQM più alto) della notte di riferimento
async function miglioreMisura(st) {
  const f = finestraNotte(st);
  const { data, error } = await sb
    .from("readings")
    .select("ts, sqm")
    .eq("station_id", st.id)
    .gte("ts", f.inizio.toISOString())
    .lte("ts", f.fine.toISOString())
    .not("sqm", "is", null)
    .order("sqm", { ascending: false })
    .limit(1);
  if (error || !data || !data.length || !Number.isFinite(Number(data[0].sqm))) return null;
  return { sqm: Number(data[0].sqm), ts: new Date(data[0].ts), inCorso: f.inCorso };
}

// ------------------------------------------------------------------
//  Grafici SQM (stile scuro, con fasce Bortle e altezza della Luna)
// ------------------------------------------------------------------

function layoutSQM() {
  const shapes = bortleZones.map(([y0, y1], i) => ({
    type: "rect", xref: "paper", x0: 0, x1: 1, yref: "y", y0, y1: Math.min(y1, 22),
    fillcolor: `rgba(169,192,138,${0.02 + i * 0.012})`, line: { width: 0 }, layer: "below",
  }));
  // etichette solo per le fasce abbastanza larghe da leggersi (le classi 1 e 2 sono sottilissime)
  const annotations = bortleZones.filter(([y0, y1]) => y1 - y0 >= 0.3).map(([y0, y1, classe]) => ({
    xref: "paper", x: 0.005, yref: "y", y: (Math.max(y0, 14) + Math.min(y1, 22)) / 2,
    text: classe, showarrow: false, xanchor: "left",
    font: { family: "Nunito, sans-serif", size: 11, color: colore("--nebbia") },
  }));
  return {
    paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
    font: { color: colore("--luna"), family: "Nunito, sans-serif", size: 13 },
    margin: { t: 10, r: 55, b: 40, l: 55 },
    shapes, annotations,
    xaxis: { gridcolor: colore("--linea"), tickfont: { color: colore("--nebbia") } },
    yaxis: { title: { text: "mag/arcsec²", font: { color: colore("--nebbia") } }, tickfont: { color: colore("--nebbia") },
             gridcolor: colore("--linea"), range: [14, 22] },
    yaxis2: { title: { text: "Altezza della Luna (°)", font: { color: colore("--nebbia") } },
              tickfont: { color: colore("--nebbia") }, overlaying: "y", side: "right", range: [0, 90], showgrid: false },
    legend: { orientation: "h", x: 0, y: 1.12 },
  };
}

const plotConfig = { displayModeBar: false, responsive: true };

function tracceSQM(rows, st) {
  const luna = rows.map(r =>
    SunCalc.getMoonPosition(new Date(r.ts), st.lat, st.lon).altitude * 180 / Math.PI);

  // Di giorno non ci sono misure: inseriamo un "buco" così la linea non unisce due notti
  const xs = [], ys = [];
  rows.forEach((r, i) => {
    if (i > 0 && new Date(r.ts) - new Date(rows[i - 1].ts) > 30 * 60 * 1000) {
      xs.push(rows[i - 1].ts); ys.push(null);
    }
    xs.push(r.ts); ys.push(r.sqm);
  });

  return [
    { x: xs, y: ys, type: "scatter", mode: "lines",
      name: "Buio del cielo (SQM)", line: { color: colore("--stella"), width: 2 } },
    { x: rows.map(r => r.ts), y: luna, type: "scatter", mode: "lines", name: "Luna", yaxis: "y2",
      line: { color: colore("--nebbia"), width: 1, dash: "dot" } },
  ];
}

async function graficoSQM(divId, st, inizioISO, fineISO) {
  // Supabase restituisce al massimo 1000 righe per volta: le chiediamo a pezzi.
  const righe = [];
  for (let da = 0; ; da += 1000) {
    let q = sb.from("readings").select("ts, sqm").eq("station_id", st.id).gte("ts", inizioISO);
    if (fineISO) q = q.lte("ts", fineISO);
    const { data, error } = await q.order("ts", { ascending: true }).range(da, da + 999);
    if (error) { console.error(error); break; }
    righe.push(...data);
    if (data.length < 1000) break;
  }
  Plotly.newPlot(divId, tracceSQM(righe, st), layoutSQM(), plotConfig);
  return righe;
}
