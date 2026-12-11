// ==================================================================
//  Pagina Storico: grafico delle misure, statistiche della centralina
//  (da static/statistiche_<id>.json, fatto da tools/make_statistiche.py)
//  e dati del satellite (da static/viirs_<id>.json, fatto da tools/make_satellite.py).
// ==================================================================

const MESI = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];

// Legge un file JSON del sito; se non c'e' restituisce null
async function caricaJSON(url) {
  try {
    const r = await fetch(url, { cache: "no-cache" });
    return r.ok ? await r.json() : null;
  } catch (e) {
    return null;
  }
}

// Magnitudine limite a occhio nudo (stelle piu' deboli visibili) dal valore SQM
function magLimite(sqm) {
  return 7.93 - 5 * Math.log10(Math.pow(10, 4.316 - sqm / 5) + 1);
}

function dataBella(iso) {
  return new Date(iso + "T12:00:00").toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" });
}

function dato(etichetta, valore, sotto) {
  return `<div class="dato"><span>${etichetta}</span><b>${valore}</b>${sotto ? `<small>${sotto}</small>` : ""}</div>`;
}

function layoutPiccolo(titoloY) {
  return {
    paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
    font: { color: colore("--luna"), family: "Nunito, sans-serif", size: 13 },
    margin: { t: 10, r: 20, b: 36, l: 55 },
    xaxis: { gridcolor: colore("--linea"), tickfont: { color: colore("--nebbia") }, fixedrange: true },
    yaxis: { title: { text: titoloY, font: { color: colore("--nebbia") } }, tickfont: { color: colore("--nebbia") },
             gridcolor: colore("--linea"), fixedrange: true, rangemode: "tozero" },
    showlegend: false,
  };
}

// --- grafico delle misure ------------------------------------------------
const oggi = new Date();
const settimanaFa = new Date(Date.now() - 7 * 86400000);
document.getElementById("a").value = oggi.toISOString().slice(0, 10);
document.getElementById("da").value = settimanaFa.toISOString().slice(0, 10);

async function mostraStorico() {
  const da = document.getElementById("da").value;
  const a = document.getElementById("a").value;
  if (!da || !a || !stazione) return;
  const righe = await graficoSQM("grafico-storico", stazione, da, a + "T23:59:59");
  document.getElementById("conteggio").textContent = righe.length + " misure";
}

// --- il cielo in numeri ----------------------------------------------------
async function mostraNumeri(st) {
  const s = await caricaJSON(`static/statistiche_${st.id}.json`);
  document.getElementById("titolo-numeri").textContent = `Il cielo di ${st.name} in numeri`;
  const nota = document.getElementById("nota-numeri");
  const box = document.getElementById("dati-numeri");
  const clima = document.getElementById("riquadro-serene");

  if (!s) {
    nota.textContent = "Stiamo ancora raccogliendo i dati per le statistiche di questa centralina.";
    box.innerHTML = "";
    clima.hidden = true;
    return;
  }

  nota.textContent = "Contiamo solo le notti buone: buio completo, Luna sotto l'orizzonte e cielo sereno. " +
    `Misure dal ${dataBella(s.dal)} al ${dataBella(s.al)}.`;

  let html = "";
  if (s.tipico) {
    const [, , classe, descr] = bortle(s.tipico);
    html += dato("Valore tipico", `${s.tipico.toFixed(2)} mag/arcsec²`, `${classe}, ${descr}`);
    html += dato("Stelle a occhio nudo", `fino a mag ${magLimite(s.tipico).toFixed(1)}`, "le più deboli visibili");
    html += dato("Notte migliore", `${s.migliore.sqm.toFixed(2)}`, dataBella(s.migliore.notte));
  }
  html += dato("Notti buone", `${s.notti_buone} su ${s.notti_misurate}`, "notti con misure");
  box.innerHTML = html;

  if (s.clima) {
    clima.hidden = false;
    document.getElementById("testo-serene").textContent =
      `In media ${s.clima.per_anno} notti serene all'anno. Mese per mese, dal ${s.clima.anni.replace("-", " al ")}:`;
    Plotly.newPlot("grafico-serene", [{
      x: MESI, y: s.clima.per_mese, type: "bar",
      marker: { color: colore("--ulivo") },
      hovertemplate: "%{x}: %{y} notti serene<extra></extra>",
    }], layoutPiccolo("notti serene"), plotConfig);
  } else {
    clima.hidden = true;
  }
}

// --- dal satellite -----------------------------------------------------------
async function mostraSatellite(st) {
  const v = await caricaJSON(`static/viirs_${st.id}.json`);
  const s = await caricaJSON(`static/statistiche_${st.id}.json`);
  const nota = document.getElementById("nota-satellite");
  const box = document.getElementById("dati-satellite");
  if (!v) {
    nota.textContent = "I dati del satellite per questa centralina non ci sono ancora.";
    box.innerHTML = "";
    document.getElementById("riquadro-viirs").hidden = true;
    return;
  }
  document.getElementById("riquadro-viirs").hidden = false;

  const serie = v.serie;
  const primo = serie[0], ultimo = serie[serie.length - 1];
  const cambio = (ultimo.entro5km / primo.entro5km - 1) * 100;

  nota.textContent = "Ogni anno il satellite VIIRS misura la luce che dalle città sale verso il cielo. " +
    "Qui sotto quella dei dintorni della centralina, entro 5 km, e il buio del cielo che ne stimiamo.";

  box.innerHTML =
    dato(`Luce dei dintorni nel ${ultimo.anno}`, `${ultimo.entro5km.toFixed(1)} nW/cm²·sr`, "media entro 5 km") +
    dato(`Dal ${primo.anno} al ${ultimo.anno}`, `${cambio >= 0 ? "+" : "−"}${Math.abs(cambio).toFixed(0)}%`,
         cambio >= 0 ? "più luce" : "meno luce") +
    dato("Buio stimato dal satellite", `${ultimo.stima.toFixed(2)} mag/arcsec²`,
         s && s.tipico ? `misurato dal buiometro: ${s.tipico.toFixed(2)}` : "con il modello tarato sulle misure");

  Plotly.newPlot("grafico-viirs", [{
    x: serie.map(r => r.anno), y: serie.map(r => r.entro5km), type: "scatter", mode: "lines+markers",
    line: { color: colore("--stella"), width: 2 }, marker: { size: 6 },
    hovertemplate: "%{x}: %{y:.1f} nW/cm²·sr<extra></extra>",
  }], layoutPiccolo("nW/cm²·sr"), plotConfig);
}

function aggiornaTutto(st) {
  mostraStorico();
  mostraNumeri(st);
  mostraSatellite(st);
}

document.getElementById("mostra").addEventListener("click", mostraStorico);
avviaPagina(aggiornaTutto);
