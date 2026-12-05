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
  bestSqm: null,         // miglior misura (cielo piu' buio) della notte
  zoom: false,           // false = tutto il cielo, true = solo attorno allo zenit
  hour: null,            // ora mostrata (numero, 17 = 17:00 ... 30 = 06:00 del giorno dopo)
  orizzonte: null,       // profilo delle montagne: {passo, altezze} (da tools/make_orizzonte.py)
  cupole: null,          // cupole di luce delle citta': {passo, cupole} (da tools/make_cupole.py)
  sfondo: null,          // disegno del fondo cielo gia' calcolato (si rifa' solo se cambia qualcosa)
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
      const v = btn.dataset.sqm === "best" ? cielo.bestSqm : Number(btn.dataset.sqm);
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

// Chiamata quando si sceglie una centralina.
async function updateSkyStation(station) {
  cielo.station = station;

  // Profilo delle montagne, se e' stato calcolato per questa centralina
  cielo.orizzonte = null;
  try {
    const r = await fetch(`static/orizzonte_${station.id}.json`);
    if (r.ok) cielo.orizzonte = await r.json();
  } catch (e) { /* nessun profilo: il cielo arriva fino all'orizzonte */ }

  // Cupole di luce delle citta', calcolate dai dati VIIRS
  cielo.cupole = null;
  try {
    const r = await fetch(`static/cupole_${station.id}.json`);
    if (r.ok) cielo.cupole = await r.json();
  } catch (e) { /* nessuna cupola: cielo uguale in tutte le direzioni */ }
  document.getElementById("sky-station").textContent = station.name;

  // Miglior misura (SQM piu' alto) della notte in corso o della notte scorsa
  const best = await miglioreMisura(station);
  const btn = document.getElementById("sky-best-btn");
  if (best) {
    cielo.bestSqm = best.sqm;
    btn.textContent = `Il buio migliore ${best.inCorso ? "di stanotte" : "della notte scorsa"} (${best.sqm.toFixed(1)})`;
    btn.disabled = false;
    setSkySqm(best.sqm);
  } else {
    cielo.bestSqm = null;
    btn.textContent = "Il buio migliore della notte (nessuna misura)";
    btn.disabled = true;
    if (cielo.stars) drawSky();
  }
}

// Altezza delle montagne (gradi) in una direzione; 0 se il profilo non c'e'
function montagne(az) {
  if (!cielo.orizzonte) return 0;
  const { passo, altezze } = cielo.orizzonte;
  return altezze[Math.round(az / passo) % altezze.length];
}

// ------------------------------------------------------------------
//  Luminosita' del cielo punto per punto (SIMULAZIONE INDICATIVA)
//  Il valore SQM scelto vale allo zenit. Verso l'orizzonte il cielo si
//  schiarisce perche' guardiamo attraverso piu' aria, e nelle direzioni
//  delle citta' (cupole calcolate da VIIRS) si schiarisce ancora di piu'.
//  Si lavora in "luce" lineare: 1 = cielo naturale da 22 mag/arcsec².
// ------------------------------------------------------------------
const SQM_NATURALE = 22.0;
const FORZA_CUPOLE = 4;      // cupola all'orizzonte rispetto alla luce artificiale allo zenit
const ALTEZZA_CUPOLE = 12;   // gradi: quanto sale nel cielo una cupola
const ESTINZIONE = 0.25;     // magnitudini perse dalle stelle per ogni "aria in piu'"

function massaAria(alt) {
  return Math.min(1 / Math.sin(Math.max(alt, 2) * Math.PI / 180), 8);
}

function cupola(az) {
  if (!cielo.cupole) return 0.4;
  const { passo, cupole } = cielo.cupole;
  const x = ((az % 360) + 360) % 360 / passo;          // interpolazione tra due settori
  const i = Math.floor(x) % cupole.length, j = (i + 1) % cupole.length;
  return cupole[i] + (cupole[j] - cupole[i]) * (x - Math.floor(x));
}

// Restituisce {sqm, citta}: il valore SQM in quel punto del cielo e quanta della sua luce viene dalle cupole
function cieloLocale(alt, az) {
  const artificiale = Math.max(0, Math.pow(10, -0.4 * (cielo.sqm - SQM_NATURALE)) - 1);
  const gradiente = 1 + 0.5 * (massaAria(alt) - 1);
  const cupolaLuce = artificiale * FORZA_CUPOLE * cupola(az) * Math.exp(-Math.max(alt, 0) / ALTEZZA_CUPOLE);
  const luce = (1 + artificiale) * gradiente + cupolaLuce;
  return { sqm: SQM_NATURALE - 2.5 * Math.log10(luce), citta: cupolaLuce / luce };
}

// Colore del fondo cielo: piu' chiaro se l'SQM e' basso (cielo inquinato).
function skyColor(sqm) {
  const t = Math.min(1, Math.max(0, (sqm - 17) / 5)); // 0 = citta', 1 = buio perfetto
  const dark = [5, 8, 20], bright = [62, 74, 104];
  const c = bright.map((b, i) => Math.round(b + (dark[i] - b) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

// Colore di un punto del cielo: piu' chiaro dove l'SQM e' basso, piu' caldo dentro le cupole
function coloreLocale(sqm, citta) {
  const t = Math.min(1, Math.max(0, (sqm - 16.5) / 5.5));   // 0 = citta', 1 = buio perfetto
  const buio = [5, 8, 20], chiaro = [70, 82, 112], caldo = [128, 104, 82];
  const w = Math.min(1, citta * 1.3);
  return buio.map((b, i) => {
    const c = chiaro[i] + (caldo[i] - chiaro[i]) * w;
    return Math.round(c + (b - c) * t);
  });
}

// Disegna il fondo cielo in una piccola immagine (poi ingrandita), solo quando cambia qualcosa
function fondoCielo(maxZ) {
  const N = 240;
  const chiave = [cielo.station.id, cielo.sqm, maxZ, cielo.cupole ? 1 : 0].join("|");
  if (cielo.sfondo && cielo.sfondo.chiave === chiave) return cielo.sfondo.img;
  const img = document.createElement("canvas");
  img.width = N; img.height = N;
  const g = img.getContext("2d");
  const dati = g.createImageData(N, N);
  const c = N / 2;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = x + 0.5 - c, dy = y + 0.5 - c;
      const r = Math.hypot(dx, dy) / c;              // 0 = zenit, 1 = bordo del disegno
      if (r > 1.01) continue;
      const alt = 90 - r * maxZ;
      const az = (Math.atan2(-dx, -dy) * 180 / Math.PI + 360) % 360;   // Nord in alto, Est a sinistra
      const loc = cieloLocale(alt, az);
      const [R, G, B] = coloreLocale(loc.sqm, loc.citta);
      const k = (y * N + x) * 4;
      dati.data[k] = R; dati.data[k + 1] = G; dati.data[k + 2] = B; dati.data[k + 3] = 255;
    }
  }
  g.putImageData(dati, 0, 0);
  cielo.sfondo = { chiave, img };
  return img;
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
  ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(fondoCielo(maxZ), cx - R, cy - R, 2 * R, 2 * R);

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
    if (p.alt <= montagne(p.az)) return;   // sotto l'orizzonte o dietro una montagna
    // vicino all'orizzonte e dentro le cupole di luce si vedono meno stelle
    const magVista = mag + ESTINZIONE * (massaAria(p.alt) - 1);
    if (magVista > nelmFromSqm(cieloLocale(p.alt, p.az).sqm)) return;
    visible++;
    const q = project(p.alt, p.az);
    const rad = Math.max(0.6, (3.2 - 0.45 * mag) * magScale);
    ctx.beginPath();
    ctx.arc(q.x, q.y, rad, 0, 2 * Math.PI);
    ctx.fill();
  });

  // --- nomi delle costellazioni ---
  ctx.fillStyle = "rgba(170,200,255,0.75)";
  ctx.font = (cielo.zoom ? "13px" : "11px") + " Nunito, sans-serif";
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
  ctx.font = "12px Nunito, sans-serif";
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

  // --- montagne attorno alla centralina (coprono le stelle basse) ---
  if (cielo.orizzonte && !cielo.zoom) {
    const { passo, altezze } = cielo.orizzonte;
    ctx.beginPath();
    altezze.forEach((h, i) => {
      const q = project(h, i * passo);
      if (i === 0) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y);
    });
    ctx.closePath();
    // chiude la sagoma lungo il bordo del disegno (orizzonte a 0 gradi)
    ctx.moveTo(cx + R, cy);
    ctx.arc(cx, cy, R, 0, 2 * Math.PI, true);
    ctx.fillStyle = "rgba(6, 9, 20, 0.92)";
    ctx.fill("evenodd");
    // linea del crinale, leggermente illuminata
    ctx.beginPath();
    altezze.forEach((h, i) => {
      const q = project(h, i * passo);
      if (i === 0) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y);
    });
    ctx.closePath();
    ctx.strokeStyle = "rgba(169, 192, 138, 0.7)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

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
  ctx.strokeStyle = colore("--linea");
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, 2 * Math.PI);
  ctx.stroke();

  // punti cardinali (solo a cielo intero)
  if (!cielo.zoom) {
    ctx.fillStyle = colore("--nebbia");
    ctx.font = "600 13px Nunito, sans-serif";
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
