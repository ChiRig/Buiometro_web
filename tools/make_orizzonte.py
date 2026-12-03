"""
Calcola il profilo delle montagne (l'orizzonte vero) attorno a ogni centralina
e lo salva in static/orizzonte_<id>.json, usato dalla pagina "Cosa vede il buiometro".

Per ogni direzione (ogni grado) guarda il terreno fino a 80 km di distanza
e trova l'angolo piu' alto sopra l'orizzonte. Tiene conto della curvatura
della Terra e della rifrazione dell'atmosfera.

Le quote vengono dal modello del terreno Copernicus GLO-90 (90 m), scaricato
una volta sola (pochi MB per tessera di 1x1 grado) nella cartella tools/dem/.
Quella cartella NON va messa su git (c'e' gia' nel .gitignore).

Serve rasterio (lo stesso che usi per VIIRS). Si lancia dalla cartella del sito:
  python3 tools/make_orizzonte.py
"""
import json
import math
import os
import urllib.error
import urllib.request

import numpy as np
import rasterio
from rasterio.merge import merge

# id, latitudine, longitudine (come nella tabella stations di Supabase)
STAZIONI = [
    ("crocefieschi", 44.584814, 9.022634),
    ("oag", 44.434631, 8.844366),
]

ALTEZZA_SENSORE = 3       # metri del buiometro sopra il terreno
RAGGIO = 80000            # fino a quanti metri guardare
PASSO_AZIMUT = 0.5        # gradi tra una direzione e la successiva
PASSO_DISTANZA = 30       # metri tra un punto e il successivo lungo ogni direzione
LISCIATURA = 3            # media mobile su 3 direzioni vicine per togliere i gradini (1 = niente)

R_TERRA = 6371000.0
K_RIFRAZIONE = 0.13
CARTELLA_DEM = "tools/dem"


def scarica_tessera(lat, lon):
    """Scarica (se manca) la tessera Copernicus 1x1 grado con angolo sud-ovest in lat, lon."""
    ns = f"N{lat:02d}" if lat >= 0 else f"S{-lat:02d}"
    ew = f"E{lon:03d}" if lon >= 0 else f"W{-lon:03d}"
    nome = f"Copernicus_DSM_COG_30_{ns}_00_{ew}_00_DEM"
    percorso = os.path.join(CARTELLA_DEM, nome + ".tif")
    if os.path.exists(percorso):
        return percorso
    url = f"https://copernicus-dem-90m.s3.amazonaws.com/{nome}/{nome}.tif"
    print("  scarico", nome)
    try:
        urllib.request.urlretrieve(url, percorso)
    except urllib.error.HTTPError:
        return None  # tessera tutta di mare: non esiste
    return percorso


os.makedirs(CARTELLA_DEM, exist_ok=True)

for sid, lat0, lon0 in STAZIONI:
    print("Centralina", sid)

    # --- tessere che coprono un cerchio di 80 km attorno alla centralina ---
    dlat = RAGGIO / 111000
    dlon = RAGGIO / (111000 * math.cos(math.radians(lat0)))
    file_tessere = []
    for la in range(math.floor(lat0 - dlat), math.floor(lat0 + dlat) + 1):
        for lo in range(math.floor(lon0 - dlon), math.floor(lon0 + dlon) + 1):
            p = scarica_tessera(la, lo)
            if p:
                file_tessere.append(p)

    dataset = [rasterio.open(p) for p in file_tessere]
    dem, trasf = merge(dataset)
    dem = dem[0]
    for d in dataset:
        d.close()

    def quota(lat, lon):
        """Quota del terreno nei punti (lat, lon), interpolata tra i 4 pixel vicini.
        0 fuori dalle tessere (mare)."""
        col, riga = ~trasf * (lon, lat)
        c = np.asarray(col) - 0.5            # centro del pixel
        r = np.asarray(riga) - 0.5
        c0 = np.clip(np.floor(c).astype(int), 0, dem.shape[1] - 2)
        r0 = np.clip(np.floor(r).astype(int), 0, dem.shape[0] - 2)
        fc = np.clip(c - c0, 0, 1)
        fr = np.clip(r - r0, 0, 1)
        q = (dem[r0, c0] * (1 - fc) * (1 - fr) + dem[r0, c0 + 1] * fc * (1 - fr)
             + dem[r0 + 1, c0] * (1 - fc) * fr + dem[r0 + 1, c0 + 1] * fc * fr)
        fuori = (c < 0) | (c > dem.shape[1] - 1) | (r < 0) | (r > dem.shape[0] - 1)
        q = np.where(fuori, 0, q)
        return np.maximum(q, 0)

    quota_occhio = float(quota(np.array([lat0]), np.array([lon0]))[0]) + ALTEZZA_SENSORE
    print(f"  quota del terreno alla centralina: {quota_occhio - ALTEZZA_SENSORE:.0f} m")

    # --- punti lungo ogni direzione ---
    azimut = np.arange(0, 360, PASSO_AZIMUT)
    distanze = np.arange(PASSO_DISTANZA, RAGGIO, PASSO_DISTANZA)
    AZ, D = np.meshgrid(np.radians(azimut), distanze, indexing="ij")

    la1, lo1 = math.radians(lat0), math.radians(lon0)
    dr = D / R_TERRA
    la2 = np.arcsin(math.sin(la1) * np.cos(dr) + math.cos(la1) * np.sin(dr) * np.cos(AZ))
    lo2 = lo1 + np.arctan2(np.sin(AZ) * np.sin(dr) * math.cos(la1),
                           np.cos(dr) - math.sin(la1) * np.sin(la2))

    h = quota(np.degrees(la2), np.degrees(lo2))
    abbassamento = D ** 2 * (1 - K_RIFRAZIONE) / (2 * R_TERRA)   # curvatura - rifrazione
    angoli = np.degrees(np.arctan2(h - quota_occhio - abbassamento, D))
    profilo = np.clip(angoli.max(axis=1), 0, None)
    if LISCIATURA > 1:   # media mobile circolare (il profilo fa il giro completo)
        n = LISCIATURA // 2
        esteso = np.concatenate([profilo[-n:], profilo, profilo[:n]])
        profilo = np.convolve(esteso, np.ones(LISCIATURA) / LISCIATURA, mode="valid")

    with open(f"static/orizzonte_{sid}.json", "w") as f:
        json.dump({"passo": PASSO_AZIMUT, "altezze": [round(float(x), 2) for x in profilo]}, f)

    i = int(profilo.argmax())
    print(f"  fatto: montagna piu' alta a {profilo[i]:.1f} gradi, in direzione {azimut[i]:.1f} gradi "
          f"(a {distanze[angoli[i].argmax()] / 1000:.1f} km)")
