"""
Calcola le "cupole di luce" attorno a ogni centralina dai dati VIIRS annuali
e le salva in static/cupole_<id>.json, usato dalla pagina "Cosa vede il buiometro".

Per ogni direzione (ogni 5 gradi) somma la radianza dei pixel VIIRS entro 100 km,
pesata con la distanza alla -2.5 (legge di Walker): una citta' lontana conta meno
di una vicina. Il risultato e' una SIMULAZIONE INDICATIVA: dice dove sono le cupole
e quanto sono forti l'una rispetto all'altra, non la luminosita' assoluta.

Si lancia dalla cartella del sito:
  python3 tools/make_cupole.py /percorso/europe_2025.tif
"""
import json
import math
import sys

import numpy as np
import rasterio
from rasterio.windows import from_bounds

STAZIONI = [
    ("crocefieschi", 44.584814, 9.022634),
    ("oag", 44.434631, 8.844366),
]
RAGGIO_KM = 100      # fin dove guardare
MINIMO_KM = 1.0      # i pixel piu' vicini illuminano lo zenit, non l'orizzonte: li saltiamo
PASSO = 5            # gradi tra una direzione e l'altra
ESPONENTE = 2.5      # legge di Walker

raster = sys.argv[1]

for sid, lat0, lon0 in STAZIONI:
    dlat = RAGGIO_KM / 111.0
    dlon = RAGGIO_KM / (111.0 * math.cos(math.radians(lat0)))
    with rasterio.open(raster) as src:
        fin = from_bounds(lon0 - dlon, lat0 - dlat, lon0 + dlon, lat0 + dlat, src.transform)
        rad = src.read(1, window=fin).astype(float)
        trasf = src.window_transform(fin)
    rad = np.nan_to_num(np.clip(rad, 0, None))

    righe, colonne = np.indices(rad.shape)
    lon = trasf.c + (colonne + 0.5) * trasf.a   # centro di ogni pixel
    lat = trasf.f + (righe + 0.5) * trasf.e

    # distanza (km) e direzione (gradi da nord, in senso orario) di ogni pixel
    dy = (lat - lat0) * 111.0
    dx = (lon - lon0) * 111.0 * math.cos(math.radians(lat0))
    d = np.hypot(dx, dy)
    az = (np.degrees(np.arctan2(dx, dy)) + 360) % 360

    dentro = (d >= MINIMO_KM) & (d <= RAGGIO_KM)
    peso = np.zeros_like(rad)
    peso[dentro] = rad[dentro] * d[dentro] ** (-ESPONENTE)

    settore = (az // PASSO).astype(int) % (360 // PASSO)
    cupole = np.bincount(settore[dentro], weights=peso[dentro], minlength=360 // PASSO)
    # leggera media con i settori vicini: le cupole vere sono larghe
    cupole = (np.roll(cupole, 1) + 2 * cupole + np.roll(cupole, -1)) / 4

    relative = cupole / cupole.max()
    with open(f"static/cupole_{sid}.json", "w") as f:
        json.dump({"passo": PASSO, "cupole": [round(float(x), 3) for x in relative],
                   "totale": round(float(cupole.sum()), 4)}, f)

    i = int(relative.argmax())
    print(f"{sid}: cupola piu' forte verso {i * PASSO}-{i * PASSO + PASSO} gradi, "
          f"somma totale {cupole.sum():.3f}")
