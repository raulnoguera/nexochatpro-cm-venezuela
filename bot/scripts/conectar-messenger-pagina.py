#!/usr/bin/env python3
"""Conecta OTRA página de Facebook (p. ej. CM Maracay) a Chatwoot como bandeja de Messenger.
No toca .env (META_PAGE_ID / META_PAGE_TOKEN siguen siendo los de Master Cauchos): el token de la página
solo se entrega a Chatwoot, que lo guarda en su base de datos. Nada de lo que escribas se muestra en pantalla.
Se suscribe SOLO a mensajes (no a 'feed'): el bot de comentarios maneja una sola página y respondería con el token equivocado.
Uso (en el servidor): python3 /opt/nexochatpro/bot/conectar-messenger-pagina.py "Messenger CM Maracay"
"""
import getpass, json, sys, urllib.parse, urllib.request, urllib.error

APP_ID = "1652089316559570"
G = "https://graph.facebook.com/v23.0"
ENV = "/opt/nexochatpro/bot/.env"
CAMPOS = "messages,messaging_postbacks,message_deliveries,message_reads,message_echoes"
NOMBRE = sys.argv[1] if len(sys.argv) > 1 else "Messenger CM Maracay"

def env(clave):
    for l in open(ENV).read().splitlines():
        if l.startswith(clave + "="):
            return l.split("=", 1)[1].strip().strip('"')
    raise SystemExit(f"Falta {clave} en .env")

def llamar(metodo, url, datos=None, token=None, json_body=None, cabeceras=None):
    cuerpo = None
    if datos and metodo == "GET":
        url += ("&" if "?" in url else "?") + urllib.parse.urlencode(datos)
    elif datos:
        cuerpo = urllib.parse.urlencode(datos).encode()
    elif json_body is not None:
        cuerpo = json.dumps(json_body).encode()
    req = urllib.request.Request(url, data=cuerpo, method=metodo)
    if token:
        req.add_header("Authorization", "Bearer " + token)
    for k, v in (cabeceras or {}).items():
        req.add_header(k, v)
    if json_body is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            err = json.loads(e.read())
        except Exception:
            err = {}
        msg = (err.get("error") or {}).get("message") if isinstance(err.get("error"), dict) else err.get("message") or err.get("error") or e.code
        raise SystemExit(f"Error {e.code} en {metodo} {url.split('?')[0]}: {msg}")

secreto = env("META_APP_SECRET")
pagina_mc = env("META_PAGE_ID")
cw_url = "https://crm.nexochatpro.cloud"
cw_cab = {"api-access-token": env("CHATWOOT_TOKEN")}
cuenta = env("CHATWOOT_ACCOUNT_ID")

print("Conectar otra página de Facebook como bandeja de Messenger\n")
corto = getpass.getpass("1) Token de usuario del Explorador de la API de Graph (oculto): ").strip()
largo = llamar("GET", G + "/oauth/access_token", {"grant_type": "fb_exchange_token", "client_id": APP_ID, "client_secret": secreto, "fb_exchange_token": corto})["access_token"]
paginas = llamar("GET", G + "/me/accounts", {"fields": "id,name,access_token", "limit": "50"}, token=largo).get("data", [])
paginas = [p for p in paginas if p["id"] != pagina_mc]
if not paginas:
    raise SystemExit("El token no da acceso a ninguna página distinta de la de Master Cauchos. Al generarlo, elige la página de CM Maracay.")
for i, p in enumerate(paginas, 1):
    print(f"   {i}) {p['name']}  (id {p['id']})")
pag = paginas[int(input("   ¿Cuál página conectamos? Número: ")) - 1]
print(f"   Página elegida: {pag['name']}\n")

ya = llamar("GET", f"{cw_url}/api/v1/accounts/{cuenta}/inboxes", cabeceras=cw_cab).get("payload", [])
if any(i.get("name") == NOMBRE for i in ya):
    raise SystemExit(f"Ya existe una bandeja llamada «{NOMBRE}». No se crea otra.")

print(f"2) Creando la bandeja «{NOMBRE}» en Chatwoot...")
r = llamar("POST", f"{cw_url}/api/v1/accounts/{cuenta}/callbacks/register_facebook_page", cabeceras=cw_cab,
           json_body={"page_id": pag["id"], "page_access_token": pag["access_token"], "user_access_token": largo, "inbox_name": NOMBRE})
print("   Bandeja creada. ID:", r.get("id"))

print("3) Suscribiendo la página SOLO a mensajes (sin comentarios)...")
print("   ", llamar("POST", f"{G}/{pag['id']}/subscribed_apps", {"subscribed_fields": CAMPOS}, token=pag["access_token"]))
sus = llamar("GET", f"{G}/{pag['id']}/subscribed_apps", token=pag["access_token"]).get("data", [])
print("   Campos suscritos:", [a.get("subscribed_fields") for a in sus])
print("\nListo. Falta: agregar a Nexo como colaborador de la bandeja y sumarla al bot (lo hace Claude con tu visto bueno).")
