#!/usr/bin/env python3
"""Serveur local de vesuvius-lectiones.

Bibliothèque standard uniquement. Lancement : python3 serveur.py [PORT]  (défaut 8358, ou variable LECTIONES_PORT)
Les données sont des fichiers JSON sous data/, un fichier par objet, pour que
Git fusionne sans peine le travail de plusieurs membres.
"""

import argparse
import base64
import errno
import glob
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import io
import zipfile
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

RACINE = Path(__file__).resolve().parent
DATA = RACINE / "data"
IMAGES = RACINE / "images"
WEB = RACINE / "web"
COLLECTIONS = ("images", "signes", "preuves", "rangees", "projet", "lignes", "propositions")
ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
EXT_IMAGES = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
TAILLE_MAX = 200 * 1024 * 1024

# --- Opus 5.5 via la CLI Claude Code, sur l'abonnement de chaque membre ---
MODELE_OPUS = "claude-opus-5-5"
EFFORTS = ("low", "medium", "high", "xhigh", "max")
DELAI_OPUS = 30 * 60  # secondes


def trouver_claude():
    """Chemin de la CLI : LECTIONES_CLAUDE, sinon `claude` dans le PATH ou aux emplacements
    d'installation habituels, sinon la copie fournie avec l'application de bureau Claude."""
    candidats = [os.environ.get("LECTIONES_CLAUDE"), shutil.which("claude")]
    maison = Path.home()
    candidats += [str(maison / ".local/bin/claude"), str(maison / ".claude/local/claude"),
                  "/opt/homebrew/bin/claude", "/usr/local/bin/claude"]
    for c in candidats:
        if c and os.path.isfile(c) and os.access(c, os.X_OK):
            return c
    embarques = glob.glob(str(maison / "Library/Application Support/Claude*/claude-code/*/*/claude.app/Contents/MacOS/claude"))
    def version(chemin):
        m = re.search(r"/claude-code/(\d+(?:\.\d+)*)/", chemin)
        return tuple(int(x) for x in m.group(1).split(".")) if m else ()
    embarques.sort(key=lambda c: (version(c), os.path.getmtime(c)), reverse=True)
    return embarques[0] if embarques else None


def env_claude():
    """Environnement propre pour la CLI : pas de clé d'API (l'abonnement est obligatoire)
    ni les variables d'une éventuelle session Claude Code parente."""
    env = dict(os.environ)
    for k in list(env):
        if k in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT"):
            env.pop(k)
        elif (k.startswith("CLAUDE_CODE_") or k.startswith("CLAUDE_AGENT_SDK")) and k != "CLAUDE_CODE_OAUTH_TOKEN":
            env.pop(k)
    return env


def etat_claude():
    chemin = trouver_claude()
    if not chemin:
        return {"chemin": None, "connecte": False, "message": "CLI Claude Code introuvable."}
    etat = {"chemin": chemin, "connecte": False}
    try:
        v = subprocess.run([chemin, "--version"], capture_output=True, text=True, timeout=30, env=env_claude(), cwd=tempfile.gettempdir())
        etat["version"] = v.stdout.strip()
        a = subprocess.run([chemin, "auth", "status"], capture_output=True, text=True, timeout=30, env=env_claude(), cwd=tempfile.gettempdir())
        info = json.loads(a.stdout or "{}")
        etat.update({"connecte": bool(info.get("loggedIn")), "methode": info.get("authMethod"),
                     "abonnement": info.get("subscriptionType") or info.get("subscription")})
        if os.environ.get("CLAUDE_CODE_OAUTH_TOKEN"):
            etat["connecte"] = True
            etat["methode"] = etat.get("methode") or "jeton d'abonnement (CLAUDE_CODE_OAUTH_TOKEN)"
    except (OSError, subprocess.SubprocessError, json.JSONDecodeError) as e:
        etat["message"] = f"Impossible d'interroger la CLI : {e}"
    return etat


def extraire_json(texte):
    """Premier objet JSON d'un texte (éventuellement dans un bloc ```json)."""
    if not texte:
        return None
    m = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", texte, re.S)
    for bloc in ([m.group(1)] if m else []) + [texte[texte.find("{"):texte.rfind("}") + 1]]:
        try:
            return json.loads(bloc)
        except (json.JSONDecodeError, ValueError):
            continue
    return None


def appeler_opus(demande, auteur_nom):
    chemin = trouver_claude()
    if not chemin:
        raise RuntimeError("CLI Claude Code introuvable : installez Claude Code puis connectez-vous (voir l'onglet Opus).")
    effort = demande.get("effort") if demande.get("effort") in EFFORTS else "high"
    dossier = tempfile.mkdtemp(prefix="lectiones-opus-")
    try:
        noms = []
        for im in demande.get("images", [])[:40]:
            nom = re.sub(r"[^A-Za-z0-9._-]+", "_", im.get("nom", "image.png"))[:80]
            if not nom.endswith(".png"):
                nom += ".png"
            donnees = im.get("donnees", "")
            donnees = donnees.split(",", 1)[1] if donnees.startswith("data:") else donnees
            Path(dossier, nom).write_bytes(base64.b64decode(donnees))
            noms.append(nom)
        cmd = [chemin, "-p", "--model", MODELE_OPUS, "--effort", effort, "--output-format", "json",
               "--no-session-persistence", "--strict-mcp-config", "--tools", "Read", "--allowedTools", "Read",
               "--system-prompt", demande.get("systeme", "")]
        if demande.get("schema"):
            cmd += ["--json-schema", json.dumps(demande["schema"], ensure_ascii=False)]
        debut = time.time()
        r = subprocess.run(cmd, input=demande.get("prompt", ""), capture_output=True, text=True,
                           timeout=DELAI_OPUS, env=env_claude(), cwd=dossier)
        duree = round(time.time() - debut, 1)
        try:
            sortie = json.loads(r.stdout)
        except json.JSONDecodeError:
            raise RuntimeError((r.stderr or r.stdout or f"code {r.returncode}").strip()[:2000])
        texte = sortie.get("result") or ""
        if sortie.get("is_error"):
            raise RuntimeError(texte or sortie.get("terminal_reason") or "erreur de la CLI")
        reponse = sortie.get("structured_output") or extraire_json(texte)
        return {
            "modele": MODELE_OPUS, "effort": effort, "duree_s": duree,
            "cout_equivalent_usd": sortie.get("total_cost_usd"),
            "jetons": {k: (sortie.get("usage") or {}).get(k) for k in ("input_tokens", "output_tokens", "cache_read_input_tokens")},
            "images_envoyees": noms, "reponse": reponse, "brut": texte if reponse is None else "",
        }
    finally:
        shutil.rmtree(dossier, ignore_errors=True)


def paquet_opus(demande, oid):
    """ZIP à ouvrir comme dossier dans une session Claude Code (application de bureau)."""
    racine = f"lectiones-opus-{oid}"
    effort = demande.get("effort") if demande.get("effort") in EFFORTS else "high"
    images = []
    tampon = io.BytesIO()
    with zipfile.ZipFile(tampon, "w", zipfile.ZIP_DEFLATED) as z:
        for im in demande.get("images", [])[:40]:
            nom = re.sub(r"[^A-Za-z0-9._-]+", "_", im.get("nom", "image.png"))[:80]
            if not nom.endswith(".png"):
                nom += ".png"
            donnees = im.get("donnees", "")
            donnees = donnees.split(",", 1)[1] if donnees.startswith("data:") else donnees
            z.writestr(f"{racine}/images/{nom}", base64.b64decode(donnees))
            images.append(nom)
        consignes = f"""# Tâche : proposer des mots pour le papyrus

Ce dossier a été préparé par l'atelier Lectiones (appel `{oid}`). Il contient :

- `prompt.md` : la lecture de l'équipe, signe par signe, et la liste des images ;
- `images/` : {len(images)} découpe(s) d'images d'examen ;
- `schema.json` : le schéma JSON que doit respecter ta réponse.

## Ton rôle

{demande.get("systeme", "").strip()}

## Ce que tu dois faire

1. Lis `prompt.md` en entier.
2. Regarde chaque image du dossier `images/` avec l'outil Read avant de proposer quoi que ce soit.
3. Écris ta réponse dans le fichier `reponse.json` : un seul objet JSON conforme à `schema.json`, sans texte autour ni clé supplémentaire. Les identifiants de signes cités (champs `signe`) doivent être ceux donnés entre crochets dans `prompt.md`.
4. Vérifie que le fichier se lit (`python3 -m json.tool reponse.json`) et corrige-le si besoin.
5. Tu peux chercher sur le web pour vérifier une attestation ; sinon, écris « à vérifier ». Ne modifie aucun autre fichier du dossier.
6. Termine par un résumé de quelques lignes de tes propositions dans la conversation.
"""
        lisez = f"""# Faire tourner cette demande dans Claude Code (application de bureau)

1. Décompressez ce fichier : vous obtenez le dossier `{racine}`.
2. Dans l'application Claude, onglet **Code**, ouvrez une nouvelle session sur ce dossier.
3. Choisissez le modèle **Opus 5.5** (effort conseillé : {effort}).
4. Envoyez le message : « Fais la tâche décrite dans CLAUDE.md. »
5. Quand Claude a écrit `reponse.json`, revenez dans l'atelier, onglet **Opus 5.5** : l'appel du {datetime.now().strftime("%d/%m/%Y %H:%M")} est « en attente de réponse ». Cliquez « Importer la réponse » et choisissez `reponse.json` (ou collez son contenu).

`CLAUDE.md` est lu automatiquement par Claude Code : il contient le rôle et les règles données à Opus.
"""
        z.writestr(f"{racine}/CLAUDE.md", consignes)
        z.writestr(f"{racine}/LISEZ-MOI.md", lisez)
        z.writestr(f"{racine}/prompt.md", demande.get("prompt", ""))
        z.writestr(f"{racine}/schema.json", json.dumps(demande.get("schema") or {}, ensure_ascii=False, indent=2))
    return f"{racine}.zip", tampon.getvalue(), images, effort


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
        if p == "/api/opus/etat":
            return self.envoyer_json(etat_claude())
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
        if p == "/api/opus/paquet":
            try:
                demande = self.corps_json()
            except (json.JSONDecodeError, ValueError):
                return self.erreur(400, "JSON invalide")
            oid = demande.get("id", "")
            if not ID_RE.match(oid):
                return self.erreur(400, "identifiant invalide")
            try:
                nom, contenu, images, effort = paquet_opus(demande, oid)
            except ValueError as e:
                return self.erreur(400, f"image illisible : {e}")
            fiche = {
                "id": oid, "date": datetime.now(timezone.utc).isoformat(timespec="seconds"), "auteur": auteur(),
                "mode": "paquet", "en_attente": True, "modele": MODELE_OPUS, "effort": effort,
                "rangees": demande.get("rangees", []), "consigne": demande.get("consigne", ""),
                "prompt": demande.get("prompt", ""), "systeme": demande.get("systeme", ""),
                "sources_images": demande.get("sources_images", []), "images_envoyees": images,
                "reponse": None, "brut": "", "statuts": {},
            }
            ecrire_objet("propositions", oid, fiche)
            return self.envoyer_json({"fiche": fiche, "nom": nom, "zip": base64.b64encode(contenu).decode()})
        if p == "/api/opus":
            try:
                demande = self.corps_json()
            except (json.JSONDecodeError, ValueError):
                return self.erreur(400, "JSON invalide")
            oid = demande.get("id", "")
            if not ID_RE.match(oid):
                return self.erreur(400, "identifiant invalide")
            try:
                resultat = appeler_opus(demande, auteur())
            except subprocess.TimeoutExpired:
                return self.erreur(504, f"Opus n'a pas répondu en {DELAI_OPUS // 60} minutes.")
            except (RuntimeError, OSError, ValueError) as e:
                return self.erreur(502, str(e))
            fiche = {
                "id": oid, "date": datetime.now(timezone.utc).isoformat(timespec="seconds"), "auteur": auteur(),
                "rangees": demande.get("rangees", []), "consigne": demande.get("consigne", ""),
                "prompt": demande.get("prompt", ""), "systeme": demande.get("systeme", ""),
                "sources_images": demande.get("sources_images", []),
                **resultat, "statuts": {},
            }
            return self.envoyer_json(ecrire_objet("propositions", oid, fiche))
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
