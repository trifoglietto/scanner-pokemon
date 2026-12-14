#!/usr/bin/env python3
"""
Prepara i file statici della webapp (cartella data/):
  cards-<lingua>.json, sets-<lingua>.json  - elenco carte (da TCGdex)
  standard-ids.json                         - carte legali in Standard
  meta.json                                 - carte giocate (da Limitless: Mondiali + tornei grandi)
Da lanciare ogni tanto (o in automatico ogni 14 giorni, vedi .github/workflows).
Solo libreria standard di Python 3.8+.   Uso:  python build_data.py [--solo-meta]
"""
import json
import os
import sys

import meta

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "data")
API = os.environ.get("TCGDEX_API", "https://api.tcgdex.net/v2").rstrip("/")
LANGS = ["it", "en", "fr", "de", "es", "pt"]

meta.DATA_DIR = OUT
meta.META_FILE = os.path.join(OUT, "meta.json")
meta.SOURCES_FILE = os.path.join(BASE, "fonti.json")


def get_json(url, tries=3):
    import time
    last = None
    for _ in range(tries):
        try:
            return json.loads(meta.fetch(url, 240))
        except Exception as e:
            last = e
            time.sleep(2)
    raise last


def dump(name, obj):
    tmp = os.path.join(OUT, name + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, os.path.join(OUT, name))
    print(f"  {name}: {os.path.getsize(os.path.join(OUT, name)) // 1024} KB")


def main():
    os.makedirs(OUT, exist_ok=True)
    if "--solo-meta" not in sys.argv:
        for lang in LANGS:
            print(f"Carte ({lang})...")
            sets = get_json(f"{API}/{lang}/sets")
            cards = get_json(f"{API}/{lang}/cards")
            if len(cards) < 500:
                sys.exit(f"Elenco {lang} troppo corto: stop.")
            dump(f"sets-{lang}.json", [{"id": s.get("id"), "name": s.get("name"), "cardCount": s.get("cardCount")} for s in sets])
            dump(f"cards-{lang}.json", [{k: c[k] for k in ("id", "localId", "name", "image") if k in c} for c in cards])
        print("Carte legali in Standard...")
        ids = [c["id"] for c in get_json(f"{API}/en/cards?legal.standard=true") if c.get("id")]
        if len(ids) < 500:
            sys.exit("Elenco Standard troppo corto: stop.")
        dump("standard-ids.json", ids)
    print("Carte giocate (Limitless)...")
    if meta.update():
        print("  meta.json aggiornato:", meta.state["msg"])
    else:
        print("  meta.json NON aggiornato:", meta.state["error"] or meta.state["msg"])
        if not os.path.exists(meta.META_FILE):
            with open(meta.META_FILE, "w", encoding="utf-8") as f:
                json.dump(meta.snapshot(), f, ensure_ascii=False, separators=(",", ":"))
            print("  creato meta.json di partenza (Mondiali 2026)")


if __name__ == "__main__":
    main()
