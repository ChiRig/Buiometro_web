// ==================================================================
//  Meteo della centralina, da Open-Meteo (gratuito, senza chiave).
//  Condizioni attuali + meteogramma delle prossime 48 ore:
//  icone, temperatura, pioggia e nuvole basse/medie/alte.
// ==================================================================

const DESCRIZIONI = {
  0: "Sereno", 1: "Quasi sereno", 2: "Poco nuvoloso", 3: "Coperto",
  45: "Nebbia", 48: "Nebbia con brina",
  51: "Pioviggine debole", 53: "Pioviggine", 55: "Pioviggine intensa",
  61: "Pioggia debole", 63: "Pioggia", 65: "Pioggia forte",
  71: "Neve debole", 73: "Neve", 75: "Neve forte",
  80: "Rovesci deboli", 81: "Rovesci", 82: "Rovesci forti",
  95: "Temporale", 96: "Temporale con grandine", 99: "Temporale con grandine",
};

// Nome del file dell'icona (cartella static/icone) dal codice meteo
function icona(codice, giorno) {
  const dn = giorno ? "day" : "night";
  if (codice <= 1) return `clear-${dn}`;
  if (codice === 2) return `partly-cloudy-${dn}`;
  if (codice === 3) return "overcast";
  if (codice === 45 || codice === 48) return "fog";
  if (codice >= 51 && codice <= 57) return "drizzle";
  if (codice >= 61 && codice <= 67) return "rain";
  if (codice >= 80 && codice <= 82) return `partly-cloudy-${dn}-rain`;
  if ((codice >= 71 && codice <= 77) || codice === 85 || codice === 86) return "snow";
  if (codice >= 95) return "thunderstorms";
  return "overcast";
}

function giudizioNotte(nuvole) {
  if (nuvole < 20) return "Stanotte cielo sereno: ottima notte per osservare.";
  if (nuvole < 50) return "Stanotte qualche nuvola: si osserva a tratti.";
  if (nuvole < 80) return "Stanotte abbastanza nuvoloso.";
  return "Stanotte cielo coperto: il buiometro misurerà soprattutto nuvole illuminate.";
}

async function caricaMeteo(st) {
  const url = METEO_URL + "/v1/forecast" +
    `?latitude=${st.lat}&longitude=${st.lon}` +
    "&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,is_day" +
    "&hourly=temperature_2m,precipitation,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,weather_code,is_day" +
    "&models=italia_meteo_arpae_icon_2i" +   // modello ICON-2I di ItaliaMeteo-ARPAE, 2 km
    "&timezone=UTC&forecast_days=3";

  let w;
  try {
    w = await fetch(url).then(r => r.json());
  } catch (e) {
    console.error(e);
    document.getElementById("giudizio").textContent = "Il meteo non è disponibile in questo momento.";
    return;
  }

  // --- adesso ---
  const c = w.current;
  document.getElementById("meteo-icona").src = `static/icone/${icona(c.weather_code, c.is_day)}.svg`;
  document.getElementById("meteo-icona").alt = DESCRIZIONI[c.weather_code] || "";
  document.getElementById("meteo-temp").textContent = `${Math.round(c.temperature_2m)} °C`;
  document.getElementById("meteo-descr").textContent =
    `${DESCRIZIONI[c.weather_code] || ""}, vento ${Math.round(c.wind_speed_10m)} km/h, ` +
    `umidità ${c.relative_humidity_2m}%`;

  // --- prossime 48 ore ---
  const h = w.hourly;
  const ora = new Date();
  ora.setMinutes(0, 0, 0);
  const fine = new Date(ora.getTime() + 48 * 3600 * 1000);
  const ore = [];
  h.time.forEach((t, i) => {
    const d = new Date(t + "Z");
    if (d >= ora && d <= fine) ore.push({ d, i });
  });
  const x = ore.map(o => o.d);
  const val = chiave => ore.map(o => h[chiave][o.i]);

  // giudizio su stanotte (dal tramonto all'alba)
  const f = finestraStanotte(st);
  const notte = ore.filter(o => o.d >= f.inizio && o.d <= f.fine).map(o => h.cloud_cover[o.i]);
  if (notte.length) {
    document.getElementById("giudizio").textContent =
      giudizioNotte(notte.reduce((a, b) => a + b, 0) / notte.length);
  }

  // ombreggiatura delle ore di buio e righe di mezzanotte
  const shapes = [];
  const annotations = [];
  for (let g = -1; g <= 2; g++) {
    const giorno = new Date(ora.getTime() + g * 86400000);
    const tr = SunCalc.getTimes(giorno, st.lat, st.lon).sunset;
    const al = SunCalc.getTimes(new Date(giorno.getTime() + 86400000), st.lat, st.lon).sunrise;
    shapes.push({ type: "rect", xref: "x", yref: "paper", x0: tr, x1: al, y0: 0, y1: 0.84,
                  fillcolor: colore("--ombra"), line: { width: 0 }, layer: "below" });
    const mezzanotte = new Date(giorno); mezzanotte.setHours(24, 0, 0, 0);
    if (mezzanotte > ora && mezzanotte < fine) {
      shapes.push({ type: "line", xref: "x", yref: "paper", x0: mezzanotte, x1: mezzanotte, y0: 0, y1: 1,
                    line: { color: colore("--linea"), width: 1 } });
      annotations.push({ xref: "x", yref: "paper", x: mezzanotte, y: 0.84, xanchor: "left", yanchor: "top",
                         showarrow: false, font: { size: 12, color: colore("--nebbia") },
                         text: " " + mezzanotte.toLocaleDateString("it-IT", { weekday: "long", day: "numeric" }) });
    }
  }

  // su schermi stretti un'icona e un'etichetta ogni 6 ore invece che ogni 3
  const passo = document.getElementById("meteogramma").clientWidth < 600 ? 6 : 3;

  // icone in cima al grafico
  const images = ore.filter((o, k) => k % passo === 0).map(o => ({
    source: `static/icone/${icona(h.weather_code[o.i], h.is_day[o.i])}.svg`,
    xref: "x", yref: "paper", x: o.d, y: 1.0, sizex: passo * 3600 * 1000, sizey: 0.16,
    xanchor: "center", yanchor: "top", layer: "above",
  }));

  const tracce = [
    { x, y: val("precipitation"), type: "bar", name: "Pioggia (mm)", yaxis: "y2",
      marker: { color: "rgba(111,168,220,0.8)" }, hovertemplate: "%{y} mm<extra></extra>" },
    { x, y: val("temperature_2m"), type: "scatter", mode: "lines", name: "Temperatura",
      line: { color: "#f0a46b", width: 2.5, shape: "spline" }, hovertemplate: "%{y:.0f} °C<extra></extra>" },
    { x, y: ["basse", "medie", "alte"], type: "heatmap", yaxis: "y3", showscale: false,
      z: [val("cloud_cover_low"), val("cloud_cover_mid"), val("cloud_cover_high")],
      zmin: 0, zmax: 100, colorscale: [[0, "rgba(0,0,0,0)"], [1, colore("--nuvole")]],
      hovertemplate: "nuvole %{y}: %{z}%<extra></extra>" },
  ];

  const asse = { tickfont: { color: colore("--nebbia"), size: 12 }, gridcolor: colore("--linea"), zeroline: false };
  Plotly.newPlot("meteogramma", tracce, {
    paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
    font: { color: colore("--luna"), family: "Nunito, sans-serif", size: 12 },
    margin: { t: 6, r: 44, b: 30, l: 52 },
    showlegend: false, bargap: 0.25, shapes, annotations, images,
    xaxis: { ...asse, type: "date", tickformat: "%H", dtick: passo * 3600 * 1000, showgrid: false,
             range: [ora, fine], anchor: "y3" },
    yaxis: { ...asse, domain: [0.30, 0.84], ticksuffix: "°" },
    yaxis2: { ...asse, domain: [0.30, 0.84], overlaying: "y", side: "right", showgrid: false,
              rangemode: "tozero", ticksuffix: " mm" },
    yaxis3: { ...asse, domain: [0, 0.24], showgrid: false },
  }, plotConfig);
}

// Stanotte: dal prossimo tramonto (o da adesso, se è già buio) all'alba successiva
function finestraStanotte(st) {
  const ora = new Date();
  const oggi = SunCalc.getTimes(ora, st.lat, st.lon);
  const domani = SunCalc.getTimes(new Date(ora.getTime() + 86400000), st.lat, st.lon);
  if (ora < oggi.sunrise) return { inizio: ora, fine: oggi.sunrise };
  return { inizio: oggi.sunset, fine: domani.sunrise };
}
