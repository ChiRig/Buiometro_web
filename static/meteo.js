// =====================================================================
//  Meteo della centralina selezionata, da Open-Meteo (gratuito, senza chiave).
//  Mostra le condizioni attuali e la nuvolosita' prevista per stanotte.
// =====================================================================

const WEATHER_CODES = {
  0: "Sereno", 1: "Quasi sereno", 2: "Poco nuvoloso", 3: "Coperto",
  45: "Nebbia", 48: "Nebbia con brina",
  51: "Pioviggine debole", 53: "Pioviggine", 55: "Pioviggine intensa",
  61: "Pioggia debole", 63: "Pioggia", 65: "Pioggia forte",
  71: "Neve debole", 73: "Neve", 75: "Neve forte",
  80: "Rovesci deboli", 81: "Rovesci", 82: "Rovesci forti",
  95: "Temporale", 96: "Temporale con grandine", 99: "Temporale con grandine",
};

// Giudizio sulla nottata in base alla nuvolosita' media (%)
function nightVerdict(cloud) {
  if (cloud < 20) return "Stanotte cielo sereno: ottima per osservare!";
  if (cloud < 50) return "Stanotte qualche nuvola: si osserva a tratti.";
  if (cloud < 80) return "Stanotte abbastanza nuvoloso.";
  return "Stanotte cielo coperto: il buiometro misurerà soprattutto nuvole illuminate.";
}

async function loadWeather(station) {
  const url = "https://api.open-meteo.com/v1/forecast" +
    `?latitude=${station.lat}&longitude=${station.lon}` +
    "&current=temperature_2m,relative_humidity_2m,wind_speed_10m,cloud_cover,weather_code" +
    "&hourly=cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high" +
    "&timezone=UTC&forecast_days=3";

  let w;
  try {
    w = await fetch(url).then(r => r.json());
  } catch (e) {
    console.error(e);
    document.getElementById("weather-verdict").textContent = "Meteo non disponibile al momento.";
    return;
  }

  // --- condizioni attuali ---
  const c = w.current;
  document.getElementById("w-desc").textContent = WEATHER_CODES[c.weather_code] || "—";
  document.getElementById("w-temp").textContent = c.temperature_2m.toFixed(1) + " °C";
  document.getElementById("w-hum").textContent = c.relative_humidity_2m + " %";
  document.getElementById("w-wind").textContent = Math.round(c.wind_speed_10m) + " km/h";
  document.getElementById("w-cloud").textContent = c.cloud_cover + " %";

  // --- stanotte: dal prossimo tramonto all'alba successiva ---
  const now = new Date();
  let sunset = SunCalc.getTimes(now, station.lat, station.lon).sunset;
  let sunrise = SunCalc.getTimes(new Date(now.getTime() + 24 * 3600 * 1000), station.lat, station.lon).sunrise;
  const todaySunrise = SunCalc.getTimes(now, station.lat, station.lon).sunrise;
  if (now < todaySunrise) {          // siamo gia' nella notte, dopo mezzanotte
    sunset = now;
    sunrise = todaySunrise;
  }

  const times = w.hourly.time.map(t => new Date(t + "Z"));
  const night = [];
  times.forEach((t, i) => {
    if (t >= new Date(sunset.getTime() - 3600 * 1000) && t <= sunrise) {
      night.push({
        t,
        total: w.hourly.cloud_cover[i],
        low: w.hourly.cloud_cover_low[i],
        mid: w.hourly.cloud_cover_mid[i],
        high: w.hourly.cloud_cover_high[i],
      });
    }
  });

  if (!night.length) return;
  const mean = night.reduce((s, r) => s + r.total, 0) / night.length;
  document.getElementById("weather-verdict").textContent = nightVerdict(mean);

  const line = (key, name, color, dash) => ({
    x: night.map(r => r.t), y: night.map(r => r[key]),
    type: "scatter", mode: "lines", name, line: { color, width: 1.5, dash },
  });

  Plotly.newPlot("chart-clouds", [
    { x: night.map(r => r.t), y: night.map(r => r.total), type: "bar",
      name: "Nuvolosità totale", marker: { color: "rgba(28,63,168,0.55)" } },
    line("low", "basse", "#697386", "dot"),
    line("mid", "medie", "#8a94a8", "dash"),
    line("high", "alte", "#b5bccb", "solid"),
  ], {
    paper_bgcolor: "#ffffff", plot_bgcolor: "#ffffff",
    font: { color: "#172033", family: "Inter, sans-serif", size: 11 },
    margin: { t: 10, r: 20, b: 35, l: 45 },
    xaxis: { tickformat: "%H:%M", gridcolor: "#e8ecf2" },
    yaxis: { title: "Nuvole (%)", range: [0, 100], gridcolor: "#e8ecf2" },
    legend: { orientation: "h", x: 0, y: 1.15 },
    bargap: 0.15,
  }, { displayModeBar: false, responsive: true });
}
