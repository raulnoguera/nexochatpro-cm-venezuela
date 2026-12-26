#!/usr/bin/env python3
"""Sincroniza existencias en vivo (EXISTENCIA_ACT_MENOS_FAC con signo) desde Valery (Firebird 2.5)
para los códigos autorizados en data/{inventario,baterias,aceites,filtros,bicicletas,otros}.json.

Reglas de negocio:
- Solo actualiza productos que tengan codigo_cm, codigo_mc o codigo_ccs (lista blanca del Excel del cliente).
- Conserva números negativos (ej. -1 en CM y +1 en MC = 0 neto en Maracay).
- En combos de aceite (4..8 Litros), convierte litros disponibles en combos completos disponibles.
- En bicicletas, la existencia es exclusiva de Master Cauchos (tienda_1 = 0, tienda_2 = stock MC).
- Si una sede no responde temporalmente por red/ZeroTier, conserva su última existencia conocida.
"""
import fcntl
import json
import os
import pathlib
import re
import subprocess
import sys
import time

import firebirdsql

BASE_DIR = pathlib.Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
ENV_FILE = BASE_DIR / ".valery.env"


def cargar_env(ruta: pathlib.Path) -> None:
    if not ruta.exists():
        return
    for linea in ruta.read_text(encoding="utf-8").splitlines():
        s = linea.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


cargar_env(ENV_FILE)

SEDES = {
    "cm": (
        os.environ.get("VALERY_CM_HOST", ""),
        os.environ.get("VALERY_CM_DB", ""),
    ),
    "mc": (
        os.environ.get("VALERY_MC_HOST", ""),
        os.environ.get("VALERY_MC_DB", ""),
    ),
    "ccs": (
        os.environ.get("VALERY_CCS_HOST", ""),
        os.environ.get("VALERY_CCS_DB", ""),
    ),
}
FB_PORT = int(os.environ.get("VALERY_PORT", "3050"))
FB_USER = os.environ.get("VALERY_USER", "")
FB_PASS = os.environ.get("VALERY_PASS", "")

SQL_STOCK = """
    SELECT
        TRIM(p.CODIGO_PRODUCTO) AS codigo,
        COALESCE(SUM(e.EXISTENCIA_ACT_MENOS_FAC), 0) AS ex_disp
    FROM PRODUCTOS p
    LEFT JOIN PRODUCTOS_TERMINADOS_DEPOSITOS e ON e.PRODUCTO_CODIGO = p.CODIGO_PRODUCTO
    GROUP BY 1
"""


def compactar(codigo: str) -> str:
    return re.sub(r"\s+", "", str(codigo or "").upper())


def consultar_sede(nombre: str, host: str, db: str):
    if not host or not db or not FB_USER:
        return None
    try:
        conn = firebirdsql.connect(
            host=host,
            port=FB_PORT,
            database=db,
            user=FB_USER,
            password=FB_PASS,
            charset="LATIN1",
            timeout=15,
        )
        conn.set_isolation_level(firebirdsql.ISOLATION_LEVEL_READ_COMMITED_RO)
        cur = conn.cursor()
        cur.execute(SQL_STOCK)
        exacto = {}
        compacto = {}
        for cod, disp in cur.fetchall():
            if not cod:
                continue
            c_trim = str(cod).strip().upper()
            val = int(round(float(disp or 0)))
            exacto[c_trim] = val
            c_comp = compactar(c_trim)
            if c_comp not in compacto or val > compacto[c_comp]:
                compacto[c_comp] = val
        conn.close()
        return {"exacto": exacto, "compacto": compacto}
    except Exception as exc:
        sys.stderr.write(f"[WARN] Valery {nombre.upper()} ({host}) no disponible: {exc}\n")
        return None


def buscar_stock(mapa, codigo: str):
    c = str(codigo or "").strip().upper()
    if not c:
        return 0, True
    if c in mapa["exacto"]:
        return mapa["exacto"][c], True
    cc = compactar(c)
    if cc in mapa["compacto"]:
        return mapa["compacto"][cc], True
    return 0, False


def litros_presentacion(pres: str) -> int:
    m = re.match(r"^(\d+)\s*Litros?$", str(pres or "").strip(), re.I)
    return max(1, int(m.group(1))) if m else 1


ES_GALON_COD = re.compile(r"\b(GAL|GALON|3[.,]78|4L)\b|G$", re.I)


def stock_aceite_sede(mapa, codigo: str, cat_faltantes: set):
    """Devuelve (modo, g, l) para un código de aceite que puede ser simple o 'COD_GALON;COD_1L'."""
    c = str(codigo or "").strip()
    if not c:
        return ("simple", 0, 0)
    if ";" in c:
        partes = [p.strip() for p in c.split(";") if p.strip()]
        if len(partes) >= 2:
            c0, c1 = partes[0], partes[1]
            # Si el segundo código es el que dice GAL/GALON y el primero no, se invierten
            if ES_GALON_COD.search(c1) and not ES_GALON_COD.search(c0):
                c0, c1 = c1, c0
            v_gal, ok0 = buscar_stock(mapa, c0)
            v_lit, ok1 = buscar_stock(mapa, c1)
            if not ok0:
                cat_faltantes.add(f"aceites:{c0}")
            if not ok1:
                cat_faltantes.add(f"aceites:{c1}")
            return ("dual", v_gal, v_lit)
    v, ok = buscar_stock(mapa, c)
    if not ok:
        cat_faltantes.add(f"aceites:{c}")
    return ("simple", 0, v)


def combos_galon(lit: int, gal: int, sueltos: int) -> int:
    if gal <= 0:
        return 0
    if lit <= 4:
        return gal
    if lit == 8:
        return min(gal, (4 * gal + max(0, sueltos)) // 8)
    req_l = lit - 4
    return min(gal, sueltos // req_l) if sueltos >= req_l else 0


def main() -> int:
    lock_f = open("/tmp/sincronizar_valery.lock", "w")
    try:
        fcntl.flock(lock_f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("Sincronización ya en curso, omitiendo.")
        return 0

    reportar = "--report" in sys.argv
    forzar_cat = "--force-catalogo" in sys.argv
    t0 = time.time()

    mapas = {k: consultar_sede(k, h, d) for k, (h, d) in SEDES.items()}
    if not any(mapas.values()):
        sys.stderr.write("[ERROR] Ninguna base de datos Valery respondió.\n")
        return 1

    archivos = [
        ("cauchos", "inventario.json"),
        ("baterias", "baterias.json"),
        ("aceites", "aceites.json"),
        ("filtros", "filtros.json"),
        ("bicicletas", "bicicletas.json"),
        ("otros", "otros.json"),
    ]

    cambios_totales = 0
    resumen = {}
    no_encontrados = {"cm": set(), "mc": set(), "ccs": set()}
    ruta_crudo = DATA_DIR / "stock_valery_crudo.json"
    try:
        stock_crudo = json.loads(ruta_crudo.read_text(encoding="utf-8"))
        if not isinstance(stock_crudo, dict):
            stock_crudo = {}
    except Exception:
        stock_crudo = {}
    for k_s in ("cm", "mc", "ccs"):
        if mapas[k_s] is not None or not isinstance(stock_crudo.get(k_s), dict):
            stock_crudo[k_s] = {} if mapas[k_s] is not None else (stock_crudo.get(k_s) or {})

    for cat, nombre_archivo in archivos:
        ruta = DATA_DIR / nombre_archivo
        if not ruta.exists():
            continue
        items = json.loads(ruta.read_text(encoding="utf-8"))
        cambiados_cat = 0
        disponibles_mcy = 0

        # Índice de litros crudos y galones en 4L para no degradar combos cuando solo 1 de las 2 sedes de Maracay está apagada
        litros_por_cod_cm = {}
        litros_por_cod_mc = {}
        galones_por_cod_cm = {}
        galones_por_cod_mc = {}
        if cat == "aceites":
            for x in items:
                p_lit = litros_presentacion(x.get("presentacion"))
                es_gal = bool(re.search(r"\bgal[oó]n\b", str(x.get("marca") or ""), re.I))
                st_x = x.get("stock") or {}
                ccm = str(x.get("codigo_cm") or "").strip()
                cmc = str(x.get("codigo_mc") or "").strip()
                if p_lit == 1 and not es_gal:
                    if ccm and ";" not in ccm:
                        litros_por_cod_cm[ccm] = st_x.get("tienda_1", 0)
                    if cmc and ";" not in cmc:
                        litros_por_cod_mc[cmc] = st_x.get("tienda_2", 0)
                elif p_lit == 4 and es_gal:
                    if ccm and ";" not in ccm:
                        galones_por_cod_cm[ccm] = st_x.get("tienda_1", 0)
                    if cmc and ";" not in cmc:
                        galones_por_cod_mc[cmc] = st_x.get("tienda_2", 0)

        mcy_respondio = (mapas["cm"] is not None) or (mapas["mc"] is not None)

        for it in items:
            cod_cm = str(it.get("codigo_cm") or "").strip()
            cod_mc = str(it.get("codigo_mc") or "").strip()
            cod_ccs = str(it.get("codigo_ccs") or "").strip()
            if not (cod_cm or cod_mc or cod_ccs):
                continue

            st_prev = dict(it.get("stock") or {})
            st_new = dict(st_prev)
            val_prev = dict(it.get("valery") or {})
            val_new = dict(val_prev)
            ok_cm = None
            ok_mc = None
            ok_ccs = None

            if mcy_respondio:
                cm_raw = st_prev.get("tienda_1", 0)
                mc_raw = st_prev.get("tienda_2", 0)
                if mapas["cm"] is not None:
                    if cod_cm:
                        cm_raw, ok_cm = buscar_stock(mapas["cm"], cod_cm)
                        if not ok_cm:
                            no_encontrados["cm"].add(f"{cat}:{cod_cm}")
                    else:
                        cm_raw = 0
                elif cat == "aceites" and cod_cm:
                    lit_tmp = litros_presentacion(it.get("presentacion"))
                    cm_raw = litros_por_cod_cm.get(cod_cm, st_prev.get("tienda_1", 0) * lit_tmp)

                if mapas["mc"] is not None:
                    if cod_mc:
                        mc_raw, ok_mc = buscar_stock(mapas["mc"], cod_mc)
                        if not ok_mc:
                            no_encontrados["mc"].add(f"{cat}:{cod_mc}")
                    else:
                        mc_raw = 0
                elif cat == "aceites" and cod_mc:
                    lit_tmp = litros_presentacion(it.get("presentacion"))
                    mc_raw = litros_por_cod_mc.get(cod_mc, st_prev.get("tienda_2", 0) * lit_tmp)

                if cat == "bicicletas":
                    if mapas["mc"] is not None:
                        st_new["tienda_1"] = 0
                        st_new["tienda_2"] = mc_raw
                    st_new.pop("caracas", None)
                elif cat == "aceites":
                    lit = litros_presentacion(it.get("presentacion"))
                    es_marca_galon = bool(re.search(r"\bgal[oó]n\b", str(it.get("marca") or ""), re.I))
                    es_dual = ";" in cod_cm or ";" in cod_mc
                    if es_dual or (es_marca_galon and lit >= 4):
                        if mapas["cm"] is not None:
                            m_cm, g_cm, l_cm = stock_aceite_sede(mapas["cm"], cod_cm, no_encontrados["cm"])
                            if cod_cm:
                                ok_cm = m_cm != "none"
                            if m_cm == "simple":
                                g_cm, l_cm = l_cm, 0
                        else:
                            partes_cm = [p.strip() for p in cod_cm.split(";") if p.strip()]
                            g_cm = galones_por_cod_cm.get(partes_cm[0], st_prev.get("tienda_1", 0)) if partes_cm else 0
                            l_cm = litros_por_cod_cm.get(partes_cm[1], 0) if len(partes_cm) >= 2 else 0
                        if mapas["mc"] is not None:
                            m_mc, g_mc, l_mc = stock_aceite_sede(mapas["mc"], cod_mc, no_encontrados["mc"])
                            if cod_mc:
                                ok_mc = m_mc != "none"
                            if m_mc == "simple":
                                g_mc, l_mc = l_mc, 0
                        else:
                            partes_mc = [p.strip() for p in cod_mc.split(";") if p.strip()]
                            g_mc = galones_por_cod_mc.get(partes_mc[0], st_prev.get("tienda_2", 0)) if partes_mc else 0
                            l_mc = litros_por_cod_mc.get(partes_mc[1], 0) if len(partes_mc) >= 2 else 0
                        no_encontrados["cm"].discard(f"aceites:{cod_cm}")
                        no_encontrados["mc"].discard(f"aceites:{cod_mc}")
                        tot_c = combos_galon(lit, g_cm + g_mc, l_cm + l_mc)
                        if tot_c <= 0:
                            st_new["tienda_1"] = 0
                            st_new["tienda_2"] = 0
                        else:
                            c1 = min(combos_galon(lit, max(0, g_cm), max(0, l_cm)), tot_c)
                            st_new["tienda_1"] = c1
                            st_new["tienda_2"] = tot_c - c1
                    elif lit == 1:
                        st_new["tienda_1"] = cm_raw
                        st_new["tienda_2"] = mc_raw
                    else:
                        neto_l = cm_raw + mc_raw
                        if neto_l < lit:
                            st_new["tienda_1"] = 0
                            st_new["tienda_2"] = 0
                        else:
                            combos_tot = neto_l // lit
                            c1 = max(0, cm_raw // lit) if cm_raw > 0 else 0
                            st_new["tienda_1"] = min(c1, combos_tot)
                            st_new["tienda_2"] = combos_tot - st_new["tienda_1"]
                else:
                    st_new["tienda_1"] = cm_raw
                    st_new["tienda_2"] = mc_raw

            if cod_ccs and mapas["ccs"] is not None:
                ccs_raw, ok_ccs = buscar_stock(mapas["ccs"], cod_ccs)
                if not ok_ccs:
                    no_encontrados["ccs"].add(f"{cat}:{cod_ccs}")
                if cat == "aceites":
                    lit = litros_presentacion(it.get("presentacion"))
                    st_new["caracas"] = ccs_raw if lit == 1 else (ccs_raw // lit if ccs_raw >= lit else 0)
                elif cat != "bicicletas":
                    st_new["caracas"] = ccs_raw

            if cod_cm and mapas["cm"] is not None:
                for p_cod in (p.strip() for p in cod_cm.split(";") if p.strip()):
                    v_cr, ok_cr = buscar_stock(mapas["cm"], p_cod)
                    if ok_cr:
                        stock_crudo["cm"][p_cod.upper()] = v_cr
            if cod_mc and mapas["mc"] is not None:
                for p_cod in (p.strip() for p in cod_mc.split(";") if p.strip()):
                    v_cr, ok_cr = buscar_stock(mapas["mc"], p_cod)
                    if ok_cr:
                        stock_crudo["mc"][p_cod.upper()] = v_cr
            if cod_ccs and mapas["ccs"] is not None:
                for p_cod in (p.strip() for p in cod_ccs.split(";") if p.strip()):
                    v_cr, ok_cr = buscar_stock(mapas["ccs"], p_cod)
                    if ok_cr:
                        stock_crudo["ccs"][p_cod.upper()] = v_cr

            if mapas["cm"] is not None:
                val_new["cm"] = ok_cm if cod_cm else None
            if mapas["mc"] is not None:
                val_new["mc"] = ok_mc if cod_mc else None
            if mapas["ccs"] is not None:
                val_new["ccs"] = ok_ccs if cod_ccs else None

            if (st_new.get("tienda_1", 0) + st_new.get("tienda_2", 0)) > 0:
                disponibles_mcy += 1

            cambio_stock = st_new != st_prev
            cambio_val = val_new != val_prev
            if cambio_stock:
                it["stock"] = st_new
                cambiados_cat += 1
            if cambio_val:
                it["valery"] = val_new
                if not cambio_stock:
                    cambiados_cat += 1

        if cambiados_cat > 0:
            tmp = ruta.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(items, ensure_ascii=False), encoding="utf-8")
            tmp.replace(ruta)
            cambios_totales += cambiados_cat

        resumen[cat] = {"total": len(items), "disp_mcy": disponibles_mcy, "cambiados": cambiados_cat}

    stock_crudo["actualizado"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    tmp_cr = ruta_crudo.with_suffix(".json.tmp")
    tmp_cr.write_text(json.dumps(stock_crudo, ensure_ascii=False), encoding="utf-8")
    tmp_cr.replace(ruta_crudo)

    if cambios_totales > 0 or forzar_cat:
        subprocess.run(
            ["docker", "exec", "nexochatpro-bot", "node", "/app/scripts/regenerar_catalogo.mjs"],
            check=True,
        )

    dt = round(time.time() - t0, 2)
    sedes_ok = [k.upper() for k, v in mapas.items() if v is not None]
    print(f"[OK {dt}s] Sedes={','.join(sedes_ok)} cambios={cambios_totales} resumen={json.dumps(resumen)}")
    if reportar:
        for k in ("cm", "mc", "ccs"):
            faltan = sorted(no_encontrados[k])
            print(f"  Codigos sin coincidencia en Valery {k.upper()} ({len(faltan)}): {faltan[:25]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
