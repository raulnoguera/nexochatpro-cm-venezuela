#!/usr/bin/env python3
"""
Watchdog externo de NexoChatPro (corre en el host por cron cada 2 min, fuera de Docker).
1. Verifica que nexochatpro-bot esté corriendo y que /api/salud responda OK (último poll < 90s y < 4 fallos seguidos).
2. Si el bot está caído o trabado, lo reinicia automáticamente (docker restart nexochatpro-bot) y verifica recuperación.
3. Si hay conversaciones de producción esperando respuesta >= 180s sin asesor humano, envía alerta con el #ID.
4. Envía alertas y confirmaciones de recuperación directo por Meta WhatsApp Cloud Graph API a ALERTA_DESTINO (+584141902877),
   sin pasar por Chatwoot (intenta texto libre dentro de ventana 24h y cae automáticamente a plantilla UTILITY fuera de ventana).
"""
import datetime
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request

BASE_DIR = "/opt/nexochatpro/bot"
ENV_ALERTAS = os.path.join(BASE_DIR, ".alertas.env")
STATE_FILE = os.path.join(BASE_DIR, "data", "watchdog_state.json")
COOLDOWN_SEG = 20 * 60  # no repetir la misma alerta antes de 20 min


def cargar_env(path):
    cfg = {}
    if not os.path.exists(path):
        return cfg
    with open(path, "r", encoding="utf-8") as f:
        for raw in f:
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            cfg[k.strip()] = v.strip().strip('"').strip("'")
    return cfg


def hora_vet():
    tz = datetime.timezone(datetime.timedelta(hours=-4))
    return datetime.datetime.now(tz).strftime("%H:%M VET (%d/%m)")


def cargar_estado():
    try:
        with open(STATE_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {"en_alerta": False, "ultimo_envio": 0, "motivo": "", "convs_alertadas": {}}


def guardar_estado(st):
    os.makedirs(os.path.dirname(STATE_FILE), exist_ok=True)
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(st, f, ensure_ascii=False, indent=2)
    os.replace(tmp, STATE_FILE)


def graph_post(phone_id, token, payload):
    url = f"https://graph.facebook.com/v23.0/{phone_id}/messages"
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))


def enviar_whatsapp_directo(cfg, titulo_corto, detalle_texto, texto_completo):
    destino = cfg.get("ALERTA_DESTINO", "584141902877").lstrip("+").strip()
    plantilla = cfg.get("ALERTA_TEMPLATE_NAME", "alerta_operativa_nexo")
    idioma = cfg.get("ALERTA_TEMPLATE_LANG", "es")
    canales = []
    if cfg.get("WA_PRIMARY_PHONE_ID") and cfg.get("WA_PRIMARY_TOKEN"):
        canales.append((cfg["WA_PRIMARY_PHONE_ID"], cfg["WA_PRIMARY_TOKEN"]))
    if cfg.get("WA_BACKUP_PHONE_ID") and cfg.get("WA_BACKUP_TOKEN"):
        canales.append((cfg["WA_BACKUP_PHONE_ID"], cfg["WA_BACKUP_TOKEN"]))

    errores = []
    # 1) Primero intentar plantilla UTILITY (entrega garantizada 24/7 incluso fuera de ventana de 24h)
    limpio_det = " ".join(detalle_texto.split())[:220]
    payload_tpl = {
        "messaging_product": "whatsapp",
        "to": destino,
        "type": "template",
        "template": {
            "name": plantilla,
            "language": {"code": idioma},
            "components": [
                {
                    "type": "body",
                    "parameters": [
                        {"type": "text", "text": titulo_corto[:60]},
                        {"type": "text", "text": limpio_det},
                        {"type": "text", "text": hora_vet()},
                    ],
                }
            ],
        },
    }
    for pid, tok in canales:
        try:
            st, body = graph_post(pid, tok, payload_tpl)
            if 200 <= st < 300:
                print(f"[watchdog] Alerta enviada por plantilla ({pid}): {body}")
                return True
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")
            errores.append(f"tpl {pid}: {e.code} {err_body[:180]}")
        except Exception as e:
            errores.append(f"tpl {pid}: {e}")

    # 2) Respaldo: texto libre directo si la ventana de 24h está abierta
    payload_txt = {
        "messaging_product": "whatsapp",
        "to": destino,
        "type": "text",
        "text": {"body": texto_completo[:1000]},
    }
    for pid, tok in canales:
        try:
            st, body = graph_post(pid, tok, payload_txt)
            if 200 <= st < 300:
                print(f"[watchdog] Alerta enviada por texto libre ({pid}): {body}")
                return True
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")
            errores.append(f"txt {pid}: {e.code} {err_body[:180]}")
        except Exception as e:
            errores.append(f"txt {pid}: {e}")

    print("[watchdog] ERROR enviando alerta WhatsApp:", " | ".join(errores), file=sys.stderr)
    return False


def consultar_salud():
    cmd = ["docker", "exec", "nexochatpro-bot", "wget", "-qO-", "-T", "8", "http://127.0.0.1:4001/api/salud"]
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=12)
    if p.returncode != 0:
        # Si es 503 wget devuelve código != 0; leemos con node para obtener el JSON exacto
        cmd_node = [
            "docker", "exec", "nexochatpro-bot", "node", "-e",
            "fetch('http://127.0.0.1:4001/api/salud',{signal:AbortSignal.timeout(6000)}).then(async r=>{console.log(await r.text())}).catch(e=>{console.error(e.message);process.exit(2)})"
        ]
        pn = subprocess.run(cmd_node, capture_output=True, text=True, timeout=12)
        if pn.returncode == 0 and pn.stdout.strip():
            return json.loads(pn.stdout.strip())
        raise RuntimeError((pn.stderr or p.stderr or "Contenedor nexochatpro-bot no responde").strip()[:180])
    return json.loads(p.stdout.strip())


def reiniciar_bot():
    subprocess.run(["docker", "restart", "nexochatpro-bot"], capture_output=True, text=True, timeout=40)
    time.sleep(8)


def main():
    cfg = cargar_env(ENV_ALERTAS)
    if "--test" in sys.argv:
        ok = enviar_whatsapp_directo(
            cfg,
            "CM Maracay (Prueba de Watchdog)",
            "Prueba exitosa del sistema automatico de monitoreo y alertas directas de Nexo",
            f"✅ *ALERTA DE PRUEBA NEXO*\nSede: CM Maracay\nWatchdog externo y alertas directas operativos ({hora_vet()}).",
        )
        sys.exit(0 if ok else 1)

    st = cargar_estado()
    ahora = int(time.time())

    fallo = None
    salud = None
    try:
        salud = consultar_salud()
        if not salud.get("ok"):
            fallo = (
                f"Ciclo detenido o con errores (edadPoll={salud.get('edadPollSeg')}s, "
                f"fallosSeguidos={salud.get('fallosPollSeguidos')}, err={salud.get('ultimoPollErr') or 'timeout'})"
            )
    except Exception as e:
        fallo = f"Bot no responde a chequeo de salud: {e}"

    if fallo:
        print(f"[watchdog] Detectado fallo: {fallo}. Ejecutando auto-reinicio...")
        reiniciar_bot()
        recupero_tras_reinicio = False
        try:
            s2 = consultar_salud()
            if s2.get("ok"):
                recupero_tras_reinicio = True
                salud = s2
        except Exception:
            pass

        sufijo_rec = (
            " Se reinicio automaticamente nexochatpro-bot y ya recupero conexion."
            if recupero_tras_reinicio
            else " Se intento reiniciar nexochatpro-bot pero sigue sin responder (revisar Chatwoot/VPS)."
        )
        if (not st.get("en_alerta")) or (ahora - st.get("ultimo_envio", 0) >= COOLDOWN_SEG) or (not recupero_tras_reinicio and st.get("auto_recuperado")):
            texto = f"🚨 *ALERTA NEXO (CM Maracay)*\n{fallo}.{sufijo_rec}\nHora: {hora_vet()}"
            enviar_whatsapp_directo(cfg, "CM Maracay - ALERTA", fallo + "." + sufijo_rec, texto)
            st["ultimo_envio"] = ahora
        st["en_alerta"] = not recupero_tras_reinicio
        st["auto_recuperado"] = recupero_tras_reinicio
        st["motivo"] = fallo
        guardar_estado(st)
        return

    # Si venía en alerta no recuperada y ya volvió a estar sano, avisar recuperación
    if st.get("en_alerta"):
        texto_ok = f"✅ *ALERTA RECUPERADA NEXO*\nCM Maracay volvio a responder con normalidad (poll={salud.get('duracionUltimoPollMs')}ms).\nHora: {hora_vet()}"
        enviar_whatsapp_directo(
            cfg,
            "CM Maracay - RECUPERADO",
            f"Servicio restablecido y respondiendo con normalidad (latencia {salud.get('duracionUltimoPollMs')} ms)",
            texto_ok,
        )
        st["en_alerta"] = False
        st["motivo"] = ""

    # Verificar conversaciones sin respuesta >= 180s (3 minutos) sin asesor humano
    convs_alertadas = st.get("convs_alertadas") or {}
    # Limpiar historial viejo > 24h
    convs_alertadas = {k: v for k, v in convs_alertadas.items() if ahora - int(v) < 86400}
    atrasadas = [x for x in (salud.get("sinRespuesta") or []) if int(x.get("espera_seg", 0)) >= 180]
    nuevas_atrasadas = []
    for x in atrasadas:
        clave = f"{x.get('id')}:{x.get('msg_id')}"
        if clave not in convs_alertadas:
            nuevas_atrasadas.append(x)
            convs_alertadas[clave] = ahora

    if nuevas_atrasadas:
        resumen = ", ".join([f"#{x.get('id')} ({round(int(x.get('espera_seg', 0))/60, 1)} min)" for x in nuevas_atrasadas[:5]])
        det = f"Conversacion(es) esperando respuesta sin asesor humano: {resumen}"
        texto_atr = f"🚨 *ALERTA DEMORA NEXO (CM Maracay)*\n{det}\nHora: {hora_vet()}"
        enviar_whatsapp_directo(cfg, "CM Maracay - Chat sin respuesta", det, texto_atr)

    st["convs_alertadas"] = convs_alertadas
    guardar_estado(st)


if __name__ == "__main__":
    main()
