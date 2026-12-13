#!/bin/sh
# Copia los tokens de las cuentas de Instagram de Chatwoot a data/tokens_instagram.json ({ id de la cuenta: token })
# para el bot de comentarios. Chatwoot renueva esos tokens cada ~60 días: volver a ejecutar este script después de
# cada renovación o de conectar una cuenta nueva (en el servidor: /opt/nexochatpro/bot/exportar-tokens-instagram.sh).
set -e
OUT=/opt/nexochatpro/bot/data/tokens_instagram.json
TMP="$OUT.tmp"
docker exec chatwoot-postgres-1 psql -U postgres -d chatwoot -At -F '|' -c "select instagram_id, access_token from channel_instagram where access_token is not null and access_token <> ''" \
 | python3 -c "
import sys, json
d = {}
for l in sys.stdin:
    l = l.strip()
    if '|' in l:
        k, v = l.split('|', 1); d[k] = v
print(json.dumps(d))" > "$TMP"
grep -q '"' "$TMP" || { rm -f "$TMP"; echo "sin datos"; exit 1; }
chmod 600 "$TMP"; mv "$TMP" "$OUT"
echo "tokens de Instagram exportados: $(python3 -c "import json; print(len(json.load(open('$OUT'))))")"
# Facebook: token de cada página conectada como Messenger (comentarios de varias páginas)
OUTFB=/opt/nexochatpro/bot/data/tokens_facebook.json
docker exec chatwoot-postgres-1 psql -U postgres -d chatwoot -At -F '|' -c "select page_id, page_access_token from channel_facebook_pages where page_access_token is not null and page_access_token <> ''" \
 | python3 -c "
import sys, json
d = {}
for l in sys.stdin:
    l = l.strip()
    if '|' in l:
        k, v = l.split('|', 1); d[k] = v
print(json.dumps(d))" > "$OUTFB.tmp"
chmod 600 "$OUTFB.tmp"; mv "$OUTFB.tmp" "$OUTFB"
echo "tokens de Facebook exportados: $(python3 -c "import json; print(len(json.load(open('$OUTFB'))))")"
