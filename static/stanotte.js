// ==================================================================
//  Pagina "Stanotte": il buio della notte scorsa, la scala del buio,
//  tramonto, Luna, ultima misura, meteo, grafico e mappa.
// ==================================================================

// La scala va da 16 (città) a 22 (cielo perfetto) mag/arcsec²
const SCALA_MIN = 16, SCALA_MAX = 22;

function quandoStazioneCambia(st) {
  document.getElementById("titolo").textContent = `Il cielo sopra ${st.name}`;
  mediaNotteScorsa(st);
  tramontoELuna(st);
  ultimaMisura(st);
  caricaMeteo(st);
  graficoSQM("grafico-notti", st, new Date(Date.now() - 48 * 3600 * 1000).toISOString());
  aggiornaMappa(st);
}

// --- Mappa delle centraline (OpenStreetMap; di notte la scuriamo con lo stile) ---
let mappa = null;
const segnaposti = {};

function aggiornaMappa(st) {
  if (!mappa) {
    mappa = L.map("mappa", { scrollWheelZoom: false });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(mappa);
    const confini = [];
    stazioni.forEach(s => {
      const m = L.circleMarker([s.lat, s.lon], { radius: 10, weight: 3 }).addTo(mappa);
      m.bindTooltip(s.name);
      // clic sul punto = come premere il pulsante della centralina
      m.on("click", () => document.querySelector(`#stazioni button[data-id="${s.id}"]`).click());
      segnaposti[s.id] = m;
      confini.push([s.lat, s.lon]);
    });
    mappa.fitBounds(confini, { padding: [50, 50], maxZoom: 11 });
  }
  Object.entries(segnaposti).forEach(([id, m]) => {
    const scelta = id === st.id;
    m.setStyle({ color: scelta ? "#d9a514" : "#557335",
                 fillColor: scelta ? "#f3cf6a" : "#a9c08a", fillOpacity: scelta ? 0.95 : 0.7 });
  });
}

// --- Media delle 3 ore più buie dell'ultima notte completa ---
async function mediaNotteScorsa(st) {
  const ora = new Date();
  let fineGiorno = new Date(ora);
  let tempi = SunCalc.getTimes(fineGiorno, st.lat, st.lon);
  if (ora < tempi.sunrise) {
    fineGiorno.setDate(fineGiorno.getDate() - 1);
    tempi = SunCalc.getTimes(fineGiorno, st.lat, st.lon);
  }
  const alba = tempi.sunrise;
  const ieri = new Date(fineGiorno); ieri.setDate(ieri.getDate() - 1);
  const tramonto = SunCalc.getTimes(ieri, st.lat, st.lon).sunset;

  const { data, error } = await sb.from("readings").select("ts, sqm")
    .eq("station_id", st.id)
    .gte("ts", tramonto.toISOString()).lte("ts", alba.toISOString())
    .order("ts", { ascending: true });

  const righe = (data || []).map(r => ({ ts: new Date(r.ts), sqm: Number(r.sqm) }))
                            .filter(r => Number.isFinite(r.sqm));
  if (error || !righe.length) {
    document.getElementById("valore").textContent = "–";
    document.getElementById("valore-classe").textContent = "Nessuna misura per la notte scorsa";
    document.getElementById("valore-nota").textContent = "";
    document.getElementById("scala-segno").hidden = true;
    return;
  }

  // finestra mobile di 3 ore con la media SQM più alta (= cielo più buio)
  const FINESTRA = 3 * 3600 * 1000, MINIMO = 2 * 3600 * 1000;
  let meglio = null;
  for (let i = 0; i < righe.length; i++) {
    const fine = righe[i].ts.getTime() + FINESTRA;
    const dentro = righe.filter(r => r.ts >= righe[i].ts && r.ts <= fine);
    if (dentro.length < 2) continue;
    if (dentro[dentro.length - 1].ts - dentro[0].ts < MINIMO) continue;
    const media = dentro.reduce((s, r) => s + r.sqm, 0) / dentro.length;
    if (!meglio || media > meglio.media) {
      meglio = { media, da: dentro[0].ts, a: dentro[dentro.length - 1].ts };
    }
  }
  if (!meglio) {  // pochi dati: media di tutto quello che c'è
    meglio = { media: righe.reduce((s, r) => s + r.sqm, 0) / righe.length,
               da: righe[0].ts, a: righe[righe.length - 1].ts };
  }

  const [, , classe, descr] = bortle(meglio.media);
  document.getElementById("valore").textContent = meglio.media.toFixed(2);
  document.getElementById("valore-classe").textContent = `${classe}: ${descr}`;
  document.getElementById("valore-nota").textContent =
    `mag/arcsec², media delle tre ore più buie della notte scorsa, ` +
    `dalle ${formatTime(meglio.da)} alle ${formatTime(meglio.a)}.`;

  const pos = (meglio.media - SCALA_MIN) / (SCALA_MAX - SCALA_MIN);
  const segno = document.getElementById("scala-segno");
  segno.style.left = `${Math.min(100, Math.max(0, pos * 100))}%`;
  segno.hidden = false;
}

// Stelline sulla scala: sempre più numerose verso il cielo perfetto
function disegnaStelleScala() {
  const c = document.getElementById("scala-stelle");
  const w = c.clientWidth, h = c.clientHeight, dpr = window.devicePixelRatio || 1;
  c.width = w * dpr; c.height = h * dpr;
  const ctx = c.getContext("2d");
  ctx.scale(dpr, dpr);
  let seme = 7;
  const caso = () => (seme = (seme * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 260; i++) {
    const x = caso() * w;
    const quota = x / w;                       // 0 = città, 1 = cielo perfetto
    if (caso() > quota * quota) continue;      // a sinistra poche stelle
    ctx.globalAlpha = 0.35 + 0.65 * quota * caso();
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(x, caso() * h, 0.5 + caso() * 1.2 * quota, 0, 2 * Math.PI);
    ctx.fill();
  }
}

function tramontoELuna(st) {
  const ora = new Date();
  let tramonto = SunCalc.getTimes(ora, st.lat, st.lon).sunset;
  let quando = "oggi";
  if (tramonto <= ora) {
    tramonto = SunCalc.getTimes(new Date(ora.getTime() + 86400000), st.lat, st.lon).sunset;
    quando = "domani";
  }
  document.getElementById("tramonto").textContent = `${quando} alle ${formatTime(tramonto)}`;

  const luna = SunCalc.getMoonIllumination(ora);
  document.getElementById("luna").textContent =
    `${moonPhaseName(luna.phase)}, ${Math.round(luna.fraction * 100)}%`;
}

async function ultimaMisura(st) {
  const { data } = await sb.from("readings").select("ts, sqm")
    .eq("station_id", st.id).order("ts", { ascending: false }).limit(1);
  const el = document.getElementById("ultima");
  if (!data || !data.length) { el.textContent = "nessuna"; return; }
  const t = new Date(data[0].ts);
  const giorno = t.toDateString() === new Date().toDateString() ? "oggi"
    : t.toLocaleDateString("it-IT", { day: "numeric", month: "long" });
  el.textContent = `${Number(data[0].sqm).toFixed(2)}, ${giorno} alle ${formatTime(t)}`;
}

disegnaStelleScala();
window.addEventListener("resize", disegnaStelleScala);
avviaPagina(quandoStazioneCambia);
