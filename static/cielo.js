// =====================================================================
//  "Cosa vede il buiometro": il cielo sopra la centralina, con il
//  campo di vista dell'SQM e solo le stelle visibili con un dato SQM.
//
//  Usa: Astronomy (astronomy-engine) per Luna e pianeti,
//       static/stars.json e static/constellations.json (creati da
//       tools/make_sky_data.py).
// =====================================================================

const cielo = {
  stars: null,           // [[ra, dec, mag], ...]
  constellations: null,  // [{abbr, name, lines: [[ra1, dec1, ra2, dec2], ...]}, ...]
  station: null,
  sqm: 20.0,             // valore SQM usato per decidere quante stelle si vedono
  lastSqm: null,         // ultima misura della centralina (se c'e')
  zoom: false,           // false = tutto il cielo, true = solo attorno allo zenit
  hour: null,            // ora mostrata (numero, 17 = 17:00 ... 30 = 06:00 del giorno dopo)
};

// Campo di vista dell'SQM-LU: sensibilita' dimezzata a ~10 gradi dallo zenit,
// ridotta di 3 magnitudini a ~20 gradi (dati Unihedron).
const FOV_HALF = 10;
const FOV_EDGE = 20;

// Magnitudine limite a occhio nudo stimata dal valore SQM (formula approssimata).
function nelmFromSqm(sqm) {
  return 7.93 - 5 * Math.log10(Math.pow(10, 4.316 - sqm / 5) + 1);
}

// Da coordinate equatoriali (gradi) ad altezza e azimut (gradi).
// lst = tempo siderale locale in gradi.
function toAltAz(raDeg, decDeg, lst, latDeg) {
  const rad = Math.PI / 180;
  const ha = (lst - raDeg) * rad;
  const dec = decDeg * rad;
  const lat = latDeg * rad;
  const sinAlt = Math.sin(dec) * Math.sin(lat) + Math.cos(dec) * Math.cos(lat) * Math.cos(ha);
  const alt = Math.asin(sinAlt);
  const az = Math.atan2(-Math.sin(ha) * Math.cos(dec),
                        Math.sin(dec) * Math.cos(lat) - Math.cos(dec) * Math.sin(lat) * Math.cos(ha));
  return { alt: alt / rad, az: ((az / rad) + 360) % 360 };
}

// Data mostrata: stasera all'ora scelta con il cursore.
function skyDate() {
  const d = new Date();
  // se e' dopo mezzanotte ma prima dell'alba, "stasera" e' iniziata ieri
  if (d.getHours() < 12) d.setDate(d.getDate() - 1);
  d.setHours(0, 0, 0, 0);
  return new Date(d.getTime() + cielo.hour * 3600 * 1000);
}

// Ora iniziale del cursore: adesso se e' notte, altrimenti le 21.
function defaultHour() {
  const now = new Date();
  const h = now.getHours() + now.getMinutes() / 60;
  if (h >= 17) return Math.round(h * 4) / 4;
  if (h < 6) return Math.round((h + 24) * 4) / 4;
  return 21;
}

async function initSky() {
  const [s, c] = await Promise.all([
    fetch("static/stars.json").then(r => r.json()),
    fetch("static/constellations.json").then(r => r.json()),
  ]);
  cielo.stars = s;
  cielo.constellations = c;
  cielo.hour = defaultHour();

  const sqmSlider = document.getElementById("sky-sqm");
  sqmSlider.addEventListener("input", () => { cielo.sqm = Number(sqmSlider.value); drawSky(); });

  const hourSlider = document.getElementById("sky-hour");
  hourSlider.value = cielo.hour;
  hourSlider.addEventListener("input", () => { cielo.hour = Number(hourSlider.value); drawSky(); });

  document.querySelectorAll("[data-sqm]").forEach(btn => {
    btn.addEventListener("click", () => {
      const v = btn.dataset.sqm === "last" ? cielo.lastSqm : Number(btn.dataset.sqm);
      if (v == null) return;
      setSkySqm(v);
    });
  });

  document.getElementById("sky-zoom").addEventListener("click", () => {
    cielo.zoom = !cielo.zoom;
    document.getElementById("sky-zoom").textContent =
      cielo.zoom ? "Mostra tutto il cielo" : "Ingrandisci il campo del buiometro";
    drawSky();
  });

  window.addEventListener("resize", drawSky);
  if (cielo.station) drawSky();
}

function setSkySqm(v) {
  cielo.sqm = Math.round(v * 10) / 10;
  document.getElementById("sky-sqm").value = cielo.sqm;
  drawSky();
}

// Chiamata quando si seleziona una centralina sulla mappa.
async function updateSkyStation(station, sb) {
  cielo.station = station;
  document.getElementById("sky-station").textContent = station.name;

  // Ultima misura notturna delle ultime 24 ore (le misure ci sono solo di notte)
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { data } = await sb
    .from("readings")
    .select("ts, sqm")
    .eq("station_id", station.id)
    .gte("ts", since)
    .order("ts", { ascending: false })
    .limit(1);

  const lastBtn = document.getElementById("sky-last-btn");
  if (data && data.length && Number.isFinite(Number(data[0].sqm))) {
    cielo.lastSqm = Number(data[0].sqm);
    lastBtn.textContent = `Ultima misura (${cielo.lastSqm.toFixed(1)})`;
    lastBtn.disabled = false;
    setSkySqm(cielo.lastSqm);
  } else {
    cielo.lastSqm = null;
    lastBtn.textContent = "Ultima misura (nessun dato)";
    lastBtn.disabled = true;
    if (cielo.stars) drawSky();
  }
}

// Colore del fondo cielo: piu' chiaro se l'SQM e' basso (cielo inquinato).
function skyColor(sqm) {
  const t = Math.min(1, Math.max(0, (sqm - 17) / 5)); // 0 = citta', 1 = buio perfetto
  const dark = [5, 8, 20], bright = [62, 74, 104];
  const c = bright.map((b, i) => Math.round(b + (dark[i] - b) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

function drawSky() {
  if (!cielo.stars || !cielo.station) return;

  const canvas = document.getElementById("sky-canvas");
  const size = Math.min(canvas.parentElement.clientWidth, 640);
  const dpr = window.devicePixelRatio || 1;
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  canvas.style.width = size + "px";
  canvas.style.height = size + "px";
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cx = size / 2, cy = size / 2;
  const R = size / 2 - 22;                 // raggio del cerchio dell'orizzonte
  const maxZ = cielo.zoom ? 30 : 90;       // distanza dallo zenit mostrata (gradi)
  const scale = R / maxZ;
  const magScale = cielo.zoom ? 1.8 : 1;

  // Posizione sul disegno. Nord in alto, Est a SINISTRA (come guardando in su).
  function project(alt, az) {
    const r = (90 - alt) * scale;
    const a = az * Math.PI / 180;
    return { x: cx - r * Math.sin(a), y: cy - r * Math.cos(a), r };
  }

  const date = skyDate();
  const lat = cielo.station.lat, lon = cielo.station.lon;
  const lst = Astronomy.SiderealTime(date) * 15 + lon;
  const nelm = nelmFromSqm(cielo.sqm);

  // --- sfondo ---
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, 2 * Math.PI);
  ctx.fillStyle = skyColor(cielo.sqm);
  ctx.fill();
  ctx.clip();

  // cerchi di altezza (30 e 60 gradi)
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = 1;
  [30, 60].forEach(alt => {
    if (90 - alt > maxZ) return;
    ctx.beginPath();
    ctx.arc(cx, cy, (90 - alt) * scale, 0, 2 * Math.PI);
    ctx.stroke();
  });

  // --- linee delle costellazioni ---
  ctx.strokeStyle = "rgba(120,170,255,0.45)";
  ctx.lineWidth = 1;
  const labels = [];
  cielo.constellations.forEach(c => {
    let sx = 0, sy = 0, n = 0;
    c.lines.forEach(([ra1, dec1, ra2, dec2]) => {
      const p1 = toAltAz(ra1, dec1, lst, lat);
      const p2 = toAltAz(ra2, dec2, lst, lat);
      if (p1.alt < 0 || p2.alt < 0) return;
      const a = project(p1.alt, p1.az), b = project(p2.alt, p2.az);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      sx += a.x + b.x; sy += a.y + b.y; n += 2;
    });
    if (n >= 4) labels.push({ name: c.name, x: sx / n, y: sy / n });
  });

  // --- stelle (solo quelle visibili con questo SQM) ---
  let visible = 0;
  ctx.fillStyle = "#ffffff";
  cielo.stars.forEach(([ra, dec, mag]) => {
    if (mag > nelm) return;
    const p = toAltAz(ra, dec, lst, lat);
    if (p.alt <= 0) return;
    visible++;
    const q = project(p.alt, p.az);
    const rad = Math.max(0.6, (3.2 - 0.45 * mag) * magScale);
    ctx.beginPath();
    ctx.arc(q.x, q.y, rad, 0, 2 * Math.PI);
    ctx.fill();
  });

  // --- nomi delle costellazioni ---
  ctx.fillStyle = "rgba(170,200,255,0.75)";
  ctx.font = (cielo.zoom ? "13px" : "11px") + " Inter, sans-serif";
  ctx.textAlign = "center";
  labels.forEach(l => ctx.fillText(l.name, l.x, l.y));

  // --- Luna e pianeti ---
  const observer = new Astronomy.Observer(lat, lon, cielo.station.elevation_m || 0);
  const bodies = [
    ["Moon", "Luna", "#f4f1e6", 9],
    ["Venus", "Venere", "#ffe9a8", 4],
    ["Mars", "Marte", "#ff8a65", 3.5],
    ["Jupiter", "Giove", "#ffe0b2", 4],
    ["Saturn", "Saturno", "#f0e3b0", 3.5],
    ["Mercury", "Mercurio", "#d7d7d7", 3],
  ];
  ctx.font = "12px Inter, sans-serif";
  ctx.textAlign = "left";
  bodies.forEach(([body, nome, color, rad]) => {
    const eq = Astronomy.Equator(body, date, observer, true, true);
    const hor = Astronomy.Horizon(date, observer, eq.ra, eq.dec, "normal");
    if (hor.altitude <= 0) return;
    const q = project(hor.altitude, hor.azimuth);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(q.x, q.y, rad * (cielo.zoom ? 1.5 : 1), 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillText(nome, q.x + rad + 4, q.y + 4);
  });

  // --- campo di vista del buiometro ---
  ctx.strokeStyle = "#ff5a4f";
  ctx.lineWidth = 2.5;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(cx, cy, FOV_HALF * scale, 0, 2 * Math.PI);
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.arc(cx, cy, FOV_EDGE * scale, 0, 2 * Math.PI);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // bordo dell'orizzonte
  ctx.strokeStyle = "#9aa3b5";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, 2 * Math.PI);
  ctx.stroke();

  // punti cardinali (solo a cielo intero)
  if (!cielo.zoom) {
    ctx.fillStyle = "#697386";
    ctx.font = "600 13px Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("N", cx, cy - R - 11);
    ctx.fillText("S", cx, cy + R + 11);
    ctx.fillText("E", cx - R - 11, cy);
    ctx.fillText("O", cx + R + 11, cy);
    ctx.textBaseline = "alphabetic";
  }

  // --- testi sotto il disegno ---
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  document.getElementById("sky-hour-label").textContent = `${hh}:${mm}`;
  document.getElementById("sky-sqm-label").textContent = cielo.sqm.toFixed(1);
  document.getElementById("sky-summary").innerHTML =
    `Con un cielo da <strong>${cielo.sqm.toFixed(1)} mag/arcsec²</strong> ` +
    `si vedono a occhio nudo le stelle fino alla magnitudine <strong>${nelm.toFixed(1)}</strong>: ` +
    `circa <strong>${visible.toLocaleString("it-IT")} stelle</strong> sopra l'orizzonte.`;
}

initSky();
