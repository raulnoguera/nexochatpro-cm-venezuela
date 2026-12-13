#!/bin/sh
# Uso: sh fijar-clave-agente.sh correo@del.agente
[ -z "$1" ] && { echo "Falta el correo del agente"; exit 1; }
docker cp /opt/nexochatpro/bot/fijar-clave-agente.rb chatwoot-rails-1:/tmp/fijar-clave-agente.rb
docker exec -it -e EMAIL="$1" chatwoot-rails-1 bundle exec rails runner /tmp/fijar-clave-agente.rb
docker exec chatwoot-rails-1 rm -f /tmp/fijar-clave-agente.rb
