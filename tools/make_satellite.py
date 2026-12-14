"""
Dati satellitari VIIRS per il sito: serie storica per ogni centralina,
mappa della luce artificiale della Liguria e STIMA del buio del cielo,
calibrata con le misure SQM.

Cosa fa:
 1. Per ogni anno dal 2012 legge un ritaglio dei file VIIRS annuali (Liguria + 100 km).
 2. Calcola la "luce che arriva" in ogni punto: somma della radianza dei pixel
    entro 100 km, pesata con la distanza alla -p (legge di Walker, p ~ 2.5).
 3. Calibra il modello con le misure SQM (punti Astrobricchi in all_rad_general.csv e, se ci sono,
    i valori tipici delle centraline in static/statistiche_<id>.json):
        SQM stimato = -2.5 * log10( 10^(-0.4 * NATURALE) + k * luce )
    sceglie k (e prova alcuni valori di p) in modo da ridurre lo scarto con le misure.
 4. Scrive i file per il sito:
      static/viirs_<id>.json        serie 2012-oggi per ogni centralina
      static/satellite.json         calibrazione, punti di misura, griglia per la mappa
      static/viirs_liguria.png      radianza VIIRS (ultimo anno)
      static/stima_liguria.png      buio del cielo stimato (ultimo anno)

Si lancia dalla cartella del sito:
  python3 tools/make_satellite.py /percorso/Dati_satellitari/Annual
Va rilanciato quando esce un nuovo anno VIIRS o dopo make_statistiche.py.
"""
import glob
import csv
import json
import math
import os
import re
import sys

import numpy as np
import rasterio
from rasterio.windows import from_bounds
from scipy.signal import fftconvolve
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.colors import LinearSegmentedColormap

CARTELLA = sys.argv[1]

STAZIONI = [
    ("crocefieschi", "Crocefieschi", 44.584814, 9.022634),
    ("oag", "OAG Sestri Ponente", 44.434631, 8.844366),
]

# Zona della mappa sul sito (Liguria) e margine per la luce che arriva da fuori
MAPPA = dict(sud=43.75, nord=44.70, ovest=7.45, est=10.10)
RAGGIO_KM = 100
MARGINE = 1.0             # gradi in piu' attorno alla mappa (> 100 km)
D0_KM = 1.0               # sotto questa distanza la luce non cresce piu' (evita l'infinito)
NATURALE = 21.9           # buio del cielo naturale, senza luce artificiale (mag/arcsec2)
ESPONENTI = [2.0, 2.5, 3.0]   # valori di p da provare
RIDUCI = 4                # la griglia per i clic sul sito ha un punto ogni 4 pixel (~1.8 km)
# misure con l'SQM portatile (cartella Astrobricchi, accanto a SitoWeb)
FILE_MISURE = "../../Astrobricchi/Punti_Astrobricchi/all_rad_general.csv"
PRIVATI = {"casa"}        # punti usati nella calibrazione ma senza coordinate sul sito
IN_PROVA = {"crocefieschi"}   # centraline da non usare nella taratura (es. sotto un lampione)

LAT0 = (MAPPA["sud"] + MAPPA["nord"]) / 2
KM_LAT = 111.0
KM_LON = 111.0 * math.cos(math.radians(LAT0))


def anni_disponibili():
    anni = {}
    for f in glob.glob(os.path.join(CARTELLA, "europe_*.tif")):
        m = re.search(r"europe_(\d{4})\.tif$", f)
        if m:
            anni[int(m.group(1))] = f
    return dict(sorted(anni.items()))


def leggi_ritaglio(path):
    """Radianza (nW/cm2/sr) della zona della mappa + margine, e la sua trasformazione."""
    with rasterio.open(path) as src:
        fin = from_bounds(MAPPA["ovest"] - MARGINE, MAPPA["sud"] - MARGINE,
                          MAPPA["est"] + MARGINE, MAPPA["nord"] + MARGINE, src.transform)
        fin = fin.round_offsets().round_lengths()
        rad = src.read(1, window=fin).astype(np.float64)
        trasf = src.window_transform(fin)
    rad = np.nan_to_num(np.clip(rad, 0, None))
    return rad, trasf


def nucleo(trasf, p):
    """Pesi distanza^-p su una griglia di pixel, fino a RAGGIO_KM."""
    px_lat = abs(trasf.e) * KM_LAT
    px_lon = trasf.a * KM_LON
    ny = int(RAGGIO_KM / px_lat)
    nx = int(RAGGIO_KM / px_lon)
    y, x = np.mgrid[-ny:ny + 1, -nx:nx + 1]
    d = np.hypot(x * px_lon, y * px_lat)
    w = np.maximum(d, D0_KM) ** (-p)
    w[d > RAGGIO_KM] = 0
    return w


def luce(rad, trasf, p):
    """'Luce che arriva' in ogni pixel: convoluzione radianza * pesi."""
    return fftconvolve(rad, nucleo(trasf, p), mode="same")


def pixel(trasf, lat, lon):
    col = int((lon - trasf.c) / trasf.a)
    riga = int((lat - trasf.f) / trasf.e)
    return riga, col


def media_entro(rad, trasf, lat, lon, km):
    riga, col = pixel(trasf, lat, lon)
    ry = int(km / (abs(trasf.e) * KM_LAT)) + 1
    rx = int(km / (trasf.a * KM_LON)) + 1
    y, x = np.mgrid[-ry:ry + 1, -rx:rx + 1]
    d = np.hypot(x * trasf.a * KM_LON, y * abs(trasf.e) * KM_LAT)
    blocco = rad[riga - ry:riga + ry + 1, col - rx:col + rx + 1]
    return float(blocco[d <= km].mean())


def sqm_stimato(luce_val, k):
    return -2.5 * np.log10(10 ** (-0.4 * NATURALE) + k * np.asarray(luce_val))


def miglior_k(luce_val, misure):
    """k che minimizza lo scarto in magnitudini (ricerca su una griglia logaritmica fine)."""
    luce_val = np.asarray(luce_val)
    misure = np.asarray(misure)
    prove = np.logspace(-14, -4, 4001)
    scarti = [np.sqrt(np.mean((sqm_stimato(luce_val, k) - misure) ** 2)) for k in prove]
    i = int(np.argmin(scarti))
    return float(prove[i]), float(scarti[i])


# ---------------------------------------------------------------- misure SQM
misure = []
with open(FILE_MISURE, newline="", encoding="utf-8") as f:
    for r in csv.DictReader(f):
        sqm = float(r["SQM"])
        if sqm > 30:          # 9999 = punto senza misura
            continue
        nome = r["nome"].strip()
        misure.append(dict(id=nome.lower(), nome=nome, lat=float(r["lat"]), lon=float(r["lon"]),
                           sqm=sqm, tipo="portatile"))
for sid, nome, lat, lon in STAZIONI:
    f = f"static/statistiche_{sid}.json"
    if sid not in IN_PROVA and os.path.exists(f):
        st = json.load(open(f))
        if st.get("tipico"):
            misure.append(dict(id=sid, nome=nome, lat=lat, lon=lon, sqm=st["tipico"], tipo="centralina"))
print(f"Misure per la calibrazione: {len(misure)} "
      f"({sum(m['tipo'] == 'centralina' for m in misure)} centraline)")

# ---------------------------------------------------------------- ultimo anno
anni = anni_disponibili()
ultimo = max(anni)
rad, trasf = leggi_ritaglio(anni[ultimo])

# prova gli esponenti e tiene il migliore
risultati = []
for p in ESPONENTI:
    L = luce(rad, trasf, p)
    val = [L[pixel(trasf, m["lat"], m["lon"])] for m in misure]
    k, rms = miglior_k(val, [m["sqm"] for m in misure])
    risultati.append((rms, p, k, L))
    print(f"  p = {p}: k = {k:.3e}, scarto medio {rms:.2f} mag")
# a parita' di scarto (al centesimo di magnitudine) preferisce 2.5, la legge di Walker
rms, P, K, L = min(risultati, key=lambda r: (round(r[0], 2), abs(r[1] - 2.5)))
print(f"Scelto p = {P}, scarto medio {rms:.2f} mag")

for m in misure:
    m["stima"] = round(float(sqm_stimato(L[pixel(trasf, m["lat"], m["lon"])], K)), 2)

# ---------------------------------------------------------------- mappe PNG
r0, c0 = pixel(trasf, MAPPA["nord"], MAPPA["ovest"])
r1, c1 = pixel(trasf, MAPPA["sud"], MAPPA["est"])
zona = (slice(r0, r1), slice(c0, c1))
nord = trasf.f + r0 * trasf.e
ovest = trasf.c + c0 * trasf.a
sud = trasf.f + r1 * trasf.e
est = trasf.c + c1 * trasf.a
limiti = [[sud, ovest], [nord, est]]


def a_mercatore(img):
    """Le mappe del sito sono in proiezione di Mercatore: risistema le righe dell'immagine
    (da passo costante in latitudine a passo costante in Mercatore), cosi' combacia con la mappa."""
    def y(lat):
        return np.log(np.tan(np.pi / 4 + np.radians(lat) / 2))
    n = img.shape[0]
    lat_righe = nord + (np.arange(n) + 0.5) * trasf.e          # latitudine di ogni riga originale
    y_nuove = np.linspace(y(nord), y(sud), n)                   # righe a passo costante in Mercatore
    lat_nuove = np.degrees(2 * np.arctan(np.exp(y_nuove)) - np.pi / 2)
    idx = np.clip(np.round((lat_nuove - lat_righe[0]) / trasf.e).astype(int), 0, n - 1)
    return img[idx]

# radianza: scala logaritmica, trasparente dove e' buio
r_zona = rad[zona]
lr = np.log10(np.clip(r_zona, 0.3, 300))
norm = (lr - np.log10(0.3)) / (np.log10(300) - np.log10(0.3))
cm_rad = LinearSegmentedColormap.from_list("rad", ["#1d2a5c", "#6b3fa0", "#e0823d", "#ffe9a8", "#ffffff"])
rgba = cm_rad(norm)
rgba[..., 3] = np.clip(norm * 1.6, 0, 1) * (r_zona > 0.3)
plt.imsave("static/viirs_liguria.png", a_mercatore(rgba))

# stima SQM: dal cielo buio (blu scuro) alla citta' (bianco), come le mappe classiche
s_zona = sqm_stimato(L[zona], K)
cm_sqm = LinearSegmentedColormap.from_list(
    "sqm", ["#ffffff", "#ffd2a0", "#e8503a", "#d8b02c", "#4fa84a", "#2f6db5", "#16224f", "#05070f"])
norm_s = np.clip((s_zona - 17.0) / (NATURALE - 17.0), 0, 1)
rgba = cm_sqm(norm_s)
rgba[..., 3] = 0.78
plt.imsave("static/stima_liguria.png", a_mercatore(rgba))

# griglia ridotta per leggere la stima con un clic
griglia = s_zona[::RIDUCI, ::RIDUCI]
passo_lat = trasf.e * RIDUCI
passo_lon = trasf.a * RIDUCI

# ---------------------------------------------------------------- serie per centralina
serie = {sid: [] for sid, *_ in STAZIONI}
for anno, path in anni.items():
    rad_a, trasf_a = (rad, trasf) if anno == ultimo else leggi_ritaglio(path)
    L_a = L if anno == ultimo else luce(rad_a, trasf_a, P)
    for sid, nome, lat, lon in STAZIONI:
        serie[sid].append(dict(
            anno=anno,
            pixel=round(float(rad_a[pixel(trasf_a, lat, lon)]), 2),
            entro5km=round(media_entro(rad_a, trasf_a, lat, lon, 5), 2),
            stima=round(float(sqm_stimato(L_a[pixel(trasf_a, lat, lon)], K)), 2),
        ))
    print(f"  {anno} fatto")

for sid, nome, lat, lon in STAZIONI:
    with open(f"static/viirs_{sid}.json", "w") as f:
        json.dump({"stazione": nome, "serie": serie[sid]}, f)

# ---------------------------------------------------------------- satellite.json
pubblici = []
for m in misure:
    q = dict(nome=m["nome"], sqm=m["sqm"], stima=m["stima"], tipo=m["tipo"])
    if m["id"] in PRIVATI:
        q["nome"] = "Genova, zona residenziale"
    else:
        q["lat"], q["lon"] = m["lat"], m["lon"]
    pubblici.append(q)

with open("static/satellite.json", "w") as f:
    json.dump({
        "anno": ultimo,
        "naturale": NATURALE,
        "esponente": P,
        "k": K,
        "scarto": round(rms, 2),
        "limiti": limiti,
        "griglia": {"nord": nord + trasf.e / 2, "ovest": ovest + trasf.a / 2,
                    "passo_lat": passo_lat, "passo_lon": passo_lon,
                    "valori": [[round(float(v), 2) for v in riga] for riga in griglia]},
        "misure": pubblici,
    }, f)

print(f"Fatto: anno VIIRS {ultimo}, {len(misure)} misure, scarto medio {rms:.2f} mag")
