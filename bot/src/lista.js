// Carga y administración del catálogo por el cliente. Cada categoría (cauchos, baterías, aceites) es una lista en data/*.json
// que usan a la vez Nexo y el catálogo público (data/catalogo.json -> /catalogo.json). Se puede subir el Excel completo
// («MCY - LISTA DE PRECIOS») o crear, editar y eliminar productos y fotos desde el panel /admin.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import express from 'express'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { usoPorDia, usoPorConversacion } from './uso.js'
import { estadoPresupuesto, LIMITE_HORA, LIMITE_DIA } from './limites.js'
import { visible, conCodigo } from './store.js'
import { estadoTasas, fijarTasas, manualesVigentes, olvidarTasasApi, consultarTasaApi } from './tasa.js'
import { autenticar, montarAcceso, rutasAcceso } from './acceso.js'

const dir = path.resolve('data')
const carpetaImg = path.join(dir, 'imagenes')
const PUBLICO = process.env.PUBLIC_URL || 'https://crm.nexochatpro.cloud'
const SIN_CANTIDAD = 5          // «hay» sin cantidad conocida (el bot nunca dice números exactos)

const celda = v => {
  if (v instanceof Date) return `${v.getUTCDate()}.${v.getUTCMonth() + 1}`
  if (v && typeof v === 'object') return v.result ?? v.text ?? (v.richText ? v.richText.map(t => t.text).join('') : null)
  return v
}
const txt = v => String(celda(v) ?? '').replace(/\s+/g, ' ').trim()
const norm = s => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '')
const sinEmoji = s => s.replace(/^[^\p{L}\p{N}]+/u, '').trim()
const nivel = q => (q <= 0 ? 0 : 2)                           // 0 agotado · 2 disponible (nunca se muestran cantidades)
const entero = v => Math.trunc(Number(v) || 0)                // conserva negativos (-1 + 1 = 0 en disponibilidad neta entre tiendas)

// ---------- lectura de cada hoja del Excel ----------
function medidaYRin(t) {
  let base = t.replace(/\(.*?\)/g, '').replace('🔥', '').replace(/\b(CON|SIN)\s+SET\b/gi, '').trim()
  base = base.replace(/^(\d+\/\d+)\/(\d+)$/, '$1R$2')                   // 265/50/20 -> 265/50R20
  const m = base.match(/R\s*(\d{2}(?:\.\d)?)\s*$/) || base.match(/\/(\d{2}(?:\.\d)?)(?:\s+[A-Za-z]+)?$/)   // 750/16, 215/75/17.5, 185/15 CARGA
  return m ? [base, Number(m[1])] : [base, null]
}
function cantidades(k) {
  const q = {}
  for (const [, n, quien] of String(k ?? '').matchAll(/(-?\d+)\s*(cm|master)/gi)) q[quien.toLowerCase() === 'cm' ? 'tienda_1' : 'tienda_2'] = Math.max(Number(n), 0)
  return q
}
const stockDe = (cm, mc, k) => {
  const stock = { tienda_1: cm ? SIN_CANTIDAD : 0, tienda_2: mc ? SIN_CANTIDAD : 0 }
  for (const [s, q] of Object.entries(cantidades(k))) if (stock[s]) stock[s] = q
  return stock
}
const unicos = () => { const vistos = {}; return base => { vistos[base] = (vistos[base] || 0) + 1; return `${base}-${vistos[base]}` } }

// Inventario en el formato nuevo (una pestaña por categoría): CODIGO CM | CODIGO MC | … | Precio | Bs | CM | MC | TOTAL INVENTARIO.
// Las columnas se buscan por su encabezado, no por su posición. El código es obligatorio (sin código el producto no existe) y se guarda
// tal cual, sin corregir mayúsculas ni espacios. Cada pestaña pone en `armar` lo suyo: { desc, falta, item }.
const codigo = v => String(celda(v) ?? '').trim()
const cabecera = ws => {
  const h = {}
  ws.getRow(1).eachCell((c, i) => { const k = norm(txt(c.value).normalize('NFD').replace(/[̀-ͯ]/g, '')); if (k && !h[k]) h[k] = i })
  return h
}
const esNuevo = ws => /^C[OÓ]DIGO\s*(CM|MC|CCS|CARACAS)$/i.test(txt(ws.getRow(1).getCell(1).value))
const sinVacios = pares => pares.filter(([, v]) => v !== '' && v != null)
const especDe = (v, columnas) => sinVacios(columnas.map(([c, nombre]) => [nombre, txt(v(c))])).map(([k, x]) => ({ k, v: x }))
const serviciosDeCelda = t => String(t ?? '').split(/[\n;]/).map(x => x.trim()).filter(x => x && x.length <= 60).slice(0, 12)

// op.sinCodigo (solo carga puntual por scripts/cargar_excel.mjs --sin-codigo): las filas sin código CM/MC también se cargan, con un id propio
// (sin código, como la lista anterior) y, si ni CM, MC ni el total traen número, como «hay» en las dos tiendas de Maracay cuando tienen precio
// cargado; sin precio cargado quedan agotadas (el cliente confirmó que un producto sin precio es porque no hay).
function filasConCodigo(ws, armar, op = {}) {
  const items = [], omitidas = [], vistos = new Map(), filasExactas = new Map(), skusUsados = new Map(), h = cabecera(ws), car = op.tienda === 'caracas'      // car: archivo de CM Caracas (mismo formato; código CODIGO CCS y existencia en la columna CCS)
  ws.eachRow((row, n) => {
    if (n === 1) return
    const v = k => (h[k] ? celda(row.getCell(h[k]).value) : null)
    const cm = car ? '' : codigo(v('CODIGOCM')), mc = car ? '' : codigo(v('CODIGOMC')), ccs = car ? codigo(v('CODIGOCCS') ?? v('CODIGOCARACAS')) : '', id = cm || mc || ccs, r = armar(v)
    if (!r.desc && !id) return                                                         // fila separadora
    if (!id && !op.sinCodigo) { omitidas.push(`Fila ${n}: ${r.desc} (sin código ${car ? 'CCS' : 'CM ni MC'}, no se publica)`); return }
    if (r.falta) { omitidas.push(`Fila ${n}: código ${id} sin ${r.falta}`); return }
    const precio = Number(v('PRECIO')) > 0 ? Number(v('PRECIO')) : 0, bs = Number(v('BS')), total = entero(v('TOTALINVENTARIO'))
    const firmaFila = [cm, mc, ccs, JSON.stringify(r.item), precio, bs].join('|')
    if (id && filasExactas.has(firmaFila)) { omitidas.push(`Fila ${n}: código ${id} repetido con los mismos datos (ya está en la fila ${filasExactas.get(firmaFila)}), no se carga`); return }
    if (id) filasExactas.set(firmaFila, n)
    const sinDato = op.sinCodigo && !id && (car ? ['CCS', 'CARACAS', 'TOTALINVENTARIO'] : ['CM', 'MC', 'TOTALINVENTARIO']).every(k => v(k) == null || v(k) === '')
    const stockEnBlanco = !op.sinCodigo && id && (car ? ['CCS', 'CARACAS', 'TOTALINVENTARIO'] : ['CM', 'MC', 'TOTALINVENTARIO']).every(k => v(k) == null || v(k) === '')
    const hay = precio > 0 ? SIN_CANTIDAD : 0                                           // sin dato de existencia: con precio cargado «hay»; sin precio cargado es que no hay (agotado)
    const stock = car ? { tienda_1: 0, tienda_2: 0, caracas: sinDato ? hay : entero(h.CCS ? v('CCS') : h.CARACAS ? v('CARACAS') : v('TOTALINVENTARIO')) }
      : sinDato ? { tienda_1: hay, tienda_2: hay } : h.CM || h.MC ? { tienda_1: entero(v('CM')), tienda_2: entero(v('MC')) } : { tienda_1: cm ? total : 0, tienda_2: cm ? 0 : total }   // sin columnas CM y MC: el total es de la tienda del código
    const baseSku = car ? 'CCS-' + (ccs || 'FILA-' + n) : cm ? 'CM-' + cm : mc ? 'MC-' + mc : 'FILA-' + n
    const repSku = (skusUsados.get(baseSku) || 0) + 1; skusUsados.set(baseSku, repSku)
    const sku = repSku === 1 ? baseSku : `${baseSku}__${repSku}`
    const usdBsDef = op.bsIgualPrecio ? precio : Math.ceil(precio * 1.05 - 1e-6)
    const item = { sku, ...r.item, usd: precio, usd_bs: precio ? (bs > 0 ? bs : usdBsDef) : 0, stock, ...(stockEnBlanco && { _stock_vacio: true }) }
    if (cm) item.codigo_cm = cm
    if (mc) item.codigo_mc = mc
    if (ccs) item.codigo_ccs = ccs
    for (const k of [cm && 'CM:' + cm, mc && 'MC:' + mc, ccs && 'CCS:' + ccs].filter(Boolean)) if (!vistos.has(k)) vistos.set(k, n)
    items.push(item)
  })
  const parecidos = new Map()                                                          // códigos que solo se diferencian en espacios o mayúsculas: se avisa, no se unen
  for (const i of items) for (const k of [i.codigo_cm && 'CM' + norm(i.codigo_cm), i.codigo_mc && 'MC' + norm(i.codigo_mc), i.codigo_ccs && 'CCS' + norm(i.codigo_ccs)].filter(Boolean)) {
    const val = k.startsWith('CM') ? i.codigo_cm : k.startsWith('MC') ? i.codigo_mc : i.codigo_ccs
    const prev = parecidos.get(k) || []
    if (!prev.includes(val)) parecidos.set(k, [...prev, val])
  }
  for (const l of parecidos.values()) if (l.length > 1) omitidas.push(`Aviso (sí se cargaron): los códigos «${l.join('», «')}» solo se diferencian en espacios o mayúsculas; revisa que sean productos distintos`)
  return { items, omitidas }
}

// Columnas opcionales que el cliente llena; salen como especificaciones en la ventana «Ver especificaciones» de la web
const ESPEC_CAUCHO = [['COSTEDEMONTURA', 'Costo de montura'], ['GARANTIA', 'Garantía'], ['CONSTRUCCION', 'Construcción'], ['INDICEDECARGA', 'Índice de carga'], ['INDICEDECARGADUAL', 'Índice de carga dual'],
  ['CODIGODEVELOCIDAD', 'Código de velocidad'], ['PRESIONMAXIMA', 'Presión máxima'], ['TLTT', 'TL/TT']]
const ESPEC_BATERIA = [['ANCHO', 'Ancho'], ['LARGO', 'Largo'], ['ALTO', 'Alto'], ['PESO', 'Peso'], ['VOLTAJE', 'Voltaje'], ['AMPERIOSDEARRANQUECA', 'Amperios de arranque (CA)'],
  ['ARRANQUEENFRIOCCA', 'Arranque en frío (CCA)'], ['AMPERIOSPORHORAAH', 'Amperios por hora (AH)'], ['CAPACIDAD20HORASAH', 'Capacidad 20 horas (AH)'], ['CAPACIDADDERESERVACR', 'Capacidad de reserva (CR)']]

// Hoja «DIMENSIONES DE CAUCHOS»: MEDIDA | ANCHO | ALTO | DIAMETRO. Se suman a las especificaciones del caucho de esa medida (al principio de la lista).
const DIMENSIONES = [['ANCHO', 'Ancho'], ['ALTO', 'Alto'], ['DIAMETRO', 'Diámetro']]
const claveMedida = m => String(m ?? '').toUpperCase().replace(/R/g, '/').replace(/[^0-9./]/g, '')            // «265/50R20» y «265/50/20» son la misma medida
function leerDimensiones(wb) {
  const ws = wb.worksheets.find(w => /dimension/i.test(w.name)), dims = new Map()
  if (!ws) return dims
  const h = cabecera(ws)
  ws.eachRow((row, n) => {
    if (n === 1 || !h.MEDIDA) return
    const v = k => (h[k] ? celda(row.getCell(h[k]).value) : null), clave = claveMedida(v('MEDIDA'))
    const espec = especDe(v, DIMENSIONES)
    if (clave && espec.length) dims.set(clave, espec)
  })
  return dims
}
const NOMBRES_DIMENSION = new Set(DIMENSIONES.map(([, n]) => n))
export const conDimensiones = (items, dims) => items.map(i => {
  const d = dims.get(claveMedida(i.medida))
  return d ? { ...i, espec: [...d, ...(i.espec || []).filter(e => !NOMBRES_DIMENSION.has(e.k))] } : i
})
const fmtDimCm = v => {
  const s = String(v ?? '').trim()
  if (!s) return ''
  if (/^\d+(?:[.,]\d+)?$/.test(s)) return `${s.replace('.', ',')} cm`
  return s
}
const fmtDiametro = (v, medida = '') => {
  const s = String(v ?? '').trim()
  if (!s) return ''
  if (/^\d+(?:[.,]\d+)?$/.test(s)) {
    const [, rin] = medidaYRin(medida)
    return `${s.replace('.', ',')} cm${rin ? ` (Rin ${rin})` : ''}`
  }
  return s
}
function leerMedidas() {
  let arch = null
  try { arch = JSON.parse(fs.readFileSync(path.join(dir, 'dimensiones.json'), 'utf8')) } catch {}
  if (Array.isArray(arch) && arch.length) return arch
  const mapa = new Map()
  for (const it of leer('cauchos')) {
    const med = String(it.medida || '').trim(), cl = claveMedida(med)
    if (!cl || mapa.has(cl)) continue
    const e = Object.fromEntries((it.espec || []).map(x => [x.k, x.v]))
    if (e.Ancho || e.Alto || e['Diámetro']) {
      mapa.set(cl, { medida: med, ancho: e.Ancho || '', alto: e.Alto || '', diametro: e['Diámetro'] || '' })
    }
  }
  const lista = [...mapa.values()].sort((a, b) => (medidaYRin(a.medida)[1] || 99) - (medidaYRin(b.medida)[1] || 99) || a.medida.localeCompare(b.medida, 'es', { numeric: true }))
  if (lista.length) escribir('dimensiones.json', lista)
  return lista
}
function guardarMedidas(lista) {
  const ord = [...lista].sort((a, b) => (medidaYRin(a.medida)[1] || 99) - (medidaYRin(b.medida)[1] || 99) || a.medida.localeCompare(b.medida, 'es', { numeric: true }))
  escribir('dimensiones.json', ord)
  return ord
}
function fusionarDimensionesMap(dims, itemsRef = []) {
  if (!dims || !dims.size) return
  const actuales = leerMedidas(), mapa = new Map(actuales.map(m => [claveMedida(m.medida), m]))
  const medReal = new Map(itemsRef.filter(x => x.medida).map(x => [claveMedida(x.medida), x.medida]))
  for (const [cl, esp] of dims.entries()) {
    const e = Object.fromEntries(esp.map(x => [x.k, x.v]))
    const prev = mapa.get(cl)
    mapa.set(cl, {
      medida: prev?.medida || medReal.get(cl) || cl,
      ancho: e.Ancho || prev?.ancho || '',
      alto: e.Alto || prev?.alto || '',
      diametro: e['Diámetro'] || prev?.diametro || '',
    })
  }
  guardarMedidas([...mapa.values()])
}
function sincronizarMedidasCaucho(item) {
  if (!item?.medida) return item
  const cl = claveMedida(item.medida), medidas = leerMedidas(), idx = medidas.findIndex(m => claveMedida(m.medida) === cl)
  const espec = [...(item.espec || [])]
  const ancho = espec.find(e => e.k === 'Ancho')?.v || ''
  const alto = espec.find(e => e.k === 'Alto')?.v || ''
  const diametro = espec.find(e => e.k === 'Diámetro')?.v || ''
  if (!ancho && !alto && !diametro && idx >= 0) {
    const m = medidas[idx], dims = []
    if (m.ancho) dims.push({ k: 'Ancho', v: m.ancho })
    if (m.alto) dims.push({ k: 'Alto', v: m.alto })
    if (m.diametro) dims.push({ k: 'Diámetro', v: m.diametro })
    if (dims.length) item.espec = [...dims, ...espec.filter(e => !NOMBRES_DIMENSION.has(e.k))]
  } else if (ancho || alto || diametro) {
    const reg = { medida: item.medida, ancho: ancho || medidas[idx]?.ancho || '', alto: alto || medidas[idx]?.alto || '', diametro: diametro || medidas[idx]?.diametro || '' }
    if (idx >= 0) medidas[idx] = reg; else medidas.push(reg)
    guardarMedidas(medidas)
  }
  return item
}
const normalizarCantMinima = v => (/^PAR(ES)?\b/i.test(txt(v)) ? 'PAR' : 'UNIDAD')
// Regla de venta en par: si CANT MINIMA = PAR, se vende solo en cantidades pares (2, 4, 6…), EXCEPTO cuando el inventario
// total disponible en esa ciudad es impar (1, 3, 5…), caso especial en que sí se habilita vender cantidad impar.
export function stockTotalCiudad(stock, tienda) {
  if (!stock) return 0
  if (tienda === 'caracas') return Math.trunc(Number(stock.caracas) || 0)
  return Math.trunc(Number(stock.tienda_1) || 0) + Math.trunc(Number(stock.tienda_2) || 0)
}
export function soloEnPar(item, tienda) {
  if (item?.cant_minima !== 'PAR') return false
  const total = stockTotalCiudad(item.stock, tienda)
  return total <= 0 || total % 2 === 0
}
const armarCaucho = v => {
  const med = txt(v('MEDIDA')), marca = txt(v('MARCA')), [medida, rin] = med ? medidaYRin(med) : ['', null]
  const lonas = Number((txt(v('LONAS')).match(/\d+/) || [])[0]), espec = especDe(v, ESPEC_CAUCHO), servicios = serviciosDeCelda(v('SERVICIOS'))
  const cantMin = normalizarCantMinima(v('CANTMINIMA') ?? v('CANTIDADMINIMA') ?? v('VENTAMINIMA'))
  const item = { marca, modelo: txt(v('MODELO')), tipo: txt(v('TIPO')), ...(lonas > 0 && { lonas }), ...(cantMin === 'PAR' && { cant_minima: 'PAR' }), medida, rin }
  if (med !== medida) item.detalle = med
  if (espec.length) item.espec = espec
  if (servicios.length) item.servicios = servicios
  return { desc: `${med} ${marca}`.trim(), falta: !med || !marca ? 'medida o marca' : '', item }
}
const filasCauchosNuevo = (ws, op) => filasConCodigo(ws, armarCaucho, op)
// Columna W del inventario de cauchos: pares «título» / «explicación» uno debajo del otro (Índice de carga: …, TL = Tubeless …). TL y TT van juntos en «TL/TT».
const NOMBRES_AYUDA = new Map(ESPEC_CAUCHO.map(([, n]) => [norm(n), n]))
export function ayudasDeHoja(ws) {
  const celdas = []; ws.eachRow(row => { const t = txt(celda(row.getCell(23).value)); if (t) celdas.push(t) })
  if (!celdas.length || !/[:=]/.test(celdas[0])) return {}
  const out = {}
  for (let i = 0; i + 1 < celdas.length; i += 2) {
    const titulo = celdas[i].replace(/:\s*$/, '').trim(), texto = celdas[i + 1].replace(/\s*\n\s*/g, ' ').trim()
    if (!titulo || /^(true|false|c2?)$/i.test(titulo)) continue
    if (/^(TL|TT)\s*=/i.test(titulo)) out['TL/TT'] = [out['TL/TT'], `${titulo}: ${texto}`.replace(/\.$/, '.')].filter(Boolean).join(' ')
    else out[NOMBRES_AYUDA.get(norm(titulo)) || titulo] = texto
  }
  return out
}

function filasCauchos(ws, op) {
  if (esNuevo(ws)) return filasCauchosNuevo(ws, op)
  const items = [], omitidas = [], sku = unicos()
  ws.eachRow((row, n) => {
    if (n === 1) return
    const [med, marca, usd, bs, , nota, , , cm, mc, k] = Array.from({ length: 11 }, (_, i) => celda(row.getCell(i + 1).value))
    if (!med || !marca) return
    if (/^NO HAY$/i.test(String(marca).trim())) { omitidas.push(`Fila ${n}: ${med} (marca «NO HAY», no se publica)`); return }
    const [medida, rin] = medidaYRin(String(med)), precio = Number(usd) > 0 ? Number(usd) : 0       // precio 0 = «Consultar precio»
    const item = { sku: sku((String(marca).slice(0, 3) + medida).toUpperCase().replace(/[^A-Z0-9]/g, '')), marca: String(marca).trim(), modelo: '', medida, rin, usd: precio, usd_bs: precio ? Number(bs) || precio : 0, stock: stockDe(cm, mc, k) }
    if (String(med).trim() !== medida) item.detalle = String(med).trim()
    if (nota) item.nota = String(nota).replace(/^[() ]+|[() ]+$/g, '')
    items.push(item)
  })
  return { items, omitidas }
}

// Garantía por marca: el Excel la trae como líneas «-12 Meses Velko Nomiks, AC Power, PGT» dentro del Texto1
function garantias(texto) {
  const g = []
  for (const l of String(texto || '').split('\n')) {
    const m = l.match(/^\s*-?\s*(\d+)\s*Meses?\s+(.+)$/i)
    if (m) for (const marca of m[2].split(',')) g.push([norm(marca.replace(/\(.*?\)/g, '')), Number(m[1])])
  }
  return g
}
const armarBateria = v => {                                              // el grupo de la batería va en la columna MODELO del inventario nuevo
  const marca = txt(v('MARCA')), grupo = txt(v('MODELO')), amp = Number(v('AMP')) > 0 ? Math.round(Number(v('AMP'))) : 0
  const garantia = Math.round(Number(v('GARANTIA'))), servicios = serviciosDeCelda(v('SERVICIO')), espec = especDe(v, ESPEC_BATERIA)
  const chatarra = { usd: Number(v('CHATARRADIVISA')) || 0, bs: Number(v('CHATARRABS')) || 0 }
  const pol = txt(v('POLARIDAD') ?? v('POSICION'))
  const item = { marca, descripcion: [amp && `${amp} AMP`, txt(v('NOMENCLATURA')), pol].filter(Boolean).join(' / ') || grupo, grupo }
  if (amp) item.amp = amp
  if (garantia > 0) item.garantia = garantia
  if (servicios.length) item.servicios = servicios
  if (espec.length) item.espec = espec
  if (chatarra.usd > 0 || chatarra.bs > 0) item.chatarra = chatarra
  return { desc: `${marca} ${grupo}`.trim(), falta: !marca ? 'marca' : !grupo ? 'grupo (columna MODELO)' : '', item }
}
function filasBaterias(ws, op) {
  if (esNuevo(ws)) return filasConCodigo(ws, armarBateria, op)
  const items = [], omitidas = [], sku = unicos()
  ws.eachRow((row, n) => {
    if (n === 1) return
    const c = i => celda(row.getCell(i + 1).value)
    const desc = txt(c(0)), mar = txt(c(1)), grupo = txt(c(2)), nombre = sinEmoji(txt(c(4))), usd = Number(c(5)), bs = Number(c(6))
    if (!grupo && !desc) return
    if (/^NO HAY$/i.test(mar)) { omitidas.push(`Fila ${n}: ${desc} (marca «NO HAY», no se publica)`); return }
    const marca = mar && mar !== '-' ? mar : nombre.split(' ')[0] || 'Sin marca'
    const descripcion = desc && desc !== '-' ? desc : nombre
    const amp = (`${desc} ${txt(c(3))}`.match(/(\d{3,4})\s*AMP/i) || [])[1]
    const g = garantias(c(9)).filter(([m]) => norm(marca).startsWith(m)).sort((a, b) => b[0].length - a[0].length)[0]
    const item = { sku: sku('BAT' + norm(marca).slice(0, 4) + norm(grupo).slice(0, 8) + norm(descripcion).slice(0, 12)), marca, descripcion, grupo, usd: usd > 0 ? usd : 0, usd_bs: usd > 0 ? bs || usd : 0, stock: stockDe(c(11), c(12)) }
    if (amp) item.amp = Number(amp)
    if (g) item.garantia = g[1]
    items.push(item)
  })
  return { items, omitidas }
}
const armarAceite = v => {                                               // en el inventario nuevo la presentación va en la columna COMBO y la línea opcional en LINEA
  const tipo = txt(v('ACEITE')), presentacion = txt(v('COMBO')), marca = txt(v('MARCA')), linea = txt(v('LINEA'))
  return { desc: [tipo, marca, linea].filter(Boolean).join(' ').trim(), falta: !tipo || !marca ? 'tipo o marca' : '', item: { marca, ...(linea && { linea }), tipo, presentacion } }
}
function filasAceites(ws, op) {
  if (esNuevo(ws)) return filasConCodigo(ws, armarAceite, op)
  const items = [], omitidas = [], sku = unicos()
  ws.eachRow((row, n) => {
    if (n === 1) return
    const c = i => celda(row.getCell(i + 1).value)
    const tipo = txt(c(0)), presentacion = txt(c(1)), marca = txt(c(2)), usd = Number(c(3)), bs = Number(c(4))
    if (!tipo || !marca) return
    if (/^NO HAY$/i.test(marca)) { omitidas.push(`Fila ${n}: ${tipo} (marca «NO HAY», no se publica)`); return }
    const item = { sku: sku('ACE' + norm(marca).slice(0, 4) + norm(tipo).slice(0, 8) + norm(presentacion).slice(0, 6)), marca, tipo, presentacion, usd: usd > 0 ? usd : 0, usd_bs: usd > 0 ? bs || usd : 0, stock: stockDe(c(9), c(10)) }
    const nota = txt(c(6)); if (nota) item.nota = nota
    items.push(item)
  })
  return { items, omitidas }
}

const armarBicicleta = v => {                                            // «RIN 20» | «MODELO 130 (NIÑO)»
  const rinTxt = txt(v('RIN')), modTxt = txt(v('MODELO')), rin = Number((rinTxt.match(/\d+/) || [])[0]), para = ((modTxt.match(/\(([^)]*)\)/) || [])[1] || '').trim()
  const modelo = modTxt.replace(/\(.*?\)/g, '').replace(/^MODELO\s*/i, '').trim(), caracteristicas = txt(v('CARACTERISTICAS'))
  const colores = txt(v('COLOR') ?? v('COLORES')).replace(/[¿?]+/g, '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean).map(x => x[0].toUpperCase() + x.slice(1)).join(', ')
  const item = { marca: 'Bicicleta', rin, modelo }
  if (para) item.para = para
  if (colores) item.colores = colores
  if (caracteristicas) item.caracteristicas = caracteristicas
  return { desc: `${rinTxt} ${modTxt}`.trim(), falta: !rin || !modelo ? 'rin o modelo' : '', item }
}
const armarFiltro = v => {                                               // pestaña «FILTROS DE ACEITE»: MARCA | MODELO FILTRO | EQUIVALENCIA MILLARD | TIPO DE FILTRO
  const marca = txt(v('MARCA')), modelo = txt(v('MODELOFILTRO') ?? v('MODELO'))
  const equivalencia = txt(v('EQUIVALENCIAMILLARD') ?? v('EQUIVALENCIA') ?? v('REFERENCIAMILLARD')).toUpperCase()
  const tipo = txt(v('TIPODEFILTRO') ?? v('TIPO')).toUpperCase()
  const item = { marca, modelo: modelo || equivalencia, ...(equivalencia && { equivalencia }), ...(tipo && { tipo }) }
  return { desc: `${marca} ${modelo || equivalencia}`.trim(), falta: !marca ? 'marca' : (!modelo && !equivalencia) ? 'modelo o equivalencia' : '', item }
}
const filasFiltros = (ws, op) => (esNuevo(ws) ? filasConCodigo(ws, armarFiltro, { ...op, bsIgualPrecio: true }) : { items: [], omitidas: ['La pestaña de filtros necesita las columnas CODIGO CM, CODIGO MC, MARCA, MODELO FILTRO, EQUIVALENCIA MILLARD, Precio y Bs.'] })
const armarOtro = v => {                                                 // pestaña «OTROS ARTICULOS»: NOMBRE (bujías, bornes…) y DESCRIPCION (marca, presentación…)
  const nombre = txt(v('NOMBRE')), descripcion = txt(v('DESCRIPCION'))
  return { desc: `${nombre} ${descripcion}`.trim(), falta: !nombre ? 'nombre' : '', item: { marca: nombre, descripcion } }
}
const filasOtros = (ws, op) => (esNuevo(ws) ? filasConCodigo(ws, armarOtro, op) : { items: [], omitidas: ['La pestaña de otros artículos necesita las columnas CODIGO CM, CODIGO MC, NOMBRE, DESCRIPCION, Precio, Bs, CM y MC.'] })
// Las bicicletas solo están disponibles en Master Cauchos (tienda_2); en CM Maracay y CM Caracas no se manejan.
const soloStockMaster = st => ({ tienda_1: 0, tienda_2: st?.tienda_2 === SIN_CANTIDAD ? SIN_CANTIDAD : Math.trunc(Number(st?.tienda_2) || 0) })
function filasBicicletas(ws, op) {                                           // «🚲RIN 20 MODELO 130 (NIÑO)» | precio | bs | # unidades en CM | colores | MC (hay en Master Cauchos)
  if (op?.tienda === 'caracas') return { items: [], omitidas: [] }
  if (esNuevo(ws)) {
    const r = filasConCodigo(ws, armarBicicleta, op)
    for (const i of r.items) i.stock = soloStockMaster(i.stock)
    return r
  }
  const items = [], omitidas = [], sku = unicos()
  const verdadero = v => ['TRUE', 'VERDADERO', '1', 'SI', 'SÍ'].includes(String(celda(v)).trim().toUpperCase())
  ws.eachRow((row, n) => {
    if (n === 1) return
    const c = i => celda(row.getCell(i + 1).value)
    const t = sinEmoji(txt(c(0)))
    if (!t) return
    const rin = (t.match(/RIN\s*(\d+)/i) || [])[1], modelo = (t.match(/MODELO\s*([A-Z0-9-]+)/i) || [])[1]
    if (!rin || !modelo) { omitidas.push(`Fila ${n}: ${t} (no se reconoce el rin o el modelo)`); return }
    const usd = parseFloat(String(c(1) ?? '').replace(',', '.')), bs = Number(c(2)), para = ((t.match(/\(([^)]*)\)/) || [])[1] || '').trim()
    const colores = txt(c(4)).replace(/[¿?]+/g, '').replace(/^[. ]+|[. ]+$/g, '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean).map(x => x[0].toUpperCase() + x.slice(1)).join(', ')
    const item = { sku: sku('BIC' + rin + norm(modelo)), marca: 'Bicicleta', rin: Number(rin), modelo, usd: usd > 0 ? usd : 0, usd_bs: usd > 0 ? (bs > 0 ? bs : Math.ceil(usd * 1.05 - 1e-6)) : 0, stock: { tienda_1: 0, tienda_2: verdadero(c(5)) ? SIN_CANTIDAD : 0 } }
    if (para) item.para = para
    if (colores) item.colores = colores
    items.push(item)
  })
  return { items, omitidas }
}

// ---------- compatibilidad vehículo -> grupo de batería ----------
// «GRUPO 22 Y 42» -> ['22','42'] · «30H (BORNE)» -> ['30H'] · «24F, 34» -> ['24F','34']. Una batería sirve si comparte algún grupo con el vehículo.
// Grupos que el cliente escribe distinto pero son el mismo para la búsqueda por vehículo: «30HCT» (borne y tornillo) también sirve donde el vehículo pide «30H»
const GRUPOS_EQUIVALENTES = { '30HCT': ['30H'] }
export const gruposDe = t => String(t ?? '').toUpperCase().replace(/\bGRUPOS?\b/g, ' ').replace(/\(.*?\)/g, ' ').split(/[,;/+]|\bY\b/).map(norm).filter(Boolean).flatMap(g => [g, ...(GRUPOS_EQUIVALENTES[g] || [])])
const anio = v => {                                                       // «2010» -> 2010 · «08» -> 2008 · «70» -> 1970
  const n = parseInt((String(v ?? '').match(/\d+/) || [''])[0], 10)
  return Number.isFinite(n) ? (n < 100 ? (n >= 50 ? 1900 + n : 2000 + n) : n) : null
}
// Una columna por marca de batería (DUNCAN, FULGOR, MARUSSI PLUS…): la celda dice el grupo que usa esa marca en ese vehículo.
const COLUMNAS_FIJAS = new Set(['MARCA', 'VEHICULO', 'MODELO', 'DESDE', 'ANODESDE', 'INICIO', 'HASTA', 'ANOHASTA', 'FIN', 'ANO', 'ANOS', 'GRUPO', 'GRUPOS', 'GRUPODEBATERIA', 'BATERIA', 'POLARIDAD', 'AMPERAJEMINIMO'])
// Marcas de batería que traen algún grupo en la tabla. Una batería cuya marca no tiene columna NO se recomienda por vehículo (cada marca puede usar otro grupo): se busca por grupo o se consulta con un asesor.
// Polaridad: el vehículo la trae en la tabla (IZQUIERDA / DERECHA) y la batería la trae en su descripción («1100 AMP / MR / DERECHA»). Los grupos 30H, 30HCT, 4D y 8D no se filtran por polaridad.
export const GRUPOS_SIN_POLARIDAD = ['30H', '30HCT', '4D', '8D']
export const polaridadDe = t => { const u = String(t ?? '').toUpperCase(); return /\bDERECHA\b/.test(u) ? 'DERECHA' : /\bIZQUIERDA\b/.test(u) ? 'IZQUIERDA' : '' }
export const sirvePolaridad = (polaridadVehiculo, grupoBateria, descripcionBateria) => {
  const v = polaridadDe(polaridadVehiculo), b = polaridadDe(descripcionBateria)
  return !v || !b || gruposDe(grupoBateria).some(g => GRUPOS_SIN_POLARIDAD.includes(g)) || v === b
}
export const marcasConGrupos = filas => new Set(filas.flatMap(c => Object.keys(c.grupos || {})))
// Grupos que le sirven a este vehículo con una batería de esa marca: la columna de su marca (la más larga que empieza igual: «Marussi Plus Limit» -> MARUSSIPLUS)
// Líneas con designación propia: no heredan el grupo de la marca madre (Fulgor Everlite y Fulgor Supremo no usan el grupo de Fulgor); solo valen si el archivo trae su propia columna
export const LINEAS_PROPIAS = ['EVERLITE', 'SUPREMO']
export const gruposParaBateria = (c, marcaBateria, conDatos) => {
  if (!c.grupos) return gruposDe(c.grupo)
  const m = norm(marcaBateria)
  const k = [...conDatos].filter(x => (m.startsWith(x) || LINEAS_PROPIAS.some(l => m.includes(l) && x.includes(l))) && LINEAS_PROPIAS.every(l => !m.includes(l) || x.includes(l))).sort((a, b) => b.length - a.length)[0]
  return k ? gruposDe(c.grupos[k]) : conDatos.size ? [] : gruposDe(c.grupo)
}
function filasCompat(ws) {
  const items = [], omitidas = [], sku = unicos()
  const cab = cabecera(ws)
  const col = (...ns) => { for (const n of ns) if (cab[n]) return cab[n] }
  const cMarca = col('MARCA', 'VEHICULO'), cModelo = col('MODELO'), cDesde = col('DESDE', 'ANODESDE', 'INICIO'), cHasta = col('HASTA', 'ANOHASTA', 'FIN'), cAnio = col('ANO', 'ANOS'), cGrupo = col('GRUPO', 'GRUPOS', 'GRUPODEBATERIA', 'BATERIA')
  const porMarca = Object.entries(cab).filter(([k]) => !COLUMNAS_FIJAS.has(k)), cPolaridad = col('POLARIDAD'), cAmp = col('AMPERAJEMINIMO')
  if (!cMarca || !cModelo || (!cGrupo && !porMarca.length)) throw new Error('La hoja COMPATIBILIDAD necesita las columnas MARCA y MODELO, el grupo (columna GRUPO, o una columna por marca de batería) y los años (DESDE y HASTA, o AÑO).')
  ws.eachRow((row, n) => {
    if (n === 1) return
    const g = i => (i ? celda(row.getCell(i).value) : null)
    const marca = txt(g(cMarca)).toUpperCase(), modelo = txt(g(cModelo)).toUpperCase()
    const grupos = {}
    for (const [k, i] of cGrupo ? [] : porMarca) { const t = txt(g(i)); if (gruposDe(t).length) grupos[k] = t }
    const grupo = cGrupo ? txt(g(cGrupo)) : [...new Set(Object.values(grupos).flatMap(gruposDe))].join(', ')
    if (!marca && !modelo && !grupo) return
    if (!marca || !modelo || !gruposDe(grupo).length) { omitidas.push(`Fila ${n}: ${marca} ${modelo} (falta marca, modelo o grupo)`); return }
    let desde = anio(g(cDesde)), hasta = anio(g(cHasta))
    const rango = txt(g(cAnio)) || (/[-–]/.test(txt(g(cDesde))) ? txt(g(cDesde)) : '')    // «2008-2014», «08-14» o «2010»
    if (rango && (desde == null || /[-–]/.test(txt(g(cDesde))))) { const [a, b] = rango.split(/\s*[-–]\s*/); desde = anio(a); hasta = anio(b ?? a) }
    const item = { sku: sku('CMP' + norm(marca).slice(0, 6) + norm(modelo).slice(0, 8)), marca, modelo, desde: desde ?? 0, hasta: hasta ?? 9999, grupo }
    if (Object.keys(grupos).length) item.grupos = grupos
    if (cPolaridad && txt(g(cPolaridad))) item.polaridad = txt(g(cPolaridad)).toUpperCase()
    if (cAmp && Number(g(cAmp)) > 0) item.amp_min = Number(g(cAmp))
    items.push(item)
  })
  return { items, omitidas }
}

const normSinAcento = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '')
function numeroServicio(v) {
  const t = txt(v).toUpperCase()
  if (/^(N\/?A|NO\s*APLICA)$/.test(t)) return { na: true, n: 0 }
  if (!t) return { na: false, n: 0 }
  const n = Number(t.replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? { na: false, n: Math.round(n * 100) / 100 } : { na: false, n: 0 }
}
function filasServiciosVehiculos(ws) {
  const items = [], omitidas = [], sku = unicos(), cab = cabecera(ws)
  const col = (...ns) => { for (const n of ns) if (cab[n]) return cab[n] }
  const cSrv = col('SERVICIO', 'SERVICIOS'), cRin = col('RIM', 'RIN'), cTipo = col('TIPODECARRO', 'TIPODEVEHICULO', 'VEHICULO', 'TIPO'), cPrecio = col('PRECIO', 'DIVISA', 'USD'), cBs = col('BS', 'BOLIVARES')
  if (!cSrv || !cPrecio) throw new Error('La hoja SERVICIOS DE VEHICULOS necesita al menos las columnas SERVICIO y PRECIO.')
  ws.eachRow((row, n) => {
    if (n === 1) return
    const g = i => (i ? celda(row.getCell(i).value) : null)
    const marca = txt(g(cSrv)).toUpperCase(), rin = txt(g(cRin)).replace(',', '.'), tipo_carro = txt(g(cTipo)).toUpperCase()
    const p = numeroServicio(g(cPrecio)), b = cBs ? numeroServicio(g(cBs)) : p
    if (!marca && !rin && !tipo_carro) return
    if (!marca) { omitidas.push(`Fila ${n}: falta el nombre del servicio`); return }
    const na = p.na || b.na, usd = na ? 0 : p.n, usd_bs = na ? 0 : (b.n > 0 ? b.n : usd)
    const item = { sku: sku(`SRV-${normSinAcento(marca)}-${normSinAcento(rin)}-${normSinAcento(tipo_carro)}`), marca, rin, tipo_carro, usd, usd_bs }
    if (na) item.no_aplica = true
    items.push(item)
  })
  return { items, omitidas }
}
function filasAlineacion(ws) {
  const items = [], omitidas = [], sku = unicos(), cab = cabecera(ws)
  const col = (...ns) => { for (const n of ns) if (cab[n]) return cab[n] }
  const cMarca = col('MARCADEVEHICULO', 'MARCA', 'VEHICULO'), cModelo = col('MODELO'), cDel = col('ALINEACIONDELANTERA', 'DELANTERA', 'TRENDELANTERO'), cAmbas = col('ALINEACIONDELANTERAYTRASERA', 'DELANTERAYTRASERA', 'AMBAS', 'DOS'), cLaina = col('SIREQUIERELAINA', 'SIREQUIERELAINAS', 'LAINA', 'LAINAS')
  if (!cMarca || !cModelo || !cDel) throw new Error('La hoja SERVICIO DE ALINEACION necesita las columnas MARCA DE VEHICULO, MODELO y ALINEACION DELANTERA.')
  ws.eachRow((row, n) => {
    if (n === 1) return
    const g = i => (i ? celda(row.getCell(i).value) : null)
    const marca = txt(g(cMarca)).toUpperCase(), modelo = txt(g(cModelo)).toUpperCase()
    if (!marca && !modelo) return
    if (!marca || !modelo) { omitidas.push(`Fila ${n}: ${marca} ${modelo} (falta marca o modelo)`); return }
    const d = numeroServicio(g(cDel)), dt = cAmbas ? numeroServicio(g(cAmbas)) : { na: false, n: 0 }, ln = cLaina ? numeroServicio(g(cLaina)) : { na: false, n: 0 }
    const na = d.na || (dt.na && d.n === 0)
    const item = { sku: sku(`ALI-${normSinAcento(marca)}-${normSinAcento(modelo)}`), marca, modelo, delantera: na ? 0 : d.n, ambas: na ? 0 : dt.n, laina: na ? 0 : ln.n }
    if (na) item.no_aplica = true
    items.push(item)
  })
  return { items, omitidas }
}

// Especificaciones: en el panel se escriben una por línea («Índice de carga: 91»); se guardan como [{ k, v }] y la web las muestra en ese orden
const especDeTexto = t => {
  const l = String(t ?? '').split('\n').map(x => x.trim()).filter(Boolean)
  if (l.length > 12) throw new Error('Máximo 12 especificaciones por producto.')
  return l.map(x => {
    const i = x.indexOf(':'), k = x.slice(0, i).trim(), v = x.slice(i + 1).trim()
    if (i < 1 || !k || !v) throw new Error(`Escribe cada especificación como «Nombre: valor» (revisa «${x.slice(0, 40)}»).`)
    if (k.length > 40 || v.length > 60) throw new Error(`La especificación «${k.slice(0, 20)}» es muy larga.`)
    return { k, v }
  })
}
const especATexto = e => (e || []).map(x => `${x.k}: ${x.v}`).join('\n')

// ---------- ajustes de la web (los edita el cliente en el panel; la web los lee desde catalogo.json) ----------
// Explicaciones que la web muestra con el icono «i» junto a cada especificación (vienen de la columna W del inventario de cauchos). Se editan en Ajustes de la web.
export const AYUDAS_BASE = {
  'Índice de carga': 'Carga máxima que un neumático puede soportar cuando se infla a la presión recomendada.',
  'Índice de carga dual': 'Carga máxima que un neumático puede soportar cuando se montan en pareja (dos cauchos juntos de cada lado). Este índice es menor por seguridad.',
  'Código de velocidad': 'Velocidad máxima a la que un neumático puede rodar con la carga indicada en su índice de carga.',
  'Presión máxima': 'Indica cuánta presión de aire debe tener el caucho al instalarlo. Se debe mantener el nivel correcto para asegurar un buen agarre, estabilidad y un desgaste parejo.',
  'TL/TT': 'TL = Tubeless: no requiere tripa y protector. TT = Tube Type: requiere tripa y protector.',
}
const PCT_BS_DEF = { cauchos: 5, baterias: 5, aceites: 5, filtros: 0, bicicletas: 5, otros: 5, servicios_vehiculos: 0, alineacion: 0 }
const PCT_BS_MC_DEF = { cauchos: 30, baterias: 30, aceites: 30, filtros: 30, bicicletas: 30, otros: 30, servicios_vehiculos: 30, alineacion: 30 }
export const leerPorcentajesBs = () => {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'porcentajes_bs.json'), 'utf8'))
    const d = raw.descuentos || {}
    return {
      maracay: { ...PCT_BS_DEF, ...(raw.maracay || {}) },
      master: { ...PCT_BS_MC_DEF, ...(raw.master || {}) },
      caracas: { ...PCT_BS_DEF, ...(raw.caracas || {}) },
      descuentos: {
        maracay: { ...(d.maracay || {}) },
        master: { ...(d.master || {}) },
        caracas: { ...(d.caracas || {}) },
      },
    }
  } catch { return { maracay: { ...PCT_BS_DEF }, master: { ...PCT_BS_MC_DEF }, caracas: { ...PCT_BS_DEF }, descuentos: { maracay: {}, master: {}, caracas: {} } } }
}
export const descuentoDivisas = (cat, sede = 'maracay') => {
  const k = sede === 'caracas' ? 'caracas' : sede === 'master' ? 'master' : 'maracay'
  const v = leerPorcentajesBs().descuentos?.[k]?.[cat]
  return v !== '' && v != null && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null
}
export const pctGeneralBs = (cat, sede = 'maracay') => {
  const k = sede === 'caracas' ? 'caracas' : sede === 'master' ? 'master' : 'maracay'
  const def = k === 'master' ? PCT_BS_MC_DEF : PCT_BS_DEF
  const pb = leerPorcentajesBs()[k] || def
  const v = Number(pb[cat])
  return Number.isFinite(v) && v >= 0 ? v : (def[cat] ?? (k === 'master' ? 30 : 5))
}
export const calcUsdBs = (usd, pct) => {
  const u = Number(usd) || 0
  if (!(u > 0)) return 0
  const p = Number(pct) || 0
  return p === 0 ? u : Math.ceil(u * (1 + p / 100) - 1e-6)
}
const AJUSTES_BASE = { servicios_compra: [], servicios_reglas: [], combo_detalle: '', mostrar_pendientes: true, ayudas_espec: AYUDAS_BASE }
export const leerAjustes = () => {
  try { return { ...AJUSTES_BASE, ...JSON.parse(fs.readFileSync(path.join(dir, 'ajustes_web.json'), 'utf8')) } } catch { return { ...AJUSTES_BASE } }
}
const normTelExcluido = t => {
  const d = String(t || '').replace(/\D/g, '')
  return d.length >= 10 ? d.slice(-10) : d
}
export const leerExcluidos = () => {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'numeros_excluidos.json'), 'utf8'))
    return Array.isArray(raw?.numeros) ? raw.numeros : []
  } catch { return [] }
}
export const esNumeroExcluido = tel => {
  const n = normTelExcluido(tel)
  if (n.length < 7) return false
  const env = (process.env.BOT_NUMEROS_EXCLUIDOS || '').split(/[\n,;]+/).map(x => x.trim()).filter(Boolean)
  return [...leerExcluidos(), ...env].some(x => normTelExcluido(x) === n)
}
// Servicios por marca o por marca + modelo: [{ marca, modelo?, servicios: [..] }]. Se suman a los generales (servicios_compra).
const lineas = v => (Array.isArray(v) ? v : String(v ?? '').split('\n')).map(x => String(x).trim()).filter(Boolean)
function validarReglas(r) {
  if (r == null || r === '') return []
  if (!Array.isArray(r)) throw new Error('Las reglas de servicios no tienen el formato correcto.')
  if (r.length > 60) throw new Error('Máximo 60 reglas de servicios.')
  return r.map((x, n) => {
    const marca = String(x?.marca ?? '').trim(), modelo = String(x?.modelo ?? '').trim(), servicios = lineas(x?.servicios)
    if (!marca || marca.length > 40) throw new Error(`Regla ${n + 1}: escribe la marca.`)
    if (modelo.length > 40) throw new Error(`Regla ${n + 1}: el modelo es muy largo (máximo 40 letras).`)
    if (!servicios.length) throw new Error(`Regla ${n + 1} (${marca}): escribe al menos un servicio.`)
    if (servicios.length > 12) throw new Error(`Regla ${n + 1} (${marca}): máximo 12 servicios.`)
    if (servicios.some(y => y.length > 60)) throw new Error(`Regla ${n + 1} (${marca}): cada servicio debe tener máximo 60 letras.`)
    return { marca, modelo, servicios }
  })
}
// ¿La regla {marca, modelo?} vale para este caucho? En algunos productos el modelo viene dentro de la marca («Sportrak SP716»):
// la marca coincide si empieza por la de la regla (palabras completas) y el modelo si es el campo modelo o una palabra de «marca modelo».
const pal = t => ` ${String(t || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()} `
export const coincide = (r, i) => {
  if (!pal(i.marca).startsWith(pal(r.marca))) return false
  return !r.modelo || norm(r.modelo) === norm(i.modelo || '') || pal(`${i.marca} ${i.modelo || ''}`).includes(pal(r.modelo))
}
// Servicios que vienen con un caucho: los generales + los de las reglas que cumple (marca, o marca + modelo) + los propios del producto.
// En el producto, una línea que empieza con «-» quita ese servicio solo para él (ej. «-Válvula nueva»).
// Servicios de una batería: solo los de su fila en el inventario (los generales de «servicios_compra» son de cauchos)
const propios = i => (i.servicios || []).filter(x => !String(x).startsWith('-'))
export const serviciosDe = (i, aj = leerAjustes()) => {
  const lista = [...(aj.servicios_compra || [])]
  for (const r of aj.servicios_reglas || []) {
    if (!coincide(r, i)) continue
    lista.push(...r.servicios)
  }
  const quitar = new Set()
  for (const x of i.servicios || []) { if (x.startsWith('-')) quitar.add(norm(x.slice(1))); else lista.push(x) }
  const vistos = new Set()
  return lista.filter(x => { const k = norm(x); if (!k || quitar.has(k) || vistos.has(k)) return false; vistos.add(k); return true })
}
// Marcas y modelos que existen, para elegirlos en las reglas. Marca = primera palabra del nombre (se puede escribir otra a mano);
// modelo = el campo modelo si lo hay, o la palabra con número que sigue a la marca («Sportrak SP716 HT» -> SP716).
const TIPO_O_LONAS = /^(\d+PR|PR|HT|AT|MT|RT|XT|LT|DIR|DIRECCIONAL|MIXTO|TACO|TUBELESS|RADIAL|WIDE)$/
export function opcionesMarcas(items) {
  const marcas = new Map()
  for (const i of items) {
    const palabras = String(i.marca || '').replace(/\([^)]*\)/g, ' ').split(/\s+/).filter(Boolean)
    if (!palabras.length) continue
    const k = palabras[0].toUpperCase(), m = marcas.get(k) ?? { marca: palabras[0], total: 0, modelos: new Set() }
    m.total++
    const mod = i.modelo || palabras.slice(1).find(w => /\d/.test(w) && !TIPO_O_LONAS.test(w.toUpperCase().replace(/[^A-Z0-9]/g, '')))
    if (mod) m.modelos.add(mod.toUpperCase())
    marcas.set(k, m)
  }
  return [...marcas.values()].sort((a, b) => a.marca.localeCompare(b.marca, 'es')).map(m => ({ marca: m.marca, total: m.total, modelos: [...m.modelos].sort((a, b) => a.localeCompare(b, 'es', { numeric: true })) }))
}
// «Nombre: explicación» por línea (o un objeto {nombre: explicación}); el nombre es el de la especificación tal como se ve en la tarjeta
export function validarAyudas(v) {
  if (v === undefined) return leerAjustes().ayudas_espec || AYUDAS_BASE      // si quien guarda no las envía, quedan las que ya había
  if (v === null) return AYUDAS_BASE
  const pares = Array.isArray(v) ? v : typeof v === 'object' ? Object.entries(v).map(([k, t]) => `${k}: ${t}`) : String(v).split('\n')
  const out = {}
  for (const l of pares.map(x => String(x).trim()).filter(Boolean)) {
    const m = l.match(/^([^:]{1,60}):\s*(.+)$/)
    if (!m) throw new Error(`Explicación «${l.slice(0, 40)}»: escribe «Nombre: explicación».`)
    if (m[2].length > 400) throw new Error(`La explicación de «${m[1].trim()}» es muy larga (máximo 400 letras).`)
    out[m[1].trim()] = m[2].trim()
  }
  if (Object.keys(out).length > 40) throw new Error('Máximo 40 explicaciones.')
  return out
}
export function validarAjustes(b) {
  const servicios = (Array.isArray(b.servicios_compra) ? b.servicios_compra : String(b.servicios_compra ?? '').split('\n')).map(x => String(x).trim()).filter(Boolean)
  if (servicios.length > 12) throw new Error('Máximo 12 servicios.')
  if (servicios.some(x => x.length > 60)) throw new Error('Cada servicio debe tener máximo 60 letras.')
  const combo = String(b.combo_detalle ?? '').trim()
  if (combo.length > 80) throw new Error('El detalle del filtro debe tener máximo 80 letras.')
  return { servicios_compra: servicios, servicios_reglas: validarReglas(b.servicios_reglas), ayudas_espec: validarAyudas(b.ayudas_espec), combo_detalle: combo, mostrar_pendientes: b.mostrar_pendientes !== false && b.mostrar_pendientes !== 'false' }
}

const extra = i => {
  if ('etiqueta' in i) return i.etiqueta                                   // texto escrito a mano en el panel
  const t = [...(i.detalle || '').matchAll(/\(([^)]*)\)|\b(CON SET|SIN SET)\b/g)].map(m => m[1] || m[2])
  if ((i.nota || '').startsWith('Diseño')) t.push(i.nota)
  return t.map(x => (x === x.toUpperCase() ? x[0] + x.slice(1).toLowerCase() : x)).join(' · ')
}
// En Maracay la disponibilidad neta es CM + MC: si una sede tiene -1 y la otra +1, el neto es 0 (agotado en ambas).
const netoMaracay = i => Math.trunc(Number(i.stock?.tienda_1) || 0) + Math.trunc(Number(i.stock?.tienda_2) || 0)
const comun = i => ({ m: i.marca, u: i.usd, b: i.usd_bs, ...(i.usd_c > 0 && { uc: i.usd_c, bc: i.usd_bs_c }), ...(i.solo === 'caracas' && { sc: 1 }), t1: netoMaracay(i) > 0 ? nivel(i.stock.tienda_1) : 0, t2: netoMaracay(i) > 0 ? nivel(i.stock.tienda_2) : 0, ...(i.stock.caracas != null && { c: nivel(i.stock.caracas) }), x: extra(i), ...(i.imagen && { i: `${PUBLICO}/img/${i.imagen}` }) })

// Cada categoría: archivo, hoja del Excel, cómo se lee, cómo se muestra y qué campos tiene el formulario
export const CATS = {
  cauchos: {
    archivo: 'inventario.json', hoja: 'CAUCHOS', leer: filasCauchos,
    nombre: i => `${i.marca} ${i.medida}`,
    web: (i, aj) => {
      const qm = Math.min(5, Math.max(0, netoMaracay(i)))
      const qc = i.stock?.caracas != null ? Math.min(5, Math.max(0, entero(i.stock.caracas))) : 0
      return { ...comun(i), ...(qm > 0 && { qm }), ...(qc > 0 && { qc }), z: i.medida, r: i.rin, ...(soloEnPar(i, 'maracay') && { pm: 1 }), ...(soloEnPar(i, 'caracas') && { pc: 1 }), ...(serviciosDe(i, aj).length && { sv: serviciosDe(i, aj) }), ...(i.modelo && { mo: i.modelo }), ...(i.tipo && { ti: i.tipo }), ...(i.lonas && { lo: i.lonas }), ...(i.espec?.length && { e: Object.fromEntries(i.espec.map(x => [x.k, x.v])) }) }
    },
    orden: (a, b) => (a.r ?? 0) - (b.r ?? 0) || a.z.localeCompare(b.z) || a.u - b.u,
    campos: b => {
      const medida = String(b.medida ?? '').trim()
      if (!medida || medida.length > 30) throw new Error('Escribe la medida, por ejemplo 265/60R18.')
      const modelo = String(b.modelo ?? '').trim(), tipo = String(b.tipo ?? '').trim()
      if (modelo.length > 40) throw new Error('El modelo es muy largo (máximo 40 letras).')
      if (tipo.length > 30) throw new Error('El tipo es muy largo (máximo 30 letras).')
      const lonas = b.lonas === '' || b.lonas == null ? 0 : Math.round(Number(b.lonas))
      if (!(lonas >= 0 && lonas <= 40)) throw new Error('Las lonas deben ser un número, por ejemplo 16.')
      const servicios = lineas(b.servicios)
      if (servicios.length > 12) throw new Error('Máximo 12 servicios por producto.')
      if (servicios.some(x => x.length > 61)) throw new Error('Cada servicio debe tener máximo 60 letras.')
      const cantMin = normalizarCantMinima(b.cant_minima)
      return { medida, rin: b.rin === '' || b.rin == null ? medidaYRin(medida)[1] : Number(b.rin), modelo, tipo, lonas, cant_minima: cantMin === 'PAR' ? 'PAR' : undefined, espec: especDeTexto(b.espec), servicios }
    },
    vista: i => ({ medida: i.medida, rin: i.rin, modelo: i.modelo ?? '', tipo: i.tipo ?? '', lonas: i.lonas ?? '', cant_minima: i.cant_minima === 'PAR' ? 'PAR' : 'UNIDAD', espec: especATexto(i.espec), servicios: (i.servicios || []).join('\n') }),
  },
  baterias: {
    archivo: 'baterias.json', hoja: 'BATERIAS', leer: filasBaterias,
    nombre: i => `${i.marca} ${i.descripcion}`,
    web: i => ({ ...comun(i), d: i.descripcion, g: i.grupo, k: gruposDe(i.grupo), ...(propios(i).length && { sv: propios(i) }), ...(i.amp && { a: i.amp }), ...(i.garantia && { w: i.garantia }), ...(i.espec?.length && { e: Object.fromEntries(i.espec.map(x => [x.k, x.v])) }) }),
    orden: (a, b) => a.g.localeCompare(b.g, 'es', { numeric: true }) || a.u - b.u,
    campos: b => {
      const descripcion = String(b.descripcion ?? '').trim(), grupo = String(b.grupo ?? '').trim()
      if (!descripcion || descripcion.length > 80) throw new Error('Escribe la descripción, por ejemplo 1000 AMP / 24R.')
      if (!grupo || grupo.length > 40) throw new Error('Escribe el grupo, por ejemplo GRUPO 24.')
      const amp = Number(b.amp) > 0 ? Math.round(Number(b.amp)) : (descripcion.match(/(\d{3,4})\s*AMP/i) || [])[1]
      const pol = String(b.polaridad ?? '').trim().toUpperCase()
      if (pol && !['DERECHA', 'IZQUIERDA'].includes(pol)) throw new Error('La polaridad es DERECHA o IZQUIERDA.')
      const desc = pol && polaridadDe(descripcion) !== pol ? `${descripcion.replace(/\s*\/?\s*\b(DERECHA|IZQUIERDA)\b/gi, '').trim()} / ${pol}` : descripcion     // la polaridad va en la descripción, como en el inventario
      if (desc.length > 80) throw new Error('La descripción con la polaridad pasa de 80 letras: acórtala.')
      const servicios = lineas(b.servicios)
      if (servicios.length > 12) throw new Error('Máximo 12 servicios por producto.')
      if (servicios.some(x => x.length > 61)) throw new Error('Cada servicio debe tener máximo 60 letras.')
      const cu = b.chatarra_usd === '' || b.chatarra_usd == null ? 0 : Number(b.chatarra_usd), cb = b.chatarra_bs === '' || b.chatarra_bs == null ? 0 : Number(b.chatarra_bs), cbmc = b.chatarra_bs_mc === '' || b.chatarra_bs_mc == null ? 0 : Number(b.chatarra_bs_mc)
      if (!(cu >= 0) || !(cb >= 0) || !(cbmc >= 0)) throw new Error('El recargo de la batería vieja (chatarra) debe ser un número.')
      const o = { descripcion: desc, grupo, servicios, espec: especDeTexto(b.espec), chatarra: cu > 0 || cb > 0 || cbmc > 0 ? { usd: cu, bs: cb, ...(cbmc > 0 && { bs_mc: cbmc }) } : undefined }
      if (amp) o.amp = Number(amp)
      if (Number(b.garantia) > 0) o.garantia = Math.round(Number(b.garantia))
      return o
    },
    vista: i => ({ descripcion: i.descripcion, grupo: i.grupo, amp: i.amp ?? '', garantia: i.garantia ?? '', polaridad: polaridadDe(i.descripcion), servicios: (i.servicios || []).join('\n'), espec: especATexto(i.espec), chatarra_usd: i.chatarra?.usd > 0 ? i.chatarra.usd : '', chatarra_bs: i.chatarra?.bs > 0 ? i.chatarra.bs : '', chatarra_bs_mc: i.chatarra?.bs_mc > 0 ? i.chatarra.bs_mc : '' }),
  },
  aceites: {
    archivo: 'aceites.json', hoja: 'ACEITES', leer: filasAceites,
    nombre: i => [i.marca, i.linea, i.tipo, i.presentacion].filter(Boolean).join(' '),
    web: i => ({ ...comun(i), t: i.tipo, p: i.presentacion, ...(i.linea && { l: i.linea }) }),
    orden: (a, b) => a.t.localeCompare(b.t, 'es', { numeric: true }) || a.p.localeCompare(b.p, 'es', { numeric: true }) || a.u - b.u,
    campos: b => {
      const tipo = String(b.tipo ?? '').trim(), presentacion = String(b.presentacion ?? '').trim(), linea = String(b.linea ?? '').trim()
      if (!tipo || tipo.length > 60) throw new Error('Escribe el tipo de aceite, por ejemplo 20W-50 MINERAL.')
      if (!presentacion || presentacion.length > 40) throw new Error('Escribe la presentación, por ejemplo Litro o 4 Litros.')
      if (linea.length > 40) throw new Error('La línea es muy larga (máximo 40 letras).')
      return { tipo, presentacion, ...(linea && { linea }) }
    },
    vista: i => ({ tipo: i.tipo, presentacion: i.presentacion, linea: i.linea ?? '' }),
  },
}

CATS.bicicletas = {
  archivo: 'bicicletas.json', hoja: 'BICICLETAS', leer: filasBicicletas,
  nombre: i => `Bicicleta rin ${i.rin} modelo ${i.modelo}`,
  web: i => ({ ...comun(i), t1: 0, t2: nivel(i.stock.tienda_2), c: undefined, r: i.rin, d: i.modelo, ...(i.para && { p: i.para }), ...(i.colores && { co: i.colores }) }),
  orden: (a, b) => a.r - b.r || String(a.d).localeCompare(String(b.d), 'es', { numeric: true }) || a.u - b.u,
  campos: b => {
    const rin = Math.round(Number(b.rin)), modelo = String(b.modelo ?? '').trim()
    if (!(rin >= 10 && rin <= 32)) throw new Error('Escribe el rin de la bicicleta, por ejemplo 20.')
    if (!modelo || modelo.length > 30) throw new Error('Escribe el modelo, por ejemplo 130.')
    return { rin, modelo, para: String(b.para ?? '').trim().slice(0, 30), colores: String(b.colores ?? '').trim().slice(0, 120), caracteristicas: String(b.caracteristicas ?? '').trim().slice(0, 300) || undefined }
  },
  vista: i => ({ rin: i.rin, modelo: i.modelo, para: i.para ?? '', colores: i.colores ?? '', caracteristicas: i.caracteristicas ?? '' }),
}

CATS.filtros = {
  archivo: 'filtros.json', hoja: 'FILTROS DE ACEITE', leer: filasFiltros,
  nombre: i => `${i.marca} ${i.modelo}${i.equivalencia && i.equivalencia !== i.modelo ? ' (' + i.equivalencia + ')' : ''}`,
  web: i => ({ ...comun(i), mo: i.modelo, ...(i.equivalencia && { eq: i.equivalencia }), ...(i.tipo && { ti: i.tipo }) }),
  orden: (a, b) => String(a.eq || a.mo || '').localeCompare(String(b.eq || b.mo || ''), 'es', { numeric: true }) || a.u - b.u,
  campos: b => {
    const modelo = String(b.modelo ?? '').trim(), equivalencia = String(b.equivalencia ?? '').trim().toUpperCase(), tipo = String(b.tipo ?? '').trim().toUpperCase()
    if (!modelo && !equivalencia) throw new Error('Escribe el modelo del filtro o su equivalencia Millard (ej. ML-3593).')
    if (modelo.length > 40 || equivalencia.length > 30 || tipo.length > 30) throw new Error('El modelo o la equivalencia son muy largos.')
    return { modelo: modelo || equivalencia, ...(equivalencia && { equivalencia }), ...(tipo && { tipo }) }
  },
  vista: i => ({ modelo: i.modelo ?? '', equivalencia: i.equivalencia ?? '', tipo: i.tipo ?? '' }),
}

CATS.otros = {                                                             // bornes, bujías, tuercas…: «marca» guarda el nombre del artículo
  archivo: 'otros.json', hoja: 'OTROS', leer: filasOtros,
  nombre: i => `${i.marca} ${i.descripcion}`,
  web: i => ({ ...comun(i), d: i.descripcion }),
  orden: (a, b) => a.m.localeCompare(b.m, 'es') || String(a.d).localeCompare(String(b.d), 'es') || a.u - b.u,
  campos: b => {
    const descripcion = String(b.descripcion ?? '').trim()
    if (!descripcion || descripcion.length > 80) throw new Error('Escribe la descripción, por ejemplo Champion o Set de 4 tuercas + 1 llave.')
    return { descripcion }
  },
  vista: i => ({ descripcion: i.descripcion }),
}

CATS.compatibilidad = {
  archivo: 'compatibilidad.json', hoja: 'COMPATIBILIDAD', leer: filasCompat, sinProductos: true,
  nombre: i => `${i.marca} ${i.modelo} ${i.desde || ''}-${i.hasta === 9999 ? '' : i.hasta}`,
  web: i => ({ o: i.marca, d: i.modelo, a: i.desde, b: i.hasta, g: gruposDe(i.grupo), r: i.grupo, ...(polaridadDe(i.polaridad) && { p: polaridadDe(i.polaridad) }), ...(i.grupos && { m: Object.fromEntries(Object.entries(i.grupos).map(([k, t]) => [k, gruposDe(t)])) }) }),
  orden: (a, b) => a.o.localeCompare(b.o) || a.d.localeCompare(b.d, 'es', { numeric: true }) || a.a - b.a,
  validar: (b, previo = {}) => {
    const marca = String(b.marca ?? '').trim().toUpperCase(), modelo = String(b.modelo ?? '').trim().toUpperCase()
    if (!marca || marca.length > 40) throw new Error('Escribe la marca del vehículo.')
    if (!modelo || modelo.length > 60) throw new Error('Escribe el modelo del vehículo.')
    const grupos = {}                                                          // «Fulgor: 24» por línea = una columna por marca de batería del Excel
    for (const l of lineas(b.grupos)) {
      const m = l.match(/^([^:]+):\s*(.+)$/)
      if (!m || !norm(m[1]) || !gruposDe(m[2]).length) throw new Error(`Grupo por marca: «${l}» no se entiende. Escribe «Marca: grupo», por ejemplo «Fulgor: 24».`)
      grupos[norm(m[1])] = m[2].trim()
    }
    const union = [...new Set(Object.values(grupos).flatMap(gruposDe))].join(', ')
    const grupo = union || String(b.grupo ?? '').trim()                       // con grupos por marca, el general siempre sale de ellos (no queda desactualizado al editar)
    if (!gruposDe(grupo).length) throw new Error('Escribe el grupo de batería, por ejemplo GRUPO 24 (varios separados por coma), o el grupo de cada marca.')
    const pol = String(b.polaridad ?? '').trim().toUpperCase()
    if (pol && !['DERECHA', 'IZQUIERDA'].includes(pol)) throw new Error('La polaridad es DERECHA o IZQUIERDA.')
    const amp = b.amp_min === '' || b.amp_min == null ? 0 : Number(b.amp_min)
    if (!(amp >= 0)) throw new Error('El amperaje mínimo debe ser un número.')
    const desde = b.desde === '' || b.desde == null ? 0 : anio(b.desde), hasta = b.hasta === '' || b.hasta == null ? 9999 : anio(b.hasta)
    if (desde == null || hasta == null || desde > hasta) throw new Error('Revisa los años: «desde» no puede ser mayor que «hasta».')
    return { ...previo, marca, modelo, desde, hasta, grupo, grupos: Object.keys(grupos).length ? grupos : undefined, polaridad: pol || undefined, amp_min: amp > 0 ? Math.round(amp) : undefined }
  },
  vistaCompleta: i => ({ sku: i.sku, marca: i.marca, modelo: i.modelo, desde: i.desde || '', hasta: i.hasta === 9999 ? '' : i.hasta, grupo: i.grupo, por_marca: i.grupos ? porMarcaTexto(i.grupos) : '', grupos: Object.entries(i.grupos || {}).map(([k, t]) => `${nombreMarcaBateria(k)}: ${t}`).join('\n'), polaridad: polaridadDe(i.polaridad), amp_min: i.amp_min ?? '', manual: i.sku.startsWith('MAN-') }),
}
CATS.servicios_vehiculos = {
  archivo: 'servicios_vehiculos.json', hoja: 'SERVICIOS DE VEHICULOS', leer: filasServiciosVehiculos, sinProductos: true, noWeb: true,
  nombre: i => [i.marca, i.rin && `Rin ${i.rin}`, i.tipo_carro].filter(Boolean).join(' · '),
  validar: (b, previo = {}) => {
    const marca = String(b.marca ?? '').trim().toUpperCase(), rin = String(b.rin ?? '').trim().replace(',', '.'), tipo_carro = String(b.tipo_carro ?? '').trim().toUpperCase()
    if (!marca || marca.length > 60) throw new Error('Escribe el servicio (ej. BALANCEO, MONTURA, ROTACION, REVISION DE TREN DELANTERO).')
    if (rin.length > 15 || tipo_carro.length > 60) throw new Error('El rin o tipo de vehículo es demasiado largo.')
    const na = b.no_aplica === true || b.no_aplica === '1' || /^n\/?a$/i.test(String(b.no_aplica ?? ''))
    const usd = na ? 0 : (b.usd === '' || b.usd == null ? 0 : Number(String(b.usd).replace(',', '.')))
    const bsRaw = na ? 0 : (b.usd_bs === '' || b.usd_bs == null ? 0 : Number(String(b.usd_bs).replace(',', '.')))
    if (!(usd >= 0) || !(bsRaw >= 0)) throw new Error('El precio debe ser un número mayor o igual a 0.')
    const item = { ...previo, marca, rin, tipo_carro, usd: Math.round(usd * 100) / 100, usd_bs: bsRaw > 0 ? Math.round(bsRaw * 100) / 100 : Math.round(usd * 100) / 100 }
    if (na) item.no_aplica = true; else delete item.no_aplica
    return item
  },
  vistaCompleta: i => ({ sku: i.sku, marca: i.marca, rin: i.rin || '', tipo_carro: i.tipo_carro || '', no_aplica: i.no_aplica ? '1' : '', usd: i.no_aplica ? '' : (i.usd ?? ''), usd_bs: i.no_aplica ? '' : (i.usd_bs ?? ''), manual: i.sku.startsWith('MAN-') }),
}
CATS.alineacion = {
  archivo: 'alineacion.json', hoja: 'SERVICIO DE ALINEACION', leer: filasAlineacion, sinProductos: true, noWeb: true,
  nombre: i => `${i.marca} ${i.modelo}`,
  validar: (b, previo = {}) => {
    const marca = String(b.marca ?? '').trim().toUpperCase(), modelo = String(b.modelo ?? '').trim().toUpperCase()
    if (!marca || marca.length > 40) throw new Error('Escribe la marca del vehículo (ej. CHEVROLET).')
    if (!modelo || modelo.length > 60) throw new Error('Escribe el modelo del vehículo (ej. AVEO).')
    const na = b.no_aplica === true || b.no_aplica === '1' || /^n\/?a$/i.test(String(b.no_aplica ?? ''))
    const numF = v => (na || v === '' || v == null ? 0 : Number(String(v).replace(',', '.')))
    const delantera = numF(b.delantera), ambas = numF(b.ambas), laina = numF(b.laina)
    if (!(delantera >= 0) || !(ambas >= 0) || !(laina >= 0)) throw new Error('Los montos de alineación deben ser números mayores o iguales a 0.')
    const item = { ...previo, marca, modelo, delantera: Math.round(delantera * 100) / 100, ambas: Math.round(ambas * 100) / 100, laina: Math.round(laina * 100) / 100 }
    if (na) item.no_aplica = true; else delete item.no_aplica
    return item
  },
  vistaCompleta: i => ({ sku: i.sku, marca: i.marca, modelo: i.modelo, no_aplica: i.no_aplica ? '1' : '', delantera: i.no_aplica || !i.delantera ? '' : i.delantera, ambas: i.no_aplica || !i.ambas ? '' : i.ambas, laina: i.no_aplica || !i.laina ? '' : i.laina, manual: i.sku.startsWith('MAN-') }),
}
// «FULGORBLACK» -> «Fulgor Black»: el nombre con el que aparece la marca en las baterías de la lista (si no hay, queda como viene en la tabla)
function nombreMarcaBateria(k) {
  for (const b of leer('baterias')) { const w = String(b.marca || '').trim().split(/\s+/); let acc = ''; for (let n = 0; n < w.length; n++) { acc += norm(w[n]); if (acc === k) return w.slice(0, n + 1).join(' '); if (acc.length >= k.length) break } }
  return k
}
const porMarcaTexto = grupos => Object.entries(grupos).map(([k, t]) => `${nombreMarcaBateria(k)}: ${gruposDe(t).join(' o ')}`).join(' · ')
const ruta = cat => path.join(dir, CATS[cat].archivo)
const leer = cat => (fs.existsSync(ruta(cat)) ? JSON.parse(fs.readFileSync(ruta(cat), 'utf8')) : [])
const escribir = (nombre, datos) => { const f = path.join(dir, nombre); fs.writeFileSync(f + '.tmp', JSON.stringify(datos)); fs.renameSync(f + '.tmp', f) }

export const aCatalogo = todo => {
  const salida = { actualizado: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Caracas' }) }
  const aj = leerAjustes()
  for (const [cat, c] of Object.entries(CATS)) if (!c.noWeb) salida[cat] = (todo[cat] ?? leer(cat)).map(i => c.web(i, aj)).sort(c.orden)
  salida.items = salida.cauchos                                            // compatibilidad con la primera versión de la web
  salida.ajustes = aj
  salida.carrusel = carruselParaWeb()                                         // categorías con carrusel personalizado; las demás se arman solas
  salida.tasas = manualesVigentes()                                           // tasa fijada a mano en el panel (si vale hoy); la web la prefiere a la de la API
  return salida
}
const guardar = (cat, items) => {                                          // Nexo y la web siempre ven lo mismo
  escribir(CATS[cat].archivo, items)
  if (!CATS[cat].noWeb) escribir('catalogo.json', aCatalogo({ [cat]: items }))
}
const respaldar = cat => {
  if (!fs.existsSync(ruta(cat))) return
  fs.mkdirSync(path.join(dir, 'respaldos'), { recursive: true })
  fs.copyFileSync(ruta(cat), path.join(dir, 'respaldos', `${cat}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`))
}

// ---------- Excel ----------
// Nombres con que el cliente puede llamar a cada pestaña («INVENTARIO CAUCHOS», «INVENTARIO DE BATERIA», «Copia de BICICLETAS»…); «DIMENSIONES DE CAUCHOS» no cuenta
// Google Sheets al exportar a .xlsx incluye tablas/comentarios/formato condicional que rompen el parser XML de ExcelJS: si falla, se sanea el zip en memoria y se reintenta.
async function cargarLibroXlsx(buffer) {
  const wb1 = new ExcelJS.Workbook()
  try { await wb1.xlsx.load(buffer); return wb1 } catch {}
  try {
    const zip = await JSZip.loadAsync(buffer)
    for (const k of Object.keys(zip.files)) {
      if (/^xl\/(tables|comments|threadedComments|documenttasks|persons|drawings)\b|^xl\/comments\d*\.xml$|^xl\/worksheets\/_rels\//.test(k)) zip.remove(k)
      else if (/^xl\/worksheets\/sheet\d+\.xml$/.test(k)) {
        const xml = await zip.file(k).async('string')
        zip.file(k, xml
          .replace(/<conditionalFormatting\b[\s\S]*?<\/conditionalFormatting>/g, '')
          .replace(/<dataValidations\b[\s\S]*?<\/dataValidations>/g, '')
          .replace(/<tableParts\b[\s\S]*?<\/tableParts>/g, '')
          .replace(/<extLst\b[\s\S]*?<\/extLst>/g, '')
          .replace(/<(?:legacyDrawing|drawing)\b[^>]*\/>/g, ''))
      } else if (k === '[Content_Types].xml') {
        const ct = await zip.file(k).async('string')
        zip.file(k, ct.replace(/<Override\b[^>]*PartName="\/xl\/(?:tables|comments|threadedComments|documenttasks|persons|drawings)[^"]*"[^>]*\/>/g, ''))
      }
    }
    const limpio = await zip.generateAsync({ type: 'nodebuffer' })
    const wb2 = new ExcelJS.Workbook()
    await wb2.xlsx.load(limpio)
    return wb2
  } catch {
    throw new Error('No se pudo leer el archivo. Debe ser un Excel .xlsx.')
  }
}

const HOJAS = { cauchos: /^(inventario\s+(de\s+)?)?caucho/i, baterias: /^(inventario\s+(de\s+)?)?bater/i, aceites: /^(inventario\s+(de\s+)?)?aceite/i, filtros: /^(inventario\s+(de\s+)?)?filtros?\b/i, bicicletas: /bicicleta/i, otros: /^otros?\b/i, servicios_vehiculos: /^servicios?\s+(de\s+)?veh[ií]culos?$|^servicios$/i, alineacion: /alineaci[oó]n/i, compatibilidad: /^(?!.*filtro).*(compat|aplicaci[oó]n)/i }
export async function leerExcel(buffer, op = {}) {
  const wb = await cargarLibroXlsx(buffer)
  const out = {}
  for (const [cat, c] of Object.entries(CATS)) { if (op.tienda === 'caracas' && c.sinProductos) continue; const ws = wb.getWorksheet(c.hoja) || wb.worksheets.find(w => HOJAS[cat]?.test(w.name.trim())); if (ws) out[cat] = c.leer(ws, op) }
  if (out.cauchos) { const hc = wb.getWorksheet(CATS.cauchos.hoja) || wb.worksheets.find(w => HOJAS.cauchos?.test(w.name.trim())); const ay = hc ? ayudasDeHoja(hc) : {}; if (Object.keys(ay).length) out.cauchos.ayudas = ay }
  const dims = leerDimensiones(wb)
  if (out.cauchos && dims.size) {
    out.cauchos.items = conDimensiones(out.cauchos.items, dims)
    const sin = [...new Set(out.cauchos.items.filter(i => i.medida && !dims.has(claveMedida(i.medida))).map(i => i.medida))]
    if (sin.length) out.cauchos.omitidas.push(`Aviso (sí se cargaron): ${sin.length} medidas sin dimensiones en la hoja DIMENSIONES DE CAUCHOS: ${sin.join(', ')}`)
  }
  const sinCodigo = Object.values(out).reduce((n, r) => n + r.omitidas.filter(o => /sin código (CM ni MC|CCS)/.test(o)).length, 0)
  if (!Object.values(out).some(r => r.items.length) && sinCodigo) throw new Error(`Ninguna fila tiene código: ${sinCodigo} productos se quedaron fuera porque les falta el ${op.tienda === 'caracas' ? 'CODIGO CCS' : 'CODIGO CM o el CODIGO MC'}. Llena esas columnas y vuelve a subir el archivo.`)
  if (!Object.values(out).some(r => r.items.length)) throw new Error('No se encontró ningún producto con precio. Sube la lista «MCY - LISTA DE PRECIOS» con sus hojas CAUCHOS, BATERIAS y ACEITES.')
  return out
}
// Lo que se compara de cada producto al volver a cargar un Excel (por código): todo lo que la carga reemplaza, incluido lo que el administrador
// pudo poner a mano en el panel (existencia de Caracas, etiqueta, especificaciones…)
// En un archivo de Caracas solo cambian los datos propios de Caracas (el resto del producto sigue siendo el de Maracay)
const valoresCaracas = i => ({ 'Código CCS': i.codigo_ccs, 'Precio en Caracas': precioTxt(i), 'Precio en Caracas pagando en bolívares (equivale a)': i.usd_bs > 0 ? 'REF ' + i.usd_bs : '', 'Existencia Caracas': i.stock?.caracas })
const valoresComparables = (cat, i, tienda = 'maracay') => tienda === 'caracas' ? valoresCaracas(i)
  : cat === 'servicios_vehiculos' ? { Servicio: i.marca, Rin: i.rin, 'Tipo de carro': i.tipo_carro, Precio: i.no_aplica ? 'N/A' : (i.usd || ''), Bs: i.no_aplica ? 'N/A' : (i.usd_bs || '') }
  : cat === 'alineacion' ? { Marca: i.marca, Modelo: i.modelo, 'Alineación delantera': i.no_aplica ? 'N/A' : (i.delantera || ''), 'Delantera y trasera': i.no_aplica ? 'N/A' : (i.ambas || ''), 'Si requiere laina': i.no_aplica ? 'N/A' : (i.laina || '') }
  : ({
    Marca: i.marca, ...(cat === 'aceites' && { Línea: i.linea }), Modelo: i.modelo, Tipo: i.tipo, Lonas: i.lonas, ...(cat === 'cauchos' && { 'Cantidad mínima': i.cant_minima || 'UNIDAD' }), Medida: i.medida, Rin: i.rin, Descripción: i.descripcion, Grupo: i.grupo, Amperaje: i.amp, 'Garantía (meses)': i.garantia,
    Presentación: i.presentacion, Para: i.para, Colores: i.colores, 'Código CM': i.codigo_cm, 'Código MC': i.codigo_mc,
    ...(CATS[cat].sinProductos ? { 'Grupos por marca de batería': Object.entries(i.grupos || {}).map(([k, g]) => `${k}: ${g}`).join(' · ') }
      : { Precio: precioTxt(i), 'Precio pagando en bolívares (equivale a)': i.usd_bs > 0 ? 'REF ' + i.usd_bs : '', 'Existencia CM': i.stock?.tienda_1, 'Existencia MC': i.stock?.tienda_2 }),
    Especificaciones: especTxt(i), Servicios: (i.servicios || []).join(' · '), 'Etiqueta (texto manual)': i.etiqueta, 'Chatarra': i.chatarra ? `REF ${i.chatarra.usd} / ${i.chatarra.bs} Bs` : '',
  })
// Para cada producto que ya estaba publicado y sigue en el archivo: qué campos cambian y si el administrador lo había editado a mano en el panel
function cambiosDe(cat, antes, despues, tienda = 'maracay') {
  const a = new Map(antes.map(i => [i.sku, i])), salida = new Map()
  for (const i of despues) {
    const x = a.get(i.sku); if (!x) continue
    const va = valoresComparables(cat, x, tienda), vd = valoresComparables(cat, i, tienda), vacio = v => (v === undefined || v === null || v === '' ? '(vacío)' : String(v))
    const cambios = Object.keys(vd).filter(k => vacio(va[k]) !== vacio(vd[k])).map(k => `${k}: ${vacio(va[k])} → ${vacio(vd[k])}`)
    salida.set(i.sku, { nombre: CATS[cat].nombre(i), codigo: i.codigo_cm || i.codigo_mc || i.sku, cambios, aMano: Boolean(x.modificado_panel) && cambios.length > 0, fecha: x.modificado_panel })
  }
  return salida
}
function comparar(cat, antes, despues, diff = cambiosDe(cat, antes, despues)) {
  const a = new Map(antes.map(i => [i.sku, i])), d = new Map(despues.map(i => [i.sku, i]))
  const nombre = CATS[cat].nombre, conCambios = [...diff.values()].filter(x => x.cambios.length)
  const fmtAli = i => (i.no_aplica ? 'N/A' : i.delantera > 0 ? `REF ${i.delantera}${i.ambas > 0 ? '/' + i.ambas : ''}` : 'sin tarifa')
  const precios = cat === 'alineacion'
    ? [...d.values()].filter(i => a.has(i.sku) && fmtAli(a.get(i.sku)) !== fmtAli(i)).map(i => `${nombre(i)}: ${fmtAli(a.get(i.sku))} → ${fmtAli(i)}`)
    : [...d.values()].filter(i => a.has(i.sku) && (a.get(i.sku).usd !== i.usd || a.get(i.sku).usd_bs !== i.usd_bs || Boolean(a.get(i.sku).no_aplica) !== Boolean(i.no_aplica))).map(i => `${nombre(i)}: ${a.get(i.sku).no_aplica ? 'N/A' : 'REF ' + a.get(i.sku).usd} → ${i.no_aplica ? 'N/A' : 'REF ' + i.usd}`)
  return {
    nuevos: [...d.values()].filter(i => !a.has(i.sku)).map(nombre),
    quitados: [...a.values()].filter(i => !d.has(i.sku)).map(nombre),
    precios,
    cambiados: conCambios.map(x => ({ nombre: x.nombre, codigo: x.codigo, cambios: x.cambios, a_mano: x.aMano, fecha: x.fecha })),
    a_mano: conCambios.filter(x => x.aMano).length,
  }
}

// ---------- precios y existencias de Caracas ----------
// Un producto puede tener precio propio en Caracas (usd_c y usd_bs_c), su existencia (stock.caracas) y su código CCS. El archivo de Caracas se une con
// lo ya publicado por ese código o, si no hay, por los datos del producto; los productos que solo se venden en Caracas llevan solo: 'caracas'.
const CLAVE_NATURAL = {
  cauchos: i => [i.medida, i.marca, i.modelo, i.tipo], baterias: i => [i.marca, i.grupo, i.amp], aceites: i => [i.tipo, i.presentacion, i.marca, i.linea],
  filtros: i => [i.marca, i.modelo, i.equivalencia], bicicletas: i => [i.rin, i.modelo], otros: i => [i.marca, i.descripcion],
}
const claveNat = (cat, i) => (CLAVE_NATURAL[cat] ? CLAVE_NATURAL[cat](i).map(x => norm(x ?? '')).join('|') : null)
const tieneCaracas = i => Boolean(i.codigo_ccs || i.usd_c > 0 || i.stock?.caracas != null || i.solo === 'caracas')
const sinCaracas = i => { const { usd_c, usd_bs_c, codigo_ccs, ...x } = i; const { caracas, ...stock } = i.stock || {}; return { ...x, stock } }
const vistaCaracas = i => ({ ...i, usd: i.usd_c || 0, usd_bs: i.usd_bs_c || 0, stock: { tienda_1: 0, tienda_2: 0, caracas: i.stock?.caracas } })
function emparejarCaracas(cat, actual, nuevos) {
  const porCcs = new Map(actual.filter(i => i.codigo_ccs).map(i => [i.codigo_ccs, i])), porNat = new Map(), usados = new Set(), pares = []
  for (const i of actual) { const k = claveNat(cat, i); if (k && !porNat.has(k)) porNat.set(k, i) }
  for (const n of nuevos) {
    let e = (n.codigo_ccs && porCcs.get(n.codigo_ccs)) || porNat.get(claveNat(cat, n)) || null
    if (e && usados.has(e.sku)) e = null
    if (e) usados.add(e.sku)
    pares.push({ nuevo: n, existente: e })
  }
  return { pares, sinPar: actual.filter(i => !usados.has(i.sku) && tieneCaracas(i)) }
}
function fusionarCaracas(cat, actual, nuevos) {
  const manuales = actual.filter(i => i.sku.startsWith('MAN-')), base = actual.filter(i => !i.sku.startsWith('MAN-'))
  const { pares, sinPar } = emparejarCaracas(cat, base, nuevos), unidos = new Map(), creados = [], sueltos = new Set(sinPar.map(i => i.sku))
  for (const { nuevo: n, existente: e } of pares) {
    if (e) {
      const ccsSt = n._stock_vacio && e.codigo_ccs && e.stock?.caracas != null ? e.stock.caracas : n.stock.caracas
      const x = { ...e, stock: { ...e.stock, caracas: ccsSt } }
      if (n.usd > 0) { x.usd_c = n.usd; x.usd_bs_c = n.usd_bs } else { delete x.usd_c; delete x.usd_bs_c }
      if (n.codigo_ccs) x.codigo_ccs = n.codigo_ccs
      unidos.set(e.sku, x)
    } else {
      const { usd, usd_bs, stock, sku, _stock_vacio, ...resto } = n
      creados.push({ sku, ...resto, usd: 0, usd_bs: 0, ...(usd > 0 && { usd_c: usd, usd_bs_c: usd_bs }), stock: { tienda_1: 0, tienda_2: 0, caracas: stock.caracas }, solo: 'caracas' })
    }
  }
  const lista = []
  for (const i of base) {
    if (unidos.has(i.sku)) lista.push(unidos.get(i.sku))
    else if (sueltos.has(i.sku)) { if (i.solo !== 'caracas') lista.push(sinCaracas(i)) }          // ya no está en el archivo de Caracas: pierde lo de Caracas (si solo existía allí, desaparece)
    else lista.push(i)
  }
  return [...lista, ...creados, ...manuales]
}
// Publica el archivo de Caracas: pone precio y existencia de Caracas sin tocar Maracay. También la usa scripts/cargar_excel.mjs --tienda=caracas.
export function aplicarListaCaracas(porCategoria) {
  const totales = {}
  for (const [c, nuevos] of Object.entries(porCategoria)) { const actual = leer(c); respaldar(c); guardar(c, fusionarCaracas(c, actual, nuevos)); totales[c] = nuevos.length }
  console.log('Lista de Caracas publicada:', JSON.stringify(totales))
  return totales
}

// ---------- carrusel de marcas ----------
// La cinta de logos que la web muestra debajo de los filtros al elegir Cauchos, Baterías o Aceites. El administrador elige las marcas, sube su logo y
// fija el orden (data/carrusel.json). Una categoría sin configurar se arma sola, como antes: las marcas más conocidas que haya en la lista.
const CARRUSEL_CATS = ['cauchos', 'baterias', 'aceites']
const ORDEN_MARCAS = {
  cauchos: ['Sportrak', 'Haida', 'Habilead', 'Duringon', 'Novamaxx', 'Milemax', 'Kumho', 'Pneus Pirelli', 'Rockblade', 'Cotechoo'],
  baterias: ['Duncan', 'Fulgor', 'PGT', 'Moura', 'AC Delco', 'Marussi'],
  aceites: ['Valvoline', 'Mobil', 'Shell', 'Motul', 'Castrol', 'Inca', 'Sky', 'Voltex', 'Chronus', 'Gonher'],
}
const marcaBase = (m, cat) => { const t = String(m || '').trim(); if (cat === 'baterias') return t; const w = t.split(/\s+/); return /^(AC|New|Pneus)$/i.test(w[0]) && w[1] ? `${w[0]} ${w[1]}` : w[0] || '' }     // en baterías se respeta cada línea (Fulgor ≠ Fulgor Black); en cauchos/aceites: «Haida HT» -> Haida
const leerCarrusel = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'carrusel.json'), 'utf8')) } catch { return {} } }
const carruselUsa = f => Object.values(leerCarrusel()).some(l => (l || []).some(x => x.imagen === f))
function marcasExistentes(cat) {                                             // marcas que hay en la lista de esa categoría, las más conocidas primero
  const n = new Map()
  for (const i of leer(cat).filter(visible)) { const m = marcaBase(i.marca, cat); if (m && !(cat === 'baterias' && /^(AC|New)$/i.test(m))) n.set(m, (n.get(m) || 0) + 1) }
  const rango = m => { const k = (ORDEN_MARCAS[cat] || []).findIndex(o => o.toLowerCase() === m.toLowerCase()); return k < 0 ? 99 : k }
  return [...n.keys()].sort((a, b) => rango(a) - rango(b) || n.get(b) - n.get(a) || a.localeCompare(b, 'es'))
}
function marcasAutomaticas(cat) {                                            // lo que la web muestra mientras nadie lo personalice
  const todas = marcasExistentes(cat); if (cat === 'baterias') return todas
  const hay = new Map(todas.map(m => [m.toLowerCase(), m]))
  return (ORDEN_MARCAS[cat] || []).map(o => hay.get(o.toLowerCase())).filter(Boolean)
}
function validarCarrusel(l) {
  if (!Array.isArray(l)) throw new Error('El carrusel no tiene el formato correcto.')
  if (l.length > 40) throw new Error('Máximo 40 marcas en el carrusel.')
  const vistas = new Set()
  return l.map((x, n) => {
    const marca = String(x?.marca ?? '').trim()
    if (!marca || marca.length > 40) throw new Error(`Marca ${n + 1}: escribe el nombre (máximo 40 letras).`)
    if (vistas.has(marca.toLowerCase())) throw new Error(`La marca «${marca}» está repetida.`)
    vistas.add(marca.toLowerCase())
    const imagen = x.imagen ? String(x.imagen) : null
    if (imagen && !(/^[0-9a-f]{16}\.(jpg|png|webp)$/.test(imagen) && fs.existsSync(path.join(carpetaImg, imagen)))) throw new Error(`El logo de «${marca}» ya no existe: súbelo otra vez.`)
    const rawInc = Array.isArray(x?.incluye) ? x.incluye : typeof x?.incluye === 'string' ? x.incluye.split(',') : []
    const incVistas = new Set([marca.toLowerCase()]), incluye = []
    for (const s of rawInc) {
      const t = String(s ?? '').trim()
      if (!t) continue
      if (t.length > 40) throw new Error(`Marca «${marca}»: cada marca agrupada debe tener máximo 40 letras.`)
      if (incVistas.has(t.toLowerCase())) continue
      incVistas.add(t.toLowerCase()); incluye.push(t)
    }
    if (incluye.length > 20) throw new Error(`Marca «${marca}»: máximo 20 marcas agrupadas.`)
    return { marca, imagen, visible: x.visible !== false, ...(incluye.length && { incluye }) }
  })
}
const carruselParaWeb = () => Object.fromEntries(Object.entries(leerCarrusel()).filter(([c]) => CARRUSEL_CATS.includes(c))
  .map(([c, l]) => [c, l.filter(x => x.visible !== false).map(x => ({ m: x.marca, ...(x.imagen && { i: `${PUBLICO}/img/${x.imagen}` }), ...(x.incluye?.length && { g: x.incluye }) }))]))
const estadoCarrusel = () => Object.fromEntries(CARRUSEL_CATS.map(c => {
  const todas = marcasExistentes(c), hay = new Set(todas.map(m => m.toLowerCase()))                  // marcas con productos en la lista de esa categoría
  const g = leerCarrusel()[c], marcas = (g ?? marcasAutomaticas(c).map(m => ({ marca: m, imagen: null, visible: true }))).map(x => {
    const inc = Array.isArray(x.incluye) ? x.incluye : []
    return { ...x, incluye: inc, sin_productos: !hay.has(x.marca.toLowerCase()) && !inc.some(k => hay.has(k.toLowerCase())) }
  })
  return [c, { personalizado: Boolean(g), marcas, todas, sugeridas: todas.filter(m => !marcas.some(x => x.marca.toLowerCase() === m.toLowerCase())) }]
}))

// ---------- acceso: ver acceso.js (pantalla de login, sesión y usuarios del cliente) ----------

function validarPct(v, etiqueta) {
  if (v === '' || v == null) return null
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0 || n > 200) throw new Error(`${etiqueta} debe ser un número entre 0 y 200.`)
  return Math.round(n * 100) / 100
}
function validar(cat, b, previo = {}) {
  if (CATS[cat].validar) return CATS[cat].validar(b, previo)
  const marca = String(b.marca ?? '').trim()
  const esSoloCcs = b.solo === 'caracas' || previo.solo === 'caracas'
  const usd = b.usd === '' || b.usd == null ? (esSoloCcs ? 0 : NaN) : Number(b.usd)
  if (!marca || marca.length > 60) throw new Error('Escribe la marca (máximo 60 letras).')
  const propios = CATS[cat].campos(b)
  if (!(usd >= 0)) throw new Error('Escribe el precio en dólares (0 si el precio se consulta).')
  const pctBs = 'pct_bs' in b ? validarPct(b.pct_bs, 'El porcentaje de aumento en Bs') : (previo.pct_bs ?? null)
  const autoBs = calcUsdBs(usd, pctBs ?? pctGeneralBs(cat, 'maracay'))
  let usd_bs = 0, bsFijo = false
  if (usd > 0) {
    if (b.usd_bs === '' || b.usd_bs == null) { usd_bs = autoBs; bsFijo = false }
    else {
      const n = Number(b.usd_bs)
      if (!(n >= 0)) throw new Error('Escribe el equivalente en dólares si paga en bolívares.')
      usd_bs = n > 0 ? n : autoBs
      bsFijo = n > 0 && (n !== autoBs || Boolean(previo.bs_fijo && previo.usd_bs === n && pctBs == null))
    }
  }
  const stock = { tienda_1: entero(b.cm), tienda_2: entero(b.mc) }
  if (b.cc !== '' && b.cc != null) stock.caracas = entero(b.cc)               // vacío = todavía sin dato de Caracas
  if (cat === 'bicicletas') { stock.tienda_1 = 0; delete stock.caracas }      // bicicletas: exclusivas de Master Cauchos
  const item = { ...previo, marca, ...propios, usd, usd_bs, stock }
  if (esSoloCcs && !(usd > 0)) item.solo = 'caracas'; else delete item.solo
  if (pctBs != null && !bsFijo) item.pct_bs = pctBs; else delete item.pct_bs
  if (bsFijo) item.bs_fijo = true; else delete item.bs_fijo
  const pctBsMc = 'pct_bs_mc' in b ? validarPct(b.pct_bs_mc, 'El porcentaje de aumento en Bs (Master)') : (previo.pct_bs_mc ?? null)
  const autoBsMc = calcUsdBs(usd, pctBsMc ?? pctGeneralBs(cat, 'master'))
  let usd_bs_mc = 0, bsFijoMc = false
  if (usd > 0) {
    if (b.usd_bs_mc === '' || b.usd_bs_mc == null) { usd_bs_mc = autoBsMc; bsFijoMc = false }
    else {
      const n = Number(b.usd_bs_mc)
      if (!(n >= 0)) throw new Error('Escribe el equivalente en bolívares de Master Cauchos.')
      usd_bs_mc = n > 0 ? n : autoBsMc
      bsFijoMc = n > 0 && (n !== autoBsMc || Boolean(previo.bs_fijo_mc && previo.usd_bs_mc === n && pctBsMc == null))
    }
  }
  if (usd > 0) item.usd_bs_mc = usd_bs_mc; else delete item.usd_bs_mc
  if (pctBsMc != null && !bsFijoMc) item.pct_bs_mc = pctBsMc; else delete item.pct_bs_mc
  if (bsFijoMc) item.bs_fijo_mc = true; else delete item.bs_fijo_mc
  const usdc = b.usd_c === '' || b.usd_c == null ? 0 : Number(b.usd_c)                  // precio propio de Caracas (vacío o 0 = sin precio en Caracas)
  if (!(usdc >= 0)) throw new Error('Escribe el precio de Caracas en dólares (vacío si todavía no tiene).')
  const pctBsC = 'pct_bs_c' in b ? validarPct(b.pct_bs_c, 'El porcentaje de aumento en Bs (Caracas)') : (previo.pct_bs_c ?? null)
  if (usdc > 0) {
    item.usd_c = usdc
    const autoBsC = calcUsdBs(usdc, pctBsC ?? pctGeneralBs(cat, 'caracas'))
    let bsC = autoBsC, bsFijoC = false
    if (b.usd_bs_c !== '' && b.usd_bs_c != null) {
      const n = Number(b.usd_bs_c)
      if (!(n >= 0)) throw new Error('Escribe el equivalente de Caracas en dólares si paga en bolívares.')
      if (n > 0) { bsC = n; bsFijoC = n !== autoBsC || Boolean(previo.bs_fijo_c && previo.usd_bs_c === n && pctBsC == null) }
    }
    item.usd_bs_c = bsC
    if (pctBsC != null && !bsFijoC) item.pct_bs_c = pctBsC; else delete item.pct_bs_c
    if (bsFijoC) item.bs_fijo_c = true; else delete item.bs_fijo_c
  } else { delete item.usd_c; delete item.usd_bs_c; delete item.pct_bs_c; delete item.bs_fijo_c }
  item.etiqueta = String(b.etiqueta ?? '').trim().slice(0, 60)
  for (const [campo, nombre] of [['codigo_cm', 'CM'], ['codigo_mc', 'MC'], ['codigo_ccs', 'CCS']]) {      // códigos del inventario (como las columnas CODIGO CM / MC / CCS del Excel); vacío = sin código
    if (!(campo in b)) continue
    const c = String(b[campo] ?? '').trim()
    if (c.length > 30) throw new Error(`El código ${nombre} es muy largo (máximo 30 caracteres).`)
    if (c && cat !== 'aceites' && leer(cat).some(x => x.sku !== previo.sku && String(x[campo] || '').trim().toUpperCase() === c.toUpperCase())) throw new Error(`El código ${nombre} «${c}» ya lo tiene otro producto de esta lista.`)
    if (c) item[campo] = c; else delete item[campo]
  }
  return item
}
const vista = (cat, i) => CATS[cat].vistaCompleta?.(i) ?? ({ sku: i.sku, marca: i.marca, codigo_cm: i.codigo_cm ?? '', codigo_mc: i.codigo_mc ?? '', codigo_ccs: i.codigo_ccs ?? '', usd: i.usd, usd_bs: i.usd_bs, pct_bs: i.pct_bs ?? '', bs_fijo: Boolean(i.bs_fijo), usd_bs_mc: i.usd_bs_mc > 0 ? i.usd_bs_mc : (i.usd > 0 ? calcUsdBs(i.usd, i.pct_bs_mc ?? pctGeneralBs(cat, 'master')) : 0), pct_bs_mc: i.pct_bs_mc ?? '', bs_fijo_mc: Boolean(i.bs_fijo_mc), usd_c: i.usd_c ?? '', usd_bs_c: i.usd_bs_c ?? '', pct_bs_c: i.pct_bs_c ?? '', bs_fijo_c: Boolean(i.bs_fijo_c), ...(i.solo && { solo: i.solo }), cm: i.stock.tienda_1, mc: i.stock.tienda_2, cc: i.stock.caracas ?? '', valery: i.valery || null, etiqueta: extra(i), imagen: i.imagen || null, manual: i.sku.startsWith('MAN-'), ...CATS[cat].vista(i) })

const TIPOS = [[[0xff, 0xd8, 0xff], 'jpg'], [[0x89, 0x50, 0x4e, 0x47], 'png'], [[0x52, 0x49, 0x46, 0x46], 'webp']]
const extension = b => TIPOS.find(([m]) => m.every((x, i) => b[i] === x))?.[1]
const enUso = f => carruselUsa(f) || Object.keys(CATS).some(cat => leer(cat).some(i => i.imagen === f))
const borrarSiSobra = f => { if (f && !enUso(f)) fs.rmSync(path.join(carpetaImg, f), { force: true }) }

// Reemplaza las listas leídas del Excel conservando las fotos, existencias vivas sincronizadas de Valery (cuando CM/MC vienen en blanco) y productos creados a mano.
export function aplicarLista(porCategoria) {
  const totales = {}
  for (const [c, nuevos] of Object.entries(porCategoria)) {
    const actual = leer(c)
    const manuales = actual.filter(i => i.sku.startsWith('MAN-'))                // los productos creados a mano no los toca el Excel
    if (CATS[c].sinProductos) {
      respaldar(c); guardar(c, [...nuevos, ...manuales]); totales[c] = nuevos.length + manuales.length
      continue
    }
    const imgSku = new Map(actual.filter(i => i.imagen).map(i => [i.sku, i.imagen]))
    const imgNat = new Map(actual.filter(i => i.imagen && claveNat(c, i)).map(i => [claveNat(c, i), i.imagen]))
    const imgBatGrupo = c === 'baterias' ? new Map(actual.filter(i => i.imagen).map(i => [`${norm(i.marca)}|${norm(i.grupo)}`, i.imagen])) : new Map()
    const stockVivoSku = new Map(actual.filter(conCodigo).map(i => [i.sku, i.stock]))
    const conC = new Map(actual.filter(i => !i.sku.startsWith('MAN-') && tieneCaracas(i)).map(i => [i.sku, i]))
    const conCNat = new Map(actual.filter(i => !i.sku.startsWith('MAN-') && tieneCaracas(i) && claveNat(c, i)).map(i => [claveNat(c, i), i]))
    const skus = new Set(nuevos.map(i => i.sku))
    const unir = raw => {                                                        // el archivo de Maracay no trae Caracas: se conservan su precio, su existencia y su código CCS
      const { _stock_vacio, ...i } = raw
      const kn = claveNat(c, i)
      const foto = imgSku.get(i.sku) || (kn && imgNat.get(kn)) || (c === 'baterias' && imgBatGrupo.get(`${norm(i.marca)}|${norm(i.grupo)}`)) || null
      const prevSt = _stock_vacio ? stockVivoSku.get(i.sku) : null
      const stBase = prevSt ? { ...i.stock, tienda_1: prevSt.tienda_1 ?? 0, tienda_2: prevSt.tienda_2 ?? 0 } : i.stock
      const x = { ...i, stock: stBase, ...(foto && { imagen: foto }) }
      const e = conC.get(i.sku) || (kn && conCNat.get(kn))
      return e ? { ...x, ...(e.usd_c > 0 && { usd_c: e.usd_c, usd_bs_c: e.usd_bs_c }), ...(e.codigo_ccs && { codigo_ccs: e.codigo_ccs }), stock: { ...x.stock, ...(e.stock?.caracas != null && { caracas: e.stock.caracas }) } } : x
    }
    const usadosC = new Set(nuevos.map(i => (conC.get(i.sku) || (claveNat(c, i) && conCNat.get(claveNat(c, i))))?.sku).filter(Boolean))
    const soloC = actual.filter(i => !i.sku.startsWith('MAN-') && !skus.has(i.sku) && !usadosC.has(i.sku) && tieneCaracas(i))     // ya no están en Maracay pero sí en Caracas: quedan como productos de Caracas
      .map(i => (i.solo === 'caracas' ? i : (({ codigo_cm, codigo_mc, ...r }) => ({ ...r, solo: 'caracas', usd: 0, usd_bs: 0, stock: { tienda_1: 0, tienda_2: 0, caracas: i.stock?.caracas } }))(i)))
    respaldar(c)
    guardar(c, [...nuevos.map(unir), ...soloC, ...manuales])
    totales[c] = nuevos.length + soloC.length + manuales.length
  }
  fs.mkdirSync(carpetaImg, { recursive: true })
  console.log('Lista publicada:', JSON.stringify(totales))
  return totales
}
export const regenerarCatalogo = () => escribir('catalogo.json', aCatalogo({}))

// Pone las dimensiones de la hoja DIMENSIONES DE CAUCHOS en los cauchos ya publicados, sin tocar precios, existencias ni fotos
export async function cargarDimensiones(buffer) {
  const wb = await cargarLibroXlsx(buffer)
  const dims = leerDimensiones(wb)
  if (!dims.size) throw new Error('No se encontró la hoja DIMENSIONES DE CAUCHOS con las columnas MEDIDA, ANCHO, ALTO y DIAMETRO.')
  const items = leer('cauchos'), nuevos = conDimensiones(items, dims)
  fusionarDimensionesMap(dims, items)
  respaldar('cauchos'); guardar('cauchos', nuevos)
  return { cauchos: items.length, con_dimensiones: nuevos.filter((i, n) => i !== items[n]).length }
}

// Archivo que se está revisando en «Cargar Excel»: lo leído y las filas omitidas por categoría. previa = solo vista previa (sin códigos): no se puede publicar.
let revision = null
const precioTxt = i => (i.usd > 0 ? 'REF ' + i.usd : 'por consultar')
const existencia = (st, tienda) => (tienda === 'caracas' ? `Caracas ${st?.caracas === SIN_CANTIDAD ? 'hay' : st?.caracas ?? 0}` : `CM ${st?.tienda_1 === SIN_CANTIDAD ? 'hay' : st?.tienda_1 ?? 0} · MC ${st?.tienda_2 === SIN_CANTIDAD ? 'hay' : st?.tienda_2 ?? 0}`)
const NOMBRE_HOJA_EXPORT = { cauchos: 'Cauchos', baterias: 'Baterías', aceites: 'Aceites', filtros: 'Filtros', bicicletas: 'Bicicletas', otros: 'Otros' }
const codigoDe = i => i.codigo_cm || i.codigo_mc || i.codigo_ccs || '—'
const especTxt = i => (i.espec || []).map(x => `${x.k}: ${x.v}`).join(' · ')
// Columnas de la tabla de revisión de cada categoría
const TABLA_REVISION = {
  cauchos: { cab: ['Código', 'Medida', 'Marca', 'Modelo', 'Tipo', 'Precio', 'Existencia', 'Especificaciones', 'Servicios'],
    fila: (i, tienda) => [codigoDe(i), i.medida, i.marca, i.modelo || '', [i.tipo, i.lonas && i.lonas + ' lonas', i.cant_minima === 'PAR' && 'Venta en par'].filter(Boolean).join(' · '), precioTxt(i), existencia(i.stock, tienda), especTxt(i), (i.servicios || []).join(' · ')] },
  baterias: { cab: ['Código', 'Marca', 'Grupo', 'Descripción', 'Precio', 'Existencia', 'Garantía', 'Especificaciones'],
    fila: (i, tienda) => [codigoDe(i), i.marca, i.grupo, i.descripcion, precioTxt(i), existencia(i.stock, tienda), i.garantia ? i.garantia + ' meses' : '', especTxt(i)] },
  aceites: { cab: ['Código', 'Tipo', 'Presentación', 'Marca', 'Línea', 'Precio', 'Existencia'], fila: (i, tienda) => [codigoDe(i), i.tipo, i.presentacion, i.marca, i.linea || '', precioTxt(i), existencia(i.stock, tienda)] },
  filtros: { cab: ['Código', 'Marca', 'Modelo', 'Equivalencia Millard', 'Tipo', 'Precio', 'Existencia'], fila: (i, tienda) => [codigoDe(i), i.marca, i.modelo || '', i.equivalencia || '', i.tipo || '', precioTxt(i), existencia(i.stock, tienda)] },
  bicicletas: { cab: ['Código', 'Rin', 'Modelo', 'Para', 'Precio', 'Existencia'], fila: (i, tienda) => [codigoDe(i), i.rin, i.modelo, i.para || '', precioTxt(i), existencia(i.stock, tienda)] },
  otros: { cab: ['Código', 'Artículo', 'Descripción', 'Precio', 'Existencia'], fila: (i, tienda) => [codigoDe(i), i.marca, i.descripcion, precioTxt(i), existencia(i.stock, tienda)] },
  servicios_vehiculos: { cab: ['Servicio', 'Rin', 'Tipo de carro', 'Precio', 'Bs'],
    fila: i => [i.marca, i.rin || '—', i.tipo_carro || '—', i.no_aplica ? 'N/A' : (i.usd > 0 ? String(i.usd).replace('.', ',') : 'por consultar'), i.no_aplica ? 'N/A' : (i.usd_bs > 0 ? String(i.usd_bs).replace('.', ',') : '—')] },
  alineacion: { cab: ['Marca', 'Modelo', 'Alineación delantera', 'Delantera y trasera', 'Si requiere laina'],
    fila: i => [i.marca, i.modelo, i.no_aplica ? 'N/A' : (i.delantera > 0 ? i.delantera : '—'), i.no_aplica ? 'N/A' : (i.ambas > 0 ? i.ambas : '—'), i.no_aplica ? 'N/A' : (i.laina > 0 ? i.laina : '—')] },
  compatibilidad: { cab: ['Vehículo', 'Años', 'Grupos', 'Por marca de batería'],
    fila: (i, tienda) => [`${i.marca} ${i.modelo}`, `${i.desde || 'todos'}${i.hasta && i.hasta !== 9999 ? '–' + i.hasta : i.desde ? ' en adelante' : ''}`, i.grupo, Object.entries(i.grupos || {}).map(([k, g]) => `${k}: ${g}`).join(' · ')] },
}
const FILTROS_REVISION = {
  sin_precio: i => !(i.usd > 0), sin_espec: i => !i.espec?.length, sin_codigo: i => !i.codigo_cm && !i.codigo_mc && !i.codigo_ccs,
  cambiados: (i, d) => Boolean(d.get(i.sku)?.cambios.length), a_mano: (i, d) => Boolean(d.get(i.sku)?.aMano),
}
const pagina = fs.readFileSync(new URL('./admin.html', import.meta.url), 'utf8')
const paginaUso = fs.readFileSync(new URL('./uso.html', import.meta.url), 'utf8')

export function montarLista(app) {
  fs.mkdirSync(carpetaImg, { recursive: true })
  const archVisitas = path.join(dir, 'visitas_web.json')
  let visitasWeb = {}
  try { visitasWeb = JSON.parse(fs.readFileSync(archVisitas, 'utf8')) } catch {}
  let timerVisitas = null
  const guardarVisitas = () => {
    if (timerVisitas) return
    timerVisitas = setTimeout(() => {
      timerVisitas = null
      try {
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(archVisitas + '.tmp', JSON.stringify(visitasWeb))
        fs.renameSync(archVisitas + '.tmp', archVisitas)
      } catch (e) { console.error('Visitas web:', e.message) }
    }, 500)
    timerVisitas.unref?.()
  }
  const infoVisitante = req => {
    const xff = String(req.get('x-forwarded-for') || '').split(',')[0].trim()
    const ip = xff || req.ip || req.socket?.remoteAddress || ''
    const ua = String(req.get('user-agent') || '')
    const ref = String(req.get('referer') || req.get('origin') || '')
    let host = '', rutaRef = ''
    try { if (ref) { const u = new URL(ref); host = u.hostname.toLowerCase(); rutaRef = u.pathname + u.search } } catch {}
    const diaCcs = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Caracas' })
    const horaCcs = String(Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/Caracas' })) % 24).padStart(2, '0')
    const ahoraCcs = new Date().toLocaleString('sv-SE', { timeZone: 'America/Caracas' })
    const hash = crypto.createHash('sha256').update(`${diaCcs}|${ip}|${ua}`).digest('hex').slice(0, 12)
    const esBot = /bot|spider|crawler|slurp|facebookexternalhit|whatsapp|telegrambot|curl|wget|python-requests|headless|lighthouse/i.test(ua)
    const esMovil = /android|iphone|ipad|ipod|mobile/i.test(ua)
    const desdeWeb = /(?:^|\.)cmvenezuela\.com$/i.test(host)
    return { diaCcs, horaCcs, ahoraCcs, hash, esBot, esMovil, desdeWeb, host, rutaRef }
  }
  const asegurarDiaVis = d => (visitasWeb[d] ??= {
    visitas: 0,
    unicos: 0,
    movil: 0,
    escritorio: 0,
    visitas_directas: 0,
    bots: 0,
    imagenes_vistas: 0,
    unicos_con_fotos: 0,
    por_hora: {},
    paginas: {},
    ultima_visita: null,
    _hashes: [],
    _hashes_fotos: [],
  })
  const registrarVisitaCatalogo = req => {
    const v = infoVisitante(req)
    const reg = asegurarDiaVis(v.diaCcs)
    if (v.esBot) { reg.bots++; guardarVisitas(); return }
    if (!v.desdeWeb) { reg.visitas_directas++; guardarVisitas(); return }
    reg.visitas++
    if (v.esMovil) reg.movil++; else reg.escritorio++
    reg.por_hora[v.horaCcs] = (reg.por_hora[v.horaCcs] || 0) + 1
    if (v.rutaRef) {
      const clavePag = v.rutaRef.slice(0, 120)
      reg.paginas[clavePag] = (reg.paginas[clavePag] || 0) + 1
    }
    if (!reg._hashes.includes(v.hash)) {
      if (reg._hashes.length < 5000) reg._hashes.push(v.hash)
      reg.unicos = reg._hashes.length
    }
    reg.ultima_visita = v.ahoraCcs
    guardarVisitas()
  }
  const registrarVistaImagen = req => {
    const v = infoVisitante(req)
    if (v.esBot || !v.desdeWeb) return
    const reg = asegurarDiaVis(v.diaCcs)
    reg.imagenes_vistas++
    if (!reg._hashes_fotos.includes(v.hash)) {
      if (reg._hashes_fotos.length < 5000) reg._hashes_fotos.push(v.hash)
      reg.unicos_con_fotos = reg._hashes_fotos.length
    }
    if (!reg.ultima_visita) reg.ultima_visita = v.ahoraCcs
    guardarVisitas()
  }

  app.get('/catalogo.json', (req, res) => {
    const f = path.join(dir, 'catalogo.json')
    if (!fs.existsSync(f)) return res.status(404).end()
    try { registrarVisitaCatalogo(req) } catch {}
    res.set({ 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=0, must-revalidate' }).type('json').send(fs.readFileSync(f))
  })
  const imgHosts = new Set((process.env.IMG_ORIGENES || 'cmvenezuela.com,www.cmvenezuela.com,crm.nexochatpro.cloud,localhost,127.0.0.1').split(',').map(s => s.trim().toLowerCase()).filter(Boolean))
  app.use('/img', (req, res, next) => {
    const ref = req.get('referer') || req.get('origin') || ''
    const dest = (req.get('sec-fetch-dest') || '').toLowerCase()
    let host = ''
    try { host = ref ? new URL(ref).hostname.toLowerCase() : '' } catch {}
    // Bloquea descarga directa por URL, apertura en pestaña nueva (Sec-Fetch-Dest: document) y hotlinking desde otros sitios
    if (dest === 'document' || !imgHosts.has(host)) return res.status(403).end()
    try { registrarVistaImagen(req) } catch {}
    res.set({ 'X-Robots-Tag': 'noindex, noimageindex, noarchive', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Vary': 'Referer, Origin, Sec-Fetch-Dest' })
    next()
  }, express.static(carpetaImg, { maxAge: '30d', immutable: true, index: false }))

  montarAcceso(app)                                                         // /admin/login, /admin/salir
  app.get('/lista', (_req, res) => res.redirect('/admin'))
  app.get('/admin', autenticar, (_req, res) => res.set('Cache-Control', 'no-store').type('html').send(pagina))
  app.get('/admin/uso', autenticar, (_req, res) => res.type('html').send(paginaUso))
  const api = express.Router()
  api.use(autenticar)
  app.use('/admin/api', api)
  rutasAcceso(api)                                                          // /yo, /accesos, /mi-clave
  api.get('/uso', (_req, res) => res.json(usoPorDia()))
  api.get('/uso/conversaciones', (_req, res) => res.json(usoPorConversacion()))
  api.get('/uso/presupuesto', (_req, res) => res.json({ ...estadoPresupuesto(), limite_hora: LIMITE_HORA, limite_dia: LIMITE_DIA }))
  api.get('/visitas-web', (_req, res) => {
    const resumen = {}
    for (const [d, v] of Object.entries(visitasWeb)) {
      const { _hashes, _hashes_fotos, ...publico } = v
      resumen[d] = publico
    }
    res.json(resumen)
  })

  // ---- tasa del día: la que usan Nexo y la web, lo que dice la API del BCV y la que el administrador fija a mano para hoy
  api.get('/tasas', async (_req, res) => res.json(await estadoTasas()))
  api.put('/tasas', express.json(), async (req, res) => {
    try {
      if (req.body?.actualizar) {                                              // «Actualizar del BCV»: vuelve a consultar la API ahora; si no responde, avisa y no toca la tasa fijada
        olvidarTasasApi()
        for (const [k, moneda] of [['euro', 'EUR'], ['dolar', 'USD']]) {
          if (req.body[k] === null && !(await consultarTasaApi(moneda))) {
            const e = (await estadoTasas())[k].en_uso
            throw new Error(`No se pudo leer la tasa del ${k === 'euro' ? 'euro' : 'dólar'} desde la API del BCV: no responde o dio un dato inválido. Se mantiene la tasa en uso (${e.rate ? e.rate.toLocaleString('es-VE', { maximumFractionDigits: 4 }) + ' Bs' : 'sin tasa'}, ${e.fuente}). Inténtalo de nuevo en unos minutos o fija la tasa a mano.`)
          }
        }
      }
      const estado = await fijarTasas(req.body || {})
      const f = path.join(dir, 'catalogo.json')
      if (fs.existsSync(f)) { const c = JSON.parse(fs.readFileSync(f, 'utf8')); c.tasas = manualesVigentes(); escribir('catalogo.json', c) }   // la web lee la tasa fijada desde aquí
      res.json(estado)
    } catch (e) { res.status(400).json({ error: e.message }) }
  })

  // ---- carrusel de marcas: GET lo que hay (o lo automático), POST logo, PUT/DELETE por categoría
  api.get('/compatibilidad/marcas', (_req, res) => {                           // marcas de batería para elegir en «grupo por marca»: las de la tabla y las que hay en la lista de baterías
    const n = new Map()
    for (const c of leer('compatibilidad')) for (const k of Object.keys(c.grupos || {})) n.set(k, nombreMarcaBateria(k))
    for (const b of leer('baterias')) { const m = marcaBase(b.marca, 'baterias'); if (m && !/^(AC|New)$/i.test(m) && ![...n.keys()].some(k => k === norm(m))) n.set(norm(m), m) }
    res.json({ marcas: [...n.values()].sort((a, b) => a.localeCompare(b, 'es')) })
  })
  api.get('/carrusel', (_req, res) => res.json(estadoCarrusel()))
  api.post('/carrusel/imagen', express.raw({ type: () => true, limit: '2mb' }), (req, res) => {
    const ext = Buffer.isBuffer(req.body) && req.body.length && extension(req.body)
    if (!ext) return res.status(400).json({ error: 'El logo debe ser una imagen JPG, PNG o WebP de hasta 2 MB.' })
    const imagen = `${crypto.randomBytes(8).toString('hex')}.${ext}`
    fs.mkdirSync(carpetaImg, { recursive: true }); fs.writeFileSync(path.join(carpetaImg, imagen), req.body)
    res.json({ imagen })
  })
  const guardarCarrusel = (c, lista) => {
    const antes = Object.values(leerCarrusel()).flat().map(x => x.imagen).filter(Boolean), todo = leerCarrusel()
    if (lista) todo[c] = lista; else delete todo[c]
    escribir('carrusel.json', todo); escribir('catalogo.json', aCatalogo({}))
    antes.forEach(borrarSiSobra)
  }
  api.put('/carrusel/:cat', express.json(), (req, res) => {
    try {
      if (!CARRUSEL_CATS.includes(req.params.cat)) return res.status(404).json({ error: 'Esa categoría no tiene carrusel.' })
      guardarCarrusel(req.params.cat, validarCarrusel(req.body?.marcas)); res.json(estadoCarrusel()[req.params.cat])
    } catch (e) { res.status(400).json({ error: e.message }) }
  })
  api.delete('/carrusel/:cat', (req, res) => {                                    // vuelve al carrusel automático
    if (!CARRUSEL_CATS.includes(req.params.cat)) return res.status(404).json({ error: 'Esa categoría no tiene carrusel.' })
    guardarCarrusel(req.params.cat, null); res.json(estadoCarrusel()[req.params.cat])
  })

  // ---- ajustes de la web: servicios incluidos con los cauchos, detalle del filtro de los combos y los «Por confirmar»
  api.get('/ajustes', (_req, res) => res.json(leerAjustes()))
  api.get('/ajustes/opciones', (_req, res) => res.json({ marcas: opcionesMarcas(leer('cauchos').filter(visible)) }))
  api.post('/ajustes/alcance', express.json(), (req, res) => {                    // a cuántos cauchos publicados alcanza cada regla
    const reglas = Array.isArray(req.body?.reglas) ? req.body.reglas.slice(0, 60) : []
    const items = leer('cauchos').filter(visible)
    res.json({ alcance: reglas.map(r => (String(r?.marca ?? '').trim() ? items.filter(i => coincide({ marca: String(r.marca).trim(), modelo: String(r.modelo ?? '').trim() }, i)).length : 0)) })
  })
  api.put('/ajustes', express.json(), (req, res) => {
    try {
      const a = validarAjustes(req.body || {})
      escribir('ajustes_web.json', a)
      escribir('catalogo.json', aCatalogo({}))
      res.json(a)
    } catch (e) { res.status(400).json({ error: e.message }) }
  })
  api.get('/excluidos', (_req, res) => res.set('Cache-Control', 'no-store').json({ numeros: leerExcluidos() }))
  api.put('/excluidos', express.json(), (req, res) => {
    try {
      const raw = req.body?.numeros
      const lista = (Array.isArray(raw) ? raw : String(raw ?? '').split(/[\n,;]+/))
        .map(x => String(x || '').trim())
        .filter(Boolean)
        .filter(x => normTelExcluido(x).length >= 7)
      if (lista.length > 200) throw new Error('Máximo 200 números en la lista de excepción.')
      const unicos = [], vistos = new Set()
      for (const n of lista) {
        const k = normTelExcluido(n)
        if (!vistos.has(k)) { vistos.add(k); unicos.push(n) }
      }
      escribir('numeros_excluidos.json', { numeros: unicos })
      res.json({ numeros: unicos })
    } catch (e) { res.status(400).json({ error: e.message }) }
  })

  // ---- resumen de la pantalla de inicio: cuántos productos hay y qué les falta
  // Descarga del inventario de un sistema (CM Maracay, Master Cauchos o CM Caracas): código, producto, cantidad y disponibilidad, una hoja por categoría
  api.get('/exportar-inventario/:sistema', async (req, res) => {
    try {
      const SIS = {
        cm: { nombre: 'CM Maracay', cod: 'codigo_cm', st: 'tienda_1', crudoKey: 'cm' },
        master: { nombre: 'Master Cauchos', cod: 'codigo_mc', st: 'tienda_2', crudoKey: 'mc' },
        caracas: { nombre: 'CM Caracas', cod: 'codigo_ccs', st: 'caracas', crudoKey: 'ccs' },
      }[req.params.sistema]
      if (!SIS) return res.status(404).json({ error: 'Sistema desconocido (cm, master o caracas).' })
      let stockCrudoSede = {}
      try {
        const cr = JSON.parse(fs.readFileSync(path.join(dir, 'stock_valery_crudo.json'), 'utf8'))
        stockCrudoSede = cr?.[SIS.crudoKey] || {}
      } catch {}
      const wb = new ExcelJS.Workbook()
      for (const [c, def] of Object.entries(CATS)) {
        if (def.sinProductos) continue
        let filas = []
        if (c === 'aceites') {
          // En aceites, los combos (4..8 Litros) comparten el mismo código Valery: deduplicar por código único y exportar existencia real por unidad (directo de Valery)
          const porCod = new Map()
          const esUnid = p => /^(?:litro|gal[oó]n|paila)$/i.test(String(p || '').trim())
          const litDe = p => { const m = String(p || '').trim().match(/^(\d+)\s*litros?$/i); return m ? Math.max(1, Number(m[1])) : 1 }
          for (const i of leer(c)) {
            const rawCod = String(i[SIS.cod] || '').trim()
            if (!rawCod) continue
            const partes = rawCod.split(';').map(s => s.trim()).filter(Boolean)
            const esDual = partes.length >= 2
            for (let idxP = 0; idxP < partes.length; idxP++) {
              const codU = partes[idxP]
              const keyU = codU.toUpperCase()
              const stVal = stockCrudoSede[keyU]
              const esGalCod = /\b(GAL|GALON|3[.,]78|4L)\b|G$/i.test(codU)
              const nomBase = `${i.marca}${i.linea ? ' ' + i.linea : ''} · ${i.tipo}`.replace(/\s*\(gal[oó]n\)/gi, '').trim()
              const sufEnv = esDual ? (esGalCod ? ' (Galón)' : ' (Litro)') : (esUnid(i.presentacion) ? ` (${i.presentacion})` : (/\bgal[oó]n\b/i.test(i.marca || '') ? ' (Galón)' : ' (Unidad/Litro)'))
              const cantFallback = esUnid(i.presentacion) ? Number(i.stock?.[SIS.st] ?? 0) : Number(i.stock?.[SIS.st] ?? 0) * litDe(i.presentacion)
              const cantReal = typeof stVal === 'number' && Number.isFinite(stVal) ? stVal : cantFallback
              const prev = porCod.get(keyU)
              const prioActual = (typeof stVal === 'number' ? 4 : 0) + (esUnid(i.presentacion) ? 2 : 0)
              if (!prev || prioActual > prev.prio) {
                porCod.set(keyU, { cod: codU, nombre: `${nomBase}${sufEnv}`, cant: cantReal, prio: prioActual })
              }
            }
          }
          filas = [...porCod.values()].map(x => [x.cod, x.nombre, x.cant, x.cant > 0 ? 'Disponible' : 'Agotado'])
        } else {
          filas = leer(c).filter(i => i[SIS.cod]).map(i => [String(i[SIS.cod]), def.nombre(i), Number(i.stock?.[SIS.st] ?? 0), (i.stock?.[SIS.st] ?? 0) > 0 ? 'Disponible' : 'Agotado'])
        }
        if (!filas.length) continue
        const ws = wb.addWorksheet(NOMBRE_HOJA_EXPORT[c] || c)
        ws.addRow(['Código', 'Producto', 'Cantidad', 'Disponibilidad']).font = { bold: true }
        filas.sort((a, b) => a[1].localeCompare(b[1], 'es', { numeric: true })).forEach(f => ws.addRow(f))
        ws.columns = [{ width: 22 }, { width: 55 }, { width: 12 }, { width: 16 }]
      }
      if (!wb.worksheets.length) return res.status(404).json({ error: `No hay productos con código de ${SIS.nombre}.` })
      const fecha = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Caracas' })
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      res.setHeader('Content-Disposition', `attachment; filename="inventario-${req.params.sistema}-${fecha}.xlsx"`)
      res.send(Buffer.from(await wb.xlsx.writeBuffer()))
    } catch (e) { res.status(500).json({ error: e.message }) }
  })
  api.get('/resumen', (_req, res) => {
    const categorias = {}
    for (const [c, def] of Object.entries(CATS)) {
      const items = leer(c)
      if (def.sinProductos) { categorias[c] = { total: items.length }; continue }
      categorias[c] = {
        total: items.length,
        sin_foto: items.filter(i => !i.imagen).length,
        sin_precio: items.filter(i => !(i.usd > 0)).length,
        agotados: items.filter(i => Math.max(0, (i.stock?.tienda_1 ?? 0) + (i.stock?.tienda_2 ?? 0)) + Math.max(0, i.stock?.caracas ?? 0) <= 0).length,
        sin_caracas: items.filter(i => i.stock?.caracas == null).length,
        sin_precio_caracas: items.filter(i => !(i.usd_c > 0)).length,
      }
    }
    let actualizado = null; try { actualizado = JSON.parse(fs.readFileSync(path.join(dir, 'catalogo.json'), 'utf8')).actualizado } catch {}
    res.set('Cache-Control', 'no-store').json({ categorias, actualizado, ajustes: leerAjustes(), excluidos: leerExcluidos() })
  })

  // ---- carga masiva desde el Excel (todas las hojas a la vez)
  // ?sincodigo=1: solo vista previa de un archivo que todavía no trae los códigos CM/MC. No guarda nada, así que no se puede publicar.
  api.post('/excel/revisar', express.raw({ type: () => true, limit: '15mb' }), async (req, res) => {
    try {
      const prev = req.query.sincodigo === '1', tienda = req.query.tienda === 'caracas' ? 'caracas' : 'maracay'     // ?tienda=caracas: archivo de CM Caracas
      const leido = await leerExcel(req.body, { sinCodigo: prev, tienda })
      const comp = {}
      for (const [c, r] of Object.entries(leido)) {                              // qué cambia respecto a lo publicado, según la tienda del archivo
        const actual = leer(c).filter(i => !i.sku.startsWith('MAN-') && (tienda === 'caracas' || i.solo !== 'caracas'))
        if (tienda === 'caracas') {
          const { pares, sinPar } = emparejarCaracas(c, actual, r.items)
          const antes = pares.filter(p => p.existente).map(p => ({ ...vistaCaracas(p.existente), sku: p.nuevo.sku })), diff = cambiosDe(c, antes, r.items, 'caracas')
          comp[c] = { diff, antes: actual.filter(tieneCaracas).length, cmp: { ...comparar(c, antes, r.items, diff), quitados: sinPar.map(CATS[c].nombre) } }
        } else { const diff = cambiosDe(c, actual, r.items); comp[c] = { diff, antes: actual.length, cmp: comparar(c, actual, r.items, diff) } }
      }
      const diff = Object.fromEntries(Object.entries(comp).map(([c, x]) => [c, x.diff]))
      revision = { tienda, ayudas: leido.cauchos?.ayudas, items: Object.fromEntries(Object.entries(leido).map(([c, r]) => [c, r.items])), omitidas: Object.fromEntries(Object.entries(leido).map(([c, r]) => [c, r.omitidas])), diff, previa: prev }
      res.json(Object.fromEntries(Object.entries(leido).map(([c, r]) => {
        const actual = { length: comp[c].antes }
        const precio = i => (c === 'compatibilidad' ? i.grupo : c === 'alineacion' ? (i.no_aplica ? 'N/A' : i.delantera > 0 ? 'REF ' + i.delantera + (i.ambas > 0 ? ' / ' + i.ambas : '') : 'precio por consultar') : c === 'servicios_vehiculos' ? (i.no_aplica ? 'N/A' : i.usd > 0 ? 'REF ' + i.usd : 'precio por consultar') : i.usd > 0 ? 'REF ' + i.usd : 'precio por consultar')
        return [c, { total: r.items.length, antes: actual.length, omitidas: r.omitidas, vista_previa: prev, tienda, sin_precio: CATS[c].sinProductos ? 0 : r.items.filter(i => !(i.usd > 0)).length,
          con_espec: r.items.filter(i => i.espec?.length).length, muestra: r.items.slice(0, 8).map(i => `${CATS[c].nombre(i)} · ${precio(i)}${i.espec?.length ? ' · ' + i.espec.map(x => x.k + ' ' + x.v).join(', ') : ''}`), ...comp[c].cmp }]
      })))
    } catch (e) { res.status(400).json({ error: e.message }) }
  })
  // Todas las filas de una categoría del archivo revisado, con buscador y filtros, para revisarlas antes de confirmar
  api.get('/excel/filas/:cat', (req, res) => {
    const c = req.params.cat, t = TABLA_REVISION[c]
    if (!revision || !t || !revision.items[c]) return res.status(404).json({ error: 'Primero sube y revisa el archivo.' })
    const { q = '', filtro = 'todas' } = req.query, pagina = Math.max(1, Number(req.query.pagina) || 1), POR = 50
    if (filtro === 'omitidas') return res.json({ cab: ['Fila omitida'], filas: revision.omitidas[c].map(x => [x]), total: revision.omitidas[c].length, filtradas: revision.omitidas[c].length, pagina: 1, paginas: 1 })
    const f = FILTROS_REVISION[filtro], buscar = String(q).toLowerCase().trim(), diff = revision.diff?.[c] || new Map(), hayCambios = [...diff.values()].some(x => x.cambios.length)
    const fila = i => (hayCambios ? [...t.fila(i, revision.tienda), (diff.get(i.sku)?.cambios || []).join(' · ')] : t.fila(i, revision.tienda))        // la última columna dice qué cambia respecto a lo publicado
    const filas = revision.items[c].filter(i => (!f || f(i, diff)) && (!buscar || fila(i).join(' ').toLowerCase().includes(buscar)))
    res.json({ cab: hayCambios ? [...t.cab, 'Qué cambia'] : t.cab, filas: filas.slice((pagina - 1) * POR, pagina * POR).map(fila), total: revision.items[c].length, filtradas: filas.length, pagina, paginas: Math.max(1, Math.ceil(filas.length / POR)) })
  })
  // Publica solo las categorías confirmadas (body { categorias: [...] }); sin lista, todas las revisadas. Las demás siguen pendientes de revisar.
  api.post('/excel/publicar', express.json(), (req, res) => {
    if (!revision) return res.status(400).json({ error: 'Primero sube y revisa el archivo.' })
    if (revision.previa) return res.status(400).json({ error: 'Esto es solo una vista previa: el archivo no tiene códigos y no se puede publicar.' })
    const pedidas = Array.isArray(req.body?.categorias) ? req.body.categorias : Object.keys(revision.items)
    if (!pedidas.length || pedidas.some(c => !revision.items[c])) return res.status(400).json({ error: 'Elige categorías que estén en el archivo revisado.' })
    const vacias = pedidas.filter(c => !revision.items[c].length)                   // nunca se publica una lista vacía: vaciaría lo que hay publicado
    if (vacias.length) return res.status(400).json({ error: `No se publica ${vacias.join(', ')}: ninguna fila del archivo se puede publicar (revisa «Filas que no se publican»; casi siempre falta el código). Así no se vacía la lista actual.` })
    const totales = (revision.tienda === 'caracas' ? aplicarListaCaracas : aplicarLista)(Object.fromEntries(pedidas.map(c => [c, revision.items[c]])))
    if (pedidas.includes('cauchos') && revision.ayudas) { const aj = leerAjustes(); escribir('ajustes_web.json', { ...aj, ayudas_espec: { ...aj.ayudas_espec, ...revision.ayudas } }); escribir('catalogo.json', aCatalogo({})) }     // las explicaciones de la columna W pasan a los ajustes de la web
    for (const c of pedidas) { delete revision.items[c]; delete revision.omitidas[c] }
    const restantes = Object.keys(revision.items); if (!restantes.length) revision = null
    res.json({ ok: true, totales, restantes })
  })

  // ---- productos (CRUD) por categoría
  api.get('/porcentajes', (_req, res) => res.json(leerPorcentajesBs()))
  const cat = express.Router({ mergeParams: true })
  api.use('/:cat', (req, res, next) => (CATS[req.params.cat] ? next() : res.status(404).json({ error: 'Categoría desconocida.' })), cat)
  cat.put('/porcentaje', express.json(), (req, res) => {
    try {
      const c = req.params.cat
      if (c === 'compatibilidad') return res.status(404).json({ error: 'Esta sección no usa porcentaje de aumento en Bs.' })
      const ciudad = req.body?.ciudad === 'caracas' ? 'caracas' : req.body?.ciudad === 'master' ? 'master' : 'maracay'
      const pct = validarPct(req.body?.porcentaje, 'El porcentaje general de aumento en Bs')
      if (pct == null) throw new Error('Escribe un porcentaje válido (ej. 10).')
      const pb = leerPorcentajesBs()
      pb[ciudad][c] = pct
      escribir('porcentajes_bs.json', pb)
      if (CATS[c].sinProductos) {
        return res.json({ ok: true, ciudad, categoria: c, porcentaje: pct, actualizados: 0, omitidos_pct: 0, omitidos_fijo: 0, porcentajes_bs: pb })
      }
      const items = leer(c)
      let actualizados = 0, omitidos_pct = 0, omitidos_fijo = 0
      for (const it of items) {
        if (ciudad === 'caracas') {
          if (!(it.usd_c > 0)) continue
          if (it.bs_fijo_c) { omitidos_fijo++; continue }
          if (it.pct_bs_c != null) { omitidos_pct++; continue }
          const nuevo = calcUsdBs(it.usd_c, pct)
          if (it.usd_bs_c !== nuevo) { it.usd_bs_c = nuevo; actualizados++ }
        } else if (ciudad === 'master') {
          if (it.solo === 'caracas' || !(it.usd > 0)) continue
          if (it.bs_fijo_mc) { omitidos_fijo++; continue }
          if (it.pct_bs_mc != null) { omitidos_pct++; continue }
          const nuevo = calcUsdBs(it.usd, pct)
          if (it.usd_bs_mc !== nuevo) { it.usd_bs_mc = nuevo; actualizados++ }
        } else {
          if (it.solo === 'caracas' || !(it.usd > 0)) continue
          if (it.bs_fijo) { omitidos_fijo++; continue }
          if (it.pct_bs != null) { omitidos_pct++; continue }
          const nuevo = calcUsdBs(it.usd, pct)
          if (it.usd_bs !== nuevo) { it.usd_bs = nuevo; actualizados++ }
        }
      }
      respaldar(c); guardar(c, items)
      res.json({ ok: true, ciudad, categoria: c, porcentaje: pct, actualizados, omitidos_pct, omitidos_fijo, porcentajes_bs: pb })
    } catch (e) { res.status(400).json({ error: e.message }) }
  })
  cat.put('/descuento', express.json(), (req, res) => {
    try {
      const c = req.params.cat
      if (c === 'compatibilidad') return res.status(404).json({ error: 'Esta sección no usa porcentaje de descuento.' })
      const ciudad = req.body?.ciudad === 'caracas' ? 'caracas' : req.body?.ciudad === 'master' ? 'master' : 'maracay'
      const raw = req.body?.descuento
      const pb = leerPorcentajesBs()
      if (raw === '' || raw == null) {
        delete pb.descuentos[ciudad][c]
      } else {
        const n = Number(raw)
        if (!Number.isFinite(n) || n < 0 || n > 99) throw new Error('El porcentaje de descuento debe ser un número entre 0 y 99.')
        pb.descuentos[ciudad][c] = Math.round(n * 100) / 100
      }
      escribir('porcentajes_bs.json', pb)
      res.json({ ok: true, ciudad, categoria: c, descuento: pb.descuentos[ciudad][c] ?? null, porcentajes_bs: pb })
    } catch (e) { res.status(400).json({ error: e.message }) }
  })
  cat.get('/chatarra-grupos', (req, res) => {
    if (req.params.cat !== 'baterias') return res.status(404).json({ error: 'Solo disponible para baterías.' })
    const items = leer('baterias')
    const mapa = new Map()
    for (const it of items) {
      const g = String(it.grupo || '').trim().toUpperCase()
      if (!g) continue
      const arr = mapa.get(g) || []
      arr.push(it)
      mapa.set(g, arr)
    }
    const moda = vals => {
      const c = new Map()
      for (const v of vals) {
        const k = v > 0 ? v : 0
        c.set(k, (c.get(k) || 0) + 1)
      }
      const pos = [...c.entries()].filter(([k]) => k > 0).sort((a, b) => b[1] - a[1] || a[0] - b[0])
      return pos.length ? pos[0][0] : ''
    }
    const grupos = [...mapa.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'es', { numeric: true }))
      .map(([grupo, arr]) => {
        const usds = arr.map(x => Number(x.chatarra?.usd) || 0)
        const bss = arr.map(x => Number(x.chatarra?.bs) || 0)
        const bsmcs = arr.map(x => Number(x.chatarra?.bs_mc) || 0)
        const mixto = new Set(usds).size > 1 || new Set(bss).size > 1 || new Set(bsmcs).size > 1
        return {
          grupo,
          cantidad: arr.length,
          chatarra_usd: moda(usds),
          chatarra_bs: moda(bss),
          chatarra_bs_mc: moda(bsmcs),
          mixto,
        }
      })
    res.json({ grupos })
  })
  cat.put('/chatarra-grupos', express.json(), (req, res) => {
    try {
      if (req.params.cat !== 'baterias') return res.status(404).json({ error: 'Solo disponible para baterías.' })
      const lista = Array.isArray(req.body?.grupos) ? req.body.grupos : []
      if (!lista.length) throw new Error('Envía al menos un grupo de batería.')
      const numCh = (v, etiq) => {
        if (v === '' || v == null) return 0
        const n = Number(v)
        if (!Number.isFinite(n) || n < 0) throw new Error(`${etiq} debe ser un número mayor o igual a 0.`)
        return Math.round(n * 100) / 100
      }
      const porGrupo = new Map()
      for (const g of lista) {
        const k = String(g?.grupo || '').trim().toUpperCase()
        if (!k) continue
        const usd = numCh(g.chatarra_usd, `Chatarra Divisas del grupo ${k}`)
        const bs = numCh(g.chatarra_bs, `Chatarra Bs CM del grupo ${k}`)
        const bs_mc = numCh(g.chatarra_bs_mc, `Chatarra Bs Master del grupo ${k}`)
        porGrupo.set(k, { usd, bs, bs_mc })
      }
      if (!porGrupo.size) throw new Error('No se encontró ningún grupo válido.')
      const items = leer('baterias')
      const ahora = new Date().toISOString()
      let actualizadas = 0
      const gruposTocados = new Set()
      for (const it of items) {
        const k = String(it.grupo || '').trim().toUpperCase()
        if (!porGrupo.has(k)) continue
        const { usd, bs, bs_mc } = porGrupo.get(k)
        const ch = {}
        if (usd > 0) ch.usd = usd
        if (bs > 0) ch.bs = bs
        if (bs_mc > 0) ch.bs_mc = bs_mc
        if (Object.keys(ch).length) it.chatarra = ch
        else delete it.chatarra
        it.modificado_panel = ahora
        actualizadas++
        gruposTocados.add(k)
      }
      respaldar('baterias')
      guardar('baterias', items)
      res.json({ ok: true, grupos_actualizados: gruposTocados.size, baterias_actualizadas: actualizadas })
    } catch (e) { res.status(400).json({ error: e.message }) }
  })
  cat.get('/medidas', (req, res) => {
    if (req.params.cat !== 'cauchos') return res.status(404).json({ error: 'Solo disponible para cauchos.' })
    res.json({ medidas: leerMedidas() })
  })
  cat.put('/medidas', express.json(), (req, res) => {
    try {
      if (req.params.cat !== 'cauchos') return res.status(404).json({ error: 'Solo disponible para cauchos.' })
      const rawMed = String(req.body?.medida ?? '').trim()
      if (!rawMed) throw new Error('Escribe la medida del caucho (ej. 205/55R16).')
      const [medida] = medidaYRin(rawMed)
      const ancho = fmtDimCm(req.body?.ancho)
      const alto = fmtDimCm(req.body?.alto)
      const diametro = fmtDiametro(req.body?.diametro, medida)
      if (!ancho && !alto && !diametro) throw new Error('Escribe al menos Ancho, Alto o Diámetro.')
      const cl = claveMedida(medida), medidas = leerMedidas(), idx = medidas.findIndex(m => claveMedida(m.medida) === cl)
      const reg = { medida, ancho, alto, diametro }
      if (idx >= 0) medidas[idx] = reg; else medidas.push(reg)
      const guardadas = guardarMedidas(medidas)
      let actualizados = 0
      if (req.body?.aplicar_existentes !== false) {
        const dims = []
        if (ancho) dims.push({ k: 'Ancho', v: ancho })
        if (alto) dims.push({ k: 'Alto', v: alto })
        if (diametro) dims.push({ k: 'Diámetro', v: diametro })
        const cauchos = leer('cauchos').map(it => {
          if (claveMedida(it.medida) !== cl) return it
          actualizados++
          return { ...it, espec: [...dims, ...(it.espec || []).filter(e => !NOMBRES_DIMENSION.has(e.k))] }
        })
        if (actualizados) { respaldar('cauchos'); guardar('cauchos', cauchos) }
      }
      res.json({ ok: true, medida: reg, medidas: guardadas, actualizados })
    } catch (e) { res.status(400).json({ error: e.message }) }
  })
  cat.delete('/medidas', (req, res) => {
    try {
      if (req.params.cat !== 'cauchos') return res.status(404).json({ error: 'Solo disponible para cauchos.' })
      const cl = claveMedida(req.query.medida)
      if (!cl) throw new Error('Indica la medida a eliminar.')
      const medidas = leerMedidas().filter(m => claveMedida(m.medida) !== cl)
      res.json({ ok: true, medidas: guardarMedidas(medidas) })
    } catch (e) { res.status(400).json({ error: e.message }) }
  })
  cat.get('/items', (req, res) => res.json(leer(req.params.cat).map(i => vista(req.params.cat, i))))
  cat.post('/items', (req, res) => {
    try {
      const c = req.params.cat, items = leer(c)
      const item = validar(c, req.body); item.sku = 'MAN-' + crypto.randomBytes(4).toString('hex').toUpperCase()
      if (c === 'cauchos') sincronizarMedidasCaucho(item)
      respaldar(c); guardar(c, [...items, item]); res.json(vista(c, item))
    } catch (e) { res.status(400).json({ error: e.message }) }
  })
  const putItem = (req, res) => {
    try {
      const sku = req.params.sku ?? req.query.sku
      const c = req.params.cat, items = leer(c), i = items.findIndex(x => x.sku === sku)
      if (i < 0) return res.status(404).json({ error: 'Ese producto ya no existe.' })
      const editado = { ...validar(c, req.body, items[i]), modificado_panel: new Date().toISOString() }
      if (c === 'cauchos') sincronizarMedidasCaucho(editado)
      items[i] = editado; guardar(c, items); res.json(vista(c, items[i]))      // marca de edición a mano: la próxima carga de Excel avisa antes de pisarlo
    } catch (e) { res.status(400).json({ error: e.message }) }
  }
  const patchItem = (req, res) => {                                     // edición rápida desde la lista: precio y existencias, sin tocar el resto
    try {
      const sku = req.params.sku ?? req.query.sku
      const c = req.params.cat, items = leer(c), i = items.findIndex(x => x.sku === sku), b = req.body || {}
      if (CATS[c].sinProductos) return res.status(404).json({ error: 'Esta lista no tiene precios.' })
      if (i < 0) return res.status(404).json({ error: 'Ese producto ya no existe.' })
      const it = { ...items[i], stock: { ...items[i].stock } }
      if ('pct_bs' in b) {
        const p = validarPct(b.pct_bs, 'El porcentaje de aumento en Bs (CM)')
        if (p == null) { delete it.pct_bs; delete it.bs_fijo; it.usd_bs = calcUsdBs(it.usd, pctGeneralBs(c, 'maracay')) }
        else { it.pct_bs = p; delete it.bs_fijo; it.usd_bs = calcUsdBs(it.usd, p) }
      }
      if ('pct_bs_mc' in b) {
        const p = validarPct(b.pct_bs_mc, 'El porcentaje de aumento en Bs (Master)')
        if (p == null) { delete it.pct_bs_mc; delete it.bs_fijo_mc; it.usd_bs_mc = calcUsdBs(it.usd, pctGeneralBs(c, 'master')) }
        else { it.pct_bs_mc = p; delete it.bs_fijo_mc; it.usd_bs_mc = calcUsdBs(it.usd, p) }
      }
      if ('usd' in b) {
        const usd = b.usd === '' || b.usd == null ? NaN : Number(b.usd)
        if (!(usd >= 0)) throw new Error('Escribe el precio en dólares (0 si el precio se consulta).')
        it.usd = usd
        if (usd === 0) { it.usd_bs = 0; delete it.usd_bs_mc }
        else {
          if ('usd_bs' in b && Number(b.usd_bs) > 0) { it.usd_bs = Number(b.usd_bs); it.bs_fijo = true; delete it.pct_bs }
          else if (!it.bs_fijo) it.usd_bs = calcUsdBs(usd, it.pct_bs ?? pctGeneralBs(c, 'maracay'))
          if ('usd_bs_mc' in b && Number(b.usd_bs_mc) > 0) { it.usd_bs_mc = Number(b.usd_bs_mc); it.bs_fijo_mc = true; delete it.pct_bs_mc }
          else if (!it.bs_fijo_mc) it.usd_bs_mc = calcUsdBs(usd, it.pct_bs_mc ?? pctGeneralBs(c, 'master'))
        }
      } else {
        if ('usd_bs' in b) {
          if (b.usd_bs === '' || b.usd_bs == null) {
            delete it.bs_fijo
            it.usd_bs = calcUsdBs(it.usd, it.pct_bs ?? pctGeneralBs(c, 'maracay'))
          } else {
            const bs = Number(b.usd_bs)
            if (!(bs >= 0)) throw new Error('Escribe el equivalente en dólares si paga en bolívares.')
            it.usd_bs = bs; it.bs_fijo = true; delete it.pct_bs
          }
        }
        if ('usd_bs_mc' in b) {
          if (b.usd_bs_mc === '' || b.usd_bs_mc == null) {
            delete it.bs_fijo_mc
            it.usd_bs_mc = calcUsdBs(it.usd, it.pct_bs_mc ?? pctGeneralBs(c, 'master'))
          } else {
            const bs = Number(b.usd_bs_mc)
            if (!(bs >= 0)) throw new Error('Escribe el equivalente en bolívares de Master Cauchos.')
            it.usd_bs_mc = bs; it.bs_fijo_mc = true; delete it.pct_bs_mc
          }
        }
      }
      if ('pct_bs_c' in b) {
        if (!(it.usd_c > 0)) throw new Error('Primero escribe el precio de Caracas.')
        const p = validarPct(b.pct_bs_c, 'El porcentaje de aumento en Bs (Caracas)')
        if (p == null) { delete it.pct_bs_c; delete it.bs_fijo_c; it.usd_bs_c = calcUsdBs(it.usd_c, pctGeneralBs(c, 'caracas')) }
        else { it.pct_bs_c = p; delete it.bs_fijo_c; it.usd_bs_c = calcUsdBs(it.usd_c, p) }
      }
      if ('usd_c' in b) {                                                      // precio propio de Caracas
        if (b.usd_c === '' || b.usd_c == null || Number(b.usd_c) === 0) { delete it.usd_c; delete it.usd_bs_c; delete it.pct_bs_c; delete it.bs_fijo_c }
        else {
          const u = Number(b.usd_c); if (!(u > 0)) throw new Error('Escribe el precio de Caracas en dólares (vacío si todavía no tiene).')
          it.usd_c = u
          if ('usd_bs_c' in b && Number(b.usd_bs_c) > 0) { it.usd_bs_c = Number(b.usd_bs_c); it.bs_fijo_c = true; delete it.pct_bs_c }
          else if (!it.bs_fijo_c) it.usd_bs_c = calcUsdBs(u, it.pct_bs_c ?? pctGeneralBs(c, 'caracas'))
        }
      } else if ('usd_bs_c' in b) {
        if (!(it.usd_c > 0)) throw new Error('Primero escribe el precio de Caracas.')
        if (b.usd_bs_c === '' || b.usd_bs_c == null) {
          delete it.bs_fijo_c
          it.usd_bs_c = calcUsdBs(it.usd_c, it.pct_bs_c ?? pctGeneralBs(c, 'caracas'))
        } else {
          const bs = Number(b.usd_bs_c); if (!(bs >= 0)) throw new Error('Escribe el equivalente de Caracas en dólares si paga en bolívares.')
          it.usd_bs_c = bs; it.bs_fijo_c = true; delete it.pct_bs_c
        }
      }
      for (const [campo, tienda] of [['cm', 'tienda_1'], ['mc', 'tienda_2']]) if (campo in b) it.stock[tienda] = entero(b[campo])
      if ('cc' in b) { if (b.cc === '' || b.cc == null) delete it.stock.caracas; else it.stock.caracas = entero(b.cc) }
      if (c === 'bicicletas') { it.stock.tienda_1 = 0; delete it.stock.caracas }
      it.modificado_panel = new Date().toISOString(); items[i] = it; guardar(c, items); res.json(vista(c, it))
    } catch (e) { res.status(400).json({ error: e.message }) }
  }
  const deleteItem = (req, res) => {
    const sku = req.params.sku ?? req.query.sku
    const c = req.params.cat, items = leer(c), i = items.findIndex(x => x.sku === sku)
    if (i < 0) return res.status(404).json({ error: 'Ese producto ya no existe.' })
    const [quitado] = items.splice(i, 1)
    respaldar(c); guardar(c, items); borrarSiSobra(quitado.imagen); res.json({ ok: true })
  }
  cat.put('/item', putItem)
  cat.put('/items/:sku', putItem)
  cat.patch('/item', patchItem)
  cat.patch('/items/:sku', patchItem)
  cat.delete('/item', deleteItem)
  cat.delete('/items/:sku', deleteItem)

  // ---- foto del producto (el navegador la reduce antes de subirla)
  const postImg = (req, res) => {
    const sku = req.params.sku ?? req.query.sku
    const c = req.params.cat, items = leer(c), it = items.find(x => x.sku === sku)
    if (!it) return res.status(404).json({ error: 'Ese producto ya no existe.' })
    const ext = Buffer.isBuffer(req.body) && extension(req.body)
    if (!ext) return res.status(400).json({ error: 'La imagen debe ser JPG, PNG o WebP.' })
    const archivo = `${crypto.randomBytes(8).toString('hex')}.${ext}`
    fs.writeFileSync(path.join(carpetaImg, archivo), req.body)
    const cambiados = items.filter(x => x.sku === it.sku || (req.query.marca === '1' && x.marca === it.marca))   // «usar también en los demás de esta marca»
    const viejas = cambiados.map(x => x.imagen).filter(Boolean)
    cambiados.forEach(x => { x.imagen = archivo })
    guardar(c, items); viejas.forEach(borrarSiSobra)
    res.json({ imagen: archivo, aplicados: cambiados.length })
  }
  const deleteImg = (req, res) => {
    const sku = req.params.sku ?? req.query.sku
    const c = req.params.cat, items = leer(c), it = items.find(x => x.sku === sku)
    if (!it) return res.status(404).json({ error: 'Ese producto ya no existe.' })
    const f = it.imagen; delete it.imagen; guardar(c, items); borrarSiSobra(f); res.json({ ok: true })
  }
  cat.post('/item/imagen', express.raw({ type: () => true, limit: '5mb' }), postImg)
  cat.post('/items/:sku/imagen', express.raw({ type: () => true, limit: '5mb' }), postImg)
  cat.delete('/item/imagen', deleteImg)
  cat.delete('/items/:sku/imagen', deleteImg)
}
