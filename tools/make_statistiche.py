"""
Statistiche delle centraline per la pagina Storico.

Per ogni centralina:
 1. scarica da Supabase tutte le misure;
 2. tiene solo le misure "buone": Sole sotto -18 gradi (notte astronomica),
    Luna sotto l'orizzonte e cielo sereno (nuvolosita' sotto il 20%, dall'archivio
    di Open-Meteo, modello ERA5);
 3. per ogni notte con almeno 6 misure buone (mezz'ora) calcola la mediana;
 4. il "valore tipico" e' la mediana delle notti buone; la "notte migliore" e' la piu' buia;
 5. dall'archivio ERA5 degli ultimi 20 anni conta le notti serene medie per mese e per anno.

Scrive static/statistiche_<id>.json. Si lancia dalla cartella del sito:
  python3 tools/make_statistiche.py
Serve: pip install requests ephem numpy
Rilanciarlo ogni tanto (per esempio una volta al mese), poi make_satellite.py.
"""
import json
import math
from datetime import datetime, timedelta, timezone

import ephem
import numpy as np
import requests

SUPABASE_URL = "https://vwqrpwijdxynbdnpgonh.supabase.co"
# chiave pubblica (la stessa del sito): puo' solo leggere
SUPABASE_KEY = ("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZ3cXJwd2lqZHh5bmJkbnBnb25oIiwicm9sZSI6"
                "ImFub24iLCJpYXQiOjE3ODc3MzM3ODEsImV4cCI6MjEwMzMwOTc4MX0.ITL7a8eud3EWwwHPjTr7JmosFjLJMGYrFRjRiL-Mi7E")

SOLE_MAX = -18.0       # gradi: notte astronomica
LUNA_MAX = 0.0         # gradi: Luna sotto l'orizzonte
NUVOLE_MAX = 20        # % di nuvolosita' per dire "sereno"
MIN_MISURE = 6         # misure buone minime per tenere una notte
ANNI_CLIMA = 20        # anni di archivio per le notti serene


def stazioni():
    r = requests.get(f"{SUPABASE_URL}/rest/v1/stations",
                     params={"select": "id,name,lat,lon,active", "active": "eq.true"},
                     headers={"apikey": SUPABASE_KEY, "Authorization": f"Bearer {SUPABASE_KEY}"})
    r.raise_for_status()
    return r.json()


def misure(sid):
    """Tutte le misure della centralina, 1000 alla volta."""
    tutte = []
    while True:
        r = requests.get(f"{SUPABASE_URL}/rest/v1/readings",
                         params={"select": "ts,sqm", "station_id": f"eq.{sid}", "sqm": "not.is.null",
                                 "order": "ts.asc", "offset": len(tutte), "limit": 1000},
                         headers={"apikey": SUPABASE_KEY, "Authorization": f"Bearer {SUPABASE_KEY}"})
        r.raise_for_status()
        blocco = r.json()
        tutte += blocco
        if len(blocco) < 1000:
            return tutte


def nuvole(lat, lon, inizio, fine):
    """Nuvolosita' oraria (%) dall'archivio ERA5 di Open-Meteo: {'2026-01-05T21': 12, ...} in UTC."""
    r = requests.get("https://archive-api.open-meteo.com/v1/archive",
                     params={"latitude": lat, "longitude": lon, "start_date": inizio, "end_date": fine,
                             "hourly": "cloud_cover", "timezone": "UTC"}, timeout=120)
    r.raise_for_status()
    h = r.json()["hourly"]
    return {t[:13]: c for t, c in zip(h["time"], h["cloud_cover"]) if c is not None}


def altezze(lat, lon, quando):
    """Altezza (gradi) di Sole e Luna."""
    oss = ephem.Observer()
    oss.lat, oss.lon = str(lat), str(lon)
    oss.date = quando
    sole, luna = ephem.Sun(oss), ephem.Moon(oss)
    return math.degrees(sole.alt), math.degrees(luna.alt)


def data_notte(t):
    """La notte prende la data della sera in cui comincia (ora italiana circa: UTC+1)."""
    return (t + timedelta(hours=1) - timedelta(hours=12)).date().isoformat()


def clima_notti_serene(lat, lon):
    """Notti serene medie per mese: nuvolosita' media tra le 21 e le 4 (UTC 20-03) sotto il 20%."""
    oggi = datetime.now(timezone.utc).date()
    fine = oggi.replace(month=1, day=1) - timedelta(days=1)          # fine dell'anno scorso
    inizio = fine.replace(year=fine.year - ANNI_CLIMA + 1, month=1, day=1)
    c = nuvole(lat, lon, inizio.isoformat(), fine.isoformat())
    notti = {}
    for chiave, v in c.items():
        t = datetime.fromisoformat(chiave + ":00").replace(tzinfo=timezone.utc)
        if t.hour >= 20 or t.hour <= 3:
            notti.setdefault(data_notte(t), []).append(v)
    serene = [0] * 12
    for d, valori in notti.items():
        if len(valori) >= 6 and np.mean(valori) < NUVOLE_MAX:
            serene[int(d[5:7]) - 1] += 1
    anni = fine.year - inizio.year + 1
    mesi = [round(s / anni, 1) for s in serene]
    return {"anni": f"{inizio.year}-{fine.year}", "per_mese": mesi, "per_anno": round(sum(mesi))}


for st in stazioni():
    sid, lat, lon = st["id"], st["lat"], st["lon"]
    righe = misure(sid)
    print(f"{st['name']}: {len(righe)} misure")
    if not righe:
        continue

    primo = righe[0]["ts"][:10]
    ultimo = righe[-1]["ts"][:10]
    # l'archivio ERA5 arriva fino a circa 5 giorni fa: per le misure piu' recenti non sappiamo le nuvole
    cielo = nuvole(lat, lon, primo, ultimo)

    per_notte = {}
    notti_misurate = set()
    for r in righe:
        t = datetime.fromisoformat(r["ts"].replace("Z", "+00:00")).astimezone(timezone.utc)
        notte = data_notte(t)
        notti_misurate.add(notte)
        sole, luna = altezze(lat, lon, t)
        nuv = cielo.get(t.strftime("%Y-%m-%dT%H"))
        if sole < SOLE_MAX and luna < LUNA_MAX and nuv is not None and nuv < NUVOLE_MAX:
            per_notte.setdefault(notte, []).append(float(r["sqm"]))

    buone = {n: float(np.median(v)) for n, v in per_notte.items() if len(v) >= MIN_MISURE}
    valori = np.array(list(buone.values()))

    risultato = {
        "stazione": st["name"],
        "dal": primo,
        "al": ultimo,
        "notti_misurate": len(notti_misurate),
        "notti_buone": len(buone),
        "aggiornato": datetime.now().strftime("%Y-%m-%d"),
        "clima": clima_notti_serene(lat, lon),
    }
    if len(buone):
        migliore = max(buone, key=buone.get)
        risultato.update({
            "tipico": round(float(np.median(valori)), 2),
            "migliore": {"notte": migliore, "sqm": round(buone[migliore], 2)},
            "percentile_90": round(float(np.percentile(valori, 90)), 2),
            "notti": [{"notte": n, "sqm": round(v, 2)} for n, v in sorted(buone.items())],
        })
    with open(f"static/statistiche_{sid}.json", "w") as f:
        json.dump(risultato, f, indent=1)
    print(f"  notti buone {len(buone)} su {len(notti_misurate)}, valore tipico {risultato.get('tipico')}, "
          f"notti serene medie all'anno {risultato['clima']['per_anno']}")
