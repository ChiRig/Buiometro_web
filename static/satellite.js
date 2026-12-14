// ==================================================================
//  Pagina "Dal satellite": mappa della luce vista da VIIRS e del buio
//  del cielo stimato, con la taratura sulle misure SQM.
//  I dati vengono da static/satellite.json (fatto da tools/make_satellite.py).
// ==================================================================

// Colori della mappa del buio stimato, uguali a quelli di make_satellite.py
// (da 17 = citta' a 21.9 = cielo naturale)
const COLORI_STIMA = ["#ffffff", "#ffd2a0", "#e8503a", "#d8b02c", "#4fa84a", "#2f6db5", "#16224f", "#05070f"];
const SQM_MIN = 17.0;

let mappa = null;
let dati = null;
let livelli = {};
const segnaposti = {};

function magLimite(sqm) {
  return 7.93 - 5 * Math.log10(Math.pow(10, 4.316 - sqm / 5) + 1);
}

// Buio stimato in un punto, letto dalla griglia di satellite.json
function stimaIn(lat, lon) {
  const g = dati.griglia;
  const i = Math.round((lat - g.nord) / g.passo_lat);
  const j = Math.round((lon - g.ovest) / g.passo_lon);
  if (i < 0 || j < 0 || i >= g.valori.length || j >= g.valori[0].length) return null;
  return g.valori[i][j];
}

function scriviLettura(lat, lon) {
  const box = document.getElementById("lettura");
  const v = stimaIn(lat, lon);
  if (v === null) {
    box.textContent = "Questo punto è fuori dalla zona della mappa.";
    return;
  }
  const [, , classe, descr] = bortle(v);
  box.innerHTML = `Qui il buio stimato è <strong>${v.toFixed(2)}</strong> mag/arcsec²: ` +
    `${classe.toLowerCase()}, ${descr}. Stelle visibili a occhio nudo fino alla magnitudine ${magLimite(v).toFixed(1)}.`;
}

function scegliLivello(nome) {
  Object.entries(livelli).forEach(([n, l]) => {
    if (n === nome) l.addTo(mappa); else mappa.removeLayer(l);
  });
  document.querySelectorAll(".livelli button").forEach(b =>
    b.setAttribute("aria-pressed", b.dataset.livello === nome ? "true" : "false"));
  document.getElementById("scala-stima").hidden = nome !== "stima";
  document.getElementById("scala-viirs").hidden = nome !== "viirs";
}

function disegnaScala() {
  document.getElementById("barra-stima").style.background =
    `linear-gradient(90deg, ${COLORI_STIMA.join(", ")})`;
  document.getElementById("barra-viirs").style.background =
    "linear-gradient(90deg, #1d2a5c, #6b3fa0, #e0823d, #ffe9a8, #ffffff)";
}

function preparaMappa() {
  mappa = L.map("mappa-satellite", { scrollWheelZoom: false, zoomSnap: 0.25 });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 13,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, ' +
      'VIIRS: <a href="https://eogdata.mines.edu/products/vnl/">Earth Observation Group</a>',
  }).addTo(mappa);

  livelli = {
    stima: L.imageOverlay("static/stima_liguria.png", dati.limiti, { opacity: 0.8 }),
    viirs: L.imageOverlay("static/viirs_liguria.png", dati.limiti, { opacity: 0.95 }),
  };
  mappa.fitBounds(dati.limiti, { padding: [4, 4] });

  // misure con l'SQM portatile
  dati.misure.filter(m => m.lat && m.tipo === "portatile").forEach(m => {
    L.circleMarker([m.lat, m.lon], {
      radius: 5, weight: 1.5, color: "#141d38", fillColor: "#efe7d2", fillOpacity: 0.95,
    }).addTo(mappa).bindTooltip(
      `${m.nome}<br>misurato ${m.sqm.toFixed(2)}, stimato ${m.stima.toFixed(2)}`);
  });

  // centraline
  stazioni.forEach(s => {
    const m = L.circleMarker([s.lat, s.lon], { radius: 9, weight: 3 }).addTo(mappa);
    m.bindTooltip(`Buiometro ${s.name}`);
    m.on("click", e => {
      L.DomEvent.stopPropagation(e);
      document.querySelector(`#stazioni button[data-id="${s.id}"]`).click();
    });
    segnaposti[s.id] = m;
  });

  mappa.on("click", e => scriviLettura(e.latlng.lat, e.latlng.lng));

  document.querySelectorAll(".livelli button").forEach(b =>
    b.addEventListener("click", () => scegliLivello(b.dataset.livello)));
  scegliLivello("stima");
}

function graficoTaratura() {
  const portatili = dati.misure.filter(m => m.tipo === "portatile");
  const centraline = dati.misure.filter(m => m.tipo === "centralina");
  const tracce = [
    { x: [17.5, 22], y: [17.5, 22], type: "scatter", mode: "lines", hoverinfo: "skip",
      line: { color: colore("--nebbia"), width: 1, dash: "dot" }, name: "stima perfetta" },
    { x: portatili.map(m => m.sqm), y: portatili.map(m => m.stima), text: portatili.map(m => m.nome),
      type: "scatter", mode: "markers", name: "SQM portatile",
      marker: { color: colore("--luna"), size: 8, line: { color: colore("--notte"), width: 1 } },
      hovertemplate: "%{text}<br>misurato %{x:.2f}, stimato %{y:.2f}<extra></extra>" },
  ];
  if (centraline.length) {
    tracce.push({ x: centraline.map(m => m.sqm), y: centraline.map(m => m.stima), text: centraline.map(m => m.nome),
      type: "scatter", mode: "markers", name: "buiometri",
      marker: { color: colore("--stella"), size: 12, symbol: "diamond" },
      hovertemplate: "Buiometro %{text}<br>misurato %{x:.2f}, stimato %{y:.2f}<extra></extra>" });
  }
  const asse = t => ({ title: { text: t, font: { color: colore("--nebbia") } }, range: [17.5, 22],
    tickfont: { color: colore("--nebbia") }, gridcolor: colore("--linea"), zeroline: false, fixedrange: true });
  Plotly.newPlot("grafico-taratura", tracce, {
    paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
    font: { color: colore("--luna"), family: "Nunito, sans-serif", size: 13 },
    margin: { t: 10, r: 20, b: 48, l: 60 },
    xaxis: asse("misurato (mag/arcsec²)"), yaxis: asse("stimato dal satellite (mag/arcsec²)"),
    legend: { orientation: "h", x: 0, y: 1.1 },
  }, plotConfig);
}

function scriviNumeri() {
  const n = dati.misure.length;
  document.getElementById("numeri-taratura").textContent =
    `Con ${n} misure la stima sbaglia in media di ${dati.scarto.toFixed(2)} magnitudini. ` +
    `Dati VIIRS del ${dati.anno}.`;
  document.querySelectorAll(".anno-viirs").forEach(e => { e.textContent = dati.anno; });
  // quanto conta di piu' una citta' a 10 km rispetto a 100 km, con l'esponente scelto dalla taratura
  document.querySelectorAll(".volte").forEach(e => { e.textContent = Math.round(Math.pow(10, dati.esponente)); });
}

async function aggiorna(st) {
  if (!dati) {
    const r = await fetch("static/satellite.json", { cache: "no-cache" });
    dati = await r.json();
    disegnaScala();
    preparaMappa();
    scriviNumeri();
  }
  graficoTaratura();   // anche al cambio di tema, per i colori
  Object.entries(segnaposti).forEach(([id, m]) => {
    const scelta = id === st.id;
    m.setStyle({ color: scelta ? "#d9a514" : "#557335",
                 fillColor: scelta ? "#f3cf6a" : "#a9c08a", fillOpacity: scelta ? 0.95 : 0.7 });
  });
  scriviLettura(st.lat, st.lon);
}

avviaPagina(aggiorna);
