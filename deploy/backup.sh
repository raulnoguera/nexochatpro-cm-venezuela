#!/bin/sh
# Respaldo diario de la base de datos de Chatwoot (se conservan 14 días)
set -e
cd /opt/nexochatpro/chatwoot
F=/opt/nexochatpro/backups/chatwoot_$(date +%F_%H%M).sql.gz
docker compose exec -T postgres pg_dump -U postgres chatwoot | gzip > "$F"
find /opt/nexochatpro/backups -name "chatwoot_*.sql.gz" -mtime +14 -delete
echo "respaldo: $F ($(du -h "$F" | cut -f1))"
