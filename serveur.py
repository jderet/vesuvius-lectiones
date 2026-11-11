#!/usr/bin/env python3
"""Serveur local de vesuvius-lectiones.

Bibliothèque standard uniquement. Lancement : python3 serveur.py [PORT]  (défaut 8358, ou variable LECTIONES_PORT)
Les données sont des fichiers JSON sous data/, un fichier par objet, pour que
Git fusionne sans peine le travail de plusieurs membres.
"""

import argparse
import errno
import json
import mimetypes
import os
import re
import subprocess
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

RACINE = Path(__file__).resolve().parent
DATA = RACINE / "data"
IMAGES = RACINE / "images"
WEB = RACINE / "web"
COLLECTIONS = ("images", "signes", "preuves", "rangees", "projet", "lignes")
ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
EXT_IMAGES = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
TAILLE_MAX = 200 * 1024 * 1024


def git(*args, verifier=False):
    r = subprocess.run(["git", *args], cwd=RACINE, capture_output=True, text=True)
    if verifier and r.returncode != 0:
        raise RuntimeError((r.stderr or r.stdout).strip())
    return r


def auteur():
    nom = git("config", "user.name").stdout.strip()
    return nom or "inconnu"


def lire_collection(nom):
    dossier = DATA / nom
    objets = []
    if dossier.is_dir():
        for f in sorted(dossier.glob("*.json")):
            try:
                objets.append(json.loads(f.read_text(encoding="utf-8")))
            except json.JSONDecodeError as e:
                objets.append({"id": f.stem, "_erreur": f"JSON illisible ({e}) — conflit Git non résolu ?"})
    return objets


def ecrire_objet(nom, oid, obj):
    obj["id"] = oid
    dossier = DATA / nom
    dossier.mkdir(parents=True, exist_ok=True)
    texte = json.dumps(obj, ensure_ascii=False, indent=2) + "\n"
    (dossier / f"{oid}.json").write_text(texte, encoding="utf-8")
    return obj


def nom_fichier_sur(nom):
    p = Path(nom)
    ext = p.suffix.lower()
    base = re.sub(r"[^A-Za-z0-9._-]+", "_", p.stem).strip("._") or "image"
    return base[:80], ext


class Gestionnaire(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.command, self.path))

    # --- utilitaires ---
    def envoyer_json(self, obj, code=200):
        corps = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corps)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(corps)

    def erreur(self, code, message):
        self.envoyer_json({"erreur": message}, code)

    def corps_brut(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > TAILLE_MAX:
            raise ValueError("fichier trop volumineux")
        return self.rfile.read(n)

    def corps_json(self):
        return json.loads(self.corps_brut() or b"{}")

    def origine_locale(self):
        # Refuse les requêtes d'écriture venues d'un autre site (CSRF).
        origine = self.headers.get("Origin")
        if not origine:
            return True
        hote = urlparse(origine).hostname
        return hote in ("127.0.0.1", "localhost", "::1")

    def servir_fichier(self, chemin: Path, base: Path):
        try:
            chemin = chemin.resolve()
            chemin.relative_to(base.resolve())
        except (ValueError, OSError):
            return self.erreur(404, "introuvable")
        if not chemin.is_file():
            return self.erreur(404, "introuvable")
        type_ = mimetypes.guess_type(chemin.name)[0] or "application/octet-stream"
        if chemin.suffix == ".js":
            type_ = "text/javascript"
        donnees = chemin.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", type_)
        self.send_header("Content-Length", str(len(donnees)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(donnees)

    # --- routes ---
    def do_GET(self):
        url = urlparse(self.path)
        p = unquote(url.path)
        q = parse_qs(url.query)
        if p == "/" or p == "/index.html":
            return self.servir_fichier(WEB / "index.html", WEB)
        if p.startswith("/web/"):
            return self.servir_fichier(WEB / p[len("/web/"):], WEB)
        if p.startswith("/images/"):
            return self.servir_fichier(IMAGES / p[len("/images/"):], IMAGES)
        if p == "/api/etat":
            return self.envoyer_json({
                "auteur": auteur(),
                "commit": git("rev-parse", "--short", "HEAD").stdout.strip(),
                "modifie": bool(git("status", "--porcelain", "data").stdout.strip()),
                **{c: lire_collection(c) for c in COLLECTIONS},
            })
        if p == "/api/historique":
            coll = (q.get("collection") or [""])[0]
            oid = (q.get("id") or [""])[0]
            if coll not in COLLECTIONS or not ID_RE.match(oid):
                return self.erreur(400, "paramètres invalides")
            r = git("log", "--follow", "--format=%h%x1f%an%x1f%aI%x1f%s", "--", f"data/{coll}/{oid}.json")
            entrees = []
            for ligne in r.stdout.splitlines():
                h, a, d, s = (ligne.split("\x1f") + ["", "", "", ""])[:4]
                entrees.append({"commit": h, "auteur": a, "date": d, "message": s})
            return self.envoyer_json(entrees)
        if p == "/api/historique/version":
            coll = (q.get("collection") or [""])[0]
            oid = (q.get("id") or [""])[0]
            commit = (q.get("commit") or [""])[0]
            if coll not in COLLECTIONS or not ID_RE.match(oid) or not re.match(r"^[0-9a-f]{4,40}$", commit):
                return self.erreur(400, "paramètres invalides")
            r = git("show", f"{commit}:data/{coll}/{oid}.json")
            if r.returncode != 0:
                return self.erreur(404, "version introuvable")
            try:
                return self.envoyer_json(json.loads(r.stdout))
            except json.JSONDecodeError:
                return self.erreur(500, "version illisible")
        if p == "/api/git/etat":
            r = git("status", "--porcelain=v1", "--branch")
            lignes = r.stdout.splitlines()
            return self.envoyer_json({
                "branche": lignes[0][3:] if lignes else "",
                "modifications": lignes[1:],
            })
        return self.erreur(404, "introuvable")

    def do_PUT(self):
        if not self.origine_locale():
            return self.erreur(403, "origine refusée")
        parties = unquote(urlparse(self.path).path).strip("/").split("/")
        if len(parties) == 3 and parties[0] == "api" and parties[1] in COLLECTIONS and ID_RE.match(parties[2]):
            try:
                obj = self.corps_json()
            except json.JSONDecodeError:
                return self.erreur(400, "JSON invalide")
            if not isinstance(obj, dict):
                return self.erreur(400, "objet attendu")
            return self.envoyer_json(ecrire_objet(parties[1], parties[2], obj))
        return self.erreur(404, "introuvable")

    def do_DELETE(self):
        if not self.origine_locale():
            return self.erreur(403, "origine refusée")
        parties = unquote(urlparse(self.path).path).strip("/").split("/")
        if len(parties) == 3 and parties[0] == "api" and parties[1] in COLLECTIONS and ID_RE.match(parties[2]):
            f = DATA / parties[1] / f"{parties[2]}.json"
            if f.exists():
                f.unlink()
            return self.envoyer_json({"supprime": parties[2]})
        return self.erreur(404, "introuvable")

    def do_POST(self):
        if not self.origine_locale():
            return self.erreur(403, "origine refusée")
        url = urlparse(self.path)
        p = unquote(url.path)
        q = parse_qs(url.query)
        if p == "/api/televerser":
            base, ext = nom_fichier_sur((q.get("nom") or ["image.png"])[0])
            if ext not in EXT_IMAGES:
                return self.erreur(400, f"format non affichable par le navigateur : {ext or '?'} (PNG, JPEG, WebP)")
            try:
                donnees = self.corps_brut()
            except ValueError as e:
                return self.erreur(413, str(e))
            IMAGES.mkdir(exist_ok=True)
            cible = IMAGES / f"{base}{ext}"
            i = 2
            while cible.exists():
                cible = IMAGES / f"{base}-{i}{ext}"
                i += 1
            cible.write_bytes(donnees)
            return self.envoyer_json({"fichier": f"images/{cible.name}"})
        if p == "/api/git/enregistrer":
            try:
                message = (self.corps_json().get("message") or "").strip() or "Mise à jour des lectures"
                git("add", "data", "images", verifier=True)
                r = git("commit", "-m", message)
                if r.returncode != 0 and "nothing to commit" not in r.stdout + r.stderr:
                    raise RuntimeError((r.stderr or r.stdout).strip())
                return self.envoyer_json({"ok": True, "sortie": (r.stdout + r.stderr).strip()})
            except RuntimeError as e:
                return self.erreur(500, str(e))
        if p == "/api/git/synchroniser":
            try:
                if git("status", "--porcelain", "data", "images").stdout.strip():
                    return self.erreur(409, "Des modifications ne sont pas enregistrées : enregistrez-les d'abord.")
                r1 = git("pull", "--rebase")
                if r1.returncode != 0:
                    return self.erreur(409, "Échec du pull (conflit ?). À résoudre dans un terminal :\n" + (r1.stderr or r1.stdout))
                r2 = git("push")
                if r2.returncode != 0:
                    return self.erreur(500, "Échec du push :\n" + (r2.stderr or r2.stdout))
                return self.envoyer_json({"ok": True, "sortie": (r1.stdout + r1.stderr + r2.stdout + r2.stderr).strip()})
            except RuntimeError as e:
                return self.erreur(500, str(e))
        return self.erreur(404, "introuvable")


def main():
    defaut = os.environ.get("LECTIONES_PORT", "8358")
    ap = argparse.ArgumentParser(
        description="Atelier vesuvius-lectiones",
        epilog="Port : argument, sinon --port, sinon variable LECTIONES_PORT, sinon 8358. 0 = un port libre au hasard.")
    ap.add_argument("port_pos", nargs="?", type=int, metavar="PORT", help="port d'écoute (ex. 9000)")
    ap.add_argument("--port", type=int, default=None, help=f"port d'écoute (défaut : {defaut})")
    args = ap.parse_args()
    try:
        port = args.port_pos if args.port_pos is not None else args.port if args.port is not None else int(defaut)
    except ValueError:
        ap.error(f"LECTIONES_PORT invalide : {defaut!r}")
    if not 0 <= port <= 65535:
        ap.error(f"port hors limites : {port} (0 à 65535)")
    for c in COLLECTIONS:
        (DATA / c).mkdir(parents=True, exist_ok=True)
    try:
        serveur = ThreadingHTTPServer(("127.0.0.1", port), Gestionnaire)
    except OSError as e:
        if e.errno in (errno.EADDRINUSE, errno.EACCES):
            raison = "déjà utilisé" if e.errno == errno.EADDRINUSE else "réservé (choisissez un port au-dessus de 1024)"
            sys.exit(f"Le port {port} est {raison}. Choisissez-en un autre, par exemple :\n"
                     f"  python3 serveur.py {port + 1 if port >= 1024 else 9000}\n"
                     f"ou laissez le système en choisir un libre : python3 serveur.py 0")
        raise
    port = serveur.server_address[1]
    print(f"vesuvius-lectiones : http://127.0.0.1:{port}  (Ctrl+C pour arrêter)", flush=True)
    try:
        serveur.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
