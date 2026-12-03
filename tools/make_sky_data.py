"""
Crea i due file usati dalla sezione "Cosa vede il buiometro" del sito:
  static/stars.json          -> stelle fino a magnitudine 6.5 (RA, Dec in gradi, mag)
  static/constellations.json -> linee delle costellazioni con il nome in italiano

Si lancia una volta sola (o quando si vuole cambiare il limite di magnitudine):
  python3 tools/make_sky_data.py PERCORSO/hip_main.dat PERCORSO/constellationship.fab
"""
import json
import sys

MAG_LIMIT = 6.5

hip_file = sys.argv[1]
fab_file = sys.argv[2]

NOMI = {
    "And": "Andromeda", "Ant": "Macchina Pneumatica", "Aps": "Uccello del Paradiso", "Aqr": "Acquario",
    "Aql": "Aquila", "Ara": "Altare", "Ari": "Ariete", "Aur": "Auriga", "Boo": "Boote",
    "Cae": "Bulino", "Cam": "Giraffa", "Cnc": "Cancro", "CVn": "Cani da Caccia", "CMa": "Cane Maggiore",
    "CMi": "Cane Minore", "Cap": "Capricorno", "Car": "Carena", "Cas": "Cassiopea", "Cen": "Centauro",
    "Cep": "Cefeo", "Cet": "Balena", "Cha": "Camaleonte", "Cir": "Compasso", "Col": "Colomba",
    "Com": "Chioma di Berenice", "CrA": "Corona Australe", "CrB": "Corona Boreale", "Crv": "Corvo",
    "Crt": "Cratere", "Cru": "Croce del Sud", "Cyg": "Cigno", "Del": "Delfino", "Dor": "Dorado",
    "Dra": "Dragone", "Equ": "Cavallino", "Eri": "Eridano", "For": "Fornace", "Gem": "Gemelli",
    "Gru": "Gru", "Her": "Ercole", "Hor": "Orologio", "Hya": "Idra", "Hyi": "Idra Maschio",
    "Ind": "Indiano", "Lac": "Lucertola", "Leo": "Leone", "LMi": "Leone Minore", "Lep": "Lepre",
    "Lib": "Bilancia", "Lup": "Lupo", "Lyn": "Lince", "Lyr": "Lira", "Men": "Mensa",
    "Mic": "Microscopio", "Mon": "Unicorno", "Mus": "Mosca", "Nor": "Regolo", "Oct": "Ottante",
    "Oph": "Ofiuco", "Ori": "Orione", "Pav": "Pavone", "Peg": "Pegaso", "Per": "Perseo",
    "Phe": "Fenice", "Pic": "Pittore", "Psc": "Pesci", "PsA": "Pesce Australe", "Pup": "Poppa",
    "Pyx": "Bussola", "Ret": "Reticolo", "Sge": "Freccia", "Sgr": "Sagittario", "Sco": "Scorpione",
    "Scl": "Scultore", "Sct": "Scudo", "Ser": "Serpente", "Sex": "Sestante", "Tau": "Toro",
    "Tel": "Telescopio", "Tri": "Triangolo", "TrA": "Triangolo Australe", "Tuc": "Tucano",
    "UMa": "Orsa Maggiore", "UMi": "Orsa Minore", "Vel": "Vele", "Vir": "Vergine", "Vol": "Pesce Volante",
    "Vul": "Volpetta",
}

# --- Catalogo Hipparcos: campi separati da "|" ---
# campo 1 = numero HIP, 5 = magnitudine V, 8 = RA (gradi), 9 = Dec (gradi)
positions = {}
stars = []
with open(hip_file) as f:
    for line in f:
        p = line.split("|")
        try:
            hip = int(p[1])
            mag = float(p[5])
            ra = float(p[8])
            dec = float(p[9])
        except ValueError:
            continue  # alcune righe non hanno posizione o magnitudine
        positions[hip] = (ra, dec)
        if mag <= MAG_LIMIT:
            stars.append([round(ra, 3), round(dec, 3), round(mag, 2)])

stars.sort(key=lambda s: s[2])  # le piu' luminose per prime

# --- Linee delle costellazioni (formato Stellarium) ---
# ogni riga: SIGLA  numero_di_segmenti  hip1 hip2  hip3 hip4 ...
constellations = []
with open(fab_file) as f:
    for line in f:
        p = line.split()
        if len(p) < 3:
            continue
        abbr = p[0]
        hips = [int(x) for x in p[2:]]
        lines = []
        for i in range(0, len(hips) - 1, 2):
            a, b = hips[i], hips[i + 1]
            if a in positions and b in positions:
                ra1, dec1 = positions[a]
                ra2, dec2 = positions[b]
                lines.append([round(ra1, 3), round(dec1, 3), round(ra2, 3), round(dec2, 3)])
        constellations.append({"abbr": abbr, "name": NOMI.get(abbr, abbr), "lines": lines})

with open("static/stars.json", "w") as f:
    json.dump(stars, f, separators=(",", ":"))
with open("static/constellations.json", "w") as f:
    json.dump(constellations, f, separators=(",", ":"), ensure_ascii=False)

print(len(stars), "stelle fino a mag", MAG_LIMIT)
print(len(constellations), "costellazioni")
