#!/usr/bin/env python3
"""
Carte giocate del momento (meta) - aggiornamento automatico.

Legge i mazzi dei tornei da Limitless TCG (limitlesstcg.com, il sito che
raccoglie le liste dei mazzi di Mondiali, Internazionali e Regionali),
conta in quanti mazzi compare ogni carta e salva il risultato in
dati/meta.json. Il server lo ricontrolla da solo ogni 14 giorni.

Uso manuale:   python meta.py            (aggiorna adesso)
               python meta.py --stato    (mostra lo stato)

Fonti configurabili in fonti.json (si crea da solo al primo avvio).
Solo libreria standard di Python.
"""
import json
import os
import re
import sys
import threading
import time
import unicodedata

BASE = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE, "dati")
META_FILE = os.path.join(DATA_DIR, "meta.json")
STD_FILE = os.path.join(DATA_DIR, "standard-ids.json")
SOURCES_FILE = os.path.join(BASE, "fonti.json")
LIMITLESS = os.environ.get("LIMITLESS_URL", "https://limitlesstcg.com").rstrip("/")
MAX_AGE = 14 * 86400

DEFAULT_SOURCES = {
    "_aiuto": "tornei_fissi = id dei tornei Limitless da usare sempre (515 = Mondiali 2026). "
              "Gli altri tornei importanti (Regionali, Internazionali, Special Event, LAIC...) "
              "si scelgono da soli: i piu' recenti con almeno 'min_giocatori' partecipanti.",
    "tornei_fissi": [515],
    "automatico": True,
    "min_giocatori": 1000,
    "max_tornei": 5,
    "giorni": 120,
    "formato": "standard",
    "parole_chiave": ["world", "regional", "international", "special event", "laic", "championship"],
}

# Mondiali 2026 (Limitless torneo 515): fotografia di partenza, usata finche'
# il primo aggiornamento online non riesce. Formato: nome|mazzi in cui compare|tipo
SNAPSHOT_NAME = "Mondiali 2026"
SNAPSHOT_DATE = "2026-08-28"
SNAPSHOT_DECKS = 143
SNAPSHOT_TXT = """Boss's Orders|129
Ultra Ball|124
Night Stretcher|122
Fezandipiti ex|113
Lillie's Determination|109
Poké Pad|102
Buddy-Buddy Poffin|97
Psychic Energy|95
Meowth ex|94
Special Red Card|66
Crispin|64
Unfair Stamp|64
Munkidori|63
Darkness Energy|58
Budew|54
Lillie's Clefairy ex|53
Fire Energy|50
Mega Kangaskhan ex|47
Latias ex|43
Dreepy|42
Drakloak|42
Dragapult ex|42
Dawn|38
Grass Energy|38
Telepathic Psychic Energy|37
Ciphermaniac's Codebreaking|37
Switch|36
Rare Candy|33
Area Zero Underdepths|33
Cyrano|31
Hilda|30
Shaymin|29
Moltres|29
Dunsparce|28
Dudunsparce|28
Energy Switch|28
Air Balloon|27
Rosa's Encouragement|26
Teal Mask Ogerpon ex|26
Chien-Pao|26
Crushing Hammer|25
Wellspring Mask Ogerpon ex|25
Risky Ruins|24
Secret Box|24
Team Rocket's Watchtower|24
Eri|23
Pokégear 3.0|23
Team Rocket's Petrel|22
Sacred Ash|21
Water Energy|20
Jamming Tower|19
Xerosic's Machinations|19
Hero's Cape|19
Iron Leaves ex|19
Fighting Energy|19
Metagross|19
Enriching Energy|17
Judge|17
Jumbo Ice Cream|17
Handheld Fan|17
Abra|16
Kadabra|16
Alakazam|16
Genesect|16
Patrat|16
Wondrous Patch|16
Lana's Aid|15
Pecharunt ex|15
Festival Grounds|14
Duskull|13
Dusknoir|13
Mist Energy|13
Lightning Energy|13
Psyduck|13
Kieran|13
Dusclops|12
Growing Grass Energy|12
Prime Catcher|12
Raging Bolt ex|12
Glass Trumpet|12
N's Zorua|12
N's Zoroark ex|12
N's Zekrom|12
Black Belt's Training|12
N's PP Up|12
Bug Catching Set|12
Lillie's Pearl|12
Tool Scrapper|12
Rellor|12
Rabsca|12
Lumiose City|11
Binding Mochi|11
Torchic|11
Combusken|11
Blaziken ex|11
Slowpoke|11
Slowking|11
Kyurem|11
Academy at Night|11
Yveltal|10
N's Castle|10
Pecharunt|10
N's Reshiram|10
Boomerang Energy|10
Team Rocket's Factory|9
Forest of Vitality|9
Prism Energy|9
Brock's Scouting|9
Brave Bangle|9
Battle Cage|8
Dwebble|8
Crustle|8
Spiky Energy|8
Tatsugiri|8
Flutter Mane|8
Zeraora|8
Annihilape|8
Beldum|8
Metang|8
Drilbur|8
Mega Excadrill ex|8
Genesect ex|8
Mega Skarmory ex|8
Metal Energy|8
Enhanced Hammer|7
Lucky Helmet|7
Pokémon Center Lady|7
N's Darumaka|7
N's Darmanitan|7
Nighttime Mine|7
N's Plan|7
Passimian|7
Iron Crown ex|6
Dudunsparce ex|6
Applin|6
Dipplin|6
Paldean Tauros|6
Grookey|6
Thwackey|6
Goldeen|6
Seaking|6
Gladion's Final Battle|6
Dedenne|5
Transformation Tome|5
Elgyem|5
Bloodmoon Ursaluna ex|5
Chi-Yu|5
Surfer|5
Gwynn|4
Dusk Ball|4
Fan Rotom|4
Energy Recycler|4
Gravity Mountain|4
Buneary|4
Mega Lopunny ex|4
Rust Syndicate Grunt|3
Energy Retrieval|3
Powerglass|3
Team Rocket's Transceiver|3
Bronzor|3
Bronzong|3
Wally's Compassion|3
Prism Tower|3"""

state = {"running": False, "msg": "", "error": ""}
_lock = threading.Lock()


# ------------------------------------------------------------ utilita'
def fold(s):
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    s = s.replace("’", "'").replace("`", "'")
    s = re.sub(r"^basic ", "", s.strip())
    return re.sub(r"\s+", " ", s)


def _html_unescape(s):
    import html
    return html.unescape(s)


def snapshot():
    cards = {}
    for line in SNAPSHOT_TXT.splitlines():
        if "|" in line:
            n, d = line.rsplit("|", 1)
            cards[fold(n)] = {"d": int(d), "n": n}
    return {"updated": 0, "origin": "snapshot", "decks": SNAPSHOT_DECKS,
            "sources": [{"id": 515, "name": SNAPSHOT_NAME, "date": SNAPSHOT_DATE,
                         "decks": SNAPSHOT_DECKS}],
            "cards": cards}


def load_meta():
    try:
        with open(META_FILE, "r", encoding="utf-8") as f:
            m = json.load(f)
        if m.get("cards"):
            return m
    except Exception:
        pass
    return snapshot()


def meta_age(m=None):
    m = m or load_meta()
    u = m.get("updated") or 0
    return (time.time() - u) if u else 10 ** 9


def load_sources():
    try:
        with open(SOURCES_FILE, "r", encoding="utf-8") as f:
            cfg = json.load(f)
        out = dict(DEFAULT_SOURCES)
        out.update({k: v for k, v in cfg.items() if not k.startswith("_")})
        return out
    except FileNotFoundError:
        try:
            with open(SOURCES_FILE, "w", encoding="utf-8") as f:
                json.dump(DEFAULT_SOURCES, f, ensure_ascii=False, indent=2)
        except Exception:
            pass
    except Exception:
        pass
    return dict(DEFAULT_SOURCES)


# ------------------------------------------------------------ rete
def fetch(url, timeout=180):
    import gzip
    import ssl
    import urllib.request
    try:
        import certifi
        ctx = ssl.create_default_context(cafile=certifi.where())
    except Exception:
        ctx = ssl.create_default_context()
    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (compatible; ScannerPokemonLocale/3.0; uso personale, 1 aggiornamento ogni 14 giorni)",
        "Accept": "text/html,application/json",
        "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
        data = r.read()
        if r.headers.get("Content-Encoding") == "gzip":
            data = gzip.decompress(data)
    return data.decode("utf-8", "replace")


# ------------------------------------------------------------ parsing Limitless
ROW_RE = re.compile(r"<tr\s+([^>]*data-date=[^>]*)>(.*?)</tr>", re.S)
ATTR_RE = re.compile(r'data-([a-z]+)="([^"]*)"')
HREF_RE = re.compile(r'href="/tournaments/(\d+)"')


def parse_tournaments(html):
    out = []
    for attrs, inner in ROW_RE.findall(html):
        a = {k: _html_unescape(v) for k, v in ATTR_RE.findall(attrs)}
        m = HREF_RE.search(inner)
        if not m:
            continue
        try:
            players = int(a.get("players") or 0)
        except ValueError:
            players = 0
        out.append({"id": int(m.group(1)), "name": a.get("name", ""), "date": a.get("date", ""),
                    "format": a.get("format", ""), "players": players})
    return out


DECK_SPLIT = '<div class="tournament-decklist">'
CARD_RE = re.compile(
    r'class="decklist-card"[^>]*?data-type="([^"]*)"[^>]*?data-name="([^"]*)"'
    r'.*?<span class="card-count">\s*(\d+)\s*</span>', re.S)


def parse_decklists(html):
    """-> (numero mazzi, {nome normalizzato: {'d': mazzi, 'n': nome}})"""
    parts = html.split(DECK_SPLIT)[1:]
    cards = {}
    for deck in parts:
        seen = set()
        for _type, name, _n in CARD_RE.findall(deck):
            name = _html_unescape(name)
            k = fold(name)
            if k and k not in seen:
                seen.add(k)
                c = cards.setdefault(k, {"d": 0, "n": name})
                c["d"] += 1
    return len(parts), cards


def pick_tournaments(cfg, listing):
    fixed = [int(x) for x in cfg.get("tornei_fissi", [])]
    chosen = list(fixed)
    if cfg.get("automatico", True):
        cutoff = time.strftime("%Y-%m-%d", time.gmtime(time.time() - int(cfg.get("giorni", 120)) * 86400))
        kws = [k.lower() for k in cfg.get("parole_chiave", [])]
        extra = []
        for t in listing:
            if t["id"] in chosen or t["format"] != cfg.get("formato", "standard"):
                continue
            if t["date"] < cutoff:
                continue
            big = t["players"] >= int(cfg.get("min_giocatori", 1000))
            named = any(k in t["name"].lower() for k in kws)
            if big and named:
                extra.append(t)
        extra.sort(key=lambda t: t["date"], reverse=True)
        chosen += [t["id"] for t in extra[: int(cfg.get("max_tornei", 5))]]
    return chosen


# ------------------------------------------------------------ aggiornamento
def _set(msg, err=""):
    state["msg"], state["error"] = msg, err


def update(log=print):
    """Scarica, conta, salva. Ritorna True se ha aggiornato qualcosa."""
    with _lock:
        if state["running"]:
            return False
        state["running"] = True
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        cfg = load_sources()
        _set("Leggo l'elenco dei tornei…")
        listing = []
        try:
            listing = parse_tournaments(fetch(f"{LIMITLESS}/tournaments?show=100"))
        except Exception as e:
            log(f"[meta] elenco tornei non letto: {e}")
        ids = pick_tournaments(cfg, listing)
        names = {t["id"]: t for t in listing}
        total_decks, agg, sources = 0, {}, []
        for i, tid in enumerate(ids):
            t = names.get(tid, {})
            label = t.get("name") or ("Mondiali 2026" if tid == 515 else f"Torneo {tid}")
            _set(f"Scarico i mazzi: {label} ({i + 1}/{len(ids)})…")
            try:
                n, cards = parse_decklists(fetch(f"{LIMITLESS}/tournaments/{tid}/decklists"))
            except Exception as e:
                log(f"[meta] torneo {tid} saltato: {e}")
                continue
            if n < 5 or len(cards) < 20:
                log(f"[meta] torneo {tid}: pagina inattesa ({n} mazzi), saltato")
                continue
            total_decks += n
            for k, c in cards.items():
                a = agg.setdefault(k, {"d": 0, "n": c["n"]})
                a["d"] += c["d"]
            sources.append({"id": tid, "name": label, "date": t.get("date", ""), "decks": n})
            log(f"[meta] {label}: {n} mazzi, {len(cards)} carte diverse")
            time.sleep(3)  # gentile col sito
        if not sources:
            _set("Aggiornamento non riuscito: uso gli ultimi dati disponibili.",
                 "Limitless non raggiungibile o cambiato")
            return False
        _set("Salvo i dati…")
        meta = {"updated": time.time(), "origin": "limitless", "decks": total_decks,
                "sources": sources, "cards": agg}
        tmp = META_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False)
        os.replace(tmp, META_FILE)
        _set(f"Aggiornato: {total_decks} mazzi da {len(sources)} tornei.")
        return True
    except Exception as e:
        _set("Aggiornamento non riuscito.", str(e))
        return False
    finally:
        state["running"] = False


def maybe_update(log=print):
    if meta_age() > MAX_AGE:
        return update(log)
    return False


def start_scheduler(log=print):
    """Controlla all'avvio e poi ogni 6 ore se sono passati 14 giorni."""
    def loop():
        time.sleep(20)  # prima lascia partire il resto
        while True:
            try:
                maybe_update(log)
            except Exception as e:
                log(f"[meta] {e}")
            time.sleep(6 * 3600)
    threading.Thread(target=loop, daemon=True).start()


# ------------------------------------------------------------ livelli
def level_of(pct, in_meta):
    if pct >= 25:
        return "staple"
    if pct >= 5:
        return "played"
    if in_meta:
        return "niche"
    return "none"


def info(meta, en_name):
    """Valutazione di una carta dal suo nome inglese."""
    total = max(1, meta.get("decks") or 1)
    c = (meta.get("cards") or {}).get(fold(en_name))
    if not c:
        return {"level": "none", "pct": 0, "decks": 0}
    pct = round(100.0 * c["d"] / total, 1)
    return {"level": level_of(pct, True), "pct": pct, "decks": c["d"]}


def status():
    m = load_meta()
    age = meta_age(m)
    return {"origin": m.get("origin"), "updated": m.get("updated") or 0,
            "ageDays": None if age >= 10 ** 9 else round(age / 86400, 1),
            "due": age > MAX_AGE, "decks": m.get("decks"), "sources": m.get("sources", []),
            "cards": len(m.get("cards", {})), "running": state["running"],
            "msg": state["msg"], "error": state["error"]}


if __name__ == "__main__":
    if "--stato" in sys.argv:
        print(json.dumps(status(), ensure_ascii=False, indent=2))
    else:
        ok = update()
        print("Fatto." if ok else "Nessun aggiornamento: " + (state["error"] or state["msg"]))
        sys.exit(0 if ok else 1)
