import fs from 'node:fs'
import path from 'node:path'
import { inventario, baterias, aceites, filtros, bicicletas, otros, compatibilidad, compatibilidadFiltros, servicios, serviciosVehiculos, alineacion, conCodigo, addCita, updateCita, citas, tiendas } from './store.js'
import { precio, disponibilidad, nombreTienda, horarioDe, ahoraCaracas } from './precios.js'
import { tasaPara } from './tasa.js'
import * as cw from './chatwoot.js'
import { traspasar } from './equipos.js'
import { gruposDe, serviciosDe, marcasConGrupos, gruposParaBateria, sirvePolaridad, soloEnPar, stockTotalCiudad, calcUsdBs, pctGeneralBs, descuentoDivisas } from './lista.js'

const MAX_RESULTADOS = 6
const MAX_CAUCHOS = 30        // el protocolo de la tienda lista TODAS las opciones de una medida
const WEB = (process.env.WEB_URL || 'https://cmvenezuela.com').replace(/\/$/, '')
// Enlace a la web con esos mismos productos: se agrega después del mensaje con precios (ver agent.js)
const enlaceWeb = (cat, params, tienda) => `${WEB}/catalogo.html?${new URLSearchParams({ ciudad: tienda, cat, ...params })}`
const fmtMedSlash = s => String(s || '')
  .replace(/(\b[123]\d{2})\s*[*,_:;|+#~]+\s*(\d{2})\s*[*,_:;|+#~]+\s*(?:R\s*)?(\d{2}(?:[.,]5)?\b)/gi, '$1/$2/$3')
  .replace(/(\d)R(?=\d)/i, '$1/')
const unico = (rs, campo) => { const v = [...new Set(rs.map(r => r[campo]).filter(Boolean))]; return v.length === 1 ? v[0] : null }
// Años de garantía de un caucho según la columna GARANTIA del inventario («5», «3 Años»); null si no hay dato o está en meses
const garantiaAnios = x => {
  const v = String((x.espec || []).find(e => e.k === 'Garantía')?.v ?? '')
  if (!v || /mes/i.test(v)) return null
  const n = Number((v.match(/\d+(?:[.,]\d+)?/) || [])[0]?.replace(',', '.'))
  return n > 0 ? n : null
}
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '')
export const expandirMedidasCompartidas = s => String(s || '')
  .replace(/\b([123]\d{2})\s*[\/.\-]\s*(\d{2})\s*(?:y|o|,)\s*([123]\d{2})\s*[\/.\-]\s*(\d{2})\s*[\/.\-R\s,*]*(?:(?:para|de|en)\s+)?(?:RINN?G?S?\b|R)\s*(1[2-9]|2[0-2](?:[.,]5)?)\b/gi, '$1/$2R$5 y $3/$4R$5')
  .replace(/\b([123]\d{2})\s*(?:y|o|,|\/)\s*([123]\d{2})\s*[\/.\-R\s,*]+(\d{2})\s*[\/.\-R\s,*]*(?:(?:para|de|en)\s+)?(?:RINN?G?S?\b|R)?\s*(1[2-9]|2[0-2](?:[.,]5)?)\b/gi, '$1/$3R$4 y $2/$3R$4')
export const normMed = s => String(s || '').toUpperCase().replace(/[_:;|+#~]+/g, '/').replace(/\bLT(?=[123]\d{2})/g, '').replace(/\b(?:PARA|DE|EN)\s+(?=RINN?G?S?\b|R\s*[12]\d)/g, '').replace(/\bRINN?G?S?(?=[\s\d.,:]|$)/g, 'R').replace(/\b(1[2-9]|2[0-2])\s*[\/.\-*,]\s*([3-9]\d)\s*[\/.\-*,]\s*([123]\d[05])\b/g, '$3/$2R$1').replace(/\bR\s*(1[2-9]|2[0-2])\s*[\s\/.\-,*]\s*([3-9]\d)\s*[\s\/.\-,*]\s*([123]\d[05])\b/g, '$3/$2R$1').replace(/\b(?:R\s*)?(1[2-9]|2[0-2](?:[.,]5)?)\s*[\/.\-*,\s]\s*([123]\d{2})\s*[\/.\-*,\s]\s*([3-9]\d)\b/g, '$2/$3R$1').replace(/\bR\s*(1[2-9]|2[0-2](?:[.,]5)?)\b[\s\S]{0,25}?\b([123]\d{2})\s*[\/.\-*,]\s*(\d{2})\b/g, '$2/$3R$1').replace(/\bR\s*(1[4-9]|2[0-2])\b[\s\S]{0,20}?\b(2[7-9]|3[0-9])\s*[xX*\/\- ]\s*(\d{1,2})(?:\s*[.,\/]\s*([05])0?)?\b/g, (_, r, a, b, d) => (d ? `${a}X${b}${d}0R${r}` : `${a}X${b}R${r}`)).replace(/\b(2[7-9]|3[0-9])\s*[xX*\/\-]\s*(\d{1,2})\s*[xX*\/\- ]\s*R?\s*(1[4-9]|2[0-2])(?!\d)/g, '$1X$2R$3').replace(/\b(2[7-9]|3[0-9])\s*[xX*\/\- ]\s*(\d{1,2})\s*[.,\/]\s*([05])0?\s*[\/\-R\s*xX]*R?\s*(1[4-9]|2[0-2])(?!\d)/g, '$1X$2$30R$4').replace(/\b([5-9]|1[0-2])\s*\/\s*([05])0?\s*\/\s*(1[2-9]|2[02])\b/g, '$1$20R$3').replace(/\b([123]\d5)([3-8][05])R?((?:1[2-9]|2[0-2])(?:[.,]5)?)(?!\d)/g, '$1/$2R$3').replace(/\b([123]\d{2})\s*[\/.\-*]\s*([3-9]\d)(1[2-9]|2[0-2](?:[.,]5)?)(?!\d)/g, '$1/$2R$3').replace(/\b([123]\d{2})\s*[xX]\s*(\d{2})\s*[xX]\s*R?\s*(\d{2})(?!\d)/g, '$1/$2R$3').replace(/(\d{2,3})\s*[\/.\-R\s,*]+\s*(\d{2,3})[A-Z]?\s*[\/.\-R\s,*]+R?\s*(\d{2}(?:[.,]5)?)(?!\d)/g, '$1/$2R$3').replace(/(\b1[789]5)\s*[\/\-R\s]+R?\s*(1[45])(?!\d)/g, '$1/$2').replace(/\b([5-9]|1[012])[.,]([05])\s*[\/\-R\s]+R?\s*(1[2-6]|20)(?!\d)/g, '$1$20R$3').replace(/\b((?:[5-9]|1[012])[.,]\d{1,2}|500|550|600|650|700|750|825|900|1000|1100|1200|11|12)\s*[\/\-R\s]+R?\s*(1[2-9](?:[.,]5)?|2[02](?:[.,]5)?)(?!\d)/g, '$1R$2').replace(/[^A-Z0-9]/g, '')
export const TIENE_MEDIDA_CAUCHO = /\b(?:LT)?[123]\d5[3-8][05]R?(?:1[2-9]|2[0-2])(?:[.,]5)?(?!\d)|\b(?:LT)?[123]\d{2}\s*[\/.\-R\s,*xX_:;|+#~]+\s*\d{2}[A-Z]?\s*(?:[\/.\-R\s,*xX_:;|+#~]*(?:(?:PARA|DE|EN)\s+)?(?:RINN?G?S?\b|R)\s*|[\/.\-R\s,*xX_:;|+#~]*)[12]\d(?:[.,]5)?(?!\d)|\b(?:RINN?G?S?|R)\s*(?:1[2-9]|2[0-2](?:[.,]5)?)\b[\s\S]{0,25}?\b(?:LT)?[123]\d{2}\s*[\/.\-,*_:;|+#~]+\s*\d{2}\b|\b(?:RINN?G?S?|R)\s*(?:1[4-9]|2[0-2])\b[\s\S]{0,20}?\b(?:2[7-9]|3[0-9])\s*[xX*\/\-_:;|+#~ ]\s*\d{1,2}(?:\s*[.,\/]\s*\d{1,2})?\b|\b(?:RINN?G?S?|R)\s*(?:1[2-9]|2[0-2])\s*[\s\/.\-,*_:;|+#~]+\s*[3-9]\d\s*[\s\/.\-,*_:;|+#~]+\s*[123]\d[05]\b|\b(?:RINN?G?S?)?\s*(?:1[2-9]|2[0-2])\s*[\/.\-*,\s_:;|+#~]+\s*[123]\d{2}\s*[\/.\-*,\s_:;|+#~]+\s*[3-9]\d\b|\b(?:1[2-9]|2[0-2])\s*[\/.\-*,_:;|+#~]+\s*[3-9]\d\s*[\/.\-*,_:;|+#~]+\s*[123]\d[05]\b|\b1[789]5\s*(?:[\/\-_:;|+#~]\s*1[45]|(?:(?:PARA|DE|EN)\s+)?(?:RINN?G?S?\b|R)\s*1[45])(?!\d)|\b(?:2[7-9]|3[0-9])\s*[xX*\/\-_:;|+#~ ]\s*\d{1,2}(?:\s*[.,\/]\s*\d{1,2})?\s*[\/\-RxX*_:;|+#~\s]*(?:RINN?G?S?\b|R)?\s*(?:1[4-9]|2[0-2])(?!\d)|\b(?:[5-9]|1[0-2])\s*\/\s*[05]0?\s*\/\s*(?:1[2-9]|2[02])\b|(?<![\/.\-\d])\b(?:(?:[5-9]|1[012])[.,]\d{1,2}|500|550|600|650|700|750|825|900|1000|1100|1200|11|12)\s*[\/\-R\s]+(?:(?:PARA|DE|EN)\s+)?(?:RINN?G?S?\b|R)?\s*(?:1[2-9](?:[.,]5)?|2[02](?:[.,]5)?)(?!\d)/i

// Sugiere medidas disponibles más cercanas en el mismo rin cuando el cliente escribe una medida mal o agotada (ej. 170/13 o 170/65/13)
export function sugerirMedidasCercanas(medidaTexto, tienda, max = 2) {
  const s = String(medidaTexto || '').toUpperCase()
    .replace(/(\b[123]\d{2})\s*[*,]\s*(\d{2})\s*[*,]\s*(?:RIN\b|R)?\s*(\d{2}(?:[.,]5)?)/g, '$1/$2/$3')
    .replace(/,/g, '.')
  let ancho = null, perfil = null, rin = null
  const m3 = s.match(/\b([123]\d{2})\s*[\/\-*R\s]+\s*(\d{2})\s*[\/\-*R\s]*(?:RIN\b|R)?\s*(\d{2}(?:\.5)?)\b/)
  const m2 = !m3 && s.match(/\b([123]\d{2})\s*[\/\-*R\s]+\s*(?:RIN\b|R)?\s*(1[2-9]|2[0-2](?:\.5)?)\b/)
  const mr = !m3 && !m2 && s.match(/\b(?:RIN\b|R)\s*(1[2-9]|2[0-2](?:\.5)?)\b/)
  if (m3) { ancho = Number(m3[1]); perfil = Number(m3[2]); rin = Number(m3[3]) }
  else if (m2) { ancho = Number(m2[1]); rin = Number(m2[2]) }
  else if (mr) { rin = Number(mr[1]) }
  if (!rin || !tienda) return { rin: null, medidas: [] }
  const medNormBuscada = TIENE_MEDIDA_CAUCHO.test(s) ? normMed(s) : ''
  const unicas = new Map()
  for (const x of inventario()) {
    if (!enCiudad(x, tienda) || Number(x.rin) !== rin) continue
    if (!(usdDe(x, tienda) > 0) || disponibilidad(x.stock, tienda).estado === 'agotado') continue
    if (!x.medida || unicas.has(x.medida)) continue
    if (medNormBuscada && normMed(x.medida) === medNormBuscada) continue
    const pm = String(x.medida).match(/^(\d{3})\/(\d{2})/)
    const a = pm ? Number(pm[1]) : null, p = pm ? Number(pm[2]) : null
    const dist = (ancho ? (a ? Math.abs(a - ancho) * 2 : 9999) : 0) + (perfil ? (p ? Math.abs(p - perfil) : 500) : 0)
    unicas.set(x.medida, { med: fmtMedSlash(x.medida), dist, a: a || 999, p: p || 999 })
  }
  const medidas = [...unicas.values()]
    .sort((x, y) => x.dist - y.dist || x.a - y.a || x.p - y.p || x.med.localeCompare(y.med, 'es', { numeric: true }))
    .slice(0, max)
    .map(x => x.med)
  return { rin, medidas }
}
// Detecta medidas métricas de 3 partes con error de tipeo (ej. "2005/55 R 16", "1750/70/13", "205/555/16") y busca la medida exacta más probable en inventario
export function sugerirMedidaMalEscrita(texto, tienda) {
  const m = String(texto || '').toUpperCase().replace(/,/g, '.').match(/\b(\d{2,4})\s*[\/\-R\s]+\s*(\d{1,3})\s*[\/\-R\s]*(?:RIN\b|R)?\s*(\d{1,3}(?:[.,]5)?)\b/)
  if (!m || !tienda) return null
  const [, aRaw, bRaw, cRaw] = m
  const dist1 = (s, t) => {
    if (s === t) return 0
    if (Math.abs(s.length - t.length) > 1) return 99
    let i = 0, j = 0, dif = 0
    while (i < s.length && j < t.length) {
      if (s[i] === t[j]) { i++; j++; continue }
      if (++dif > 1) return 99
      if (s.length > t.length) i++; else if (t.length > s.length) j++; else { i++; j++ }
    }
    return dif + (s.length - i) + (t.length - j)
  }
  const cands = []
  const vistos = new Set()
  for (const x of inventario()) {
    if (!enCiudad(x, tienda) || !(usdDe(x, tienda) > 0) || disponibilidad(x.stock, tienda).estado === 'agotado') continue
    const pm = String(x.medida || '').toUpperCase().match(/^(\d{3})\/(\d{2})R(\d{2}(?:\.5)?)$/)
    if (!pm) continue
    const [, ax, bx, cx] = pm
    if (vistos.has(x.medida)) continue
    vistos.add(x.medida)
    const da = dist1(aRaw, ax), db = dist1(bRaw, bx), dc = dist1(cRaw, cx)
    if (da + db + dc <= 1) cands.push({ medida: fmtMedSlash(x.medida), score: da + db + dc })
    else if (bx === bRaw && cx === cRaw) cands.push({ medida: fmtMedSlash(x.medida), score: 2 + Math.abs(Number(aRaw) - Number(ax)) / 100 })
  }
  cands.sort((p, q) => p.score - q.score)
  if (!cands.length) return null
  return { escrita: `${aRaw}/${bRaw}/${cRaw}`, sugerenciaPrincipal: cands[0].medida, opciones: cands.slice(0, 4).map(c => c.medida) }
}
const TIENDA = { type: 'string', enum: ['maracay', 'caracas'], description: 'Ciudad donde el cliente comprará. Si no la sabes, pregúntala antes.' }

export const definiciones = [
  {
    name: 'buscar_cauchos',
    description: 'Busca cauchos en inventario por medida exacta dada por el cliente (ej. 165/70R13 o "165/70/13") o por código exacto. PROHIBIDO llamarla sin medida ni código (nunca busques ni deduzcas cauchos por marca/modelo/año de vehículo ni solo por rin).',
    input_schema: {
      type: 'object',
      properties: {
        tienda: TIENDA,
        cantidad: { type: 'integer', description: 'Unidades que quiere el cliente. Pásala cuando ya eligió una opción: cada resultado trae entonces los totales exactos.' },
        medida: { type: 'string', description: 'Medida como 195/65R15. Opcional si se da rin.' },
        rin: { type: 'integer', description: 'Rin en pulgadas, ej. 15' },
        marca: { type: 'string' },
        codigo: { type: 'string', description: 'Código exacto del producto (CM o Master Cauchos), si el cliente o el asesor lo da.' },
      },
    },
  },
  {
    name: 'buscar_baterias',
    description: 'Busca baterías por grupo (ej. "GRUPO 24", "GRUPO 34", "4D", "42"), por vehículo (hay grupos "PARA AVEO" y "PARA OPTRA"), amperaje o marca. Devuelve precio en dólares y en bolívares según la tienda, garantía en meses y disponibilidad.',
    input_schema: {
      type: 'object',
      properties: {
        tienda: TIENDA,
        cantidad: { type: 'integer', description: 'Unidades que quiere el cliente. Pásala cuando ya eligió una opción: cada resultado trae entonces los totales exactos.' },
        grupo: { type: 'string', description: 'Grupo o tipo de batería, ej. 24, 34, 4D, 22NF, "PARA AVEO"' },
        amperaje: { type: 'integer', description: 'Amperaje, ej. 1000' },
        marca: { type: 'string', description: 'Marca de la batería (ej. Duncan, PGT), no del vehículo' },
        vehiculo_marca: { type: 'string', description: 'Marca del vehículo (ej. Toyota). Úsalo con vehiculo_modelo y anio para buscar según la tabla de compatibilidad.' },
        vehiculo_modelo: { type: 'string', description: 'Modelo del vehículo (ej. Corolla)' },
        anio: { type: 'integer', description: 'Año del vehículo, ej. 2012' },
      },
    },
  },
  {
    name: 'buscar_aceites',
    description: 'Busca aceites de motor y lubricantes por tipo o viscosidad (ej. "20W-50 MINERAL", "15W-40 SEMISINTETICO", "ATF", "2 Tiempos"), presentación (Litro, 4 Litros, 5 Litros…) o marca. Devuelve precio en dólares y en bolívares según la tienda y disponibilidad.',
    input_schema: {
      type: 'object',
      properties: {
        tienda: TIENDA,
        cantidad: { type: 'integer', description: 'Déjalo VACÍO al consultar listas o combos de 4, 5, 6, 7 u 8 litros (los litros del combo van SIEMPRE en presentacion, NUNCA en cantidad). Úsalo solo cuando el cliente ya eligió una marca específica y pide varios envases.' },
        tipo: { type: 'string', description: 'Viscosidad y base, ej. "20W-50 MINERAL", "15W-40 SEMISINTETICO", "5W-30 SINTETICO", "ATF-3", "2 Tiempos"' },
        presentacion: { type: 'string', description: 'Combo o presentación: "4 Litros", "5 Litros", "6 Litros", "7 Litros", "8 Litros", "Litro", "galón" o "Paila"' },
        marca: { type: 'string', description: 'Marca específica de aceite solo cuando el cliente ya eligió una marca (ej. Speed7, Valvoline, Shell)' },
      },
    },
  },
  {
    name: 'buscar_filtros',
    description: 'Busca filtros de aceite disponibles en inventario según el vehículo del cliente (puedes llamarla solo con vehiculo_modelo y anio aunque no haya dicho la marca, ej. Aveo 2007, Optra 2011, Corolla 2015, usando el catálogo oficial Millard Venezuela) o por código/referencia del filtro (ej. ML-3593, 51348, WL-7570). Solo se venden filtros de aceite.',
    input_schema: {
      type: 'object',
      properties: {
        tienda: TIENDA,
        cantidad: { type: 'integer', description: 'Unidades si el cliente compra filtros por separado.' },
        vehiculo_marca: { type: 'string', description: 'Marca del vehículo, ej. Chevrolet, Toyota, Ford' },
        vehiculo_modelo: { type: 'string', description: 'Modelo del vehículo, ej. Aveo, Corolla, Fiesta' },
        anio: { type: 'integer', description: 'Año del vehículo, ej. 2012' },
        motor: { type: 'string', description: 'Cilindrada o motor si el cliente lo indica, ej. 1.6, 1.8, V6' },
        referencia: { type: 'string', description: 'Código o modelo del filtro si el cliente lo da, ej. ML-3593, 51348, PH3614' },
        marca: { type: 'string', description: 'Marca del filtro (ej. Millard, Wix, Boss), no del vehículo' },
      },
    },
  },
  {
    name: 'buscar_bicicletas',
    description: 'Busca bicicletas por rin (12, 16, 20, 24, 26, 29) o por modelo. Devuelve modelo, para quién es, colores, precio en dólares y en bolívares según la tienda y disponibilidad.',
    input_schema: { type: 'object', properties: { tienda: TIENDA, rin: { type: 'integer', description: 'Rin de la bicicleta, ej. 20' }, modelo: { type: 'string', description: 'Número de modelo, ej. 130' } } },
  },
  {
    name: 'buscar_otros',
    description: 'Busca otros artículos (bornes, bujías, tuercas, tuercas de seguridad, espárragos…) por nombre o descripción. Devuelve precio en dólares y en bolívares según la tienda y disponibilidad.',
    input_schema: { type: 'object', properties: { tienda: TIENDA, texto: { type: 'string', description: 'Lo que busca el cliente, ej. «bujías ngk» o «tuercas de seguridad»' } } },
  },
  {
    name: 'listar_servicios',
    description: 'Consulta precios oficiales de servicios del taller: alineación computarizada 3D por vehículo, revisión de tren delantero/trasero, y montura, balanceo y rotación por rin y tipo de vehículo (incluyendo cálculo del total cuando el cliente indica cantidades). Devuelve mensaje_oficial listo para enviar tal cual.',
    input_schema: {
      type: 'object',
      properties: {
        tienda: TIENDA,
        tipo_consulta: {
          type: 'string',
          enum: ['alineacion', 'revision', 'ruedas'],
          description: '"alineacion" para alineación computarizada 3D; "revision" para revisión de tren delantero o trasero; "ruedas" para montura, balanceo y/o rotación.',
        },
        vehiculo_marca: { type: 'string', description: 'Marca del vehículo (ej. Chevrolet, Chery, Toyota, Ford)' },
        vehiculo_modelo: { type: 'string', description: 'Modelo del vehículo (ej. Aveo, Orinoco, Grand Tiger, Corolla, Hilux, NPR)' },
        eje: {
          type: 'string',
          enum: ['delantero', 'trasero', 'ambos'],
          description: 'En alineación usa "trasero" o "ambos" SOLO si el cliente pregunta expresamente por el tren trasero o por ambos trenes. En revisión usa "delantero" o "trasero".',
        },
        rin: { type: 'string', description: 'Número de rin para montura, balanceo o rotación (ej. "13", "14", "15", "16", "17", "17.5", "18", "20", "22.5")' },
        tipo_carro: {
          type: 'string',
          enum: ['vehiculo', 'camioneta', 'camioneta_pequena', 'camioneta_grande', 'camioneta_mt', 'camioneta_blindada', 'camion', 'gandola'],
          description: 'Tipo de vehículo para montura/balanceo/rotación: "vehiculo" (carro/sedán/hatchback), "camioneta" (SUV/pickup), "camioneta_pequena", "camioneta_grande", "camioneta_mt" (con caucho MT de taco), "camioneta_blindada", "camion" o "gandola".',
        },
        cant_montura: { type: 'integer', description: 'Cantidad de monturas cuando el cliente indica cuántas quiere (ej. 4).' },
        cant_balanceo: { type: 'integer', description: 'Cantidad de balanceos cuando el cliente indica cuántos quiere (ej. 4).' },
        cant_rotacion: { type: 'integer', description: 'Cantidad de rotaciones cuando el cliente indica cuántas quiere (ej. 4).' },
      },
    },
  },
  {
    name: 'guardar_cliente',
    description: 'Guarda en el CRM los datos del cliente cuando los diga: nombre, teléfono, vehículo, placa, ciudad.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string' },
        telefono: { type: 'string' },
        vehiculo: { type: 'string', description: 'Marca, modelo y año' },
        placa: { type: 'string' },
        medida_caucho: { type: 'string' },
        marca_caucho: { type: 'string', description: 'Marca (y modelo si aplica) del caucho que el cliente eligió, ej. Habilead HT' },
        cantidad_cauchos: { type: 'integer', description: 'Unidades que quiere comprar' },
        tienda: TIENDA,
      },
    },
  },
  {
    name: 'agendar_cita',
    description: 'Agenda una cita de servicio o de compra/retiro. Pide nombre, servicio y fecha/hora antes de llamarla.',
    input_schema: {
      type: 'object',
      properties: {
        tienda: TIENDA,
        nombre: { type: 'string' },
        telefono: { type: 'string' },
        servicio: { type: 'string', description: 'Servicio o "compra de cauchos"' },
        fecha: { type: 'string', description: 'YYYY-MM-DD' },
        hora: { type: 'string', description: 'HH:MM en 24h' },
        notas: { type: 'string' },
        reemplazar: { type: 'boolean', description: 'true solo si el cliente pide cambiar la cita que ya tiene en esta conversación' },
      },
      required: ['nombre', 'servicio', 'fecha', 'hora'],
    },
  },
  {
    name: 'pasar_a_humano',
    description: 'Transfiere la conversación a un asesor humano ÚNICAMENTE cuando el cliente pide expresamente hablar con una persona/asesor, solicita una cotización formal en PDF, quiere concretar el pago a distancia/por WhatsApp, pide ubicación de un centro de garantía en otra ciudad/ubicación, tiene un reclamo o el producto/vehículo figura con precio por_consultar. PROHIBIDO usarla cuando piden rebaja o descuento por cantidad (los precios son fijos de lista), cuando piden reservar/apartar (no hacemos reservaciones ni apartado), cuando preguntan por factura/IVA o cuando falta la medida, vehículo, rin o litros.',
    input_schema: { type: 'object', properties: { motivo: { type: 'string' } }, required: ['motivo'] },
  },
]

// Formato de la lista de cauchos: en una medida, la misma marca y tipo con el mismo precio sale una sola vez, sin modelo;
// con precios distintos cada una lleva su modelo. Las marcas de data/formato_cauchos.json siempre llevan el modelo.
const siempreModelo = () => { try { return JSON.parse(fs.readFileSync(path.resolve('data', 'formato_cauchos.json'), 'utf8')).marcas_con_modelo.map(norm) } catch { return [] } }
const grupoKey = (x, tienda) => [x.medida, x.marca, x.tipo ?? '', x.lonas ?? '', soloEnPar(x, tienda) ? 'PAR' : ''].map(norm).join('|')     // las lonas o reglas de par distintas no se unen
const agrupaModelos = (r, tienda) => {
  const fijas = siempreModelo(), por = new Map(), usados = new Set()
  for (const x of r) por.set(grupoKey(x, tienda), [...(por.get(grupoKey(x, tienda)) || []), x])
  return r.filter(x => {
    if (fijas.includes(norm(x.marca))) { x._stock_grupo = stockTotalCiudad(x.stock, tienda); return true }
    const g = por.get(grupoKey(x, tienda)), k = grupoKey(x, tienda) + '|' + usdDe(x, tienda) + '|' + usdBsDe(x, tienda)
    x.modelo_oculto = new Set(g.map(y => usdDe(y, tienda) + '|' + usdBsDe(y, tienda))).size === 1          // un solo precio en el grupo: sin modelo
    const mismos = g.filter(y => (usdDe(y, tienda) + '|' + usdBsDe(y, tienda)) === (usdDe(x, tienda) + '|' + usdBsDe(x, tienda)))
    x._stock_grupo = mismos.reduce((s, y) => s + Math.max(0, stockTotalCiudad(y.stock, tienda)), 0)
    return !usados.has(k) && usados.add(k)                                           // una línea por precio distinto
  })
}
const modeloVisible = (x, input) => Boolean(input.codigo) || !x.modelo_oculto
// Productos sin precio en la lista: no se inventa ningún monto; Nexo debe decir que un asesor lo confirma
// Cada ciudad tiene su precio: Maracay usa usd y usd_bs; Caracas, usd_c y usd_bs_c. Los productos que solo se venden en Caracas no se ofrecen en Maracay.
const esMasterCtx = (tienda, ctx) => tienda === 'maracay' && /master/i.test(ctx?.marca || '')
const tiendaEfectiva = (t, esMaster) => (esMaster ? { ...t, moneda_bs: 'USD', etiqueta_tasa: 'tasa dólar BCV', cashea: true } : t)
const usdDe = (x, tienda) => (tienda === 'caracas' ? x.usd_c : x.usd) || 0
const usdBsDe = (x, tienda, esMaster = false, cat = 'cauchos') => {
  if (tienda === 'caracas') return x.usd_bs_c
  if (esMaster) return x.usd_bs_mc > 0 ? x.usd_bs_mc : (x.usd > 0 ? calcUsdBs(x.usd, x.pct_bs_mc ?? pctGeneralBs(cat, 'master')) : 0)
  return x.usd_bs
}
const enCiudad = (x, tienda) => !(x.solo === 'caracas' && tienda !== 'caracas')
const sinPrecio = (x, tienda) => (usdDe(x, tienda) > 0 ? 0 : 1)
const precioONada = async (x, tienda, esMaster = false, cat = 'cauchos') => (usdDe(x, tienda) > 0 ? precio(usdDe(x, tienda), tienda, usdBsDe(x, tienda, esMaster, cat), esMaster) : { precio: 'por_consultar', instruccion: 'No hay precio publicado: dile al cliente que un asesor le confirma el precio; no des ningún monto.' })
// La tasa es la misma en todas las filas: se informa una sola vez para no repetirla en cada resultado
const agrupaTasa = rs => { const tasa = rs.find(r => r.tasa_usada)?.tasa_usada; rs.forEach(r => delete r.tasa_usada); return tasa ? { tasa_usada: tasa } : {} }
// Totales exactos calculados aquí: el modelo no multiplica (se equivocaba en los bolívares)
const conTotales = (resultados, cantidad) => {
  const q = Math.floor(Number(cantidad))
  if (!(q > 1)) return
  const por = v => Math.round(v * q * 100) / 100
  for (const r of resultados) if (r.pagando_en_dolares_usd !== undefined) r.totales = { cantidad: q, pagando_en_dolares_usd: por(r.pagando_en_dolares_usd), ...(r.pagando_en_bolivares_equivale_usd && { pagando_en_bolivares_equivale_usd: por(r.pagando_en_bolivares_equivale_usd) }), pagando_en_bolivares_bs: por(r.pagando_en_bolivares_bs) }
}
const conTotalesCauchos = (resultados, cantidad) => {
  const q = Math.floor(Number(cantidad))
  const por = (v, n) => Math.round(v * n * 100) / 100
  for (const r of resultados) {
    const maxSt = r._stock_total, esReal = r._stock_real
    delete r._stock_total; delete r._stock_real
    if (!(q >= 1) || r.pagando_en_dolares_usd === undefined) continue
    if (r.venta_minima === 'solo_en_par' && q % 2 === 1) {
      const cand = q === 1 ? [2] : [q - 1, q + 1]
      let pares = cand.filter(p => maxSt <= 0 || maxSt >= 999 || p <= maxSt)
      if (!pares.length) pares = maxSt >= 2 && maxSt % 2 === 0 ? [maxSt] : [2]
      r.cantidad_impar_no_permitida = {
        cantidad_solicitada: q,
        motivo: 'Este caucho solo está disponible para venta en cantidades pares (2, 4, 6…). No des monto total para cantidad impar ni ofrezcas reservar/apartar; explícale al cliente que se vende en par y ofrécele el total en cantidad par (indicando en Bs que es según la tasa del día de hoy).',
        opciones_en_par: pares.map(p => ({ cantidad: p, pagando_en_dolares_usd: por(r.pagando_en_dolares_usd, p), ...(r.pagando_en_bolivares_equivale_usd && { pagando_en_bolivares_equivale_usd: por(r.pagando_en_bolivares_equivale_usd, p) }), pagando_en_bolivares_bs: por(r.pagando_en_bolivares_bs, p) })),
      }
    } else if (esReal && maxSt > 0 && maxSt < 999 && q > maxSt) {
      r.stock_insuficiente_para_cantidad = {
        cantidad_solicitada: q,
        disponibles: maxSt,
        alcanza_para_esa_cantidad: false,
        totales_disponibles: {
          cantidad: maxSt,
          pagando_en_dolares_usd: por(r.pagando_en_dolares_usd, maxSt),
          ...(r.pagando_en_bolivares_equivale_usd && { pagando_en_bolivares_equivale_usd: por(r.pagando_en_bolivares_equivale_usd, maxSt) }),
          pagando_en_bolivares_bs: por(r.pagando_en_bolivares_bs, maxSt),
        },
        instruccion: `Indícale primero: «Por los momentos solo ${maxSt === 1 ? 'queda 1 disponible' : `quedan ${maxSt} disponibles`}», y luego envía la cotización por ${maxSt === 1 ? 'esa unidad' : `esas ${maxSt} unidades`} y ofrece otra marca de la lista si necesita las ${q} unidades.`,
      }
    } else {
      r.disponibilidad_cantidad = 'confirmada'
      if (q > 1) {
        r.totales = { cantidad: q, pagando_en_dolares_usd: por(r.pagando_en_dolares_usd, q), ...(r.pagando_en_bolivares_equivale_usd && { pagando_en_bolivares_equivale_usd: por(r.pagando_en_bolivares_equivale_usd, q) }), pagando_en_bolivares_bs: por(r.pagando_en_bolivares_bs, q) }
      }
    }
  }
}
// La cita debe tener fecha y hora válidas, no estar en el pasado y caer dentro del horario de la tienda (el modelo no lo cumplía solo)
const aMin = h => { const m = String(h).match(/^(\d{1,2}):(\d{2})$/); return m ? +m[1] * 60 + +m[2] : null }
export function fueraDeHorarioLaboral(tienda, marca, ahoraPrueba = null) {
  const hoy = ahoraPrueba || ahoraCaracas()
  const [fechaRaw, horaRaw = ''] = String(hoy).split(/[T ]/)
  const fecha = fechaRaw.slice(0, 10)
  const hora = horaRaw.slice(0, 5)
  const esDomingo = new Date(`${fecha}T12:00:00-04:00`).getDay() === 0
  const h = horarioDe(tienda || 'maracay', marca)
  const min = aMin(hora)
  const fuera = esDomingo || (h && min !== null && (min < h.desde || min >= h.hasta))
  const horarioTexto = h?.texto || (tienda === 'caracas' ? 'Lunes a Sábado: 8:00 am - 5:00 pm' : 'Lunes a Sábado: 8:00 am - 5:30 pm')
  return { fuera: Boolean(fuera), horarioTexto }
}
function revisarHorario({ fecha, hora, servicio }, tienda, ctx) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha)) || aMin(hora) === null) return 'La fecha debe ser YYYY-MM-DD y la hora HH:MM en 24 h. Corrígelas y vuelve a llamar.'
  const hoy = ahoraCaracas()
  if (`${fecha} ${String(hora).padStart(5, '0')}` < hoy) return `Esa fecha y hora ya pasaron (ahora son las ${hoy.slice(11)} del ${hoy.slice(0, 10)}). Pídele al cliente otra hora y no digas que quedó agendada.`
  const h = tienda && horarioDe(tienda, ctx?.marca)
  if (new Date(`${fecha}T12:00:00-04:00`).getDay() === 0) return 'Los domingos la tienda está cerrada. Ofrece otro día de lunes a sábado y no digas que quedó agendada.'
  if (/alineaci[oó]n|revisi[oó]n.*\btren\b|\btren\s+(delantero|trasero)/i.test(String(servicio || '')) && (aMin(hora) < 8 * 60 || aMin(hora) > 16 * 60)) {
    return 'El horario para alineación y revisión de tren es de lunes a sábado de 8:00 am a 4:00 pm (08:00 a 16:00). Ofrécele al cliente una hora dentro de ese horario y no digas que quedó agendada.'
  }
  if (h && (aMin(hora) < h.desde || aMin(hora) > h.hasta)) return `Esa hora está fuera del horario de la tienda (${h.texto}). Ofrécele una hora dentro del horario y no digas que quedó agendada.`
  return null
}
const HORARIO_ALINEACION = 'Horario para alineación:\nLunes a Sábado\n(8:00 am - 4:00 pm)'
const pieServicio = (tienda, esMaster = false) => (esMaster
  ? '✨Tasa dólar BCV✨'
  : tienda === 'caracas'
    ? 'Para pagos en bolívares al tipo de cambio oficial del dólar publicado por el BCV.'
    : 'Para con el tipo de cambio oficial de la moneda extranjera  de mayor valor  publicada por el BCV/€.')
const fmtMontoSrv = n => {
  const r = Math.round(Number(n) * 100) / 100
  return Number.isInteger(r) ? String(r) : String(r).replace('.', ',')
}
const ALIAS_VEHICULO = [
  [/\bPEUGEOUT\b/g, 'PEUGEOT'], [/\bSUSUKI\b/g, 'SUZUKI'], [/\bDODGER\b/g, 'DODGE'],
  [/\bTIGGER\b/g, 'TIGER'], [/\bSCAPE\b/g, 'ESCAPE'], [/\bSCORT\b/g, 'ESCORT'],
  [/\bSERATO\b/g, 'CERATO'], [/\bFORESTE\b/g, 'FORESTER'], [/\bBEATTLE\b/g, 'BEETLE'],
  [/\bTUAREG\b/g, 'TOUAREG'], [/\bSENDERO\b/g, 'SANDERO'], [/\bGETS\b/g, 'GETZ'],
  [/\bGUEZ\b/g, 'GETZ'], [/\bGEZ\b/g, 'GETZ'], [/\bHIUND[AE]Y\b/g, 'HYUNDAI'], [/\bHYUND[AE]Y\b/g, 'HYUNDAI'],
  [/\bCOW\s+IN\b/g, 'COWIN'], [/\bCHEVI\b/g, 'CHEVY'], [/\bFAYRMONT\b/g, 'FAIRMONT'],
  [/\bFAIRLINE\b/g, 'FAIRLANE'], [/\bMAVERIC\b/g, 'MAVERICK'], [/\bESPEROS\b/g, 'ESPERO'],
  [/\bCOMANDER\b/g, 'COMMANDER'], [/\b4\s*-?\s*RUNNER\b/g, '4RUNNER'], [/\bCR\s*-?\s*V\b/g, 'CRV'],
  [/\bRAV\s*-?\s*4\b/g, 'RAV4'], [/\bD\s*-?\s*MAX\b/g, 'DMAX'], [/\bBT\s*-?\s*50\b/g, 'BT50'],
  [/\bX\s*-?\s*TRAIL\b/g, 'XTRAIL'], [/\bF\s*-\s*(\d{3,4})\b/g, 'F$1'], [/\bF\s+(\d{3,4})\b/g, 'F$1'],
  [/\b(CJ|FJ)\s*-?\s*(\d{1,2})\b/g, '$1$2'], [/\bL\s*-?\s*200\b/g, 'L200'], [/\bH\s*-?\s*100\b/g, 'H100'],
  [/\bC\s*-?\s*3500\b/g, 'C3500'], [/\bB\s*-?\s*2600\b/g, 'B2600'],
  [/\bTRAILBLAZER\b/g, 'TRAIL BLAZER'], [/\bGRANDBLAZER\b/g, 'GRAND BLAZER'], [/\bGRANDVITARA\b/g, 'GRAND VITARA'],
  [/\bGRANDCHEROKEE\b/g, 'GRAND CHEROKEE'], [/\bGRANDTIGGO\b/g, 'GRAND TIGGO'], [/\bLANDCRUISER\b/g, 'LAND CRUISER'],
  [/\bMONTECARLO\b/g, 'MONTE CARLO'], [/\bSUPERDUTY\b/g, 'SUPER DUTY'],
]
function canonVeh(s) {
  let u = String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\([^)]*\)/g, ' ')
  for (const [re, rep] of ALIAS_VEHICULO) u = u.replace(re, rep)
  u = u.replace(/\b(?:COROLLA\s+)?(?:AVILA|ARAYA|SAPITO|PANTALLITA|NEW\s+SENSATION)\b/g, 'COROLLA')
  u = u.replace(/\b(VEHICULOS?|CARROS?|AUTOS?|AUTOMOVIL(?:ES)?|COCHES?|CAMIONETAS?|DESCONOCID[OA]|PENDIENTE|GENERAL|CUALQUIER[A]?|NO\s+INDICA\w*|SIN\s+ESPECIFICAR|NONE|NULL)\b/g, ' ')
  return u.replace(/[^A-Z0-9]+/g, ' ').trim()
}
function buscarFilaAlineacion(filas, vMarca, vModelo) {
  const qMod = canonVeh(vModelo), qMar = canonVeh(vMarca), qFull = [qMar, qMod].filter(Boolean).join(' ').trim()
  if (!qFull) return { estado: 'sin_vehiculo' }
  const prep = filas.map(f => {
    const modBase = canonVeh(f.modelo), marBase = canonVeh(f.marca), full = `${marBase} ${modBase}`.trim()
    const modRaw = canonVeh(String(f.modelo || '').replace(/[()]/g, ' '))
    return { f, modBase, modRaw, marBase, full }
  })
  // 1) Coincidencia exacta de modelo (y marca si se dio; también busca en full por casos como CHRYSLER | DODGER CALIBER)
  let cands = prep.filter(x => qMod && (x.modBase === qMod || x.modRaw === qMod) && (!qMar || x.marBase === qMar || x.full.includes(qMar)))
  if (!cands.length && qMod) cands = prep.filter(x => x.modBase === qMod || x.modRaw === qMod || x.full === qFull)
  if (!cands.length) {
    const toks = qFull.split(' ').filter(Boolean)
    cands = prep.filter(x => toks.every(t => x.full.split(' ').some(w => w === t || (t.length >= 4 && w.startsWith(t)))))
  }
  if (!cands.length && qMod) {
    const toksM = qMod.split(' ').filter(Boolean)
    cands = prep.filter(x => toksM.every(t => x.full.split(' ').includes(t)))
  }
  if (!cands.length) {
    const qToks = qFull.split(' ').filter(Boolean)
    cands = prep.filter(x => x.modBase && (!qMar || x.marBase === qMar) && x.full.split(' ').every(w => qToks.includes(w)))
  }
  if (!cands.length) return { estado: 'no_encontrado' }
  if (cands.length === 1) return { estado: 'ok', fila: cands[0].f }
  // Si todas las variantes comparten los mismos montos/estado (ej. HILUX / HILUX 4 CIL / HILUX 6 CIL), elegimos la más corta
  const firma = f => `${Boolean(f.no_aplica)}|${f.delantera || 0}|${f.ambas || 0}|${f.laina || 0}`
  if (new Set(cands.map(x => firma(x.f))).size === 1) {
    cands.sort((a, b) => a.f.modelo.length - b.f.modelo.length)
    return { estado: 'ok', fila: cands[0].f }
  }
  return { estado: 'ambiguo', opciones: cands.slice(0, 8).map(x => `${x.f.marca} ${x.f.modelo}`) }
}
function deducirTipoCarro(input) {
  if (input.tipo_carro) return input.tipo_carro
  const v = `${input.vehiculo_marca || ''} ${input.vehiculo_modelo || ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
  if (!v.trim()) return ''
  if (/\b(GANDOLA|MACK|KENWORTH|FREIGHTLINER|STRALIS)\b/.test(v)) return 'gandola'
  if (/\b(BLINDAD[OA])\b/.test(v)) return 'camioneta_blindada'
  if (/\b(MT|TACO|MUD\s*TERRAIN)\b/.test(v)) return 'camioneta_mt'
  if (/\b(NPR|NKR|NHR|NLR|FVR|FSR|350|3500|CARGO|KODIAK|CANTER|DYNA|DAILY|ENCAVA|JAC\s*10|SUPER\s*DUTY|CAMION)\b/.test(v)) return 'camion'
  if (/\b(CAMIONETAS?\s+PEQUEN[OA]S?|TERIOS|ECOSPORT|TUCSON|SPORTAGE|VITARA|RAV-?4|CR-?V|ESCAPE|SCAPE|COMPASS|DUSTER|TIGGO|ORLANDO|CAPTIVA|JIMNY)\b/.test(v)) return 'camioneta_pequena'
  if (/\b(CAMIONETAS?\s+GRANDES?|HILUX|FORTUNER|4-?RUNNER|AUTANA|MERU|PRADO|LAND\s*CRUISER|RORAI?MA|FJ|SAMURAI|TUNDRA|SILVERADO|TAHOE|AVALANCHE|BLAZER|CHEYENNE|COLORADO|LUV|D-?MAX|TRAIL\s*BLAZER|EXPLORER|FORTALEZA|F-?150|BRONCO|RANGER|FX4|CHEROKEE|WRANGLER|WAGONEER|LIBERTY|COMANCHE|MONTERO|OUTLANDER|NATIVA|L200|FRONTIER|PATHFINDER|PATROL|MURANO|X-?TRAIL|ARMADA|BT-?50|B\s*2600|SANTA\s*FE|SORENTO|GALLOPER|RODEO|TROOPER|CARIBE|DAKOTA|RAM|GRAND\s*TIGGER|GRAND\s*TIGGO|TIUNA|HOOVER|SAFE|DEER|RICH)\b/.test(v)) return 'camioneta_grande'
  if (/\b(AVEO|SPARK|OPTRA|CORSA|CRUZE|ASTRA|CHEVETTE|ESTEEM|SWIFT|CAVALIER|MALIBU|IMPALA|CAPRICE|CENTURY|CELEBRITY|MONZA|COROLLA|YARIS|STARLET|TERCEL|SKY|CELICA|CAMRY|FIESTA|KA|FOCUS|LASER|FUSION|FESTIVA|SIERRA|MUSTANG|ORINOCO|ARAUCA|QQ|X1|COWIN|TURPIAL|CENTAURO|SAIPA|ACCENT|GETZ|ELANTRA|ATOS|EXCEL|SONATA|PICANTO|RIO|CERATO|SEPHIA|SPECTRA|LANCER|SIGNO|MIRAGE|MF|MX|SENTRA|TIIDA|ALMERA|B13|TWINGO|CLIO|LOGAN|SYMBOL|MEGANE|SANDERO|PALIO|SIENA|UNO|FIORINO|PUNTO|GOL|FOX|JETTA|BORA|POLO|ESCARABAJO|MAZDA\s*[236]|323|ALLEGRO|DEMIO|CIVIC|FIT|ACCORD|CIELO|MATIZ|LANOS|RACER|NUBIRA|TICO|NEON|CALIBER|FORZA|STRATUS|206|207|307|IBIZA|LEON|CORDOBA|IMPREZA|CK|MK)\b/.test(v)) return 'vehiculo'
  if (/\b(CAMIONETAS?|SUVS?|PICK\s*-?\s*UPS?|4\s*X\s*4|RUSTIC[OA]S?)\b/.test(v)) return 'camioneta'
  if (/\b(CARROS?|SEDAN(?:ES)?|HATCHBACK|COUPE|AUTOMOVIL(?:ES)?|VEHICULOS?\s+(?:PEQUEN[OA]S?|MEDIAN[OA]S?|LIVIAN[OA]S?))\b/.test(v)) return 'vehiculo'
  const modAli = extraerVehiculoConocidoAlineacion(v)
  if (modAli) {
    const rAli = buscarFilaAlineacion(alineacion(), '', modAli)
    const dAli = Number(rAli?.fila?.delantera || 0)
    if (dAli >= 40) return 'camion'
    if (dAli >= 25) return 'camioneta_grande'
    if (dAli === 20) return 'camioneta_pequena'
    if (dAli > 0 && dAli <= 15) return 'vehiculo'
  }
  return ''
}
const normSrv = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '')
function coincideTipoCarro(filaTipo, pedido, rin) {
  const t = normSrv(filaTipo)
  if (pedido === 'vehiculo') return /^VEHICULO/.test(t)
  if (pedido === 'camioneta_mt') return t.includes('MT') || t.includes('TACO') || t === 'CAMIONETA' || t === 'CAMIONETAGRANDE' || t === 'CAMIONETAPEQUENA'
  if (pedido === 'camioneta_blindada') return t.includes('BLINDADA')
  if (pedido === 'camioneta_pequena') return t === 'CAMIONETAPEQUENA' || t === 'CAMIONETA'
  if (pedido === 'camioneta_grande') return t === 'CAMIONETAGRANDE' || t === 'CAMIONETA'
  if (pedido === 'camioneta') return (t === 'CAMIONETA' || t === 'CAMIONETAPEQUENA' || t === 'CAMIONETAGRANDE') && !t.includes('BLINDADA') && !t.includes('MT')
  if (pedido === 'camion') return t === 'CAMION'
  if (pedido === 'gandola') return t === 'GANDOLA' || (rin === '22.5' && t === 'CAMION')
  return false
}
function etiquetaTipoCarro(filaTipo) {
  const u = String(filaTipo || '').trim().toUpperCase()
  if (/^VEH[IÍ]CULO\b/.test(u)) return 'VEHÍCULO'
  return u
}
async function ejecutarServicios(input, tienda, ctx) {
  const tablasSrv = serviciosVehiculos(), tablasAli = alineacion()
  if (!tablasSrv.length && !tablasAli.length) {
    const lista = []
    for (const s of servicios()) lista.push({ servicio: s.nombre, duracion_min: s.min, ...(await precio(s.usd, tienda)) })
    return { tienda: nombreTienda(tienda), etiqueta_tasa: tiendas()[tienda].etiqueta_tasa, ...agrupaTasa(lista), servicios: lista }
  }
  const esMaster = esMasterCtx(tienda, ctx)
  const txtUltSrv = String(ctx?.ultimoTextoCliente || '')
  const txtRecSrv = [txtUltSrv, ...(Array.isArray(ctx?.mensajesCliente) ? ctx.mensajesCliente.slice(-2) : [])].filter(Boolean).join(' ')
  const pideDivSrv = (/\b(divis\w*|d[oó]lar\w*|efectivo|zelle|binance|usdt)\b/i.test(txtUltSrv) || /\$/.test(txtUltSrv)) && !/\b(bs|bol[ií]var\w*|bcv)\b/i.test(txtUltSrv)
  const pideDivRec = pideDivSrv || (/\b(en\s+divis\w*|en\s+d[oó]lar\w*|con\s+divis\w*|pago\s+en\s+divis\w*|precio\s+en\s+divis\w*|zelle|binance)\b/i.test(txtRecSrv) && !/\b(bs|bol[ií]var\w*|bcv)\b/i.test(txtUltSrv))
  const pie = pideDivRec
    ? (esMaster ? '✨Oferta exclusiva para pagos en divisas al contado, Binance o Zelle✨' : 'OFERTA EXCLUSIVA PARA PAGOS EN DIVISAS, BINANCE O ZELLE.')
    : pieServicio(tienda, esMaster)
  const pctSrv = esMaster ? pctGeneralBs('servicios_vehiculos', 'master') : pctGeneralBs('servicios_vehiculos', tienda)
  const pctAli = esMaster ? pctGeneralBs('alineacion', 'master') : pctGeneralBs('alineacion', tienda)
  const sufD = esMaster ? '$' : ''
  const montoSrvBs = (v, pct) => (pct > 0 ? calcUsdBs(v, pct) : v)
  const montoSrvMostrado = (v, pct) => (pideDivRec ? v : montoSrvBs(v, pct))
  const fmtSrvDual = (v, pct) => `${fmtMontoSrv(montoSrvMostrado(v, pct))}${sufD}`
  const reglaDivisas = esMaster
    ? `En Master Cauchos los precios en bolívares llevan ${pctSrv}% sobre el precio en divisas (a tasa oficial dólar BCV). El descuento en divisas aplica únicamente para pagos al contado y solo se indica si el cliente pregunta por divisas.`
    : 'En todos los servicios del taller aplica exactamente el mismo monto nominal tanto en bolívares (a tasa oficial BCV/€) como para pagos en divisas (no hay descuento adicional en divisas).'
  let modo = input.tipo_consulta || ''
  if (input.tipo_consulta !== 'alineacion' && input.tipo_consulta !== 'revision') {
    if (input.rin || input.cant_montura || input.cant_balanceo || input.cant_rotacion || /\brin\s*\d/i.test(txtUltSrv)) modo = 'ruedas'
    else if (/\brevisi[oó]n\b/i.test(txtUltSrv) && !/\balineaci[oó]n\b/i.test(txtUltSrv)) modo = 'revision'
    else if (/\b(monturas?|montar|montaje|balanceos?|balancear|rotaci[oó]n(?:es)?|rotar)\b/i.test(txtUltSrv) && !/\balineaci[oó]n\b/i.test(txtUltSrv)) modo = 'ruedas'
  }
  if (!modo && (input.vehiculo_marca || input.vehiculo_modelo)) modo = 'alineacion'

  // 1) REVISIÓN DE TREN DELANTERO / TRASERO
  if (modo === 'revision') {
    const esTrasero = input.eje === 'trasero' || /\btrasero\b/i.test(txtUltSrv)
    const buscado = esTrasero ? 'REVISION DE TREN TRASERO' : 'REVISION DE TREN DELANTERO'
    const fila = tablasSrv.find(x => normSrv(x.marca).includes(esTrasero ? 'TRASERO' : 'DELANTERO') && normSrv(x.marca).includes('REVISION')) || { marca: buscado, usd: 6 }
    const monto = fmtSrvDual(fila.usd || 6, pctSrv)
    const msg1 = `${buscado} = ${monto}\n\n${HORARIO_ALINEACION}\n\n${pie}`
    const msg2 = 'Si desea realizar la alineación, la revisión del tren delantero le sale totalmente gratis ✨'
    const mensaje_oficial = `${msg1}\n---\n${msg2}`
    ctx.mensajeServicioOficial = mensaje_oficial
    return {
      tienda: nombreTienda(tienda),
      tipo_consulta: 'revision',
      precio: fila.usd || 6,
      regla_divisas: reglaDivisas,
      mensaje_oficial,
      instruccion: 'Envía EXACTAMENTE el texto de mensaje_oficial (con la línea --- separando los dos mensajes), sin agregar REF ni $ ni frases adicionales.',
    }
  }

  // 2) ALINEACIÓN COMPUTARIZADA 3D
  if (modo === 'alineacion') {
    let vMar = input.vehiculo_marca, vMod = input.vehiculo_modelo
    if (!vMar && !vMod && Array.isArray(ctx?.mensajesCliente)) {
      for (const mCli of [...ctx.mensajesCliente].reverse()) {
        const vDet = extraerVehiculoConocidoAlineacion(mCli)
        if (vDet) { vMod = vDet; break }
      }
      if (!vMod) {
        const histT = canonVeh(ctx.mensajesCliente.slice(-4).join(' ')).split(' ').filter(Boolean)
        const hit = tablasAli.find(f => f.modelo && `${canonVeh(f.marca)} ${canonVeh(f.modelo)}`.trim().split(' ').every(w => histT.includes(w)))
        if (hit) { vMar = hit.marca; vMod = hit.modelo }
      }
    }
    const res = buscarFilaAlineacion(tablasAli, vMar, vMod)
    if (res.estado === 'sin_vehiculo') {
      const mensaje_oficial = 'Si contamos con alineación computarizada 3D 🔥\n\n¿Para qué vehículo la necesita?'
      ctx.mensajeServicioOficial = mensaje_oficial
      return { falta_vehiculo: true, mensaje_oficial, instruccion: 'Envía mensaje_oficial pidiendo el vehículo; no des ningún precio todavía.' }
    }
    if (res.estado === 'ambiguo') {
      return { vehiculo_ambiguo: true, opciones: res.opciones, instruccion: `Hay varias versiones con tarifas distintas (${res.opciones.join(', ')}). Pregúntale al cliente cuál versión exacta es su vehículo antes de dar el precio.` }
    }
    if (res.estado === 'no_encontrado') {
      return { precio: 'por_consultar', instruccion: 'Ese vehículo no tiene tarifa cargada en la tabla de alineación: NO inventes ningún precio. Indícale amablemente al cliente que un asesor le confirmará la tarifa para su vehículo y llama pasar_a_humano.' }
    }
    const f = res.fila, tituloVeh = `${f.marca} ${f.modelo}`.trim()
    if (f.no_aplica) {
      return {
        no_disponible: true,
        vehiculo: tituloVeh,
        instruccion: `En la tabla figura N/A para ${tituloVeh}: indícale con cordialidad al cliente que en la tienda no realizamos el servicio de alineación para ese modelo de vehículo.`,
      }
    }
    if (!(f.delantera > 0)) {
      return {
        precio: 'por_consultar',
        vehiculo: tituloVeh,
        instruccion: `El modelo ${tituloVeh} aún tiene el precio en blanco en la lista (se cotiza al llegar o con el asesor): NO inventes ningún monto. Dile que un asesor le confirma la tarifa y usa pasar_a_humano.`,
      }
    }
    const tieneDosTrenes = f.ambas > 0, tieneLaina = f.laina > 0
    const bloqueLaina = tieneLaina ? '\n\n\nNO INCLUYE LAINAS\n\nPara la cotización completa debe acercarse a la tienda para que nuestro alineador realice la evaluación completa del estado del vehículo 🙌' : ''
    const subTren = (tieneDosTrenes || tieneLaina) ? '\nTren delantero' : ''
    const msgInicial = `Alineación computarizada 3D 🔥\n\n${tituloVeh} = ${fmtSrvDual(f.delantera, pctAli)}${subTren}${bloqueLaina}${tieneLaina ? '\n\n' : '\n\n\n'}${HORARIO_ALINEACION}\n\n${pie}`
    const msgTrasero = tieneDosTrenes ? `Mismo precio para tren trasero!\n\nSi desea realizar ambas le quedaría en ${fmtSrvDual(f.ambas, pctAli)}✨` : ''

    const ejeEfectivo = input.eje || (/\btrasero\b/i.test(txtUltSrv) ? 'trasero' : /\b(ambos\s+trenes|delantero\s+y\s+trasero|las\s+dos)\b/i.test(txtUltSrv) ? 'ambos' : null)
    const yaMostroEsteVeh = Boolean(ctx.yaMostroAlineacion && (!ctx.ultimoVehiculoAlineacion || normSrv(ctx.ultimoVehiculoAlineacion) === normSrv(tituloVeh)))
    if ((ejeEfectivo === 'trasero' || ejeEfectivo === 'ambos') && tieneDosTrenes) {
      const mensaje_oficial = ejeEfectivo === 'ambos' && !yaMostroEsteVeh ? `${msgInicial}\n---\n${msgTrasero}` : msgTrasero
      ctx.yaMostroAlineacion = true
      ctx.ultimoVehiculoAlineacion = tituloVeh
      ctx.mensajeServicioOficial = mensaje_oficial
      return {
        tienda: nombreTienda(tienda),
        tipo_consulta: 'alineacion',
        vehiculo: tituloVeh,
        delantera: f.delantera,
        delantera_y_trasera: f.ambas,
        regla_divisas: reglaDivisas,
        mensaje_oficial,
        instruccion: 'Envía EXACTAMENTE mensaje_oficial tal cual, sin agregar REF ni $.',
      }
    }
    if ((ejeEfectivo === 'trasero' || ejeEfectivo === 'ambos') && !tieneDosTrenes) {
      const msgSoloDel = `Este vehículo (${tituloVeh}) solo aplica para alineación en el tren delantero (no lleva alineación en el tren trasero) 🙌`
      const mensaje_oficial = yaMostroEsteVeh ? msgSoloDel : `${msgSoloDel}\n---\n${msgInicial}`
      ctx.yaMostroAlineacion = true
      ctx.ultimoVehiculoAlineacion = tituloVeh
      ctx.mensajeServicioOficial = mensaje_oficial
      return {
        tienda: nombreTienda(tienda),
        tipo_consulta: 'alineacion',
        vehiculo: tituloVeh,
        solo_un_tren: true,
        delantera: f.delantera,
        regla_divisas: reglaDivisas,
        mensaje_oficial,
        instruccion: 'Envía EXACTAMENTE mensaje_oficial tal cual, sin agregar REF ni $.',
      }
    }
    ctx.yaMostroAlineacion = true
    ctx.ultimoVehiculoAlineacion = tituloVeh
    ctx.mensajeServicioOficial = msgInicial
    return {
      tienda: nombreTienda(tienda),
      tipo_consulta: 'alineacion',
      vehiculo: tituloVeh,
      delantera: f.delantera,
      ...(tieneDosTrenes && { delantera_y_trasera: f.ambas, respuesta_si_pregunta_trasero: msgTrasero }),
      ...(tieneLaina && { requiere_evaluacion_lainas: true }),
      regla_divisas: reglaDivisas,
      mensaje_oficial: msgInicial,
      instruccion: 'Envía EXACTAMENTE mensaje_oficial tal cual (no menciones el precio del tren trasero en este primer mensaje; solo si después pregunta por tren trasero se usa respuesta_si_pregunta_trasero). No uses REF ni $.',
    }
  }

  // 3) MONTURA, BALANCEO Y ROTACIÓN POR RIN Y TIPO DE VEHÍCULO
  if (modo === 'ruedas') {
    const rin = String(input.rin || '').trim().replace(',', '.').replace(/^R(IN)?\s*/i, '')
    if (!rin) {
      const mensaje_oficial = '¿Qué modelo de vehículo tiene?\n¿Qué número de rin usa?'
      if (ctx) ctx.mensajeServicioOficial = mensaje_oficial
      return {
        falta_rin_o_vehiculo: true,
        mensaje_oficial,
        instruccion: 'Pídele al cliente el modelo de vehículo y el número de rin tal como indica mensaje_oficial; no des precios todavía.',
      }
    }
    const delRin = tablasSrv.filter(x => x.rin === rin && ['MONTURA', 'BALANCEO', 'ROTACION'].includes(normSrv(x.marca)))
    if (!delRin.length) {
      return { sin_tarifa_rin: true, rin, instruccion: `No hay tarifas cargadas para rin ${rin} en montura/balanceo/rotación. Ofrece confirmar con un asesor (pasar_a_humano).` }
    }
    const tiposUnicos = [...new Set(delRin.map(x => normSrv(x.tipo_carro)))]
    let tipoPedido = deducirTipoCarro(input)
    if (!tipoPedido && Array.isArray(ctx?.mensajesCliente)) tipoPedido = deducirTipoCarro({ vehiculo_modelo: ctx.mensajesCliente.slice(-6).join(' ') })
    if (!tipoPedido) {
      if (tiposUnicos.every(t => /^VEHICULO/.test(t))) tipoPedido = 'vehiculo'
      else if (tiposUnicos.length === 1 && tiposUnicos[0] === 'CAMION') tipoPedido = 'camion'
      else {
        const mensaje_oficial = '¿Qué modelo de vehículo tiene?'
        if (ctx) ctx.mensajeServicioOficial = mensaje_oficial
        return {
          falta_tipo_vehiculo: true,
          rin,
          tipos_disponibles: [...new Set(delRin.map(x => x.tipo_carro))],
          mensaje_oficial,
          instruccion: `Para rin ${rin} la tarifa varía según el tipo de vehículo (${[...new Set(delRin.map(x => x.tipo_carro))].join(', ')}). Pregúntale qué modelo o tipo de vehículo tiene antes de dar precios.`,
        }
      }
    }
    let filas = delRin.filter(x => coincideTipoCarro(x.tipo_carro, tipoPedido, rin))
    if (!filas.length) filas = delRin

    const txtCli = String(ctx?.ultimoTextoCliente || '')
    const mMont = txtCli.match(/\b(\d+)\s*monturas?\b/i)?.[1] || txtCli.match(/\bmontar(?:\s+(?:los|las|mis|sus))?\s+(\d+)\b/i)?.[1]
    const mBal = txtCli.match(/\b(\d+)\s*balanceos?\b/i)?.[1] || txtCli.match(/\bbalancear(?:\s+(?:los|las|mis|sus))?\s+(\d+)\b/i)?.[1]
    const mRot = txtCli.match(/\b(\d+)\s*rotaci[oó]n(?:es)?\b/i)?.[1] || txtCli.match(/\brotar(?:\s+(?:los|las|mis|sus))?\s+(\d+)\b/i)?.[1]
    const mAmbos = txtCli.match(/\b(\d+)\s*monturas?\s+y\s+balanceos?\b/i)?.[1] || txtCli.match(/\bmontar\s+y\s+balancear(?:\s+(?:los|las|mis|sus))?\s+(\d+)\b/i)?.[1]
    const qMont = Math.max(0, Math.trunc(Number(input.cant_montura || mMont || mAmbos) || 0))
    const qBal = Math.max(0, Math.trunc(Number(input.cant_balanceo || mBal || mAmbos) || 0))
    const qRot = Math.max(0, Math.trunc(Number(input.cant_rotacion || mRot) || 0))
    if (qMont + qBal + qRot > 0) {
      const tarifasBalCamioneta = tipoPedido === 'camioneta' && qBal > 0
        ? new Set(filas.filter(x => normSrv(x.marca) === 'BALANCEO' && !x.no_aplica && x.usd > 0).map(x => x.usd))
        : null
      if (tarifasBalCamioneta && tarifasBalCamioneta.size > 1) {
        const mensaje_oficial = '¿Qué modelo de camioneta tiene? (En rin 15 la tarifa de balanceo varía entre camioneta pequeña y camioneta grande)'
        if (ctx) ctx.mensajeServicioOficial = mensaje_oficial
        return {
          falta_tipo_vehiculo: true,
          rin,
          mensaje_oficial,
          instruccion: 'Pregunta qué modelo de camioneta tiene para calcular el total exacto en rin 15.',
        }
      }
      const buscarPrecio = srv => {
        const candsSrv = filas.filter(x => normSrv(x.marca) === srv && !x.no_aplica && x.usd > 0)
        const f = (tipoPedido === 'camioneta_mt' && candsSrv.find(x => normSrv(x.tipo_carro).includes('MT') || normSrv(x.tipo_carro).includes('TACO'))) || candsSrv[0]
        const fNa = filas.find(x => normSrv(x.marca) === srv && x.no_aplica)
        return { f, na: Boolean(fNa && !f) }
      }
      const noDisp = [], desglose = []
      let total = 0, totalBs = 0
      for (const [srv, nombreSrv, etiqU, etiqP, q] of [
        ['MONTURA', 'montura', 'MONTURA', 'MONTURAS', qMont],
        ['BALANCEO', 'balanceo', 'BALANCEO', 'BALANCEOS', qBal],
        ['ROTACION', 'rotación', 'ROTACIÓN', 'ROTACIONES', qRot],
      ]) {
        if (!q) continue
        const { f, na } = buscarPrecio(srv)
        if (na || !f) noDisp.push(nombreSrv)
        else {
          const uMost = montoSrvMostrado(f.usd, pctSrv)
          const subMost = uMost * q
          total += f.usd * q; totalBs += subMost
          desglose.push(`${q} ${q === 1 ? etiqU : etiqP} ${etiquetaTipoCarro(f.tipo_carro)} RIN ${rin} (${fmtMontoSrv(uMost)}${sufD} c/u) = ${fmtMontoSrv(subMost)}${sufD}`)
        }
      }
      if (noDisp.length && !desglose.length) {
        return {
          servicio_no_disponible: noDisp,
          rin,
          instruccion: `En la tienda figura N/A (no se realiza) el servicio de ${noDisp.join(' y ')} para ese tipo de vehículo en rin ${rin}. Acláraselo cordialmente al cliente.`,
        }
      }
      const notaNoDisp = noDisp.length
        ? `\n\nNota: el servicio de ${noDisp.join(' y ')} no se realiza en tienda para este tipo de vehículo en rin ${rin}.`
        : ''
      const lineaTot = `EL TOTAL SERIA = ${fmtMontoSrv(totalBs)}${sufD}`
      const mensaje_oficial = `${desglose.join('\n')}\n\n${lineaTot}\n\nNO INCLUYE VÁLVULA${notaNoDisp}\n\n${pie}`
      ctx.mensajeServicioOficial = mensaje_oficial
      return {
        tienda: nombreTienda(tienda),
        tipo_consulta: 'ruedas_total',
        total,
        ...(noDisp.length && { servicio_no_disponible: noDisp }),
        regla_divisas: reglaDivisas,
        mensaje_oficial,
        instruccion: 'Envía EXACTAMENTE mensaje_oficial tal cual, sin agregar REF ni $.',
      }
    }

    // Lista inicial de precios unitarios: si el cliente pidió un servicio específico (ej. solo montura), mostrar solo ese
    const histRuedas = [txtUltSrv, ...(Array.isArray(ctx?.mensajesCliente) ? ctx.mensajesCliente.slice(-3) : [])].filter(Boolean).join(' ')
    const pidioMont = /\b(montur\w*|montaj\w*|montar)\b/i.test(histRuedas)
    const pidioBal = /\bbalance\w*\b/i.test(histRuedas)
    const pidioRot = /\brotaci[oó]n(?:es)?|rotar\b/i.test(histRuedas)
    const todosSrv = [['MONTURA', 'MONTURA', pidioMont], ['BALANCEO', 'BALANCEO', pidioBal], ['ROTACION', 'ROTACIÓN', pidioRot]]
    const hayEspecifico = pidioMont || pidioBal || pidioRot
    const ordenSrv = hayEspecifico ? todosSrv.filter(([, , p]) => p) : todosSrv
    const lineas = [], noRealizados = []
    for (const [clave, etiq] of ordenSrv) {
      const deEste = filas.filter(x => normSrv(x.marca) === clave)
      for (const f of deEste) {
        if (f.no_aplica) noRealizados.push(`${etiq} (${f.tipo_carro})`)
        else if (f.usd > 0) lineas.push(`CADA ${etiq} ${etiquetaTipoCarro(f.tipo_carro)} RIN ${rin} = ${fmtSrvDual(f.usd, pctSrv)}`)
      }
    }
    if (!lineas.length && noRealizados.length) {
      return {
        no_disponible: true,
        no_realizados: noRealizados,
        instruccion: `En la tienda no se realiza ${noRealizados.join(', ')} en rin ${rin} (figura N/A). Indícaselo amablemente al cliente.`,
      }
    }
    const notaValvula = (!hayEspecifico || pidioMont) ? '\n\nNO INCLUYE VÁLVULA\n\n\n' : '\n\n'
    const mensaje_oficial = `${lineas.join('\n\n')}${notaValvula}${pie}`
    if (!noRealizados.length) ctx.mensajeServicioOficial = mensaje_oficial
    return {
      tienda: nombreTienda(tienda),
      tipo_consulta: 'ruedas',
      rin,
      ...(noRealizados.length && { servicios_no_realizados_en_tienda: noRealizados }),
      regla_divisas: reglaDivisas,
      mensaje_oficial,
      instruccion: 'Envía EXACTAMENTE mensaje_oficial tal cual, sin agregar REF ni $. Si el cliente pidió específicamente un servicio que está en servicios_no_realizados_en_tienda (ej. balanceo de camión o montura de camioneta blindada), indícale también que ese servicio no se realiza en la tienda.',
    }
  }

  return {
    tienda: nombreTienda(tienda),
    servicios_disponibles: ['Alineación computarizada 3D (por marca y modelo de vehículo)', 'Revisión de tren delantero o trasero', 'Montura, balanceo y rotación (por número de rin y tipo de vehículo)'],
    regla_divisas: reglaDivisas,
    instruccion: 'Pregunta al cliente qué servicio específico desea cotizar (si es alineación: para qué vehículo; si es montura, balanceo o rotación: qué modelo de vehículo tiene y qué número de rin usa) y vuelve a llamar listar_servicios con esos datos.',
  }
}
const FALTA_TIENDA = { error: 'tienda_desconocida', instruccion: 'Pregunta al cliente si comprará en Maracay o en Caracas y vuelve a llamar la herramienta con la ciudad.' }

const OFERTA_DIVISAS = 'Si desea cancelar en divisas podemos realizarle un descuento adicional ✨\n\n¿Desea que le envíe la lista del precio de descuento para con pagos en divisas?'
function ofertaDivisasDe(items = [], tienda = null, esMaster = false, cat = 'cauchos') {
  const sufContado = esMaster ? ' al contado' : ''
  const sede = tienda === 'caracas' ? 'caracas' : esMaster ? 'master' : 'maracay'
  const fijo = descuentoDivisas(cat, sede)
  if (fijo != null) {
    return fijo > 0
      ? `Si desea cancelar en divisas${sufContado} podemos realizarle un descuento adicional de ${fijo}%✨\n\n¿Desea que le envíe la lista del precio de descuento para con pagos en divisas${sufContado}?`
      : `Si desea cancelar en divisas${sufContado} podemos realizarle un descuento adicional ✨\n\n¿Desea que le envíe la lista del precio de descuento para con pagos en divisas${sufContado}?`
  }
  const pcts = items
    .map(x => {
      const u = tienda ? Number(usdDe(x, tienda) || 0) : Number(x?.pagando_en_dolares_usd ?? x?.usd ?? 0)
      const b = tienda ? Number(usdBsDe(x, tienda, esMaster, cat) || 0) : Number(x?.pagando_en_bolivares_equivale_usd ?? x?.usd_bs ?? 0)
      return u > 0 && b > u ? (1 - u / b) * 100 : 0
    })
    .filter(p => p >= 1)
    .sort((a, b) => a - b)
  if (!pcts.length) return `Si desea cancelar en divisas${sufContado} podemos realizarle un descuento adicional ✨\n\n¿Desea que le envíe la lista del precio de descuento para con pagos en divisas${sufContado}?`
  const pct = Math.round(pcts[Math.floor(pcts.length * 0.25)])
  if (!(pct > 0)) return `Si desea cancelar en divisas${sufContado} podemos realizarle un descuento adicional ✨\n\n¿Desea que le envíe la lista del precio de descuento para con pagos en divisas${sufContado}?`
  return `Si desea cancelar en divisas${sufContado} podemos realizarle un descuento adicional de ${pct}%✨\n\n¿Desea que le envíe la lista del precio de descuento para con pagos en divisas${sufContado}?`
}
function fmtBsHoy(n) {
  const [ent, dec] = (Math.round((Number(n) || 0) * 100) / 100).toFixed(2).split('.')
  return `${ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec}`
}
const SUB_MASTER_BS = '✨Cashea y tasa dólar BCV✨'
const pieListaBs = (t, esMaster = false) => (esMaster
  ? 'Oferta válida por 12 horas'
  : t.moneda_bs === 'EUR'
    ? 'Oferta válida por 12 horas\nPara con el tipo de cambio oficial de la moneda extranjera de mayor valor publicada por el BCV/€.'
    : 'Oferta válida por 12 horas\nPara pagos en bolívares al tipo de cambio oficial publicado por el BCV.')
const RUTA_EMOJIS_BAT_DEFAULT = new URL('../data/emojis_baterias.json', import.meta.url)
const emojisBaterias = () => {
  for (const p of [path.resolve('data', 'emojis_baterias.json'), RUTA_EMOJIS_BAT_DEFAULT]) {
    try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch {}
  }
  return {}
}
function emojiMarcaBateria(marca) {
  const mapa = emojisBaterias(), m = normSrv(marca)
  const k = Object.keys(mapa).filter(x => m.startsWith(normSrv(x))).sort((a, b) => b.length - a.length)[0]
  return k ? mapa[k] : '🔋'
}
function codigoCortoBateria(x) {
  const g = String(x.grupo || '').trim().toUpperCase().replace(/^GRUPO\s+/i, '')
  const partes = String(x.descripcion || '').split('/').map(p => p.trim().toUpperCase()).filter(Boolean)
  const nom = partes.find(p => !/^\d+\s*AMP$/i.test(p) && !/^(DERECHA|IZQUIERDA)$/i.test(p)) || ''
  if (!nom || nom === g) return g
  if (/BORNE|TORNILLO/i.test(nom)) return g === '30HCT' ? g : `${g} (${nom})`
  return nom.startsWith(g) ? nom : `${g}${nom}`
}
function armarListasBaterias(items, tienda, t, tituloEncabezado, esMaster = false, notaFinal = '') {
  const precioBs = x => usdBsDe(x, tienda, esMaster, 'baterias') || usdDe(x, tienda)
  const precioUsd = x => usdDe(x, tienda)
  // Deduplicar posibles filas con igual marca, código corto, amperaje y precio
  const dedup = []
  const vistos = new Set()
  for (const x of items) {
    const cod = codigoCortoBateria(x)
    const k = `${normSrv(x.marca)}|${cod}|${x.amp || 0}|${precioUsd(x)}|${precioBs(x)}`
    if (!vistos.has(k)) { vistos.add(k); dedup.push({ x, cod }) }
  }
  const sufD = esMaster ? '$' : ''
  const amps = [...new Set(dedup.map(d => d.x.amp || 0))].sort((a, b) => (a || 99999) - (b || 99999))
  const cuerpo = enDivisa => amps.map(amp => {
    const grupoAmp = dedup.filter(d => (d.x.amp || 0) === amp)
      .sort((a, b) => (enDivisa ? precioUsd(a.x) - precioUsd(b.x) : precioBs(a.x) - precioBs(b.x)) || precioUsd(a.x) - precioUsd(b.x))
    const cab = amp > 0 ? `🔋 ${amp} AMP` : '🔋 OPCIONES DISPONIBLES'
    const lineas = grupoAmp.map(({ x, cod }) => `${emojiMarcaBateria(x.marca)}${x.marca}${cod ? ' ' + cod : ''} = ${enDivisa ? precioUsd(x) : precioBs(x)}${sufD}`)
    return `${cab}\n${lineas.join('\n')}`
  }).join('\n\n')

  // Chatarra (valor más frecuente entre los productos mostrados)
  const modaPos = vals => {
    const c = new Map()
    for (const v of vals.filter(n => n > 0)) c.set(v, (c.get(v) || 0) + 1)
    return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 0
  }
  const chatBs = modaPos(dedup.map(d => (esMaster ? (d.x.chatarra?.bs_mc || 0) : (d.x.chatarra?.bs || 0))))
  const chatUsd = modaPos(dedup.map(d => d.x.chatarra?.usd || 0))

  // Garantías agrupadas por meses de menor a mayor (si una misma marca tiene distintos meses en la lista, especifica el código corto en la excepción)
  const mesesPorMarca = new Map()
  for (const { x } of dedup) {
    if (!(x.garantia > 0)) continue
    const s = mesesPorMarca.get(x.marca) || new Set()
    s.add(x.garantia); mesesPorMarca.set(x.marca, s)
  }
  const porMeses = new Map()
  for (const { x, cod } of dedup) {
    if (!(x.garantia > 0)) continue
    const varios = (mesesPorMarca.get(x.marca)?.size || 0) > 1
    const etiq = varios && cod ? `${x.marca} ${cod}` : x.marca
    const lista = porMeses.get(x.garantia) || []
    if (!lista.includes(etiq)) lista.push(etiq)
    porMeses.set(x.garantia, lista)
  }
  const bloqueGarantias = porMeses.size
    ? 'Garantías:\n' + [...porMeses.entries()].sort((a, b) => a[0] - b[0]).map(([m, ms]) => `-${m} Meses ${ms.join(', ')}`).join('\n')
    : ''

  const pieUsd = 'Oferta válida por 12 horas.\nOFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS, BINANCE O ZELLE.'
  const armar = (enDivisa) => [
    !enDivisa && esMaster ? `🔋${tituloEncabezado}🔋\n${SUB_MASTER_BS}` : `🔋${tituloEncabezado}🔋`,
    cuerpo(enDivisa),
    enDivisa ? (chatUsd > 0 ? `Sin Chatarra + ${chatUsd}${sufD}` : '') : (chatBs > 0 ? `Sin chatarra + ${chatBs}${sufD}` : ''),
    bloqueGarantias,
    enDivisa ? pieUsd : pieListaBs(t, esMaster),
    notaFinal,
  ].filter(Boolean).join('\n\n')

  return {
    mensaje_lista_bs: armar(false),
    mensaje_lista_divisas: armar(true),
    mensaje_oferta_divisas: ofertaDivisasDe(items, tienda, esMaster, 'baterias'),
  }
}

const ALIAS_COMPAT_BAT = [
  ...ALIAS_VEHICULO,
  [/\bDESING\b/g, 'DESIGN'],
  [/\bCILINDROS?\b/g, 'CIL'],
]
function canonCompatBat(s) {
  let u = String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/(19[6-9]\d|20[0-2]\d)(?=[A-Z])/g, '$1 ')
    .replace(/(?<=[A-Z])(19[6-9]\d|20[0-2]\d)/g, ' $1')
    .replace(/[().,/]+/g, ' ')
  for (const [re, rep] of ALIAS_COMPAT_BAT) u = u.replace(re, rep)
  return u.replace(/[^A-Z0-9]+/g, ' ').trim()
}

const RUIDO_FICHA_VEHICULO = new Set([
  'CIL', 'CILINDROS', 'CYL', 'MOTOR', 'PUERTAS', '4X4', '4X2', '2WD', '4WD', 'AWD', 'FWD', 'RWD',
  'PETROL', 'DIESEL', 'GASOLINA', 'GNV', 'IMP', 'DOHC', 'SOHC', '16V', '8V', '24V', '12V', 'V6', 'V8', 'L4',
  'DURATEC', 'ZETEC', 'ECOTEC',
])
const SUBTRIM_VEHICULO = new Set([
  'LIMITED', 'DESIGN', 'ADVANCE', 'HATCHBACK', 'SEDAN', 'TITANIUM', 'ADVENTURE', 'KAVAK', 'DUBAI',
  'CROSS', 'HYBRID', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'EXPRESS', 'FIRE', 'WAY', 'MILLE',
])
// Modelos cuyo nombre coincide con palabras comunes en español o marcas de aceite/batería/filtro/caucho: exigen que la marca del vehículo esté presente
const MODELO_REQUIERE_MARCA = new Set([
  'AMIGO', 'PUNTO', 'COMBO', 'LINEA', 'TIPO', 'CARGA', 'SERIE', 'MODELO', 'NUEVO', 'NUEVA', 'USA',
  'INDICA', 'VISTA', 'IDEA', 'PRIMERA', 'PREMIO', 'PASEO', 'RITMO', 'SIGNO', 'FUEGO', 'FUTURA', 'EXCEL',
  'PANEL', 'BUS', 'CAMION', 'QUICK', 'SAFE', 'RICH', 'ARENA', 'BRISA',
  'POP', 'ONE', 'JOY', 'SKY', 'MOBIL', 'TITAN', 'VEGA', 'NAVIGATOR', 'OPTIMA', 'CONTINENTAL', 'BOSS', 'FC', 'QUATTRO',
  'EXPRESS', 'CARGO', 'VAN', 'CABINA', 'DOBLE', 'LARGO', 'GRANDE', 'PRO', 'MAX', 'PLUS', 'SPORT', 'TURBO',
  'GT', 'GL', 'GLS', 'LX', 'EX', 'DX', 'SE', 'LE', 'LS', 'LT', 'LTZ', 'XLT', 'SR5',
])
const MODELOS_2CHAR_UNICOS = new Set([
  'QQ', 'X1', 'X3', 'X5', 'X6', 'X7', 'Q3', 'Q5', 'Q7', 'A3', 'A4', 'A6', 'A8', 'FJ', 'CJ', 'C3', 'C4', 'C5', 'M3', 'M5', 'Z3', 'Z4',
])
const MODELOS_NUM_UNICOS = new Set([
  '206', '207', '208', '306', '307', '308', '405', '406', '407', '408', '504', '505', '323', '626', '929', '350', '3500',
])
const PREFIJOS_COMPUESTOS_VEH = new Set(['GRAND', 'LAND', 'TRAIL', 'SUPER', 'MONTE', 'SANTA', 'BABY'])

function canonVehiculoParaTabla(s, tipoTabla = 'bat') {
  let u = String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
  u = u.replace(/\(([^)]*)\)/g, (_, inner) => (
    /\b(MACHITO|TRITON|SUPER\s*DUTY|TIGGER|TIGER|CALIBER)\b/.test(inner) ? ` ${inner} ` : ' '
  ))
  for (const [re, rep] of ALIAS_COMPAT_BAT) u = u.replace(re, rep)
  if (tipoTabla === 'bat') {
    u = u.replace(/\b(?:COROLLA\s+)?AVILA\b/g, 'TOYOTA COROLLA AVILA')
    u = u.replace(/\b(?:COROLLA\s+)?(?:NEW\s+SENSATION|SENSACION)\b/g, 'TOYOTA COROLLA SENSACION')
    u = u.replace(/\b(?:COROLLA\s+)?(?:ARAYA|SAPITO|PANTALLITA)\b/g, 'TOYOTA COROLLA')
  } else {
    u = u.replace(/\b(?:COROLLA\s+)?(?:AVILA|ARAYA|SAPITO|PANTALLITA|NEW\s+SENSATION|SENSACION)\b/g, 'TOYOTA COROLLA')
    u = u.replace(/\bBABY\s+CAMRY\b/g, 'TOYOTA COROLLA')
    u = u.replace(/\b(?:MACHITO|BURBUJA)\b/g, 'TOYOTA LAND CRUISER')
  }
  if (!/\bMITSUBISHI\b/.test(u)) u = u.replace(/\b(?:FORD\s+)?TRITON\b/g, 'FORD F350')
  u = u.replace(/\bFIESTA\s*[.\s]+(?:MOVE|BALITA|POWER|MAX)\b/g, 'FORD FIESTA')
  u = u.replace(/\bCORSA\s+(?:SPEED|EVOLUTION)\b/g, 'CHEVROLET CORSA')
  u = u.replace(/\bCAMION\s+350\b/g, 'FORD F350')
  u = u.replace(/\b\d+[.,]\d+L?\b|\b\d{3,4}CC\b/g, ' ')
  return u.replace(/[^A-Z0-9]+/g, ' ').trim()
}

const cacheIndicesVeh = new Map()
function indiceCatalogoVehiculos(filas, tipoTabla) {
  const firma = `${filas.length}|${filas[0]?.marca || ''}:${filas[0]?.modelo || ''}|${filas.at(-1)?.marca || ''}:${filas.at(-1)?.modelo || ''}`
  const prev = cacheIndicesVeh.get(tipoTabla)
  if (prev && prev.firma === firma) return prev.entries

  const entries = []
  const vistos = new Set()
  const pushCand = (mar, mod) => {
    const modClean = mar.length ? mod.filter(t => !mar.includes(t)) : mod
    if (!modClean.length) return
    const k = `${mar.join(' ')}|${modClean.join(' ')}`
    if (!vistos.has(k)) { vistos.add(k); entries.push({ mar, mod: modClean }) }
  }
  for (const r of filas) {
    const mar = canonVehiculoParaTabla(r.marca, tipoTabla).split(' ').filter(Boolean)
    const rawMod = String(r.modelo || '')
    const partes = tipoTabla === 'fil' ? rawMod.split(/\s+-\s+|\s*\/\s*/) : [rawMod]
    for (const p of partes) {
      const mt = canonVehiculoParaTabla(p, tipoTabla).split(' ').filter(t => t && !mar.includes(t) && !RUIDO_FICHA_VEHICULO.has(t) && !/^\d+L$/.test(t))
      if (!mt.length) continue
      pushCand(mar, mt)
      const base = mt.filter(t => !SUBTRIM_VEHICULO.has(t))
      if (base.length && base.length < mt.length) pushCand(mar, base)
      if (mt.length >= 3 && mt[0] === 'LAND' && mt[1] === 'CRUISER') pushCand(mar, mt.slice(2))
      if (mt.length >= 2 && !/^\d+$/.test(mt[0]) && mt[0].length >= 4 && !PREFIJOS_COMPUESTOS_VEH.has(mt[0])) {
        pushCand(mar, [mt[0]])
      }
    }
  }
  cacheIndicesVeh.set(tipoTabla, { firma, entries })
  return entries
}

function extraerVehiculoDeTabla(texto, filas, tipoTabla = 'bat') {
  const raw = String(texto || '')
  if (!raw.trim()) return ''
  const ctxUno = /\bfiat\b|\buno\s+(?:fire|way|mille|cs|19\d{2}|20[0-2]\d)\b|\b(?:un|mi|el|para)\s+uno\b/i.test(raw) &&
    !/\b(?:solo\s+uno|uno\s+solo|quiero\s+uno|dame\s+uno|llevo\s+uno|nivel\s+uno|cada\s+uno)\b/i.test(raw)
  const ctxKa = /\bford\b|\b(?:un|mi|el|para)\s+ka\b/i.test(raw)

  const limpio = raw
    .replace(new RegExp(TIENE_MEDIDA_CAUCHO.source, 'gi'), ' ')
    .replace(/\b(0|5|10|15|20|25)\s*w?\s*[-/ ]\s*(20|30|40|50|60)\b/gi, ' ')
    .replace(/\b(75|80|85|90)\s*w?\s*[-/ ]\s*(80|90|140)\b/gi, ' ')
    .replace(/\b[1-9]\s*(?:litros?|lts?)\b|\b\d{3,4}\s*amp\w*\b|\bgrupo\s+[0-9a-z]{1,6}\b|\brin(?:gs?)?\s*\d{2}(?:[.,]5)?\b/gi, ' ')
    .replace(/\b(?:ML|PH|WL|FC|MF|KL|VL|QL|AL|BL|LF|GP)\s*-?\s*\d{2,6}[A-Z]?\b/gi, ' ')
    .replace(/\b(19[6-9]\d|20[0-2]\d)\b|\b(?:del?|a[nñ]o)\s+([6-9]\d|0\d|1\d|2[0-6])\b/gi, ' ')

  const wSet = new Set(canonVehiculoParaTabla(limpio, tipoTabla).split(' ').filter(Boolean))
  if (!wSet.size) return ''

  const entries = indiceCatalogoVehiculos(filas, tipoTabla)
  let mejor = null
  for (const { mar, mod } of entries) {
    if (!mod.every(t => wSet.has(t))) continue
    let marEff = mar
    let marOk = mar.length > 0 && mar.every(t => wSet.has(t))
    if (!marOk) {
      if (wSet.has('DAIHATSU') && mod.includes('TERIOS')) { marOk = true; marEff = ['DAIHATSU'] }
      else if (wSet.has('DODGE') && mod.some(x => ['CALIBER', 'RAM', 'NEON', 'DAKOTA'].includes(x))) { marOk = true; marEff = ['DODGE'] }
      else if (wSet.has('SUZUKI') && mod.some(x => ['VITARA', 'SWIFT', 'JIMNY', 'ESTEEM'].includes(x))) { marOk = true; marEff = ['SUZUKI'] }
    }
    if (!marOk) {
      if (mod.length === 1) {
        const tk = mod[0]
        if (tk === 'UNO') { if (!ctxUno) continue }
        else if (tk === 'KA') { if (!ctxKa) continue }
        else if (MODELO_REQUIERE_MARCA.has(tk)) continue
        else if (tk.length <= 2 && !MODELOS_2CHAR_UNICOS.has(tk)) continue
        else if (/^\d+$/.test(tk) && !MODELOS_NUM_UNICOS.has(tk)) continue
      } else if (mod.every(t => MODELO_REQUIERE_MARCA.has(t) || t.length <= 1)) {
        continue
      }
    }
    const modTxt = mod.join(' ')
    const score = [mod.length, marOk ? 1 : 0, modTxt.length]
    if (
      !mejor ||
      score[0] > mejor.score[0] ||
      (score[0] === mejor.score[0] && score[1] > mejor.score[1]) ||
      (score[0] === mejor.score[0] && score[1] === mejor.score[1] && score[2] > mejor.score[2])
    ) {
      const salida = marOk ? [...marEff, ...mod.filter(t => !marEff.includes(t))].join(' ') : modTxt
      mejor = { score, salida }
    }
  }
  return mejor ? mejor.salida : ''
}

export function extraerVehiculoConocidoCompat(texto) {
  return extraerVehiculoDeTabla(texto, compatibilidad(), 'bat')
}
export function extraerVehiculoConocidoFiltros(texto) {
  return extraerVehiculoDeTabla(String(texto || '').replace(/\bfx4\b/gi, 'F-150'), compatibilidadFiltros(), 'fil')
}
export function extraerVehiculoConocidoAlineacion(texto) {
  return extraerVehiculoDeTabla(texto, alineacion(), 'ali')
}

function canonTokensTipoAceite(s) {
  let u = String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
  u = u.replace(/\b2\s*T\b/g, '2 TIEMPOS').replace(/\b4\s*T\b/g, '4 TIEMPOS')
  u = u.replace(/\bHIDAULIC([OA])\b/g, 'HIDRAULIC$1')
  u = u.replace(/\bSEMI\s*[-]?\s*SINTETICO\b/g, 'SEMISINTETICO')
  u = u.replace(/\bFULL\s*[-]?\s*SINTETICO\b/g, 'FULL SINTETICO')
  u = u.replace(/\bDEXRON\s*[-+]?\s*(?:6|VI)\b/g, 'DEXRON-VI')
  u = u.replace(/\bMERCON\s*[-+]?\s*(?:5|V)\b/g, 'MERCON-V')
  u = u.replace(/\b(?:ATF\s*[-+]?\s*(?:3|III)|DEXRON\s*[-+]?\s*(?:3|III))\b/g, 'ATF-3')
  u = u.replace(/\b(?:ATF\s*[-+]?\s*(?:4|IV)|DEXRON\s*[-+]?\s*(?:4|IV))\b/g, 'ATF-4')
  u = u.replace(/\b(\d{1,2})W\s*[-/]?\s*(\d{2,3})\b/g, '$1W-$2')
  u = u.replace(/\b(0|5|10|15|20|25)\s*[-/ ]\s*(20|30|40|50|60)\b/g, '$1W-$2')
  u = u.replace(/\b(75|80|85)\s*[-/ ]\s*(80|90|140)\b/g, '$1W-$2')
  u = u.replace(/\b[4-8]\s*(LITROS?|LTS?|L)\b/g, ' ')
  u = u.replace(/\b(ACEITES?|LUBRICANTES?|DE|PARA|MOTOR|COMBOS?|CAMBIO|PRESENTACION)\b/g, ' ')
  return u.split(/[^A-Z0-9-]+/).filter(Boolean)
}
function canonPresAceite(s) {
  const u = String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim()
  if (!u) return ''
  if (/\bPAILA\b/.test(u)) return 'PAILA'
  if (/\bGALON\b/.test(u)) return 'GALON'
  const mCombo = u.match(/\b([4-8])\s*(?:LITROS?|LTS?|L)?\b/)
  if (mCombo) return `${mCombo[1]} LITROS`
  if (/\b1\s*(?:LITRO|LT|L)\b|\bLITROS?\b|^1$/.test(u)) return 'LITRO'
  return normSrv(u)
}
const etiqAceite = x => (/^mobil$/i.test(String(x?.marca || '').trim()) && !/gal[oó]n/i.test(x?.linea || ''))
  ? x.marca
  : (x?.linea && !normSrv(x.marca).includes(normSrv(x.linea)) ? `${x.marca} ${x.linea}` : x?.marca)
function armarListasAceites(items, tienda, t, tipo, presentacion, esMaster = false) {
  const precioBs = x => usdBsDe(x, tienda, esMaster, 'aceites') || usdDe(x, tienda)
  const precioUsd = x => usdDe(x, tienda)
  const etiqMarca = etiqAceite
  const esComboLitros = /^[4-8]\s*Litros$/i.test(presentacion)
  const sub = esComboLitros ? `Incluye: ${presentacion} + filtro + servicio de cambio gratis` : `Presentación: ${presentacion}`
  const sufD = esMaster ? '$' : ''
  const dedup = (lista, fnPrecio) => {
    const out = [], vistos = new Set()
    for (const x of [...lista].sort((a, b) => fnPrecio(a) - fnPrecio(b) || precioUsd(a) - precioUsd(b))) {
      const k = `${normSrv(etiqMarca(x))}|${fnPrecio(x)}`
      if (!vistos.has(k)) { vistos.add(k); out.push(`-${etiqMarca(x)} = ${fnPrecio(x)}${sufD}`) }
    }
    return out
  }
  const itemsFull = items.filter(x => /FULL\s*[- ]?\s*SINT/i.test(x.tipo || ''))
  const itemsNorm = items.filter(x => !/FULL\s*[- ]?\s*SINT/i.test(x.tipo || ''))
  const cuerpo = (fnPrecio, enDivisa) => {
    const subMaster = !enDivisa && esMaster ? `\n${SUB_MASTER_BS}` : ''
    if (itemsFull.length && itemsNorm.length) {
      const titNorm = itemsNorm[0].tipo || tipo
      const titFull = itemsFull[0].tipo || `${tipo.replace(/\s*SINT[EÉ]TICO\b/i, '')} FULL SINTÉTICO`
      return `🛢️ ${titNorm}${subMaster}\n${sub}\n\n${dedup(itemsNorm, fnPrecio).join('\n')}\n\n🛢️ ${titFull}\n\n${dedup(itemsFull, fnPrecio).join('\n')}`
    }
    return `🛢️ ${tipo}${subMaster}\n${sub}\n\n${dedup(items, fnPrecio).join('\n')}`
  }
  const pieUsd = 'Oferta válida por 12 horas.\nOFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS, BINANCE Y ZELLE.'
  return {
    mensaje_lista_bs: `${cuerpo(precioBs, false)}\n\n${pieListaBs(t, esMaster)}`,
    mensaje_lista_divisas: `${cuerpo(precioUsd, true)}\n\n${pieUsd}`,
    mensaje_oferta_divisas: ofertaDivisasDe(items, tienda, esMaster, 'aceites'),
  }
}

function modoCotizacionPedido(textoCliente, { esCauchoConCantidad = false, monedaPreferida = null } = {}) {
  if (textoCliente === undefined || textoCliente === null) return esCauchoConCantidad ? (monedaPreferida || 'ambos') : null
  const raw = String(textoCliente)
  const n = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
  const pideBs = /\b(bs|bolivar\w*|ves|bcv|tasa|pago\s*movil|punto|transferencia|biopago)\b/.test(n)
  const pideDiv = /\$/.test(raw) || /\b(divis\w*|dolar\w*|usd|efectivo|verdes|zelle|binance|usdt)\b/.test(n)
  const pideAmbos = (pideBs && pideDiv) || /\b(las\s+dos\s+monedas|en\s+(?:ambas|las\s+dos))\b/.test(n) || (!monedaPreferida && /\b(ambos|los\s+dos)\b/.test(n) && !/\b(?:precio|monto|cu[aá]nto)\s+de\s+los\s+dos\b/.test(n))
  const esSoloPregGarantia = /\bgaranti\w*\b/.test(n) && !/\b(preci\w*|mont\w*|cotiz\w*|total\w*|saldr\w*|sale|salen|vale|valen|cuesta|cuestan|queda|quedan)\b/.test(n) && !pideBs && !pideDiv
  const pidePrecio = !esSoloPregGarantia && /\b(preci\w*|mont\w*|cuant\w*|cotiz\w*|total\w*|saldr\w*|sale|salen|vale|valen|cuesta|cuestan|quedaria\w*|queda|quedan|a\s+como)\b/.test(n)
  if (pideAmbos) return 'ambos'
  if (pideBs && !pideDiv) return 'bs'
  if (pideDiv && !pideBs) return 'divisas'
  if (pidePrecio || esCauchoConCantidad) return monedaPreferida || 'bs'
  return null
}

function pideFacturaFiscal(ctx) {
  const fuente = Array.isArray(ctx?.mensajesClienteRubro) && ctx.mensajesClienteRubro.length
    ? ctx.mensajesClienteRubro
    : (Array.isArray(ctx?.mensajesCliente) ? ctx.mensajesCliente.slice(-4) : [])
  const lista = [...fuente, ...(ctx?.ultimoTextoCliente && fuente.at(-1) !== ctx.ultimoTextoCliente ? [ctx.ultimoTextoCliente] : [])]
  let fac = false
  for (const raw of lista) {
    const t = String(raw || '')
    if (!t) continue
    const esPregPol = /\b(incluye\w*|entregan|dan|emiten|manejan|trabajan\s+con|c[oó]mo\s+es\s+lo\s+de)\b/i.test(t) &&
      !/\b(cu[aá]nto|precio|queda|sale|ser[ií]a|dame|quiero|necesito|cotiz\w*|con\s+(?:el\s+)?iva|m[aá]s\s+(?:el\s+)?iva)\b/i.test(t)
    if (esPregPol) continue
    if (/\b(sin\s+factura|con\s+nota\s+de\s+entrega|solo\s+nota)\b/i.test(t)) fac = false
    else if (/\b(con\s+factura(?:\s+(?:fiscal|jur[ií]dica|personalizada))?|factura\s+(?:fiscal|jur[ií]dica|personalizada)|(?:quiero|necesito|requiero|pido|dame)\s+factura(?:\s+(?:fiscal|jur[ií]dica|personalizada))?|sum[aá](?:le|ndo)?\s+(?:el\s+)?iva|incluy\w*\s+(?:el\s+)?iva|con\s+(?:el\s+)?iva|m[aá]s\s+(?:el\s+)?iva)\b/i.test(t)) fac = true
  }
  return fac
}
const pieFiscal = conFactura => (conFactura ? 'Con factura fiscal (incluye 16% de IVA)' : 'Con nota de entrega\nNo incluye IVA')
const fmtUsdIva = n => {
  const r = Math.round(Number(n) * 100) / 100
  return Number.isInteger(r) ? String(r) : r.toFixed(2).replace('.', ',')
}

function bloquePrecioCotizacion({ modo, montoUsd, refBs, tasaHoy, t, enLinea = false, conFactura = false }) {
  const mult = conFactura ? 1.16 : 1
  const esMc = Boolean(t?.cashea)
  const sufD = esMc ? '$' : ''
  const sufCont = esMc ? ' al contado' : ''
  const uFin = fmtUsdIva((Number(montoUsd) || 0) * mult)
  const rFin = (Number(refBs) || 0) * mult
  const etiqTasa = t?.moneda_bs === 'EUR' ? 'según la tasa BCV/€ de hoy' : (esMc ? 'según la tasa dólar BCV de hoy' : 'según la tasa BCV de hoy')
  const lineaBs = tasaHoy?.rate > 0
    ? `${fmtBsHoy(rFin * tasaHoy.rate)} Bs ${etiqTasa}`
    : `Referencia ${fmtUsdIva(rFin)}${sufD} (${etiqTasa})`
  if (modo === 'bs') return tasaHoy?.rate > 0
    ? `Precio = ${fmtUsdIva(rFin)}${sufD}\nMonto en Bs = ${lineaBs}`
    : `Monto en Bs = ${lineaBs}`
  if (modo === 'divisas') return `Precio = ${uFin}${sufD} (oferta para pagos en divisas${sufCont})`
  return enLinea
    ? `Precio = ${uFin}${sufD} (oferta en divisas${sufCont}) · ${lineaBs}`
    : `Precio = ${uFin}${sufD} (oferta en divisas${sufCont})\n\n${lineaBs}`
}

function extraerCantidadCauchosTexto(texto) {
  const limpio = String(texto || '')
    .replace(/\b\d{3}\s*[/ -]\s*\d{2}(?:\s*[/ rR-]\s*(?:rin\s*)?\d{2}(?:[.,]\d)?)?\b/g, ' ')
    .replace(/\brin\s*\d+(?:[.,]\d)?\b/gi, ' ')
    .replace(/\b\d+\s*(?:lonas?|pr|amp\w*|litros?|lts?|meses?|años?)\b/gi, ' ')
    .replace(/\b(19[6-9]\d|20[0-2]\d)\b/g, ' ')
  const mNum = limpio.match(/\b([1-9]\d?)\s*(?:sol[oa]s?\s+)?(?:cauchos?|unidades?|llantas?)\b/i)
  if (mNum) return Number(mNum[1])
  if (/\b(1\s+sol[oa]|solo\s+1|solo\s+un[oa]?|un\s+solo|un[oa]\s+sol[oa]|ese\s+solo|esa\s+sola|(?:quiero|necesito|dame|llevo|ser[ií]a)\s+un[oa]|(?:un|ese|este)\s+caucho|(?:una|esa|esta)\s+unidad)\b/i.test(limpio) || /^\s*un[oa]\s*[.!?]*$/i.test(limpio)) return 1
  if (/\b(?:(?:un|el|ese|este)\s+par|dos)\b/i.test(limpio) || /^\s*par\s*[.!?]*$/i.test(limpio)) return 2
  if (/\btres\b/i.test(limpio)) return 3
  if (/\b(?:cuatro|(?:un|el|ese|este)\s+juego(?:\s+completo)?|juego\s+completo)\b/i.test(limpio)) return 4
  if (/\bcinco\b/i.test(limpio)) return 5
  if (/\bseis\b/i.test(limpio)) return 6
  if (/\bsiete\b/i.test(limpio)) return 7
  if (/\bocho\b/i.test(limpio)) return 8
  return undefined
}

function detectarMarcaEnTexto(textoCliente, candidatos) {
  const raw = String(textoCliente || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\bSPORTRACK\b/g, 'SPORTRAK').replace(/\s+/g, ' ').trim()
  if (!raw || /\b(QUE\s+MARCAS|CUALES\s+MARCAS|TODAS\s+LAS\s+MARCAS)\b/.test(raw)) return null
  const palabras = raw.split(' ').filter(Boolean)
  const unicas = [...new Set(candidatos.map(c => String(c || '').replace(/\s*\([^)]*\)/g, '').trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
  for (const m of unicas) {
    const toks = m.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean)
    if (!toks.length) continue
    if (toks.length === 1 && toks[0].length < 2) continue
    const compacto = norm(m)
    if (toks.every(tk => palabras.includes(tk)) || (compacto.length >= 5 && norm(raw).includes(compacto))) return m
  }
  return null
}

function tieneOtraConsultaEnTexto(textoCliente, excluirCat) {
  const n = String(textoCliente || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const patrones = [
    ['cauchos', /\b(cauch\w*|llant\w*|neumatic\w*)\b/],
    ['baterias', /\bbateri\w*\b/],
    ['aceites', /\b(aceit\w*|lubricant\w*)\b/],
    ['filtros', /\bfiltr\w*\b/],
    ['servicios', /\b(alinea\w*|balance\w*|montur\w*|rotaci\w*|revisi\w*|tren\s+delantero)\b/],
    ['bicicletas', /\b(biciclet\w*|bicis?)\b/],
    ['garantia', /\bgarant[ií]\w*\b/],
    ['info', /\b(horari\w*|direcci\w*|ubicaci\w*|donde\s+quedan)\b/],
  ]
  return patrones.some(([cat, rx]) => cat !== excluirCat && rx.test(n))
}

export async function ejecutar(nombre, input, ctx) {
  const tienda = input.tienda || ctx.tienda
  if (input.tienda && !ctx.tienda) ctx.tienda = input.tienda     // la recordamos durante la conversación

  if (nombre === 'buscar_cauchos') {
    if (!tienda) return FALTA_TIENDA
    if (input.marca && !input.medida && !input.codigo && ctx?.ultimaMedidaCauchos) {
      input = { ...input, medida: ctx.ultimaMedidaCauchos }
    }
    const pideOtroVehiculoSinMedida = Boolean(ctx?.ultimoTextoCliente && !TIENE_MEDIDA_CAUCHO.test(ctx.ultimoTextoCliente) && !input.marca && !input.codigo && /\bcauchos?\s+para\b/i.test(ctx.ultimoTextoCliente))
    const mInNorm = input.medida ? normMed(input.medida) : ''
    const coincideFlotacion = Boolean(mInNorm && /^3\dX1050R(1[4-9]|2[0-2])$/.test(mInNorm) && ctx?.medidasValidasChat?.has(mInNorm.replace('1050R', '10R')))
    let medidaNoEstaEnChat = Boolean(input.medida && ctx?.medidasValidasChat instanceof Set && !ctx.medidasValidasChat.has(mInNorm) && !coincideFlotacion)
    // Si el cliente SÍ escribió una medida en este turno (ej. 165/8514, 170/65/13, 185/66R14, 31/10/15) y el LLM la alteró o la omitió, usar la medida real del cliente en vez de volver a pedirla
    if (!input.codigo && ctx?.ultimoTextoCliente && TIENE_MEDIDA_CAUCHO.test(ctx.ultimoTextoCliente) && (!input.medida || !TIENE_MEDIDA_CAUCHO.test(String(input.medida)) || medidaNoEstaEnChat)) {
      const mCli = String(ctx.ultimoTextoCliente).match(TIENE_MEDIDA_CAUCHO)?.[0]
      if (mCli) {
        input = { ...input, medida: mCli.trim() }
        medidaNoEstaEnChat = false
      }
    }
    if (!input.codigo && (!input.medida || !TIENE_MEDIDA_CAUCHO.test(String(input.medida)) || ctx?.clienteDioMedida === false || medidaNoEstaEnChat || pideOtroVehiculoSinMedida)) {
      const diceNoSabe = /\b(no\s+(?:s[eé]|conozco|tengo|recuerdo)\b[\s\S]{0,25}\bmedida|cu[aá]l\s+medida\s+usa|qu[eé]\s+medida\s+lleva)\b/i.test(ctx?.ultimoTextoCliente || '')
      const pideListaPorNumero = /\b(?:qu[eé]|cu[aá]les)\s+medidas\b|\bmedidas\s+(?:tienes?|tienen|hay|disponibles?)\s+en\b/i.test(ctx?.ultimoTextoCliente || '')
      const botSugirioMedidas = Array.isArray(ctx?.mensajesBot) && ctx.mensajesBot.slice(-2).some(t => /tenemos disponibles:\s*\n\s*[•·-]/i.test(t))
      return {
        sin_medida: true,
        ...(!diceNoSabe && !pideListaPorNumero && !botSugirioMedidas && { falta_medida_caucho: true, mensaje_oficial: '¿Qué medida exacta de cauchos necesita? 🛞' }),
        instruccion: botSugirioMedidas
          ? 'El cliente ya recibió arriba una lista de medidas disponibles sugeridas. Pregúntale brevemente cuál de esas medidas exactas desea consultar (sin volver a preguntar de cero).'
          : 'PROHIBIDO buscar o sugerir cauchos sin que el cliente haya dado la medida completa, y PROHIBIDO ofrecer pasar con un asesor. Responde únicamente con el texto limpio del protocolo: «¿Qué medida exacta de cauchos necesita? 🛞» (solo si el cliente responde después que no conoce la medida, indícale brevemente que aparece en el lateral del caucho o en la etiqueta del marco de la puerta del conductor, sin ofrecer asesor).',
      }
    }
    let r = inventario().filter(x => enCiudad(x, tienda))
    if (input.medida) {
      const mNorm = normMed(input.medida)
      r = r.filter(x => normMed(x.medida).includes(mNorm))
      if (!r.length && /^3\dX10R(1[4-9]|2[0-2])$/.test(mNorm)) {
        const mAlt = mNorm.replace(/^(\d{2}X10)R/, '$150R')
        r = inventario().filter(x => enCiudad(x, tienda) && normMed(x.medida).includes(mAlt))
      }
    }
    if (input.rin && !input.medida) r = r.filter(x => x.rin === input.rin)
    // Si el cliente dio una medida nueva (ej. "Necesito también caucho 235/75/15") sin elegir marca ni indicar cantidad real, ignorar cantidad inventada por el LLM y no arrastrar marca de otra medida
    const medPedidaNorm = input.medida ? normMed(input.medida) : ''
    const esMismaMedidaActiva = Boolean(ctx?.ultimaMedidaCauchos && (!medPedidaNorm || normMed(ctx.ultimaMedidaCauchos) === medPedidaNorm))
    if (!input.marca && !input.codigo && ctx?.ultimoTextoCliente && (esMismaMedidaActiva || medPedidaNorm)) {
      const mAuto = detectarMarcaEnTexto(ctx.ultimoTextoCliente, r.flatMap(x => [x.modelo ? `${x.marca} ${x.modelo}` : '', x.marca]))
      if (mAuto) input = { ...input, marca: mAuto }
    }
    if (input.marca && !input.cantidad && ctx?.ultimoTextoCliente) {
      const cAuto = extraerCantidadCauchosTexto(ctx.ultimoTextoCliente)
      if (cAuto > 0) input = { ...input, cantidad: cAuto }
    }
    if (!input.marca && !input.codigo && ctx?.clienteDioCantidadCauchos === false) {
      input = { ...input, cantidad: undefined }
    }
    let marcaNoDisponible = ''
    const rPorMedida = r
    if (input.marca) {
      const toksM = String(input.marca).replace(/\bsportrack\b/gi, 'Sportrak').split(/[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ]+/).map(norm).filter(tk => tk && tk !== 'LT')
      if (toksM.length) {
        r = r.filter(x => {
          const wordsX = [x.marca, x.modelo || '', x.tipo || '', x.lonas ? `${x.lonas} lonas ${x.lonas} pr` : ''].join(' ').split(/[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ]+/).map(norm).filter(Boolean)
          return toksM.every(tk => wordsX.some(w => w === tk || (!/^\d+$/.test(tk) && w.includes(tk))))
        })
      }
      const vendiblesMed = rPorMedida.filter(x => usdDe(x, tienda) > 0 && disponibilidad(x.stock, tienda).estado === 'disponible')
      if (!r.length && vendiblesMed.length && input.medida && ctx?.ultimoTextoCliente) {
        marcaNoDisponible = String(input.marca).trim()
        r = rPorMedida
        input = { ...input, marca: undefined }
      }
    }
    if (input.codigo) { const k = String(input.codigo).trim(); r = r.filter(x => x.codigo_cm === k || x.codigo_mc === k || x.codigo_ccs === k) }     // código exacto, sin tolerancia
    else {
      // En listas por medida nunca se mezclan opciones agotadas ni sin precio cuando sí hay opciones disponibles con precio
      const vendibles = r.filter(x => usdDe(x, tienda) > 0 && disponibilidad(x.stock, tienda).estado === 'disponible')
      if (vendibles.length) r = vendibles
      const medidasUnicas = [...new Set(r.map(x => x.medida).filter(Boolean))]
      if (medidasUnicas.length > 1) {
        return {
          medida_incompleta: true,
          instruccion: 'La medida indicada coincide con varias medidas distintas. Pídele al cliente la medida exacta completa con su rin (viene en el lateral del caucho); no muestres precios aún ni ofrezcas asesor.',
        }
      }
      r = agrupaModelos(r, tienda)
    }
    // Si el cliente indicó cantidad pero aún NO eligió marca y YA se le mostró la lista de ESTA medida exacta, nunca reenviar toda la lista multiplicada
    let cantPedidaSinMarca = 0
    const cantSinMarcaRaw = !input.marca && !input.codigo
      ? (input.cantidad > 0 ? Number(input.cantidad) : (ctx?.clienteDioCantidadCauchos !== false ? (extraerCantidadCauchosTexto(ctx?.ultimoTextoCliente) || 0) : 0))
      : 0
    if (cantSinMarcaRaw > 0 && !input.marca && !input.codigo && !marcaNoDisponible && r.length > 1) {
      const medUnicaPre = unico(r.map(x => ({ m: x.medida })), 'm')
      const titPre = medUnicaPre ? `🛞 ${fmtMedSlash(medUnicaPre)}` : ''
      const yaMostroEstaMedida = !Array.isArray(ctx?.mensajesBot) || (Boolean(titPre) && ctx.mensajesBot.some(c => c.includes(titPre)))
      if (yaMostroEstaMedida) {
        const q = Math.floor(cantSinMarcaRaw)
        const etiqUnid = q === 1 ? 'la unidad' : `las ${q} unidades`
        const mensaje_oficial = `Perfecto 🙌 Por favor revise las opciones en el enlace enviado arriba e indíquenos cuál marca le interesa para confirmarle disponibilidad de ${etiqUnid} y su monto total.`
        return {
          falta_elegir_marca: true,
          cantidad_solicitada: q,
          mensaje_oficial,
          instruccion: `NO vuelvas a llamar a buscar_cauchos en este turno. Responde al cliente exactamente con: «${mensaje_oficial}»`,
        }
      }
      cantPedidaSinMarca = Math.floor(cantSinMarcaRaw)
      if (ctx) ctx.cantidadCauchosPendiente = cantPedidaSinMarca
      input = { ...input, cantidad: undefined }
    }
    const esMaster = esMasterCtx(tienda, ctx)
    const t = tiendaEfectiva((await import('./store.js')).tiendas()[tienda], esMaster)
    const resultados = []
    const orden = { disponible: 0, pocas_unidades: 0, por_confirmar: 1, agotado: 2 }
    // Orden estricto de menor a mayor precio (primero referencia Bs, luego divisa)
    const todos = r.map(x => ({ x, d: disponibilidad(x.stock, tienda) })).sort((a, b) => orden[a.d.estado] - orden[b.d.estado] || sinPrecio(a.x, tienda) - sinPrecio(b.x, tienda) || (usdBsDe(a.x, tienda, esMaster, 'cauchos') || usdDe(a.x, tienda)) - (usdBsDe(b.x, tienda, esMaster, 'cauchos') || usdDe(b.x, tienda)) || usdDe(a.x, tienda) - usdDe(b.x, tienda))
    // En rin 13 y rin 14 se omite el tipo HT (se sobreentiende); solo se muestra si es AT u otro tipo especial
    const tipoLista = x => (x.tipo && !((x.rin === 13 || x.rin === 14) && /^HT$/i.test(x.tipo.trim())) ? x.tipo.trim() : '')
    const marcaLista = x => ((x.rin === 13 || x.rin === 14) ? String(x.marca || '').replace(/\s+HT$/i, '').trim() : x.marca)
    const modRealPorIdx = new Map(), costoMonturaPorObj = new Map(), rinPorObj = new Map(), stockPorObj = new Map()
    for (const { x, d } of todos.slice(0, MAX_CAUCHOS)) {
      const tip = tipoLista(x)
      const pres = [x.detalle, x.etiqueta].filter(Boolean).join(' ')
      const stockRealItem = x._stock_grupo ?? stockTotalCiudad(x.stock, tienda)
      const obj = { marca: marcaLista(x), ...(garantiaAnios(x) && { garantia_anios: garantiaAnios(x) }), ...(x.modelo && modeloVisible(x, input) && { modelo: x.modelo }), ...(tip && { tipo: tip }), ...(x.lonas && { lonas: x.lonas }), ...(soloEnPar(x, tienda) && { venta_minima: 'solo_en_par' }), _stock_total: stockRealItem, _stock_real: !String(x.sku || '').startsWith('FILA-'), ...(serviciosDe(x).length && { servicios_incluidos: serviciosDe(x) }), ...(x.espec?.length && { especificaciones: x.espec.map(e => `${e.k}: ${e.v}`).join('; ') }), medida: x.medida, ...(pres && { presentacion: pres }), ...(x.nota && { nota: x.nota }), ...(await precioONada(x, tienda, esMaster, 'cauchos')), disponibilidad: d }
      if (x.modelo) modRealPorIdx.set(obj, x.modelo)
      const cm = (x.espec || []).find(e => e.k === 'Costo de montura')?.v
      if (cm) costoMonturaPorObj.set(obj, String(cm).trim())
      if (x.rin) rinPorObj.set(obj, x.rin)
      stockPorObj.set(obj, stockRealItem)
      resultados.push(obj)
    }
    const cantTxtCau = (input.marca || input.codigo) ? extraerCantidadCauchosTexto(ctx?.ultimoTextoCliente) : undefined
    const cantInput = ctx?.clienteDioCantidadCauchos === false ? undefined : input.cantidad
    const cantCauchos = cantTxtCau ?? cantInput ?? ((input.marca || input.codigo) ? ctx?.cantidadCauchosPendiente : undefined)
    conTotalesCauchos(resultados, cantCauchos)
    const disp = resultados.filter(x => x.disponibilidad?.estado === 'disponible' && x.pagando_en_dolares_usd !== undefined)
    // Garantía real de cada caucho (columna GARANTIA del inventario): si todos tienen la misma va en el bloque INCLUYE; si hay mezcla, se indica junto a cada marca
    const garsDisp = [...new Set(disp.map(x => x.garantia_anios).filter(Boolean))]
    const mixtoGar = garsDisp.length > 1
    const fmtGarantia = n => `${n} ${n === 1 ? 'año' : 'años'}`
    // Si dos o más opciones disponibles comparten el mismo nombre base (ej. dos "Haida AT/LT" de 6 y 10 lonas), mostramos las lonas (y/o modelo) para diferenciarlas
    const nomBase = x => [x.marca, x.modelo && !norm(x.marca).includes(norm(x.modelo)) ? x.modelo : '', x.tipo].filter(Boolean).join(' ')
    const fmtLonas = l => (!l ? '' : /lonas|pr/i.test(String(l)) ? `(${l})` : `(${l} Lonas)`)
    const gruposNom = new Map()
    for (const x of disp) {
      const k = norm(nomBase(x))
      gruposNom.set(k, [...(gruposNom.get(k) || []), x])
    }
    const pidioLonasMarca = /\b\d{1,2}\s*(?:lonas?|pr)\b/i.test(String(input.marca || ''))
    const normMarcaPedida = norm(String(input.marca || ''))
    const nomSinGar = x => {
      const base = nomBase(x)
      const col = gruposNom.get(norm(base)) || []
      const mr = modRealPorIdx.get(x)
      if (col.length <= 1) {
        const incMod = mr && normMarcaPedida && normMarcaPedida.includes(norm(mr)) && !norm(base).includes(norm(mr))
        const baseConMod = incMod ? [x.marca, mr, x.tipo].filter(Boolean).join(' ') : base
        return (pidioLonasMarca && x.lonas) ? `${baseConMod} ${fmtLonas(x.lonas)}` : baseConMod
      }
      const difLonas = new Set(col.map(y => String(y.lonas || ''))).size > 1
      if (difLonas && x.lonas) return `${base} ${fmtLonas(x.lonas)}`
      const difMod = new Set(col.map(y => norm(modRealPorIdx.get(y) || ''))).size > 1
      if (difMod && mr && !norm(base).includes(norm(mr))) return [x.marca, mr, x.tipo, (difLonas || pidioLonasMarca) && x.lonas ? fmtLonas(x.lonas) : ''].filter(Boolean).join(' ')
      return x.lonas ? `${base} ${fmtLonas(x.lonas)}` : base
    }
    const nom = x => nomSinGar(x) + (mixtoGar && x.garantia_anios ? ` (${fmtGarantia(x.garantia_anios)})` : '')
    const enPar = disp.filter(x => x.venta_minima === 'solo_en_par')
    const avisoPar = !input.cantidad && enPar.length
      ? 'Mantén las líneas de precios limpias (solo el precio unitario, sin texto extra) y pregunta únicamente qué marca le interesa y cuántas unidades necesita (sin listar de nuevo las marcas que se venden en par).'
      : undefined
    const med = unico(r.map(x => ({ m: x.medida })), 'm'), rin = unico(r.map(x => ({ r: x.rin })), 'r')
    const enlaceMedida = process.env.ENLACE_CAUCHOS_ACEITES === 'true' && disp.length && (med || rin) ? enlaceWeb('cauchos', { ...(med && { medida: med }), ...(rin && { rin }) }, tienda) : null
    if (enlaceMedida) ctx.enlace = enlaceMedida
    // Servicios incluidos reales según columna SERVICIOS y Costo de montura (camión/gandola sin montura, solo Montura, o «Para llevar»)
    const tipoServicioCau = x => {
      const svTxt = (x.servicios_incluidos || []).join(', ').trim()
      const cm = costoMonturaPorObj.get(x), rObj = rinPorObj.get(x)
      const tieneInstalacion = /\b(montur\w*|balance\w*|calibraci[oó]n|v[aá]lvul\w*)\b/i.test(svTxt)
      if (/no incluye servicios/i.test(svTxt) || (!tieneInstalacion && (cm || rObj === 17.5 || rObj === 20 || rObj === 22.5 || /\b(tripa|protector|no incluye set)\b/i.test(svTxt)))) {
        return { tipo: 'sin', cm: cm || '' }
      }
      if (svTxt && !/balanceo/i.test(svTxt)) return { tipo: 'custom', txt: svTxt.replace(/,\s*/g, ' + ') }
      return { tipo: 'completo' }
    }
    const svsDisp = disp.map(tipoServicioCau)
    const garSuf = mixtoGar ? '' : `${fmtGarantia(garsDisp[0] ?? 5)} de garantía`
    const pctCauMont = pctGeneralBs('cauchos', esMaster ? 'master' : tienda)
    const fmtCm = (raw, enDivisa) => {
      const m = String(raw || '').match(/^\s*\$?\s*(\d+(?:[.,]\d+)?)\s*(?:\$|USD)?\s*$/i)
      if (!m) return raw
      const n = Number(m[1].replace(',', '.'))
      const val = enDivisa ? n : (pctCauMont > 0 ? calcUsdBs(n, pctCauMont) : n)
      return `${val}${enDivisa && esMaster ? '$' : ''}`
    }
    const armarIncluye = (enDivisa) => {
      if (disp.length && svsDisp.every(s => s.tipo === 'sin')) {
        const cmUnico = unico(svsDisp.filter(s => s.cm), 'cm')
        const notaSin = cmUnico
          ? `(No incluye servicios de instalación; costo de montura: ${fmtCm(cmUnico, enDivisa)} por caucho).`
          : '(No incluye servicios de instalación).'
        return garSuf ? `✅ INCLUYE:  ${garSuf}.\n${notaSin}` : notaSin
      }
      if (disp.length && svsDisp.every(s => s.tipo === 'custom') && new Set(svsDisp.map(s => s.txt)).size === 1) {
        const baseSv = svsDisp[0].txt
        return garSuf ? `✅ INCLUYE:  ${baseSv} + ${garSuf}.` : `✅ INCLUYE:  ${baseSv}.`
      }
      const lineaBase = garSuf
        ? `✅ INCLUYE:  Montura + Balanceo + válvulas + Calibración + ${garSuf}.`
        : '✅ INCLUYE:  Montura + Balanceo + válvulas + Calibración.'
      const tieneSin = svsDisp.some(s => s.tipo === 'sin')
      const soloParaLlevar = tieneSin && disp.filter((_, i) => svsDisp[i].tipo === 'sin').every(x => /para llevar/i.test(x.marca || ''))
      return tieneSin
        ? `${lineaBase}\n${soloParaLlevar ? '(La opción «Para llevar» no incluye servicios de instalación).' : '(Las opciones marcadas sin servicios no incluyen instalación).'}`
        : lineaBase
    }
    const incluyeCauchoBs = armarIncluye(false), incluyeCauchoDiv = armarIncluye(true)
    const modoCau = modoCotizacionPedido(ctx?.ultimoTextoCliente, { esCauchoConCantidad: Boolean(cantCauchos), monedaPreferida: ctx?.monedaPreferidaCliente }) || 'ambos'
    const incluyeCaucho = modoCau === 'divisas' ? incluyeCauchoDiv : incluyeCauchoBs
    const conFactura = pideFacturaFiscal(ctx), pieFis = pieFiscal(conFactura)
    if ((input.marca || input.codigo) && cantCauchos && disp.length >= 1 && disp.every(x => x.cantidad_impar_no_permitida) && ctx) {
      const tasaHoy = await tasaPara(t.moneda_bs)
      const medTxt = fmtMedSlash(disp[0].medida)
      const op0 = disp[0].cantidad_impar_no_permitida.opciones_en_par[0]
      const qPar = op0?.cantidad || 2
      const etqTasaP = t.moneda_bs === 'EUR' ? 'tasa BCV/€' : (esMaster ? 'tasa dólar BCV' : 'tasa BCV')
      const multP = conFactura ? 1.16 : 1
      const soloBsP = modoCau === 'bs' && tasaHoy?.rate > 0
      const soloDivP = modoCau === 'divisas'
      const pieTasaP = soloBsP ? `\n\nPrecio en Bs según la ${etqTasaP} de hoy` : ''
      const pieDivP = soloDivP ? '\n\nOferta válida para pagos en divisas al contado' : ''
      ctx.enlace = null
      if (disp.length === 1) {
        const u = disp[0]
        const refUnitP = u.pagando_en_bolivares_equivale_usd ?? u.pagando_en_dolares_usd
        const totBsP = op0.pagando_en_bolivares_equivale_usd ?? op0.pagando_en_dolares_usd
        const lp = soloBsP
          ? `Precio unitario = ${refUnitP}${esMaster ? '$' : ''}\nTotal monto en Bs = ${fmtBsHoy(totBsP * multP * tasaHoy.rate)}`
          : soloDivP
            ? `Precio unitario = ${u.pagando_en_dolares_usd}${esMaster ? '$' : ''}\nMonto total = ${fmtUsdIva(op0.pagando_en_dolares_usd * multP)}${esMaster ? '$' : ''}`
            : bloquePrecioCotizacion({ modo: modoCau, montoUsd: op0.pagando_en_dolares_usd, refBs: totBsP, tasaHoy, t, conFactura })
        ctx.mensajeTotalCauchos = `El caucho ${nom(u)} en medida ${medTxt} está disponible únicamente para venta en cantidades pares (mínimo 2 unidades).\n\nTotal por ${qPar} unidades:\n\n${lp}${pieDivP}\n\n${incluyeCaucho}\n\nOferta válida por 12 horas.\n\n${pieFis}${pieTasaP}\n---\nAtendemos por orden de llegada, puede consultar disponibilidad en cualquier momento por esta vía 🙌 ¿Desea nuestra dirección y horario o consultar algo más?`
      } else if (disp.length <= 8) {
        const lineasP = disp.map(u => {
          const op = u.cantidad_impar_no_permitida.opciones_en_par[0]
          const refUnitP = u.pagando_en_bolivares_equivale_usd ?? u.pagando_en_dolares_usd
          const totBsP = op.pagando_en_bolivares_equivale_usd ?? op.pagando_en_dolares_usd
          if (soloBsP) return `-${nom(u)}\nPrecio unitario = ${refUnitP}${esMaster ? '$' : ''}\nTotal monto en Bs = ${fmtBsHoy(totBsP * multP * tasaHoy.rate)}`
          if (soloDivP) return `-${nom(u)}\nPrecio unitario = ${u.pagando_en_dolares_usd}${esMaster ? '$' : ''}\nMonto total = ${fmtUsdIva(op.pagando_en_dolares_usd * multP)}${esMaster ? '$' : ''}`
          const lp = bloquePrecioCotizacion({ modo: modoCau, montoUsd: op.pagando_en_dolares_usd, refBs: totBsP, tasaHoy, t, enLinea: true, conFactura })
          return `-${nom(u)}: ${lp}`
        }).join('\n\n')
        const tieneLonas = disp.some(u => /lonas/i.test(nom(u)))
        ctx.mensajeTotalCauchos = `El caucho ${nomBase(disp[0])} en medida ${medTxt} está disponible únicamente para venta en cantidades pares (mínimo 2 unidades).\n\nTotal por ${qPar} unidades${tieneLonas ? ' según las lonas' : ''}:\n\n${lineasP}${pieDivP}\n\n${incluyeCaucho}\n\nOferta válida por 12 horas.\n\n${pieFis}${pieTasaP}\n---\n¿Cuál de estas opciones prefiere? 🙌`
      }
    } else if ((input.marca || input.codigo) && cantCauchos && disp.length === 1 && disp[0].disponibilidad_cantidad === 'confirmada') {
      const u = disp[0], q = Math.floor(Number(cantCauchos))
      const totBs = q > 1 ? (u.totales?.pagando_en_bolivares_equivale_usd ?? u.totales?.pagando_en_dolares_usd) : (u.pagando_en_bolivares_equivale_usd ?? u.pagando_en_dolares_usd)
      const totUsd = q > 1 ? u.totales?.pagando_en_dolares_usd : u.pagando_en_dolares_usd
      const tasaHoy = await tasaPara(t.moneda_bs)
      const refUnit = u.pagando_en_bolivares_equivale_usd ?? u.pagando_en_dolares_usd
      const etqTasa = t.moneda_bs === 'EUR' ? 'tasa BCV/€' : (esMaster ? 'tasa dólar BCV' : 'tasa BCV')
      const mult1 = conFactura ? 1.16 : 1
      const bloquePrecio1 = q > 1 && modoCau === 'bs' && tasaHoy?.rate > 0
        ? `-${nom(u)} = ${refUnit}${esMaster ? '$' : ''}\n\nMonto total en Bs = ${fmtBsHoy(totBs * mult1 * tasaHoy.rate)} Bs\n\nPrecio calculado según la ${etqTasa} de hoy`
        : q > 1 && modoCau === 'divisas'
          ? `-${nom(u)} = ${u.pagando_en_dolares_usd}${esMaster ? '$' : ''}\n\nMonto total = ${fmtUsdIva(totUsd * mult1)}${esMaster ? '$' : ''}\n\nOferta válida para pagos en divisas al contado`
          : `${q > 1 && modoCau !== 'divisas' ? `Precio unitario = ${refUnit}${esMaster ? '$' : ''} (${etqTasa})\n` : ''}${bloquePrecioCotizacion({ modo: modoCau, montoUsd: totUsd, refBs: totBs, tasaHoy, t, conFactura })}`
      if (ctx) {
        ctx.enlace = null
        const yaCotizoEsaOpcion = Array.isArray(ctx?.mensajesBot) && ctx.mensajesBot.slice(-4).some(m => m.includes(`-${nom(u)}`) && /Total monto en Bs|Monto total/i.test(m))
        ctx.mensajeTotalCauchos = yaCotizoEsaOpcion
          ? `¡Sí, tenemos disponible la cantidad que solicita de los ${nom(u)}! ✅\n\nAtendemos por orden de llegada, puede consultar disponibilidad en cualquier momento por esta vía 🙌`
          : `Sí disponemos la cantidad requerida ✅\n---\n🛞 ${fmtMedSlash(u.medida)} (${q} ${q === 1 ? 'unidad' : 'unidades'})\n\n${q > 1 && (modoCau === 'bs' || modoCau === 'divisas') ? '' : `MARCA: ${nom(u)}\n\n`}${bloquePrecio1}\n\n${incluyeCaucho}\n\nOferta válida por 12 horas.\n\n${pieFis}\n---\nAtendemos por orden de llegada, puede consultar disponibilidad en cualquier momento por esta vía 🙌 ¿Desea nuestra dirección y horario o consultar algo más?`
      }
    } else if ((input.marca || input.codigo) && cantCauchos && disp.length === 1 && disp[0].stock_insuficiente_para_cantidad) {
      const u = disp[0], info = u.stock_insuficiente_para_cantidad, qSol = info.cantidad_solicitada, qDisp = info.disponibles
      const totDisp = info.totales_disponibles
      const totBs = qDisp > 1 ? (totDisp?.pagando_en_bolivares_equivale_usd ?? totDisp?.pagando_en_dolares_usd) : (u.pagando_en_bolivares_equivale_usd ?? u.pagando_en_dolares_usd)
      const totUsd = qDisp > 1 ? totDisp?.pagando_en_dolares_usd : u.pagando_en_dolares_usd
      const tasaHoy = await tasaPara(t.moneda_bs)
      const lineaPrecio = bloquePrecioCotizacion({ modo: modoCau, montoUsd: totUsd, refBs: totBs, tasaHoy, t, conFactura })
      const avisoDisp = `No contamos con las ${qSol} unidades de ${nom(u)} (${fmtMedSlash(u.medida)}); por los momentos solo ${qDisp === 1 ? 'queda 1 unidad disponible' : `quedan ${qDisp} unidades disponibles`} de esa marca.`
      // Armar lista filtrada con los cauchos de la misma medida que SÍ tienen >= qSol unidades disponibles
      const mismaMed = agrupaModelos(inventario().filter(x => enCiudad(x, tienda) && normMed(x.medida) === normMed(u.medida)), tienda)
        .filter(x => usdDe(x, tienda) > 0 && (x._stock_grupo ?? stockTotalCiudad(x.stock, tienda)) >= qSol)
      let bloqueAlternativas = `Si necesita las ${qSol} unidades, por los momentos ninguna otra marca en esta medida cuenta con esa cantidad completa; con gusto le indicamos si desea combinar marcas 🙌`
      if (mismaMed.length) {
        const esDiv = ctx?.monedaPreferidaCliente === 'divisas'
        const pFn = x => (esDiv ? usdDe(x, tienda) : (usdBsDe(x, tienda, esMaster, 'cauchos') || usdDe(x, tienda)))
        const ordAlt = [...mismaMed].sort((a, b) => pFn(a) - pFn(b) || usdDe(a, tienda) - usdDe(b, tienda))
        const baseAlt = x => [marcaLista(x), x.modelo && !x.modelo_oculto && !norm(marcaLista(x)).includes(norm(x.modelo)) ? x.modelo : '', tipoLista(x)].filter(Boolean).join(' ')
        const grAlt = new Map()
        for (const x of ordAlt) { const k = norm(baseAlt(x)); grAlt.set(k, [...(grAlt.get(k) || []), x]) }
        const nomAlt = x => {
          const b = baseAlt(x), col = grAlt.get(norm(b)) || []
          if (col.length > 1 && x.lonas) return `${b} ${fmtLonas(x.lonas)}`
          return b
        }
        const sufD = esMaster ? '$' : ''
        const titAlt = !esDiv && esMaster ? `🛞 ${fmtMedSlash(u.medida)}\n${SUB_MASTER_BS}` : `🛞 ${fmtMedSlash(u.medida)}`
        const pieAlt = esDiv
          ? 'Oferta válida por 12 horas.\nOFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS, BINANCE Y ZELLE.'
          : pieListaBs(t, esMaster)
        const listaAlt = `${titAlt}\n\n${ordAlt.map(x => `-${nomAlt(x)} = ${pFn(x)}${sufD}`).join('\n')}\n\n${incluyeCaucho}\n\n${pieAlt}`
        bloqueAlternativas = `Aquí tienes la lista con los cauchos disponibles en ${qSol} unidades por los momentos:\n---\n${listaAlt}`
      }
      if (ctx) {
        ctx.enlace = null
        ctx.mensajeTotalCauchos = bloqueAlternativas ? `${avisoDisp}\n---\n${bloqueAlternativas}` : avisoDisp
      }
    } else if ((input.marca || input.codigo) && cantCauchos && disp.length > 1 && disp.every(x => x.stock_insuficiente_para_cantidad) && ctx) {
      const qSol = disp[0].stock_insuficiente_para_cantidad.cantidad_solicitada
      const detStock = disp.map(u => `-${nom(u)}: ${u.stock_insuficiente_para_cantidad.disponibles === 1 ? 'queda 1 unidad' : `quedan ${u.stock_insuficiente_para_cantidad.disponibles} unidades`}`).join('\n')
      ctx.enlace = null
      ctx.mensajeTotalCauchos = `No contamos con las ${qSol} unidades de ${nomBase(disp[0])} (${fmtMedSlash(disp[0].medida)}) en un mismo modelo; por los momentos disponemos de:\n\n${detStock}\n\nSi desea, puede llevar las unidades disponibles o combinar con otra marca de la lista 🙌`
    } else if ((input.marca || input.codigo) && cantCauchos && disp.some(x => x.disponibilidad_cantidad === 'confirmada' || x.cantidad_impar_no_permitida) && disp.filter(x => x.disponibilidad_cantidad === 'confirmada' || x.cantidad_impar_no_permitida).length >= 1 && ctx) {
      const dispCant = disp.filter(x => x.disponibilidad_cantidad === 'confirmada' || x.cantidad_impar_no_permitida)
      const q = Math.floor(Number(cantCauchos))
      const tasaHoy = await tasaPara(t.moneda_bs)
      const todosConfirmados = dispCant.every(x => x.disponibilidad_cantidad === 'confirmada')
      const etqTasa = t.moneda_bs === 'EUR' ? 'tasa BCV/€' : (esMaster ? 'tasa dólar BCV' : 'tasa BCV')
      const soloBsVarios = todosConfirmados && q > 1 && modoCau === 'bs' && tasaHoy?.rate > 0
      const soloDivVarios = todosConfirmados && q > 1 && modoCau === 'divisas'
      const multV = conFactura ? 1.16 : 1
      const lineasC = dispCant.map(u => {
        if (u.cantidad_impar_no_permitida) {
          const op = u.cantidad_impar_no_permitida.opciones_en_par[0]
          const lp = bloquePrecioCotizacion({ modo: modoCau, montoUsd: op.pagando_en_dolares_usd, refBs: op.pagando_en_bolivares_equivale_usd ?? op.pagando_en_dolares_usd, tasaHoy, t, enLinea: true, conFactura })
          return `-${nom(u)} (solo venta en par, mínimo ${op.cantidad} unidades): ${lp}`
        }
        const totBs = q > 1 ? (u.totales?.pagando_en_bolivares_equivale_usd ?? u.totales?.pagando_en_dolares_usd) : (u.pagando_en_bolivares_equivale_usd ?? u.pagando_en_dolares_usd)
        const totUsd = q > 1 ? u.totales?.pagando_en_dolares_usd : u.pagando_en_dolares_usd
        const refUnit = u.pagando_en_bolivares_equivale_usd ?? u.pagando_en_dolares_usd
        if (soloBsVarios) {
          return `-${nom(u)}\nPrecio unitario = ${refUnit}${esMaster ? '$' : ''}\nTotal monto en Bs = ${fmtBsHoy(totBs * multV * tasaHoy.rate)}`
        }
        if (soloDivVarios) {
          return `-${nom(u)} = ${u.pagando_en_dolares_usd}${esMaster ? '$' : ''}\n\nMonto total = ${fmtUsdIva(totUsd * multV)}${esMaster ? '$' : ''}`
        }
        const lp = bloquePrecioCotizacion({ modo: modoCau, montoUsd: totUsd, refBs: totBs, tasaHoy, t, enLinea: true, conFactura })
        const prefUnit = q > 1 && modoCau !== 'divisas' ? `Unitario = ${refUnit}${esMaster ? '$' : ''} · ` : ''
        return todosConfirmados ? `-${nom(u)}: ${prefUnit}${lp}` : `-${nom(u)} (${q} ${q === 1 ? 'unidad' : 'unidades'}): ${prefUnit}${lp}`
      }).join(soloBsVarios || soloDivVarios ? '\n\n' : '\n')
      ctx.enlace = null
      const encab = todosConfirmados
        ? `Sí disponemos la cantidad requerida ✅\n---\n🛞 ${fmtMedSlash(dispCant[0].medida)} (${q} ${q === 1 ? 'unidad' : 'unidades'})`
        : `🛞 ${fmtMedSlash(dispCant[0].medida)} — opciones disponibles en ${nomBase(dispCant[0])}:`
      const pieTasaFinal = soloBsVarios ? `\n\nPrecio en Bs según la ${etqTasa} de hoy` : ''
      const pieDivVarios = soloDivVarios ? '\n\nOferta válida para pagos en divisas al contado' : ''
      const cierreVarios = dispCant.length > 1
        ? '¿Cuál de estas opciones prefiere? 🙌'
        : 'Atendemos por orden de llegada, puede consultar disponibilidad en cualquier momento por esta vía 🙌 ¿Desea nuestra dirección y horario o consultar algo más?'
      ctx.mensajeTotalCauchos = `${encab}\n\n${lineasC}${pieDivVarios}\n\n${incluyeCaucho}\n\nOferta válida por 12 horas.\n\n${pieFis}${pieTasaFinal}\n---\n${cierreVarios}`
    } else if ((input.marca || input.codigo) && !cantCauchos && disp.length === 1 && ctx) {
      const u = disp[0]
      const notaPar = u.venta_minima === 'solo_en_par' ? '\n(Este modelo está disponible para venta en cantidades pares: 2, 4, 6…).' : ''
      const modoUnit = modoCotizacionPedido(ctx.ultimoTextoCliente, { monedaPreferida: ctx.monedaPreferidaCliente })
      ctx.enlace = null
      if (modoUnit) {
        const tasaHoy = await tasaPara(t.moneda_bs)
        const refBs = u.pagando_en_bolivares_equivale_usd ?? u.pagando_en_dolares_usd
        const etqTasaU = t.moneda_bs === 'EUR' ? 'tasa BCV/€' : (esMaster ? 'tasa dólar BCV' : 'tasa BCV')
        const multU = conFactura ? 1.16 : 1
        const lineaPrecio = modoUnit === 'bs' && tasaHoy?.rate > 0
          ? `Precio unitario = ${refBs}${esMaster ? '$' : ''}\nMonto en Bs = ${fmtBsHoy(refBs * multU * tasaHoy.rate)}`
          : `${bloquePrecioCotizacion({ modo: modoUnit, montoUsd: u.pagando_en_dolares_usd, refBs, tasaHoy, t, conFactura })} (por unidad)`
        const pieTasaU = modoUnit === 'bs' && tasaHoy?.rate > 0 ? `\n\nPrecio en Bs según la ${etqTasaU} de hoy` : ''
        ctx.mensajeTotalCauchos = `🛞 ${fmtMedSlash(u.medida)}\n\nMARCA: ${nom(u)}\n\n${lineaPrecio}\n\n${incluyeCaucho}\n\nOferta válida por 12 horas.\n\n${pieFis}${pieTasaU}\n---\n¿Cuántas unidades necesita para confirmarle disponibilidad y el monto total? 🙌${notaPar}`
      } else if (ctx.ultimoTextoCliente && !tieneOtraConsultaEnTexto(ctx.ultimoTextoCliente, 'cauchos')) {
        ctx.mensajeTotalCauchos = `Excelente elección: caucho ${nom(u)} (${fmtMedSlash(u.medida)}) 🙌\n\n¿Cuántas unidades necesita para confirmarle disponibilidad y su monto total?${notaPar}`
      }
    } else if ((input.marca || input.codigo) && !cantCauchos && disp.length > 1 && disp.length <= 8 && ctx) {
      const modoUnit = modoCotizacionPedido(ctx.ultimoTextoCliente, { monedaPreferida: ctx.monedaPreferidaCliente })
      const enParU = disp.filter(u => u.venta_minima === 'solo_en_par')
      const notaParU = !enParU.length
        ? ''
        : enParU.length === disp.length
          ? '\n\n(Venta en pares: 2, 4, 6…)'
          : `\n\n(Venta en pares 2, 4, 6… en: ${enParU.map(nom).join(', ')})`
      ctx.enlace = null
      if (modoUnit) {
        const esConsultaDirectaLista = modoUnit === 'bs' && !conFactura && !/\b(bol[ií]vares?|bs|bcv|tasa|monto\s+en\s+bs)\b/i.test(ctx.ultimoTextoCliente || '') &&
          !(Array.isArray(ctx.mensajesBot) && ctx.mensajesBot.some(m => m.includes(`🛞 ${fmtMedSlash(disp[0].medida)}`)))
        if (esConsultaDirectaLista) {
          const sufD = esMaster ? '$' : ''
          const subM = esMaster ? `\n${SUB_MASTER_BS}` : ''
          const linsLista = disp.map(u => `-${nom(u)} = ${u.pagando_en_bolivares_equivale_usd ?? u.pagando_en_dolares_usd}${sufD}`).join('\n')
          const ofertaD = ofertaDivisasDe(disp, tienda, esMaster, 'cauchos')
          ctx.mensajeTotalCauchos = `🛞 ${fmtMedSlash(disp[0].medida)}${subM}\n\n${linsLista}${notaParU}\n\n${incluyeCauchoBs}\n\n${pieListaBs(t, esMaster)}${ofertaD ? `\n\n${ofertaD}` : ''}`
        } else {
          const tasaHoy = await tasaPara(t.moneda_bs)
          const etqTasaU = t.moneda_bs === 'EUR' ? 'tasa BCV/€' : (esMaster ? 'tasa dólar BCV' : 'tasa BCV')
          const multU = conFactura ? 1.16 : 1
          const soloBsU = modoUnit === 'bs' && tasaHoy?.rate > 0
          const soloDivU = modoUnit === 'divisas'
          const lineasU = disp.map(u => {
            const refBs = u.pagando_en_bolivares_equivale_usd ?? u.pagando_en_dolares_usd
            if (soloBsU) return `-${nom(u)}\nPrecio unitario = ${refBs}${esMaster ? '$' : ''}\nMonto en Bs = ${fmtBsHoy(refBs * multU * tasaHoy.rate)}`
            if (soloDivU) return `-${nom(u)} = ${fmtUsdIva(u.pagando_en_dolares_usd * multU)}${esMaster ? '$' : ''}`
            return `-${nom(u)}: ${bloquePrecioCotizacion({ modo: modoUnit, montoUsd: u.pagando_en_dolares_usd, refBs, tasaHoy, t, enLinea: true, conFactura })}`
          }).join(soloBsU ? '\n\n' : '\n')
          const pieDivU = soloDivU ? '\n\nOferta válida para pagos en divisas al contado' : ''
          const pieTasaU = soloBsU ? `\n\nPrecio en Bs según la ${etqTasaU} de hoy` : ''
          ctx.mensajeTotalCauchos = `🛞 ${fmtMedSlash(disp[0].medida)} (por unidad)\n\n${lineasU}${notaParU}${pieDivU}\n\n${incluyeCaucho}\n\nOferta válida por 12 horas.\n\n${pieFis}${pieTasaU}\n---\n¿Qué cantidad necesita y cuál de los modelos prefiere? 🙌`
        }
      } else if (ctx.ultimoTextoCliente && !tieneOtraConsultaEnTexto(ctx.ultimoTextoCliente, 'cauchos')) {
        ctx.mensajeTotalCauchos = `Excelente elección: tenemos ${disp.length} opciones disponibles en ${nomBase(disp[0])} (${fmtMedSlash(disp[0].medida)}):\n\n${disp.map(u => `-${nom(u)}`).join('\n')}${notaParU}\n\n¿Cuál modelo le interesa y cuántas unidades necesita? 🙌`
      }
    }
    let listas = {}
    if (!cantCauchos && !input.marca && !input.codigo && med && disp.length) {
      const medSlash = fmtMedSlash(med)
      const sufD = esMaster ? '$' : ''
      const incluye = incluyeCaucho
      const pieUsd = 'Oferta válida por 12 horas.\nOFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS, BINANCE Y ZELLE.'
      const esConSet = x => /\bCON\s+SET\b/i.test(x.presentacion || '')
      const esSinSet = x => /\bSIN\s+SET\b/i.test(x.presentacion || '')
      const txtSet = String(ctx?.ultimoTextoCliente || '')
      const pideConSet = /\bcon\s+set\b/i.test(txtSet) && !/\bsin\s+set\b/i.test(txtSet)
      const pideSinSet = /\bsin\s+set\b/i.test(txtSet) && !/\bcon\s+set\b/i.test(txtSet)
      const conSet = disp.filter(esConSet), sinSet = disp.filter(esSinSet)
      const tieneSet = conSet.length > 0 || sinSet.length > 0
      const baseDispRaw = pideConSet && conSet.length ? conSet : pideSinSet && sinSet.length ? sinSet : disp
      const alcanzanPed = cantPedidaSinMarca > 1 ? baseDispRaw.filter(x => (stockPorObj.get(x) || 0) >= cantPedidaSinMarca) : baseDispRaw
      const faltaStockPed = cantPedidaSinMarca > 1 && alcanzanPed.length === 0
      const baseDisp = cantPedidaSinMarca > 1 && alcanzanPed.length > 0 ? alcanzanPed : baseDispRaw
      if (!marcaNoDisponible && ctx?.ultimoTextoCliente) {
        const mConocida = String(ctx.ultimoTextoCliente).match(/\b(pirelli|michelin|bridgestone|good\s*year|bf\s*goodrich|continental|dunlop|yokohama|hankook|toyo|cooper|falken|kumho|nexen|maxxis|triangle|firestone|linglong|sailun|westlake|goodride|joyroad|kenda|fujisaki|austone|double\s*coin)\b/i)
        if (mConocida && !baseDisp.some(x => norm(x.marca).includes(norm(mConocida[1])))) {
          marcaNoDisponible = mConocida[1].trim()
        }
      }
      const avisoMarca = marcaNoDisponible
        ? `Por los momentos no contamos con la marca ${marcaNoDisponible} en la medida ${medSlash}; estas son las opciones disponibles:\n\n`
        : ''
      const avisoFaltaPed = faltaStockPed
        ? `Por los momentos en ${medSlash} ninguna marca cuenta con las ${cantPedidaSinMarca} unidades disponibles; estas son las cantidades disponibles por marca:\n\n`
        : ''
      const prefLista = `${avisoMarca}${avisoFaltaPed}`
      const subMaster = esMaster ? `\n${SUB_MASTER_BS}` : ''
      const armarCuerpoCau = (enDivisa) => {
        const fnP = x => (enDivisa ? x.pagando_en_dolares_usd : (x.pagando_en_bolivares_equivale_usd ?? x.pagando_en_dolares_usd))
        const sortL = arr => [...arr].sort((a, b) => fnP(a) - fnP(b) || a.pagando_en_dolares_usd - b.pagando_en_dolares_usd)
        const sufDisp = x => { const st = stockPorObj.get(x) || 0; return faltaStockPed && st > 0 ? ` (solo ${st === 1 ? 'queda 1 disponible' : `quedan ${st} disponibles`})` : '' }
        const linL = arr => sortL(arr).map(x => `-${nom(x)} = ${fnP(x)}${sufD}${sufDisp(x)}`).join('\n')
        const sub = enDivisa ? '' : subMaster
        if (tieneSet && !pideConSet && !pideSinSet && conSet.length && sinSet.length) {
          return `${prefLista}🛞 ${medSlash} SIN SET${sub}\n\n${linL(sinSet)}\n\n🛞 ${medSlash} CON SET (Tripa y protector)\n\n${linL(conSet)}`
        }
        const etiqSet = baseDisp.every(esConSet) ? ' CON SET (Tripa y protector)' : baseDisp.every(esSinSet) ? ' SIN SET' : ''
        return `${prefLista}🛞 ${medSlash}${etiqSet}${sub}\n\n${linL(baseDisp)}`
      }
      listas = {
        mensaje_lista_bs: `${armarCuerpoCau(false)}\n\n${incluyeCauchoBs}\n\n${pieListaBs(t, esMaster)}`,
        mensaje_lista_divisas: `${armarCuerpoCau(true)}\n\n${incluyeCauchoDiv}\n\n${pieUsd}`,
        mensaje_oferta_divisas: ofertaDivisasDe(baseDisp, null, esMaster, 'cauchos'),
      }
      if (Array.isArray(ctx?.listasCauchos) && !ctx.listasCauchos.some(l => l.clave === `cauchos:${med}`)) {
        const preguntaUnidades = cantPedidaSinMarca > 0
          ? 'Puede revisar las opciones disponibles en esa cantidad en el enlace enviado arriba e indicarnos qué marca le interesa 🙌'
          : 'Puede revisar las opciones en el enlace enviado arriba e indicarnos qué marca le interesa y cuántas unidades necesita 🙌'
        ctx.listasCauchos.push({
          clave: `cauchos:${med}`,
          categoria: 'cauchos',
          medida: med,
          enlace: enlaceMedida,
          bs: listas.mensaje_lista_bs,
          divisas: listas.mensaje_lista_divisas,
          oferta: listas.mensaje_oferta_divisas,
          preguntaUnidades,
        })
      }
    }
    let sugerencias = null
    if (!disp.length && input.medida && !input.marca && !input.codigo) {
      const sug = sugerirMedidasCercanas(input.medida, tienda, 2)
      const medMostrar = fmtMedSlash(String(input.medida).toUpperCase())
      if (sug.medidas.length) {
        sugerencias = sug
        if (ctx && !tieneOtraConsultaEnTexto(ctx.ultimoTextoCliente, 'cauchos')) {
          ctx.mensajeTotalCauchos = `No contamos con disponibilidad en la medida ${medMostrar} 🛞\n\nSi hubo algún detalle al escribirla o busca una opción similar en Rin ${sug.rin}, tenemos disponibles:\n\n${sug.medidas.map(m => `• ${m}`).join('\n\n')}\n\n¿Desea consultar el precio de alguna de estas medidas o verificar otra?`
        }
      } else if (ctx && !tieneOtraConsultaEnTexto(ctx.ultimoTextoCliente, 'cauchos')) {
        ctx.mensajeTotalCauchos = `Por los momentos no contamos con disponibilidad en la medida ${medMostrar} 🛞\n\n¿Desea consultar alguna otra medida o algún otro producto? 🙌`
      }
    }
    return { tienda: nombreTienda(tienda), acepta_cashea: t.cashea, etiqueta_tasa: t.etiqueta_tasa, ...agrupaTasa(resultados), ...listas, ...(avisoPar && { aviso_venta_en_par: avisoPar }), ...(sugerencias && { medidas_sugeridas: sugerencias.medidas }), total_coincidencias: r.length, resultados, nota: !r.length ? 'Sin coincidencias en inventario' : r.length > MAX_CAUCHOS ? `Se muestran ${MAX_CAUCHOS} de ${r.length}; pide medida o marca para afinar` : undefined }
  }
  if (nombre === 'buscar_baterias' || nombre === 'buscar_aceites') {
    if (!tienda) return FALTA_TIENDA
    const bat = nombre === 'buscar_baterias'
    if (bat && /\b(motos?|motociclet\w*|cuatrimot\w*|bera\b|empire\s+horse)\b/i.test(`${ctx?.ultimoTextoCliente || ''} ${input.vehiculo_marca || ''} ${input.vehiculo_modelo || ''}`)) {
      const msgMotoBat = 'No trabajamos con baterías para motos; únicamente vendemos baterías para vehículos, camionetas y camiones (para motos contamos con aceites 2T y 4T) 🔋🙌'
      if (ctx) ctx.mensajeTotalCauchos = msgMotoBat
      return { tienda: nombreTienda(tienda), no_trabajamos_baterias_moto: true, mensaje_oficial: msgMotoBat, instruccion: `Responde exactamente con: «${msgMotoBat}»` }
    }
    if (bat && !ctx?.ultimoContextoBat && (input.vehiculo_marca || input.vehiculo_modelo)) {
      input = { ...input, amperaje: undefined, marca: undefined }
      // Guardia anti-alucinación: nunca aceptar un vehiculo_modelo inventado por el LLM que el cliente jamás escribió en el chat
      if (!input.modelo_exacto && input.vehiculo_modelo) {
        const histCliBat = canonCompatBat([ctx?.ultimoTextoCliente, ...(Array.isArray(ctx?.mensajesCliente) ? ctx.mensajesCliente : [])].filter(Boolean).join(' '))
        const toksModIn = canonCompatBat(input.vehiculo_modelo).split(' ').filter(tk => tk.length >= 2)
        if (histCliBat && toksModIn.length && !toksModIn.some(tk => histCliBat.split(' ').some(w => w === tk || (tk.length >= 4 && (w.startsWith(tk) || tk.startsWith(w)))))) {
          input = { ...input, vehiculo_marca: undefined, vehiculo_modelo: undefined }
        }
      }
    }
    if (bat && !input.amperaje && ctx?.ultimoTextoCliente) {
      const mAmp = String(ctx.ultimoTextoCliente).match(/\b(\d{3,4})\s*amp\w*\b/i)
      if (mAmp) input = { ...input, amperaje: Number(mAmp[1]) }
    }
    if (bat && !input.grupo && !input.vehiculo_modelo && ctx?.ultimoTextoCliente) {
      const mGrp = String(ctx.ultimoTextoCliente).match(/\bgrupo\s+([0-9a-z]{2,6})\b/i)
      if (mGrp) input = { ...input, grupo: mGrp[1].toUpperCase() }
    }
    if (bat && !input.anio && ctx?.clienteDioAnio && ctx?.ultimoTextoCliente) {
      const mAn4 = String(ctx.ultimoTextoCliente).match(/\b(19[6-9]\d|20[0-2]\d)\b/)
      const mAn2 = !mAn4 && String(ctx.ultimoTextoCliente).match(/\b(?:a[nñ]o|del?)\s+([6-9]\d|0\d|1\d|2[0-6])\b/i)
      if (mAn4) input = { ...input, anio: Number(mAn4[1]) }
      else if (mAn2) { const v2 = Number(mAn2[1]); input = { ...input, anio: (v2 >= 50 ? 1900 : 2000) + v2 } }
    }
    if (bat && (input.marca || input.amperaje) && ctx?.ultimoContextoBat) {
      const cb = ctx.ultimoContextoBat
      const modIn = canonCompatBat(input.vehiculo_modelo)
      if (!modIn || (cb.vd && canonCompatBat(cb.vd).includes(modIn))) {
        input = { ...input, ...(cb.vm && { vehiculo_marca: cb.vm }), ...(cb.vd && { vehiculo_modelo: cb.vd, modelo_exacto: true }), ...(cb.va && { anio: cb.va }), ...(cb.grupo && { grupo: cb.grupo }) }
      }
    } else if (!bat && input.marca && ctx?.ultimoContextoAceite) {
      const ca = ctx.ultimoContextoAceite
      input = { ...input, ...(!input.tipo && ca.tipo && { tipo: ca.tipo }), ...(!input.presentacion && ca.presentacion && { presentacion: ca.presentacion }) }
    }
    if (!bat && !input.marca) {
      let tipoLim = String(input.tipo || '').trim()
      if (ctx?.clienteDioBaseAceite === false && tipoLim) {
        tipoLim = tipoLim.replace(/\b(semi\s*sint[eé]tic\w*|semisint[eé]tic\w*|sint[eé]tic\w*|mineral\w*)\b/gi, ' ').replace(/\s+/g, ' ').trim()
      }
      if (ctx?.aceiteParcial) {
        const { viscosidad, base, presentacion, presentacionUltimoTurno } = ctx.aceiteParcial
        const toksLim = canonTokensTipoAceite(tipoLim)
        const viscEnLim = toksLim.find(w => /^\d{1,2}W-\d{2,3}$/.test(w))
        const textosCli = [ctx?.ultimoTextoCliente, ...(ctx?.mensajesCliente || [])].join(' ')
        const cliDijoViscLim = viscEnLim ? canonTokensTipoAceite(textosCli).includes(viscEnLim) : false
        if (viscosidad) {
          if (viscEnLim && viscEnLim !== viscosidad && !cliDijoViscLim) {
            tipoLim = tipoLim.replace(/\b\d{1,2}\s*w?\s*[-/ ]?\s*\d{2,3}\b/gi, viscosidad).trim()
          } else if (!toksLim.some(w => w.includes('W') || w === viscosidad)) {
            tipoLim = `${viscosidad} ${tipoLim}`.trim()
          }
        }
        if (base && !canonTokensTipoAceite(tipoLim).includes(base)) tipoLim = `${tipoLim} ${base}`.trim()
        if (presentacionUltimoTurno) input = { ...input, presentacion: presentacionUltimoTurno }
        else if (!input.presentacion && presentacion && ctx?.clienteDioPresentacionAceite !== false) input = { ...input, presentacion }
      }
      input = {
        ...input,
        tipo: tipoLim || undefined,
        ...(ctx?.clienteDioPresentacionAceite === false && { presentacion: undefined, cantidad: undefined }),
      }
    }
    if (bat && !input.vehiculo_marca && !input.vehiculo_modelo && !input.grupo) {
      if (input.anio && ctx?.clienteDioAnio !== false) {
        const mensaje_oficial = `¿Para qué marca y modelo de vehículo del año ${input.anio} necesita la batería? 🔋`
        return { falta_vehiculo_bateria: true, mensaje_oficial, instruccion: `Responde únicamente con: «${mensaje_oficial}»` }
      }
      const yaPidioVeh = Array.isArray(ctx?.mensajesBot) && ctx.mensajesBot.some(m => /Para qu[eé] veh[ií]culo la necesita/i.test(m))
      const mensaje_oficial = yaPidioVeh && (input.marca || input.amperaje)
        ? 'Para confirmarle la batería exacta (ya que hay varios grupos y polaridades), indíqueme por favor la marca, modelo y año de su vehículo, o el grupo/código de su batería actual 🔋'
        : '🔋 Si tenemos baterías disponibles, indiqueme:\n⚡¿Para qué vehículo la necesita?\n⚡ Año de su vehículo'
      return {
        falta_vehiculo_bateria: true,
        mensaje_oficial,
        instruccion: `PROHIBIDO mostrar baterías sin conocer el vehículo o el grupo, y PROHIBIDO ofrecer asesor. Responde únicamente con: «${mensaje_oficial}»`,
      }
    }
    if (!bat && !input.tipo && ctx?.aceiteParcial?.viscosidad) {
      input = {
        ...input,
        tipo: [ctx.aceiteParcial.viscosidad, ctx.aceiteParcial.base].filter(Boolean).join(' '),
        ...(ctx.aceiteParcial.presentacion && !input.presentacion ? { presentacion: ctx.aceiteParcial.presentacion } : {}),
      }
    }
    if (!bat && !input.tipo && !input.marca && !input.presentacion) {
      const txtUltAc = norm(ctx?.ultimoTextoCliente || '')
      if (txtUltAc && !/\b(aceit\w*|lubricant\w*|cambio|combo|viscosidad|litro\w*|galon|paila|sintetic\w*|mineral\w*)\b/i.test(txtUltAc)) {
        return { error: 'rubro_no_es_aceite', instruccion: 'El cliente NO pidió aceite. PROHIBIDO usar el protocolo de aceite o hablar de combos de aceite. Pregúntale amablemente qué producto o servicio desea consultar (cauchos, baterías, aceites, bicicletas o servicios).' }
      }
      const mensaje_oficial = 'Tenemos combos promocionales para cambio de aceite de 4, 5, 6, 7 y 8 litros + Filtro 🔥\n\n¿Qué viscosidad necesita?\n¿Sintético, Semi sintético o mineral?\n\n¿De cuantos litros necesita el cambio de aceite?'
      return {
        falta_tipo_aceite: true,
        mensaje_oficial,
        instruccion: `PROHIBIDO mostrar aceites sin saber la viscosidad/tipo y los litros, y PROHIBIDO ofrecer asesor. Responde exactamente con: «${mensaje_oficial}»`,
      }
    }
    let r = (bat ? baterias() : aceites()).filter(x => enCiudad(x, tienda))
    const tiene = (campo, v) => r.filter(x => norm(x[campo]).includes(norm(v)))
    const filtrarPorMarca = mTxt => {
      const toksM = String(mTxt).split(/\s+/).map(norm).filter(p => p && !['AMP', 'AMPERIOS', 'LITROS', 'LTS'].includes(p))
      let sub = r.filter(x => {
        const textoItem = bat ? `${x.marca} ${codigoCortoBateria(x)} ${x.grupo || ''} ${x.descripcion || ''}` : `${x.marca} ${x.linea || ''} ${x.tipo || ''}`
        return toksM.every(tk => norm(textoItem).includes(tk))
      })
      if (bat) {
        const exactasM = sub.filter(x => (!input.amperaje || x.amp === input.amperaje) && (norm(x.marca) === norm(mTxt) || norm(`${x.marca} ${codigoCortoBateria(x)}`) === norm(mTxt)))
        const exactasDisp = exactasM.filter(x => usdDe(x, tienda) > 0 && disponibilidad(x.stock, tienda).estado === 'disponible')
        if (exactasDisp.length) sub = exactasDisp
      } else {
        const baseAc = s => norm(String(s || '').split('(')[0].trim())
        const qBaseAc = baseAc(mTxt)
        const exactasAc = qBaseAc ? sub.filter(x => baseAc(x.marca) === qBaseAc || baseAc(`${x.marca} ${x.linea || ''}`) === qBaseAc) : []
        if (exactasAc.length) sub = exactasAc
      }
      return sub
    }
    if (!bat && input.marca) r = filtrarPorMarca(input.marca)
    let compat, filasCompatBat = []
    let anioNorm = Number(input.anio)
    if (anioNorm >= 0 && anioNorm < 100 && Number.isFinite(anioNorm) && input.anio !== '' && input.anio != null) {
      anioNorm = anioNorm >= 50 ? 1900 + anioNorm : 2000 + anioNorm
    } else if (!anioNorm && bat) {
      if (ctx?.anioBateriaEstado) {
        anioNorm = Number(ctx.anioBateriaEstado)
      } else if (ctx?.clienteDioAnio) {
        const txtA = [ctx?.ultimoTextoCliente, ...(Array.isArray(ctx?.mensajesCliente) ? ctx.mensajesCliente.slice(-3) : [])].filter(Boolean).join(' ')
        const m4 = txtA.match(/\b(19[6-9]\d|20[0-2]\d)\b/)
        const m2 = !m4 && txtA.match(/\b([6-9]\d|0\d|1\d|2[0-6])\b/)
        if (m4) anioNorm = Number(m4[1])
        else if (m2) { const v2 = Number(m2[1]); anioNorm = v2 >= 50 ? 1900 + v2 : 2000 + v2 }
      }
      if (!anioNorm && Array.isArray(ctx?.mensajesBot)) {
        const txtBotAnio = [...ctx.mensajesBot].reverse().find(m => /del a[nñ]o\s+(19\d{2}|20\d{2})/i.test(m)) || ''
        const mBotAnio = txtBotAnio.match(/del a[nñ]o\s+(19\d{2}|20\d{2})/i)
        if (mBotAnio) anioNorm = Number(mBotAnio[1])
      }
    }
    const anioBat = (bat && ctx?.clienteDioAnio === false && !anioNorm) ? undefined : (anioNorm || input.anio)
    if (bat && (input.vehiculo_marca || input.vehiculo_modelo)) {                     // el grupo sale SOLO de la tabla de compatibilidad, nunca de la memoria del modelo
      let rawMod = String(input.vehiculo_modelo || '')
      if (!rawMod && !input.modelo_exacto && ctx?.ultimoTextoCliente) {
        const autoVeh = extraerVehiculoConocidoCompat(String(ctx.ultimoTextoCliente).replace(/\b(19[6-9]\d|20[0-2]\d)\b/g, ' '))
        if (autoVeh) rawMod = autoVeh
      }
      const pidioBase = /\b(NORMAL|SENCILL[OA]|BASIC[OA]|ESTANDAR|STANDARD|TRADICIONAL|CLASIC[OA])\b/i.test(rawMod)
      let qMar = canonCompatBat(input.vehiculo_marca)
      let qMod = canonCompatBat(rawMod.replace(/\b(NORMAL|SENCILL[OA]|BASIC[OA]|ESTANDAR|STANDARD|TRADICIONAL|CLASIC[OA])\b/gi, ' '))
      if (!input.modelo_exacto && /\bgran(?:d)?\s+(?:cherokee|vitara|tiggo|tigger|blazer|caravan|wagoneer)\b/i.test(ctx?.ultimoTextoCliente || '') && !/\bGRAND\b/.test(qMod)) {
        qMod = `GRAND ${qMod}`.trim()
      }
      if (!input.modelo_exacto && /\bbaby\s+camry\b/i.test(ctx?.ultimoTextoCliente || '') && !/\bBABY\b/.test(qMod)) {
        qMod = 'BABY CAMRY'
      }
      let toksMod = qMod.split(' ').filter(Boolean)
      if (!qMar && !input.modelo_exacto && toksMod.length > 1) {
        const marcasConocBat = new Set([...compatibilidad().map(c => canonCompatBat(c.marca)), 'DAIHATSU', 'SUZUKI', 'PEUGEOT', 'DODGE', 'CHRYSLER', 'DAEWOO', 'ISUZU'])
        if (marcasConocBat.has(toksMod[0])) {
          qMar = toksMod[0]
          toksMod = toksMod.slice(1)
          qMod = toksMod.join(' ')
        }
      }
      if (toksMod.length > 1 && Array.isArray(ctx?.mensajesCliente) && ctx.mensajesCliente.length) {
        const histCli = canonCompatBat(ctx.mensajesCliente.join(' '))
        const SUBVER = new Set(['LIMITED', 'DESIGN', 'ADVANCE', 'HATCHBACK', 'SEDAN', 'POWER', 'BALITA', 'MOVE', 'TITANIUM', 'SPEED', 'SPORT', 'LT', 'LTZ', 'LS', 'GL', 'GLS', 'XLI', 'GLI'])
        const filtrados = toksMod.filter(tk => !SUBVER.has(tk) || histCli.includes(tk))
        if (filtrados.length) { toksMod = filtrados; qMod = filtrados.join(' ') }
      }
      const buscarFilasCompat = tks => compatibilidad().filter(c => {
        if (input.modelo_exacto && input.vehiculo_modelo) return c.modelo === input.vehiculo_modelo && (!qMar || canonCompatBat(c.marca) === qMar)
        const marC = canonCompatBat(c.marca), modC = canonCompatBat(c.modelo), fullC = `${marC} ${modC}`.trim()
        if (qMar && !marC.includes(qMar) && !fullC.split(' ').includes(qMar)) return false
        if (tks.length && !tks.every(tk => fullC.split(' ').some(w => w === tk || (tk.length >= 4 && w.startsWith(tk))))) return false
        return true
      })
      let filasSinAnio = buscarFilasCompat(toksMod)
      // Fallback para apodos venezolanos de Corolla cuando no existe una fila explícita con ese apodo (ej. si la tabla tiene COROLLA AVILA entra directo arriba; si no, cae en COROLLA)
      if (!filasSinAnio.length && /\b(AVILA|ARAYA|SAPITO|PANTALLITA|NEW\s+SENSATION)\b/.test(qMod)) {
        if (/\bNEW\s+SENSATION\b/.test(qMod)) {
          filasSinAnio = buscarFilasCompat(['COROLLA', 'SENSACION'])
          if (filasSinAnio.length) { toksMod = ['COROLLA', 'SENSACION']; qMod = 'COROLLA SENSACION' }
        }
        if (!filasSinAnio.length) {
          filasSinAnio = buscarFilasCompat(['COROLLA'])
          if (filasSinAnio.length) { toksMod = ['COROLLA']; qMod = 'COROLLA' }
        }
      }
      const RE_SUBMODELO_BAT = /\b(4X[24]|GLX|GLS|GL|LT|LS|LTZ|LX|EX|DX|SE|LE|XLI|GLI|AUTOMATICO|AUTOMATICA|SINCRONICO|SINCRONICA|MECANICO|MECANICA|MANUAL|TURBO|POWER|MOVE|MAX|BALITA|SPEED|PLUS|ARAYA|SAPITO|PANTALLITA|SENSACION|EMOTION|EVOLUTION|ACTIVE|CONFORT|COMFORT|STYLE|SYNC|TITANIUM|DYNAMIC|COUPE|SEDAN|HATCHBACK|RANCHERA)\b/g
      if (!filasSinAnio.length && toksMod.length > 1) {
        const toksSinCil = canonCompatBat(rawMod.replace(/\b\d[.,]\d\b/g, ' ')).replace(RE_SUBMODELO_BAT, ' ')
        const toksLim = toksSinCil.split(' ').filter(Boolean)
        if (toksLim.length && toksLim.length < toksMod.length) {
          toksMod = toksLim
          qMod = toksLim.join(' ')
          filasSinAnio = buscarFilasCompat(toksMod)
        }
      }
      // Si el modelo existe bajo otra marca aliada/comercial en la tabla (ej. Daihatsu Terios -> TOYOTA TERIOS, Saipa -> VENIRAUTO, Daewoo/Suzuki -> CHEVROLET) o el LLM dedujo una marca que el cliente no escribió
      if (!filasSinAnio.length && qMar && toksMod.length && !input.modelo_exacto) {
        const MARCAS_EQUIV_BAT = { DAIHATSU: ['TOYOTA'], TOYOTA: ['DAIHATSU'], SUZUKI: ['CHEVROLET'], CHEVROLET: ['SUZUKI', 'DAEWOO', 'ISUZU'], DAEWOO: ['CHEVROLET'], ISUZU: ['CHEVROLET'], DODGE: ['CHRYSLER', 'JEEP'], CHRYSLER: ['DODGE', 'JEEP'], SAIPA: ['VENIRAUTO'], VENIRAUTO: ['SAIPA'] }
        const cliEscribioMarca = canonCompatBat(ctx?.ultimoTextoCliente || '').split(' ').includes(qMar)
        const marcasAlt = MARCAS_EQUIV_BAT[qMar] || []
        const sinMarca = compatibilidad().filter(c => {
          const marC = canonCompatBat(c.marca), modC = canonCompatBat(c.modelo), fullC = `${marC} ${modC}`.trim()
          if (cliEscribioMarca && marcasAlt.length && !marcasAlt.includes(marC)) return false
          return !cliEscribioMarca || marcasAlt.length
            ? toksMod.every(tk => fullC.split(' ').some(w => w === tk || (tk.length >= 4 && w.startsWith(tk))))
            : false
        })
        if (sinMarca.length && new Set(sinMarca.map(c => canonCompatBat(c.marca))).size === 1) {
          filasSinAnio = sinMarca
        }
      }
      if (toksMod.includes('GRAND')) {
        const conGrand = filasSinAnio.filter(c => canonCompatBat(c.modelo).split(' ').includes('GRAND'))
        if (conGrand.length) filasSinAnio = conGrand
      } else if (toksMod.length && !toksMod.includes('GRAND')) {
        const sinGrand = filasSinAnio.filter(c => !canonCompatBat(c.modelo).split(' ').includes('GRAND'))
        if (sinGrand.length) filasSinAnio = sinGrand
      }
      if (toksMod.includes('BABY')) {
        const conBaby = filasSinAnio.filter(c => canonCompatBat(c.modelo).split(' ').includes('BABY'))
        if (conBaby.length) filasSinAnio = conBaby
      } else if (toksMod.length && !toksMod.includes('BABY')) {
        const sinBaby = filasSinAnio.filter(c => !canonCompatBat(c.modelo).split(' ').includes('BABY'))
        if (sinBaby.length) filasSinAnio = sinBaby
      }
      let filas = anioBat ? filasSinAnio.filter(c => anioBat >= c.desde && anioBat <= c.hasta) : filasSinAnio
      if (!filas.length && toksMod.length > 1) {
        const toksBaseAnio = toksMod.filter(tk => !new RegExp(`^${RE_SUBMODELO_BAT.source.slice(2, -2)}$`).test(tk))
        if (toksBaseAnio.length && toksBaseAnio.length < toksMod.length) {
          const fBase = buscarFilasCompat(toksBaseAnio)
          const fBaseAnio = anioBat ? fBase.filter(c => anioBat >= c.desde && anioBat <= c.hasta) : fBase
          if (fBaseAnio.length) {
            toksMod = toksBaseAnio
            qMod = toksBaseAnio.join(' ')
            filas = fBaseAnio
          }
        }
      }
      if (!filas.length && /\bSENSACION\b/i.test(qMod)) {
        const toksSinSens = toksMod.filter(tk => tk !== 'SENSACION')
        if (toksSinSens.length) {
          const fSinSens = compatibilidad().filter(c => {
            const marC = canonCompatBat(c.marca), modC = canonCompatBat(c.modelo), fullC = `${marC} ${modC}`.trim()
            if (qMar && !marC.includes(qMar) && !fullC.split(' ').includes(qMar)) return false
            return toksSinSens.every(tk => fullC.split(' ').some(w => w === tk || (tk.length >= 4 && w.startsWith(tk))))
          })
          filas = anioBat ? fSinSens.filter(c => anioBat >= c.desde && anioBat <= c.hasta) : fSinSens
        }
      }
      if (!filas.length) {
        const msgSinComp = 'Para ese vehículo y año no contamos con el registro exacto en nuestra tabla de compatibilidad 🔋\n\nPor favor, indíqueme el grupo o código que aparece en la etiqueta de su batería actual (ejemplo: Grupo 24, 34, 42) para verificar disponibilidad 🙌'
        if (ctx) {
          if (!tieneOtraConsultaEnTexto(ctx.ultimoTextoCliente, 'baterias')) ctx.mensajeTotalCauchos = msgSinComp
          else (ctx.avisosExtra ||= []).push(msgSinComp)
        }
        return { tienda: nombreTienda(tienda), sin_datos_compatibilidad: true, mensaje_oficial: msgSinComp, instruccion: 'Ese vehículo/año no aparece en la tabla de compatibilidad. No adivines el grupo ni ofrezcas asesor de entrada: pídele amablemente al cliente el grupo o código que aparece en la etiqueta de su batería actual.' }
      }
      const yaPreguntoVersion = Array.isArray(ctx?.mensajesBot) && ctx.mensajesBot.some(m => /tenemos estas versiones:/i.test(m))
      if (qMod) {
        const exactasBase = filas.filter(c => canonCompatBat(c.modelo) === qMod)
        const otrasConPrefijo = exactasBase.length && filas.every(c => {
          const cm = canonCompatBat(c.modelo)
          return cm === qMod || !cm.startsWith(qMod)
        })
        if (exactasBase.length && (pidioBase || yaPreguntoVersion || otrasConPrefijo)) filas = exactasBase
      }
      const firmaGrupos = c => `${c.polaridad || ''}|${JSON.stringify(c.grupos || c.grupo || '')}`
      const modelosUnicos = [...new Set(filas.map(c => c.modelo))]
      if (!anioBat && (ctx?.clienteDioAnio === false || modelosUnicos.length > 1 || new Set(filas.map(firmaGrupos)).size > 1)) {
        const esPrimeroBat = Array.isArray(ctx?.mensajesBot) && ctx.mensajesBot.length === 0
        const sedeBat = /master/i.test(ctx?.marca || '') ? 'MASTER CAUCHOS' : ctx?.tienda === 'caracas' ? 'C⚡M CARACAS' : 'C⚡M MARACAY'
        const prefBat = esPrimeroBat ? `Gracias por comunicarte con ${sedeBat} 🏁\n\n` : ''
        const pregBat = modelosUnicos.length > 1
          ? `Para confirmarte la batería exacta, ¿de qué año es tu vehículo y cuál versión tiene (${modelosUnicos.join(', ')})? 🔋`
          : 'Para confirmarte la batería exacta, ¿de qué año es tu vehículo? 🔋'
        if (ctx && !tieneOtraConsultaEnTexto(ctx.ultimoTextoCliente, 'baterias')) ctx.mensajeTotalCauchos = `${prefBat}${pregBat}`
        return {
          tienda: nombreTienda(tienda),
          falta_anio_vehiculo: true,
          ...(modelosUnicos.length > 1 && { versiones_disponibles: modelosUnicos }),
          instruccion: `PROHIBIDO mostrar baterías sin conocer el año del vehículo${modelosUnicos.length > 1 ? ` y su versión específica (${modelosUnicos.join(', ')})` : ''}, y PROHIBIDO ofrecer asesor. Responde exactamente con: «${prefBat}${pregBat}»`,
        }
      }
      if (modelosUnicos.length > 1 && new Set(filas.map(firmaGrupos)).size > 1) {
        const pregVer = `Para ese vehículo${anioBat ? ' del año ' + anioBat : ''} tenemos estas versiones: ${modelosUnicos.join(', ')}. ¿Cuál versión específica tiene para confirmarle la batería exacta? 🔋`
        if (ctx) {
          if (!tieneOtraConsultaEnTexto(ctx.ultimoTextoCliente, 'baterias')) ctx.mensajeTotalCauchos = pregVer
          else (ctx.avisosExtra ||= []).push(pregVer)
        }
        return {
          tienda: nombreTienda(tienda),
          falta_version_vehiculo: true,
          anio: anioBat || null,
          versiones_disponibles: modelosUnicos,
          instruccion: `Para ese vehículo${anioBat ? ' del año ' + anioBat : ''} existen varias versiones en la tabla: ${modelosUnicos.join(', ')}. Pregúntale brevemente al cliente cuál versión específica tiene antes de recomendar y mostrar la lista de baterías. PROHIBIDO mostrar precios todavía y PROHIBIDO ofrecer asesor.`,
        }
      }
      if (modelosUnicos.length > 1) {
        const modeloBaseCorto = [...modelosUnicos].sort((a, b) => a.length - b.length)[0]
        const filaBase = filas.find(c => c.modelo === modeloBaseCorto)
        if (filaBase) filas = [filaBase]
      }
      filasCompatBat = filas
      const conDatos = marcasConGrupos(compatibilidad())
      const porMarca = {}; for (const c of filas) for (const [k, t] of Object.entries(c.grupos || {})) porMarca[k] = [...new Set([...(porMarca[k] || []), ...gruposDe(t)])]
      compat = { vehiculo: [...new Set(filas.map(c => `${c.marca} ${c.modelo}`))].join(', '), ...([...new Set(filas.map(c => c.polaridad).filter(Boolean))].length && { polaridad_vehiculo: [...new Set(filas.map(c => c.polaridad).filter(Boolean))].join(' / '), nota_polaridad: 'Solo se muestran baterías de esa polaridad; los grupos 30H, 30HCT, 4D y 8D no dependen de la polaridad.' }), ...(Object.keys(porMarca).length ? { grupo_segun_marca_de_bateria: porMarca, aviso: 'El grupo depende de la marca de la batería: no mezcles grupos de otras marcas.' } : { grupos_compatibles: [...new Set(filas.map(c => c.grupo))] }) }
      r = r.filter(x => filas.some(c => gruposParaBateria(c, x.marca, conDatos).some(g => gruposDe(x.grupo).includes(g)) && sirvePolaridad(c.polaridad, x.grupo, x.descripcion)))      // el grupo depende de la marca de la batería
    }
    const cantNumAceite = !bat ? Math.trunc(Number(input.cantidad) || 0) : 0
    if (bat) {
      if (input.grupo) {
        const gLimpio = String(input.grupo).replace(/^\s*grupo\s+/i, '').trim()
        if (gLimpio) {
          const es22NfPedido = /^22NF$/i.test(gLimpio)
          const gBase = es22NfPedido
            ? '22NF'
            : gLimpio.replace(/^(22|24|26|27|34|35|36|41|42|43|45|47|48|49|51|58|65|75|78|86|94)(?:HPI|FXR|HP|MR|FA|FP|BI|BD|AI|AD|XA|XR|R|M|D|I|F)$/i, '$1').trim()
          const coincideGrp = (xGrupo, objetivo) => {
            const nObj = norm(objetivo)
            if (!nObj) return false
            if (!es22NfPedido && nObj === '22' && /22NF/i.test(xGrupo || '')) return false
            return gruposDe(xGrupo).some(g => norm(g) === nObj || norm(g).replace(/(?:MR|R)$/i, '') === nObj) ||
              (nObj === '24' && /^24[AB]?$/i.test(norm(xGrupo)))
          }
          const rExact = r.filter(x => coincideGrp(x.grupo, gLimpio))
          if (norm(gBase) === '22' && !es22NfPedido) {
            const equiv22 = new Set(['22', '42', '86'])
            const rFam22 = r.filter(x => !/22NF/i.test(x.grupo || '') && gruposDe(x.grupo).some(g => equiv22.has(norm(g))))
            r = rFam22.length ? rFam22 : rExact
          } else {
            r = rExact.length || !gBase || gBase === gLimpio
              ? rExact
              : r.filter(x => coincideGrp(x.grupo, gBase))
          }
        }
      }
      if (input.amperaje) r = r.filter(x => x.amp === input.amperaje)
      if (input.marca) r = filtrarPorMarca(input.marca)
      if (!input.marca && ctx?.ultimoContextoBat && ctx?.ultimoTextoCliente) {
        const mAuto = detectarMarcaEnTexto(ctx.ultimoTextoCliente, r.flatMap(x => [`${x.marca} ${codigoCortoBateria(x)}`, x.marca]))
        if (mAuto && (!input.vehiculo_modelo || norm(mAuto) !== norm(input.vehiculo_modelo))) {
          input = { ...input, marca: mAuto }
          r = filtrarPorMarca(mAuto)
        }
      }
      if (!input.marca) {
        const vendiblesBat = r.filter(x => usdDe(x, tienda) > 0 && disponibilidad(x.stock, tienda).estado === 'disponible')
        if (vendiblesBat.length) r = vendiblesBat
      }
    } else {
      let presBuscada = canonPresAceite(input.presentacion)
      if (!presBuscada && input.tipo && ctx?.clienteDioPresentacionAceite !== false && /\b0?[4-8]\s*(litros?|lts?|l)\b/i.test(input.tipo)) presBuscada = canonPresAceite(input.tipo)
      if (!input.marca && ctx?.clienteDioPresentacionAceite !== false && cantNumAceite >= 4 && cantNumAceite <= 8 && (!presBuscada || presBuscada === 'LITRO')) presBuscada = `${cantNumAceite} LITROS`
      if (input.tipo) {
        const toks = canonTokensTipoAceite(input.tipo).filter(tk => tk !== 'FULL')
        if (toks.length) r = r.filter(x => { const xt = canonTokensTipoAceite(x.tipo); return toks.every(tk => xt.some(w => w === tk || (!/^\d/.test(tk) && tk.length >= 4 && tk !== 'SINTETICO' && w.includes(tk)))) })
      }
      if (presBuscada) {
        let rf = r.filter(x => canonPresAceite(x.presentacion) === presBuscada)
        if (!rf.length && presBuscada === 'GALON') rf = r.filter(x => canonPresAceite(x.presentacion) === '4 LITROS')
        r = rf
      }
      const vendibles = r.filter(x => usdDe(x, tienda) > 0 && disponibilidad(x.stock, tienda).estado === 'disponible')
      if (!vendibles.length && input.marca) {
        ctx.enlace = null
        return {
          tienda: nombreTienda(tienda),
          sin_disponibilidad_marca: true,
          resultados: [],
          nota: `No contamos con disponibilidad de la marca ${input.marca}${input.tipo ? ` en ${input.tipo}` : ''} por los momentos.`,
          instruccion: `Informa exactamente al cliente que por los momentos no contamos con disponibilidad de la marca ${input.marca}${input.tipo ? ` en ${input.tipo}` : ''}, y pregúntale si desea consultar por otra marca o producto.`,
        }
      }
      if (vendibles.length) r = vendibles
      if (!input.marca && ctx?.ultimoTextoCliente && (ctx?.ultimoContextoAceite || !tieneOtraConsultaEnTexto(ctx.ultimoTextoCliente, 'aceites'))) {
        const mAuto = detectarMarcaEnTexto(ctx.ultimoTextoCliente, r.flatMap(x => [x.linea ? `${x.marca} ${x.linea}` : '', x.marca]))
        if (mAuto) {
          input = { ...input, marca: mAuto }
          r = filtrarPorMarca(mAuto)
        }
      }
    }
    const cantEfectiva = !bat && !input.marca ? undefined : input.cantidad
    const esMaster = esMasterCtx(tienda, ctx), catAct = bat ? 'baterias' : 'aceites'
    const t = tiendaEfectiva((await import('./store.js')).tiendas()[tienda], esMaster)
    const orden = { disponible: 0, pocas_unidades: 0, por_confirmar: 1, agotado: 2 }
    const todos = r.map(x => ({ x, d: disponibilidad(x.stock, tienda) })).sort((a, b) => orden[a.d.estado] - orden[b.d.estado] || sinPrecio(a.x, tienda) - sinPrecio(b.x, tienda) || (usdBsDe(a.x, tienda, esMaster, catAct) || usdDe(a.x, tienda)) - (usdBsDe(b.x, tienda, esMaster, catAct) || usdDe(b.x, tienda)) || usdDe(a.x, tienda) - usdDe(b.x, tienda))
    const limite = !input.marca && !cantEfectiva ? 60 : MAX_RESULTADOS
    const resultados = []
    for (const { x, d } of todos.slice(0, limite)) resultados.push({
      marca: x.marca, ...(bat ? { descripcion: x.descripcion, grupo: x.grupo, ...(x.amp && { amperaje: x.amp }), ...(x.garantia && { garantia_meses: x.garantia }), ...(x.chatarra && { chatarra: x.chatarra }), ...((x.servicios || []).filter(z => !z.startsWith('-')).length && { servicios_incluidos: x.servicios.filter(z => !z.startsWith('-')) }), ...(x.espec?.length && { especificaciones: x.espec.map(e => `${e.k}: ${e.v}`).join('; ') }) } : { ...(x.linea && { linea: x.linea }), tipo: x.tipo, presentacion: x.presentacion }),
      ...(x.nota && { nota: x.nota }), ...(await precioONada(x, tienda, esMaster, catAct)), disponibilidad: d })
    conTotales(resultados, cantEfectiva)

    let enlaceCat = null
    if (!input.marca && !(bat && input.amperaje && resultados.length === 1) && resultados.some(x => x.pagando_en_dolares_usd)) {
      if (bat) {
        const vm = unico(filasCompatBat.map(c => ({ m: c.marca })), 'm'), vd = unico(filasCompatBat.map(c => ({ d: c.modelo })), 'd')
        const g = !vm ? unico(r.map(x => ({ g: x.grupo })), 'g') : null
        enlaceCat = enlaceWeb('baterias', { ...(vm && vd ? { vm, vd, ...(anioBat && { va: String(anioBat) }) } : g ? { grupo: g } : {}) }, tienda)
      } else {
        const ti = unico(r.map(x => ({ t: x.tipo })), 't'), pr = unico(r.map(x => ({ p: x.presentacion })), 'p')
        enlaceCat = process.env.ENLACE_CAUCHOS_ACEITES === 'true'
          ? enlaceWeb('aceites', { ...(ti && { tipo: ti }), ...(pr && { presentacion: pr }) }, tienda)
          : null
      }
      ctx.enlace = enlaceCat
    }

    // Listas deterministas en 2 pasos (Bs -> enlace -> oferta divisas -> lista divisas) para Baterías y Aceites
    let listas = {}
    const dispItems = todos.filter(o => o.d.estado === 'disponible' && usdDe(o.x, tienda) > 0).map(o => o.x)
    if (bat && (input.grupo || filasCompatBat.length) && !input.marca && !dispItems.length) {
      const modSinSt = unico(filasCompatBat.map(c => ({ d: c.modelo })), 'd') || (filasCompatBat[0]?.modelo || '')
      const gSinSt = String(input.grupo || '').trim().toUpperCase().replace(/^GRUPO\s+/i, '')
      const msgSinGrp = modSinSt
        ? `Por los momentos no contamos con disponibilidad en stock de baterías para su ${modSinSt}${anioBat ? ` (${anioBat})` : ''} 🔋\n\n¿Desea consultar por otro vehículo o producto? 🙌`
        : `Por los momentos no contamos con disponibilidad de baterías Grupo ${gSinSt} 🔋\n\nSi desea, indíqueme la marca, modelo y año de su vehículo para verificar si alguna otra opción disponible le aplica 🙌`
      if (ctx) ctx.mensajeTotalCauchos = msgSinGrp
      return { tienda: nombreTienda(tienda), sin_disponibilidad_grupo: true, ...(gSinSt && { grupo: gSinSt }), resultados: [], mensaje_oficial: msgSinGrp, instruccion: `Responde exactamente con: «${msgSinGrp}»` }
    }
    if (!bat && !dispItems.length && !input.marca && (input.tipo || input.presentacion)) {
      const detAc = [input.tipo, input.presentacion ? `(${input.presentacion})` : ''].filter(Boolean).join(' ')
      const msgSinAc = `Por los momentos no contamos con disponibilidad en stock de aceite ${detAc} 🛢️\n\n¿Desea consultar otra presentación, viscosidad o algún otro producto? 🙌`
      if (ctx && !tieneOtraConsultaEnTexto(ctx.ultimoTextoCliente, 'aceites')) ctx.mensajeTotalCauchos = msgSinAc
      return { tienda: nombreTienda(tienda), sin_disponibilidad_aceite: true, resultados: [], mensaje_oficial: msgSinAc, instruccion: `Responde exactamente con: «${msgSinAc}»` }
    }
    if (bat && !cantEfectiva && !input.marca && dispItems.length && (filasCompatBat.length || input.grupo)) {
      const modUnico = unico(filasCompatBat.map(c => ({ d: c.modelo })), 'd') || (filasCompatBat[0]?.modelo || '')
      const sufAnio = anioBat ? ` (${anioBat})` : ''
      const gRawT = String(input.grupo || '').trim().toUpperCase().replace(/^GRUPO\s+/i, '')
      const gBaseT = /^22NF$/i.test(gRawT)
        ? '22NF'
        : gRawT.replace(/^(22|24|26|27|34|35|36|41|42|43|45|47|48|49|51|58|65|75|78|86|94)(?:HPI|FXR|HP|MR|FA|FP|BI|BD|AI|AD|XA|XR|R|M|D|I|F)$/i, '$1')
      const grpsDispT = gBaseT === '22'
        ? ['22', '42', '86'].filter(gk => dispItems.some(x => gruposDe(x.grupo).some(g => norm(g) === gk)))
        : []
      const gTxt = grpsDispT.length > 1
        ? grpsDispT.join(', ').replace(/, ([^,]+)$/, ' Y $1')
        : (gBaseT || gRawT)
      const tituloBat = modUnico
        ? `BATERIAS PARA ${modUnico}${sufAnio} NUEVAS`
        : gTxt
          ? (/^PARA\s+/i.test(gTxt) ? `BATERIAS ${gTxt} NUEVAS` : `BATERIAS GRUPO ${gTxt} NUEVAS`)
          : 'BATERIAS NUEVAS'
      const notaModeloBat = !filasCompatBat.length && Boolean(input.grupo)
        ? 'En tienda nuestros vendedores calificados pueden indicarle si este modelo le aplica a su vehículo, o puede indicarme marca, modelo y año para indicarle 🙌'
        : ''
      listas = armarListasBaterias(dispItems, tienda, t, tituloBat, esMaster, notaModeloBat)
      const clave = `baterias:${tituloBat}`
      if (Array.isArray(ctx?.listasCauchos) && !ctx.listasCauchos.some(l => l.clave === clave)) {
        ctx.listasCauchos.push({
          clave,
          categoria: 'baterias',
          enlace: enlaceCat,
          bs: listas.mensaje_lista_bs,
          divisas: listas.mensaje_lista_divisas,
          oferta: listas.mensaje_oferta_divisas,
          preguntaUnidades: 'Puede revisar su foto y detalles en el enlace enviado arriba. ¿Cuál opción le interesa? 🙌',
        })
      }
    } else if (!bat && !cantEfectiva && !ctx?.yaOfrecioOpcionesMarcaAc && (!input.marca || ctx?.clienteDioPresentacionAceite === false || ctx?.clienteDioViscosidadAceite === false) && dispItems.length) {
      const tiposDisp = [...new Set(dispItems.map(x => x.tipo).filter(Boolean))]
      const presDisp = [...new Set(dispItems.map(x => x.presentacion).filter(Boolean))]
      const faltaVisc = ctx?.clienteDioViscosidadAceite === false
      // Si coinciden «X SINTÉTICO» y «X FULL SINTÉTICO» de la misma viscosidad, se unen en una sola lista (sirven igual)
      const baseSinFull = tp => canonTokensTipoAceite(tp).filter(w => w !== 'FULL').join(' ')
      const soloSintYFull = tiposDisp.length > 1 && new Set(tiposDisp.map(baseSinFull)).size === 1 && tiposDisp.every(tp => canonTokensTipoAceite(tp).includes('SINTETICO'))
      const tiposEfectivos = soloSintYFull ? [tiposDisp.find(tp => !/FULL/i.test(tp)) || tiposDisp[0]] : tiposDisp
      if (!ctx?.yaOfrecioOpcionesMarcaAc && (faltaVisc || tiposEfectivos.length > 1 || presDisp.length > 1)) {
        ctx.enlace = null
        const combosDisp = presDisp.filter(p => /^[4-8]\s*Litros$/i.test(p)).map(p => parseInt(p, 10)).sort((a, b) => a - b)
        const rangoCombos = combosDisp.length > 1 ? `${combosDisp.slice(0, -1).join(', ')} y ${combosDisp.at(-1)}` : String(combosDisp[0] || '')
        const basesSet = [...new Set(tiposDisp.flatMap(tp => {
          const tk = canonTokensTipoAceite(tp)
          return tk.includes('SEMISINTETICO') ? ['semi sintético'] : tk.includes('SINTETICO') ? ['sintético'] : tk.includes('MINERAL') ? ['mineral'] : []
        }))]
        const basesTxt = basesSet.length > 1 ? `${basesSet.slice(0, -1).join(', ')} o ${basesSet.at(-1)}` : (basesSet[0] || '')
        let mensaje_oficial
        const sufGalon = ''
        if (faltaVisc && presDisp.length > 1) {
          mensaje_oficial = ctx?.clienteDioBaseAceite
            ? `¿Qué viscosidad necesita (por ejemplo 20W-50 o 15W-40) y de cuántos litros necesita el cambio de aceite?`
            : `¿Qué viscosidad necesita (por ejemplo 20W-50, 15W-40 o 5W-30), si lo busca mineral, semi sintético o sintético, y de cuántos litros necesita el cambio de aceite?`
        } else if (faltaVisc) {
          mensaje_oficial = ctx?.clienteDioBaseAceite
            ? '¿Qué viscosidad necesita? (por ejemplo 20W-50 o 15W-40)'
            : '¿Qué viscosidad necesita (por ejemplo 20W-50, 15W-40 o 5W-30) y si lo busca mineral, semi sintético o sintético?'
        } else if (tiposEfectivos.length > 1 && basesSet.length > 1 && presDisp.length > 1) {
          mensaje_oficial = combosDisp.length && basesTxt
            ? `¿Lo necesita ${basesTxt}, y de cuántos litros necesita el cambio de aceite? (tenemos combos de ${rangoCombos} litros + filtro 🔥${sufGalon})`
            : basesTxt
              ? `¿Lo necesita ${basesTxt} y en qué presentación (${presDisp.join(', ')})?`
              : `¿En qué presentación necesita el aceite ${input.tipo || ''} (${presDisp.join(', ')})?`.replace(/\s+/g, ' ')
        } else if (tiposEfectivos.length > 1) {
          mensaje_oficial = basesSet.length > 1 ? `¿Lo necesita ${basesTxt}?` : `¿Cuál tipo necesita: ${tiposEfectivos.join(' o ')}?`
        } else {
          mensaje_oficial = combosDisp.length
            ? `¿De cuántos litros necesita el cambio de aceite? Tenemos combos promocionales de ${rangoCombos} litros + filtro 🔥${sufGalon}`
            : `¿En qué presentación lo necesita? (${presDisp.join(', ')})`
        }
        return {
          tienda: nombreTienda(tienda),
          falta_especificar_aceite: true,
          mensaje_oficial,
          ...(tiposDisp.length > 1 && { tipos_disponibles: tiposDisp }),
          ...(presDisp.length > 1 && { presentaciones_disponibles: presDisp }),
          instruccion: `Responde exactamente con: «${mensaje_oficial}». PROHIBIDO asumir una cantidad de litros que el cliente no haya dicho, PROHIBIDO enviar lista parcial y PROHIBIDO ofrecer asesor.`,
        }
      }
      const [tipoUnico] = tiposEfectivos
      const [presUnica] = presDisp
      if (tipoUnico && presUnica) {
        listas = armarListasAceites(dispItems, tienda, t, tipoUnico, presUnica, esMaster)
        if (/^ligas?\s+de\s+freno/i.test(tipoUnico)) {
          const txtDot = `${input.tipo || ''} ${input.marca || ''} ${ctx?.ultimoTextoCliente || ''}`
          const pideDot4 = /\bdot\s*[-.]?\s*4\b/i.test(txtDot) && !/\bdot\s*[-.]?\s*3\b/i.test(txtDot)
          const pideDot3 = /\bdot\s*[-.]?\s*3\b/i.test(txtDot) && !/\bdot\s*[-.]?\s*4\b/i.test(txtDot)
          const txtDispDot = dispItems.map(x => `${x.marca || ''} ${x.linea || ''} ${x.codigo_cm || ''} ${x.codigo_mc || ''}`).join(' ')
          const hayDot4 = /\bdot\s*[-.]?\s*4\b/i.test(txtDispDot)
          const hayDot3 = /\bdot\s*[-.]?\s*3\b/i.test(txtDispDot)
          if (pideDot4 && !hayDot4 && hayDot3) {
            const avisoDot = 'Por los momentos no contamos con liga de freno DOT 4 disponible; únicamente tenemos disponible en DOT 3:\n\n'
            listas.mensaje_lista_bs = `${avisoDot}${listas.mensaje_lista_bs}`
            listas.mensaje_lista_divisas = `${avisoDot}${listas.mensaje_lista_divisas}`
          } else if (pideDot3 && !hayDot3 && hayDot4) {
            const avisoDot = 'Por los momentos no contamos con liga de freno DOT 3 disponible; únicamente tenemos disponible en DOT 4:\n\n'
            listas.mensaje_lista_bs = `${avisoDot}${listas.mensaje_lista_bs}`
            listas.mensaje_lista_divisas = `${avisoDot}${listas.mensaje_lista_divisas}`
          }
        }
        const clave = `aceites:${tipoUnico}|${presUnica}`
        const marcasUnicasAc = new Set(dispItems.map(x => normSrv(`${x.marca} ${x.linea || ''}`))).size
        const pregAc = marcasUnicasAc === 1
          ? (/^[4-8]\s*Litros$/i.test(presUnica)
              ? '¿Para qué vehículo y año es el cambio de aceite? Así le confirmamos la disponibilidad del filtro incluido. 🙌'
              : '¿Cuántas unidades necesita? 🙌')
          : 'Puede revisar su foto y detalles en el enlace enviado arriba. ¿Cuál marca le interesa? 🙌'
        if (Array.isArray(ctx?.listasCauchos) && !ctx.listasCauchos.some(l => l.clave === clave)) {
          ctx.listasCauchos.push({
            clave,
            categoria: 'aceites',
            enlace: enlaceCat,
            bs: listas.mensaje_lista_bs,
            divisas: listas.mensaje_lista_divisas,
            oferta: listas.mensaje_oferta_divisas,
            preguntaUnidades: pregAc,
          })
        }
      }
    }

    // Cotización final personalizada (SOLO si el cliente pidió el precio/monto en Bs, divisas o ambos) o confirmación limpia si solo eligió marca
    let dispRes = resultados.filter(x => x.disponibilidad?.estado === 'disponible' && x.pagando_en_dolares_usd > 0)
    if (!bat && dispRes.length > 1 && ctx?.ultimoTextoCliente) {
      if (/\bgal[oó]n\b/i.test(ctx.ultimoTextoCliente)) {
        const soloGalon = dispRes.filter(x => /\bgal[oó]n\b/i.test(`${x.marca} ${x.linea || ''}`))
        if (soloGalon.length === 1) dispRes = soloGalon
      } else if (/\b(litros?|botellas?|envase|normal|individual)\b/i.test(ctx.ultimoTextoCliente)) {
        const sinGalon = dispRes.filter(x => !/\bgal[oó]n\b/i.test(`${x.marca} ${x.linea || ''}`))
        if (sinGalon.length === 1) dispRes = sinGalon
      }
    }
    const conFactura = pideFacturaFiscal(ctx), pieFis = pieFiscal(conFactura)
    const modoPrecio = modoCotizacionPedido(ctx?.ultimoTextoCliente, { monedaPreferida: ctx?.monedaPreferidaCliente })
    const tasaHoy = dispRes.length && modoPrecio ? await tasaPara(t.moneda_bs) : null
    let instruccionSeleccion = null
    if (bat && (input.marca || (input.amperaje && (filasCompatBat.length || input.grupo))) && dispRes.length === 1 && dispItems.length >= 1) {
      const u = dispRes[0], x0 = dispItems[0], cod = codigoCortoBateria(x0), emo = emojiMarcaBateria(u.marca)
      if (ctx) ctx.enlace = null
      if (modoPrecio) {
        const q = Math.max(1, Math.trunc(Number(cantEfectiva) || 1))
        const refBs = q > 1 ? (u.totales?.pagando_en_bolivares_equivale_usd ?? u.totales?.pagando_en_dolares_usd) : (u.pagando_en_bolivares_equivale_usd ?? u.pagando_en_dolares_usd)
        const montoUsd = q > 1 ? u.totales?.pagando_en_dolares_usd : u.pagando_en_dolares_usd
        const modVeh = unico(filasCompatBat.map(c => ({ d: c.modelo })), 'd') || (filasCompatBat[0]?.modelo || '')
        const sufVeh = modVeh ? ` PARA ${modVeh}${anioBat ? ` (${anioBat})` : ''}` : ''
        const cabBat = `🔋 ${u.amperaje ? `${u.amperaje} AMP` : 'BATERIA'}${sufVeh}`
        const bloqueGar = u.garantia_meses ? `\n\n\nGarantía: ${u.garantia_meses} Meses ${u.marca}` : ''
        const bloqueChat = u.chatarra?.usd > 0 ? '\n\nDebe traer la chatarra al momento de la compra.' : ''
        const lineaPrecio = bloquePrecioCotizacion({ modo: modoPrecio, montoUsd, refBs, tasaHoy, t, conFactura })
        if (ctx) ctx.mensajeTotalCauchos = `${cabBat}\n\nMARCA: ${emo}${u.marca}${cod ? `\nMODELO: ${cod}` : ''}\n\n${lineaPrecio}${bloqueGar}\n\nOferta válida por 12 horas.${bloqueChat}\n\n${pieFis}`
      } else if (ctx?.ultimoTextoCliente && !tieneOtraConsultaEnTexto(ctx.ultimoTextoCliente, 'baterias')) {
        ctx.mensajeTotalCauchos = `Excelente elección: batería ${emo}${u.marca}${cod ? ' ' + cod : ''}${u.amperaje ? ` (${u.amperaje} AMP)` : ''}, disponible en tienda 🙌\n\nPuede acercarse directamente a nuestra sede para su compra e instalación. ¿Desea nuestra dirección y horario o consultar algo más?`
      } else if (ctx?.ultimoTextoCliente && /\bgarant[ií]\w*\b/i.test(ctx.ultimoTextoCliente) && u.garantia_meses) {
        ctx.mensajeTotalCauchos = `La batería ${u.marca} cuenta con ${u.garantia_meses} meses de garantía según los términos y condiciones del fabricante 🔋✅\n\n¿Desea cotizar esta opción? 🙌`
      }
    } else if (bat && input.marca && dispRes.length > 1) {
      if (ctx) ctx.enlace = null
      if (modoPrecio && dispRes.length <= 4) {
        const lineasV = dispRes.map((u, idx) => {
          const x0 = dispItems[idx] || u, cod = codigoCortoBateria(x0), emo = emojiMarcaBateria(u.marca)
          const refBs = u.pagando_en_bolivares_equivale_usd ?? u.pagando_en_dolares_usd
          const lp = bloquePrecioCotizacion({ modo: modoPrecio, montoUsd: u.pagando_en_dolares_usd, refBs, tasaHoy, t, enLinea: true, conFactura })
          const garLin = u.garantia_meses ? `\nGarantía: ${u.garantia_meses} Meses ${u.marca}` : ''
          return `${emo}${u.marca}${cod ? ' ' + cod : ''}${u.amperaje ? ` (${u.amperaje} AMP)` : ''}\n${lp}${garLin}`
        }).join('\n\n')
        if (ctx) ctx.mensajeTotalCauchos = `${lineasV}\n\nOferta válida por 12 horas.\n\nDebe traer la chatarra al momento de la compra.\n\n${pieFis}\n---\n¿Cuál de estos modelos desea elegir? 🙌`
      } else if (!modoPrecio && dispRes.length <= 4 && ctx?.ultimoTextoCliente && !tieneOtraConsultaEnTexto(ctx.ultimoTextoCliente, 'baterias')) {
        const opts = dispRes.map((u, idx) => {
          const x0 = dispItems[idx] || u, cod = codigoCortoBateria(x0)
          return `${u.marca}${cod ? ' ' + cod : ''}${u.amperaje ? ` (${u.amperaje} AMP)` : ''}`
        }).join(' o ')
        ctx.mensajeTotalCauchos = `Tenemos disponible ${opts} 🙌 ¿Cuál de esas opciones prefiere?`
      } else if (!modoPrecio && ctx?.ultimoTextoCliente && /\bgarant[ií]\w*\b/i.test(ctx.ultimoTextoCliente)) {
        const mesesUnicos = [...new Set(dispRes.map(u => u.garantia_meses).filter(Boolean))]
        if (mesesUnicos.length) {
          ctx.mensajeTotalCauchos = `La batería ${dispRes[0].marca} cuenta con ${mesesUnicos.join(' a ')} meses de garantía según los términos y condiciones del fabricante 🔋✅\n\n¿Cuál de las opciones disponibles desea cotizar? 🙌`
        }
      }
    } else if (!bat && input.marca && dispRes.length === 1) {
      const u = dispRes[0]
      const etiqM = etiqAceite(u)
      const esCombo = /^[4-8]\s*Litros$/i.test(u.presentacion)
      const yaVioListaAc1 = Boolean(ctx?.ultimoContextoAceite) || (Array.isArray(ctx?.mensajesBot) && ctx.mensajesBot.some(m => /🛢️/.test(m)))
      const modoAc1 = modoPrecio || (!yaVioListaAc1 ? (ctx?.monedaPreferidaCliente || 'bs') : null)
      if (ctx) ctx.enlace = null
      if (modoAc1) {
        const linInc = esCombo ? `\nIncluye: ${u.presentacion} + filtro + servicio de cambio gratis` : `\nPresentación: ${u.presentacion}`
        const q = Math.max(1, Math.trunc(Number(cantEfectiva) || 1))
        const refBs = q > 1 ? (u.totales?.pagando_en_bolivares_equivale_usd ?? u.totales?.pagando_en_dolares_usd) : (u.pagando_en_bolivares_equivale_usd ?? u.pagando_en_dolares_usd)
        const montoUsd = q > 1 ? u.totales?.pagando_en_dolares_usd : u.pagando_en_dolares_usd
        const etqTasaA1 = t.moneda_bs === 'EUR' ? 'tasa BCV/€' : (esMaster ? 'tasa dólar BCV' : 'tasa BCV')
        const multA1 = conFactura ? 1.16 : 1
        const lineaPrecio = modoAc1 === 'bs' && tasaHoy?.rate > 0
          ? `Precio unitario = ${fmtUsdIva(refBs * multA1)}${esMaster ? '$' : ''}\nMonto en Bs = ${fmtBsHoy(refBs * multA1 * tasaHoy.rate)}`
          : bloquePrecioCotizacion({ modo: modoAc1, montoUsd, refBs, tasaHoy, t, conFactura })
        const linFactA1 = conFactura ? '\n\nCon factura fiscal (incluye 16% de IVA)' : `\n\n${pieFis}`
        const pieTasaA1 = modoAc1 === 'bs' && tasaHoy?.rate > 0 ? `\n\nPrecio en Bs según la ${etqTasaA1} de hoy` : ''
        const cierreCombo = esCombo && !yaVioListaAc1 && !ctx?.filtroYaConfirmado
          ? '\n---\n¿Para qué vehículo y año es el cambio de aceite? Así le confirmamos la disponibilidad del filtro incluido. 🙌'
          : ''
        if (ctx) ctx.mensajeTotalCauchos = `🛢️ ${u.tipo}\n\nMARCA: ${etiqM}${linInc}\n\n${lineaPrecio}${linFactA1}\n\nOferta válida por 12 horas.${pieTasaA1}${cierreCombo}`
      } else if (ctx?.ultimoTextoCliente && !tieneOtraConsultaEnTexto(ctx.ultimoTextoCliente, 'aceites')) {
        const segFiltro = ctx?.filtroYaConfirmado
          ? 'Puede acercarse directamente a nuestra tienda para su compra e instalación, o indicarme si desea consultar algo más.'
          : '¿Para qué vehículo y año es el cambio de aceite? Así le confirmamos la disponibilidad del filtro incluido.'
        ctx.mensajeTotalCauchos = esCombo
          ? `Excelente elección: combo ${etiqM} ${u.tipo} (${u.presentacion} + filtro + servicio de cambio gratis), disponible en tienda 🙌\n\n${segFiltro}`
          : `Excelente elección: aceite ${etiqM} ${u.tipo} (${u.presentacion}), disponible en tienda 🙌\n\n¿Cuántas unidades necesita consultar o desea nuestra dirección y horario?`
      } else {
        instruccionSeleccion = `El cliente eligió la marca exacta "${etiqM}" (${u.tipo}, ${u.presentacion}), que SÍ está disponible en tienda: escríbela exactamente como "${etiqM}" (sin alterar ninguna letra y sin repetir su precio) y responde además la otra consulta de su mensaje.`
      }
    } else if (!bat && input.marca && dispRes.length > 1 && dispRes.length <= 4 && (ctx?.yaOfrecioOpcionesMarcaAc || new Set(dispRes.map(x => `${x.tipo}|${x.presentacion}`)).size === 1)) {
      if (ctx) ctx.enlace = null
      const yaEnvioListaAc = Array.isArray(ctx?.mensajesBot) && ctx.mensajesBot.some(m => /🛢️/.test(m))
      if (modoPrecio) {
        const etqTasaA = t.moneda_bs === 'EUR' ? 'tasa BCV/€' : (esMaster ? 'tasa dólar BCV' : 'tasa BCV')
        const multA = conFactura ? 1.16 : 1
        const lineasA = dispRes.map(u => {
          const etiqM = etiqAceite(u)
          const refBs = u.pagando_en_bolivares_equivale_usd ?? u.pagando_en_dolares_usd
          if (modoPrecio === 'bs' && tasaHoy?.rate > 0) {
            return `-${etiqM} = ${fmtUsdIva(refBs * multA)}${esMaster ? '$' : ''}\nMonto en Bs = ${fmtBsHoy(refBs * multA * tasaHoy.rate)}`
          }
          if (modoPrecio === 'divisas') {
            return `-${etiqM} = ${fmtUsdIva(u.pagando_en_dolares_usd * multA)}${esMaster ? '$' : ''}`
          }
          const lp = bloquePrecioCotizacion({ modo: modoPrecio, montoUsd: u.pagando_en_dolares_usd, refBs, tasaHoy, t, enLinea: true, conFactura })
          return `-${etiqM}\n${lp}`
        }).join('\n\n')
        const linFactA = conFactura ? '\n\nCon factura fiscal (incluye 16% de IVA)' : ''
        const pieTasaA = modoPrecio === 'bs' && tasaHoy?.rate > 0
          ? `\n\nPrecio en Bs según la ${etqTasaA} de hoy`
          : modoPrecio === 'divisas'
            ? '\n\nOferta válida para pagos en divisas al contado'
            : ''
        if (ctx) ctx.mensajeTotalCauchos = `🛢️ ${dispRes[0].tipo} (${dispRes[0].presentacion})\n\n${lineasA}${linFactA}\n\nOferta válida por 12 horas.${pieTasaA}`
      } else if (!yaEnvioListaAc && dispItems.length) {
        listas = armarListasAceites(dispItems, tienda, t, dispRes[0].tipo, dispRes[0].presentacion, esMaster)
        const clave = `aceites:${dispRes[0].tipo}|${dispRes[0].presentacion}`
        if (Array.isArray(ctx?.listasCauchos) && !ctx.listasCauchos.some(l => l.clave === clave)) {
          ctx.listasCauchos.push({
            clave,
            categoria: 'aceites',
            enlace: null,
            bs: listas.mensaje_lista_bs,
            divisas: listas.mensaje_lista_divisas,
            oferta: listas.mensaje_oferta_divisas,
            preguntaUnidades: '¿Cuál opción le interesa? 🙌',
          })
        }
      } else if (ctx?.ultimoTextoCliente && !tieneOtraConsultaEnTexto(ctx.ultimoTextoCliente, 'aceites')) {
        const esComboVar = /^[4-8]\s*Litros$/i.test(dispRes[0]?.presentacion || '')
        if (esComboVar && !ctx?.filtroYaConfirmado) {
          ctx.mensajeTotalCauchos = `Excelente elección (${dispRes[0].marca.split('(')[0].trim()}) 🙌 Para verificar la disponibilidad del filtro incluido en el combo, ¿me indica por favor la marca, modelo y año de su vehículo?`
        } else {
          const opts = dispRes.map(u => etiqAceite(u)).join(' o ')
          ctx.mensajeTotalCauchos = `De esa marca tenemos disponible ${opts} (${dispRes[0].tipo}) 🙌 ¿Cuál prefiere?`
        }
      }
    }

    return { tienda: nombreTienda(tienda), acepta_cashea: t.cashea, etiqueta_tasa: t.etiqueta_tasa, ...agrupaTasa(resultados), ...listas, ...(compat && { compatibilidad: compat }), ...(instruccionSeleccion && { instruccion_seleccion: instruccionSeleccion }), total_coincidencias: r.length, resultados, nota: !r.length ? 'Sin coincidencias disponibles en inventario para esa búsqueda' : r.length > limite ? `Se muestran ${limite} de ${r.length}; pide marca o presentación para afinar` : undefined }
  }
  if (nombre === 'buscar_filtros') {
    if (!tienda) return FALTA_TIENDA
    const ultBotTxt = Array.isArray(ctx?.mensajesBot) && ctx.mensajesBot.length ? String(ctx.mensajesBot.at(-1) || '') : ''
    const vieneDePreguntaBateria = /🔋/.test(ultBotTxt) && /Para qu[eé] veh[ií]culo la necesita|necesita la bater[ií]a|de qu[eé] a[nñ]o es tu veh[ií]culo|tenemos estas versiones:/i.test(ultBotTxt)
    if (vieneDePreguntaBateria && !/\b(filtr\w*|aceit\w*|lubricant\w*|millard|wix)\b/i.test(ctx?.ultimoTextoCliente || '')) {
      return ejecutar('buscar_baterias', {
        tienda: input.tienda || tienda,
        ...(input.vehiculo_marca ? { vehiculo_marca: input.vehiculo_marca } : {}),
        ...(input.vehiculo_modelo ? { vehiculo_modelo: input.vehiculo_modelo } : {}),
        ...(input.anio ? { anio: input.anio } : {}),
      }, ctx)
    }
    const pideOtroFiltroNoAceite = /\bfiltros?\s+de\s+(aire|gasolina|combustible|cabina|polen|aire\s+acondicionado|gasoil|di[eé]sel)\b/i.test(ctx?.ultimoTextoCliente || '')
    const pideTambienFiltroAceite = /\bfiltros?\s+de\s+aceite\b/i.test(ctx?.ultimoTextoCliente || '') || Boolean(ctx?.enComboAceite)
    if (pideOtroFiltroNoAceite && !pideTambienFiltroAceite) {
      const mensaje_oficial = 'Únicamente vendemos filtros de aceite para motor; no trabajamos con filtros de aire, gasolina ni de cabina 🙌'
      if (ctx) ctx.mensajeTotalCauchos = mensaje_oficial
      return { solo_filtros_de_aceite: true, mensaje_oficial, instruccion: `Responde exactamente con: «${mensaje_oficial}»` }
    }
    if (!input.referencia && ctx?.ultimoTextoCliente) {
      const mRefAuto = String(ctx.ultimoTextoCliente).match(/\b((?:ML|PH|WL|FC|MF|KL|VL|QL|AL|BL|LF|GP)\s*-\s*\d{1,6}[A-Z]?|(?:ML|PH|WL|MF|KL|VL|QL|AL|BL|LF|GP)\d{2,6}[A-Z]?)\b/i)
      if (mRefAuto) input = { ...input, referencia: mRefAuto[1].replace(/\s+/g, '').toUpperCase() }
    }
    if (!input.vehiculo_marca && !input.vehiculo_modelo && !input.referencia) {
      const msgSinVeh = 'Para verificar la disponibilidad del filtro para su vehículo, ¿me indica por favor la marca, modelo y año de su vehículo? 🚗'
      if (ctx) ctx.mensajeTotalCauchos = msgSinVeh
      return {
        tienda: nombreTienda(tienda),
        requiere_vehiculo: true,
        mensaje_oficial: msgSinVeh,
        instruccion: `No se indicó vehículo ni código de filtro. Responde exactamente con: «${msgSinVeh}»`,
      }
    }
    let r = filtros().filter(x => enCiudad(x, tienda))
    let compatFiltro = null
    if (input.vehiculo_marca || input.vehiculo_modelo) {
      const tablaCF = compatibilidadFiltros()
      const marcasCFMap = new Map()
      for (const c of tablaCF) {
        const rawM = String(c.marca || '').trim()
        const nM = norm(rawM)
        if (nM && !marcasCFMap.has(nM)) marcasCFMap.set(nM, rawM)
      }
      const marcasCF = new Set(marcasCFMap.keys())
      let marcaEff = input.vehiculo_marca ? norm(input.vehiculo_marca) : ''
      const modCanonFil = String(input.vehiculo_modelo || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/\b(?:corolla\s+)?(?:avila|araya|sapito|pantallita|new\s+sensation|baby\s+camry)\b/gi, 'COROLLA')
        .replace(/\bfiesta\s+(?:power|max|move|titanium)\b/gi, 'FIESTA')
        .replace(/\bcorsa\s+(?:speed|evolution)\b/gi, 'CORSA')
        .replace(/\bfx4\b/gi, 'F-150')
        .replace(/\b4\s*-\s*runner\b/gi, '4RUNNER')
        .trim()
      if (modCanonFil && modCanonFil !== input.vehiculo_modelo) {
        input = { ...input, vehiculo_modelo: modCanonFil }
      }
      let toksMod = String(input.vehiculo_modelo || '').split(/\s+/).map(norm).filter(Boolean)
      if (!marcaEff && toksMod.length > 1 && marcasCF.has(toksMod[0])) {
        marcaEff = toksMod[0]
        toksMod = toksMod.slice(1)
        input = { ...input, vehiculo_marca: marcasCFMap.get(marcaEff) || marcaEff, vehiculo_modelo: String(input.vehiculo_modelo || '').trim().split(/\s+/).slice(1).join(' ') }
      } else if (marcaEff && toksMod.length > 1 && toksMod[0] === marcaEff) {
        toksMod = toksMod.slice(1)
      }
      if (!marcaEff && ctx?.ultimoTextoCliente) {
        const rawWords = String(ctx.ultimoTextoCliente).split(/[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ]+/).map(norm).filter(Boolean)
        const candsTxt = new Set()
        for (let wi = 0; wi < rawWords.length; wi++) {
          const w1 = rawWords[wi]
          const w2 = wi + 1 < rawWords.length ? `${w1}${rawWords[wi + 1]}` : ''
          if (w2 && marcasCF.has(w2) && !toksMod.includes(w1) && !toksMod.includes(rawWords[wi + 1])) {
            candsTxt.add(w2)
          } else if (w1.length >= 3 && marcasCF.has(w1) && !toksMod.includes(w1)) {
            candsTxt.add(w1)
          }
        }
        if (candsTxt.size === 1) {
          marcaEff = [...candsTxt][0]
          input = { ...input, vehiculo_marca: marcasCFMap.get(marcaEff) || marcaEff }
        }
      }
      const buscarCompat = (toks, conMarca, tolAnio = 0) => tablaCF.filter(c => {
        if (conMarca && marcaEff && !norm(c.marca).includes(marcaEff)) return false
        if (toks.length && !toks.every(tk => norm(`${c.marca} ${c.modelo} ${c.motor || ''}`).includes(tk))) return false
        if (input.anio && !(((c.desde || 0) - tolAnio) <= input.anio && input.anio <= ((c.hasta || 9999) + tolAnio))) return false
        return true
      })
      let filas = buscarCompat(toksMod, true)
      // Tolerancia segura de ±1 año en el modelo completo ANTES de recortar versiones del final (evita que "Chevrolet Aveo 2004" recorte "Aveo" y busque todo Chevrolet)
      if (!filas.length && input.anio && toksMod.length) {
        const filasTol0 = buscarCompat(toksMod, true, 1)
        const refsTol0 = new Set(filasTol0.map(c => norm(c.referencia)).filter(Boolean))
        if (refsTol0.size === 1) filas = filasTol0
      }
      // Versiones comerciales (ej. «Optra Limited», «Aveo LT») que el catálogo Millard agrupa bajo el modelo base: se reintenta quitando palabras del final
      for (let k = toksMod.length - 1; !filas.length && k >= 1; k--) {
        if (marcasCF.has(toksMod.slice(0, k).join(' '))) break
        filas = buscarCompat(toksMod.slice(0, k), true)
      }
      if (!filas.length && marcaEff && toksMod.length && !marcasCF.has(toksMod[0])) filas = buscarCompat(toksMod.slice(0, 1), false)
      // Tolerancia segura de ±1 año tras limpiar versión comercial
      if (!filas.length && input.anio && toksMod.length) {
        const filasTol = buscarCompat(toksMod, true, 1)
        const refsTol = new Set(filasTol.map(c => norm(c.referencia)).filter(Boolean))
        if (refsTol.size === 1) filas = filasTol
      }
      // Toyota Corolla Ávila (1986-1989, motor 4A 1.6L): cubrir brecha 1986-1989 de la tabla Millard (COROLLA 1.6 4A -> ML-4967)
      if (!filas.length && input.anio >= 1986 && input.anio <= 1989 && toksMod.includes('COROLLA')) {
        filas = tablaCF.filter(c => norm(c.marca) === 'TOYOTA' && /^COROLLA\b/.test(norm(c.modelo)) && norm(c.referencia) === 'ML4967').slice(0, 1)
      }
      if (input.motor && filas.length) {
        const porMotor = filas.filter(c => norm(c.motor).includes(norm(input.motor)))
        if (porMotor.length) filas = porMotor
      }
      if (!filas.length) {
        const msgSinCompFil = 'Para ese vehículo y año no contamos con el registro exacto en nuestra tabla de compatibilidad de filtros de aceite 🙌\n\nPor favor, indíqueme el código o modelo del filtro que tiene instalado actualmente (ejemplo: ML-3387, PH-3614) para verificar disponibilidad.'
        if (ctx && !tieneOtraConsultaEnTexto(ctx.ultimoTextoCliente, 'filtros')) ctx.mensajeTotalCauchos = msgSinCompFil
        return {
          tienda: nombreTienda(tienda),
          sin_datos_compatibilidad: true,
          no_encontrado: true,
          mensaje_oficial: msgSinCompFil,
          instruccion: 'Ese vehículo/año no aparece en el catálogo Millard Venezuela de filtros de aceite. NUNCA adivines el filtro ni ofrezcas asesor de entrada: pídele al cliente el código o modelo del filtro que tiene puesto actualmente.',
        }
      }
      const refs = [...new Set(filas.map(c => norm(c.referencia)).filter(Boolean))]
      const marcasVehFil = [...new Set(filas.map(c => String(c.marca || '').trim()).filter(Boolean))]
      if (!input.vehiculo_marca && marcasVehFil.length > 1 && refs.length > 1) {
        const msgMar = `Para confirmar el filtro exacto de su ${String(input.vehiculo_modelo || '').toUpperCase()}${input.anio ? ` (${input.anio})` : ''}, ¿de qué marca es el vehículo? (${marcasVehFil.join(', ')}) 🚗`
        if (ctx) ctx.mensajeTotalCauchos = msgMar
        return {
          tienda: nombreTienda(tienda),
          requiere_marca_vehiculo: true,
          marcas_posibles: marcasVehFil,
          mensaje_oficial: msgMar,
          instruccion: `El modelo coincide con varias marcas de vehículo (${marcasVehFil.join(', ')}). Pregunta exactamente con mensaje_oficial antes de listar marcas de filtro.`,
        }
      }
      compatFiltro = {
        vehiculos: [...new Set(filas.slice(0, 8).map(c => `${c.marca} ${c.modelo}${c.motor ? ' (' + c.motor + ')' : ''} [${c.desde || ''}-${c.hasta || ''}] -> ${c.referencia}`))],
        referencias_millard: [...new Set(filas.map(c => c.referencia))],
        ...(refs.length > 1 && { aviso_motor: 'Este modelo tiene más de una referencia de filtro según la versión/motor. Indícale las opciones disponibles y pídele confirmar el motor o su filtro actual.' }),
      }
      r = r.filter(x => refs.includes(norm(x.equivalencia)) || refs.includes(norm(x.modelo)))
    }
    if (input.referencia) {
      const q = norm(input.referencia)
      const exactas = r.filter(x => norm(x.equivalencia) === q || norm(x.modelo) === q || norm(x.equivalencia) === 'ML' + q)
      r = exactas.length ? exactas : r.filter(x => [x.modelo, x.equivalencia, x.codigo_cm, x.codigo_mc, x.codigo_ccs].some(v => norm(v).includes(q)))
    }
    if (input.marca) r = r.filter(x => norm(x.marca).includes(norm(input.marca)))
    const vendibles = r.filter(x => usdDe(x, tienda) > 0 && disponibilidad(x.stock, tienda).estado === 'disponible')
    if (vendibles.length) r = vendibles
    const esMasterFil = esMasterCtx(tienda, ctx)
    const t = tiendaEfectiva((await import('./store.js')).tiendas()[tienda], esMasterFil)
    const orden = { disponible: 0, pocas_unidades: 0, por_confirmar: 1, agotado: 2 }
    const todos = r.map(x => ({ x, d: disponibilidad(x.stock, tienda) })).sort((a, b) => orden[a.d.estado] - orden[b.d.estado] || sinPrecio(a.x, tienda) - sinPrecio(b.x, tienda) || usdDe(a.x, tienda) - usdDe(b.x, tienda))
    const resultados = []
    for (const { x, d } of todos.slice(0, 60)) {
      resultados.push({
        marca: x.marca,
        modelo_filtro: x.modelo,
        ...(x.equivalencia && { equivalencia_millard: x.equivalencia }),
        ...(x.tipo && { tipo_filtro: x.tipo }),
        ...(await precioONada(x, tienda, esMasterFil, 'filtros')),
        disponibilidad: d,
      })
    }
    conTotales(resultados, input.cantidad)
    const dispFil = resultados.filter(x => x.disponibilidad?.estado === 'disponible' && x.pagando_en_dolares_usd > 0)
    let mensajeFiltro = null
    if (dispFil.length && !input.cantidad) {
      const etiqVeh = [input.vehiculo_marca, input.vehiculo_modelo, input.anio ? `(${input.anio})` : ''].filter(Boolean).join(' ').toUpperCase() || String(input.referencia || '').toUpperCase()
      const modsFiltro = [...new Set(
        (compatFiltro?.referencias_millard?.length
          ? compatFiltro.referencias_millard
          : dispFil.map(x => x.equivalencia_millard || (/^ML/i.test(x.modelo_filtro || '') ? x.modelo_filtro : '')))
          .map(v => String(v || '').trim())
          .filter(Boolean)
      )].join(' / ')
      const etiqVehConFiltro = etiqVeh && modsFiltro && !etiqVeh.includes(modsFiltro) ? `${etiqVeh} - ${modsFiltro}` : (etiqVeh || modsFiltro)
      const variosTipos = Boolean(compatFiltro?.aviso_motor)
      const notaMotor = variosTipos ? '\n\n(Este modelo puede usar más de una referencia según la versión del motor; lo confirmamos al revisar su vehículo).' : ''
      const pMill = dispFil.filter(x => /millard/i.test(x.marca)).map(x => x.pagando_en_dolares_usd)
      const pStd = dispFil.filter(x => !/millard/i.test(x.marca)).map(x => x.pagando_en_dolares_usd)
      const difMill = pMill.length && pStd.length ? Math.round((Math.min(...pMill) - Math.min(...pStd)) * 100) / 100 : 0
      const sufDFil = esMasterFil ? '$' : ''
      const yaCotizoAceiteEnTurno = Boolean(ctx?.mensajeTotalCauchos && /🛢️/.test(ctx.mensajeTotalCauchos))
      const esComboFiltro = Boolean(ctx?.enComboAceite) || yaCotizoAceiteEnTurno
      if (esComboFiltro) {
        const marcasUnicas = [...new Set(dispFil.map(x => x.marca))]
        const hayMillard = marcasUnicas.some(m => /millard/i.test(m))
        const cabCombo = etiqVehConFiltro
          ? `Perfecto, sí disponemos del aceite y del filtro para su ${etiqVehConFiltro} en las siguientes marcas ✅`
          : 'Perfecto, sí disponemos del aceite y del filtro en las siguientes marcas ✅'
        const notaMill = hayMillard ? `\n\nSi desea marca Millard debe cancelar ${difMill > 0 ? String(difMill).replace('.', ',') : '2'}${sufDFil} adicionales.` : ''
        mensajeFiltro = `${cabCombo}\n\n${marcasUnicas.map(m => `-${m}`).join('\n')}${notaMotor}${notaMill}`
      } else {
        const cabF = etiqVehConFiltro ? `Sí tenemos filtro de aceite disponible para ${etiqVehConFiltro} ✅` : 'Filtros de aceite disponibles ✅'
        const linF = dispFil.map(x => {
          const pBs = x.pagando_en_bolivares_equivale_usd ?? x.pagando_en_dolares_usd
          const pTxt = pBs !== x.pagando_en_dolares_usd ? `${pBs}${sufDFil} (en divisas al contado: ${x.pagando_en_dolares_usd}${sufDFil})` : `${x.pagando_en_dolares_usd}${sufDFil}`
          return `-${x.marca}${x.modelo_filtro ? ` (${x.modelo_filtro})` : ''}${variosTipos && x.tipo_filtro ? ` [${x.tipo_filtro}]` : ''} = ${pTxt}`
        }).join('\n')
        const notaCombo = difMill > 0
          ? `(Con nuestros combos de cambio de aceite el filtro estándar ya viene incluido; si desea marca Millard solo cancela ${String(difMill).replace('.', ',')}${sufDFil} adicionales).`
          : '(Con nuestros combos de cambio de aceite el filtro estándar ya viene incluido).'
        mensajeFiltro = `${cabF}\n\n${linF}${notaMotor}\n\n${notaCombo}\n\n${esMasterFil ? '✨Tasa dólar BCV✨' : pieListaBs(t)}`
      }
      if (ctx) {
        if (yaCotizoAceiteEnTurno) {
          const baseAc = ctx.mensajeTotalCauchos.replace(/\n*---\n*¿Para qu[eé] veh[ií]culo y a[nñ]o es el cambio de aceite\?[^\n]*/i, '').trimEnd()
          ctx.mensajeTotalCauchos = `${baseAc}\n---\n${mensajeFiltro}`
        } else {
          ctx.mensajeTotalCauchos = mensajeFiltro
        }
      }
    }
    return {
      tienda: nombreTienda(tienda),
      etiqueta_tasa: t.etiqueta_tasa,
      ...agrupaTasa(resultados),
      ...(compatFiltro && { compatibilidad: compatFiltro }),
      ...(mensajeFiltro && { mensaje_oficial: mensajeFiltro }),
      regla_filtros: 'Solo vendemos filtros de aceite. Usa exactamente los precios de resultados (Millard es la marca más costosa); con combo de cambio de aceite el filtro estándar ya viene incluido y si quiere Millard solo cancela la diferencia indicada en mensaje_oficial.',
      total_coincidencias: r.length,
      resultados,
      nota: !r.length ? 'Sin existencia disponible de ese filtro en esta ciudad' : undefined,
    }
  }
  if (nombre === 'buscar_bicicletas') {
    // Las bicicletas están disponibles únicamente en la sede Master Cauchos (Maracay, +58 414-4885724)
    let r = bicicletas().filter(x => enCiudad(x, 'maracay'))
    // Sin rin ni modelo (ej. "bicicleta para niños"): primero se pregunta el rin; si no lo saben, niños = rin 12 a 20 y adolescentes/adultos = rin 22 en adelante
    if (!input.rin && !input.modelo) {
      const txtB = [ctx?.ultimoTextoCliente, ...(Array.isArray(ctx?.mensajesCliente) ? ctx.mensajesCliente.slice(-6) : [])].filter(Boolean).join(' ')
      const yaPregunto = Array.isArray(ctx?.mensajesBot) && ctx.mensajesBot.some(m => /¿Qué rin desea/i.test(m))
      const esAdulto = /\b(adult\w*|adolescent\w*|jov[eé]n\w*|grande|se[ñn]or\w*|se[ñn]ora)\b/i.test(txtB)
      const esNino = !esAdulto && /\b(ni[ñn]o\w*|ni[ñn]a\w*|peque[ñn]\w*|hij[oa]s?|beb[eé]\w*|infantil\w*|edad|a[ñn]os?)\b/i.test(txtB)
      if (!yaPregunto && (esNino || esAdulto)) {
        const mensaje_oficial = '¿Qué rin desea para la bicicleta? 🚲\n\nPara niños pequeños suelen ser rin 12, 14 y 16 (depende de la edad); rin 18 y 20 para niños más grandes. De rin 22 en adelante son para adolescentes y adultos.\n\nSi no sabe el rin, con gusto le envío las opciones disponibles 🙌'
        return { falta_rin_bicicleta: true, mensaje_oficial, instruccion: 'PROHIBIDO enviar la lista todavía. Responde únicamente con mensaje_oficial para que el cliente indique el rin. Si responde que no sabe el rin, vuelve a llamar buscar_bicicletas sin rin y se le envía la lista según sea para niños (rin 12 a 20) o adolescentes/adultos (rin 22 en adelante).' }
      }
      if (esAdulto) r = r.filter(x => Number(x.rin) >= 22)
      else if (esNino) r = r.filter(x => Number(x.rin) >= 12 && Number(x.rin) <= 20)
    }
    if (input.rin) r = r.filter(x => x.rin === Number(input.rin))
    if (input.modelo) r = r.filter(x => norm(x.modelo) === norm(input.modelo))
    const dispMaster = st => ((st?.tienda_2 ?? 0) > 0
      ? { estado: 'disponible', detalle: 'Disponible únicamente en Master Cauchos (Maracay)' }
      : { estado: 'agotado', detalle: 'Sin existencia en Master Cauchos' })
    const orden = { disponible: 0, pocas_unidades: 0, por_confirmar: 1, agotado: 2 }
    const todos = r.map(x => ({ x, d: dispMaster(x.stock) })).sort((a, b) => orden[a.d.estado] - orden[b.d.estado] || sinPrecio(a.x, 'maracay') - sinPrecio(b.x, 'maracay') || usdDe(a.x, 'maracay') - usdDe(b.x, 'maracay'))
    // Agrupar por rin + modelo (los colores disponibles se muestran en el enlace web) para listar todos los modelos sin cortarlos
    const agrupBici = []
    const vistosBici = new Map()
    for (const { x, d } of todos) {
      const pUsd = usdDe(x, 'maracay')
      const pBs = usdBsDe(x, 'maracay', true, 'bicicletas') || pUsd
      const k = `${x.rin || ''}|${norm(x.modelo || '')}|${norm(x.para || '')}|${pUsd}|${pBs}|${d.estado}`
      if (vistosBici.has(k)) {
        const g = vistosBici.get(k)
        if (x.colores && !g.coloresList.includes(x.colores)) g.coloresList.push(x.colores)
      } else {
        const g = { x, d, coloresList: x.colores ? [x.colores] : [] }
        vistosBici.set(k, g)
        agrupBici.push(g)
      }
    }
    const resultados = []
    for (const { x, d, coloresList } of agrupBici.slice(0, MAX_CAUCHOS)) resultados.push({ modelo: x.modelo, rin: x.rin, ...(x.para && { para: x.para }), ...(coloresList.length && { colores: coloresList.join(', ') }), ...(await precioONada(x, 'maracay', true, 'bicicletas')), disponibilidad: d })
    conTotales(resultados, input.cantidad)
    const rinUnico = unico(r.map(x => ({ r: x.rin })), 'r')
    const enlaceBici = resultados.some(x => x.pagando_en_dolares_usd) ? enlaceWeb('bicicletas', rinUnico ? { rin: rinUnico } : {}, 'maracay') : null
    if (enlaceBici) ctx.enlace = enlaceBici
    const t = tiendaEfectiva((await import('./store.js')).tiendas().maracay, true)
    const esMaster = /master/i.test(ctx?.marca || '')
    const dispBici = resultados.filter(x => x.disponibilidad?.estado === 'disponible' && x.pagando_en_dolares_usd > 0)
    let listasBici = {}
    if (dispBici.length) {
      const ordBs = [...dispBici].sort((a, b) => (a.pagando_en_bolivares_equivale_usd ?? a.pagando_en_dolares_usd) - (b.pagando_en_bolivares_equivale_usd ?? b.pagando_en_dolares_usd) || a.rin - b.rin || String(a.modelo).localeCompare(String(b.modelo), 'es', { numeric: true }))
      const ordUsd = [...dispBici].sort((a, b) => a.pagando_en_dolares_usd - b.pagando_en_dolares_usd || a.rin - b.rin || String(a.modelo).localeCompare(String(b.modelo), 'es', { numeric: true }))
      const fmtLin = (x, val) => `-Rin ${x.rin} Modelo ${x.modelo}${x.para ? ` (${x.para})` : ''} = ${fmtUsdIva(val)}$`
      const pieUsd = 'Oferta válida por 12 horas.\nOFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS, BINANCE Y ZELLE.'
      const msgSede = !esMaster
        ? `\n---\nEste artículo solo está disponible en nuestra tienda aliada Master Cauchos.\n\n📍 Av. Bolívar Este #150, diagonal al C.C. Parque Aragua, Maracay (La Pirelli de Parque Aragua)\n🕒 Lunes a Sábado: 8:00 am - 5:30 pm\n📲 WhatsApp Master Cauchos: https://wa.me/584144885724`
        : ''
      listasBici = {
        mensaje_lista_bs: `🚲 BICICLETAS DISPONIBLES\n${SUB_MASTER_BS}\n\n${ordBs.map(x => fmtLin(x, x.pagando_en_bolivares_equivale_usd ?? x.pagando_en_dolares_usd)).join('\n')}\n\n${pieListaBs(t, true)}${msgSede}`,
        mensaje_lista_divisas: `🚲 BICICLETAS DISPONIBLES\n\n${ordUsd.map(x => fmtLin(x, x.pagando_en_dolares_usd)).join('\n')}\n\n${pieUsd}`,
        mensaje_oferta_divisas: ofertaDivisasDe(dispBici, null, true, 'bicicletas'),
      }
      if (Array.isArray(ctx?.listasCauchos) && !ctx.listasCauchos.some(l => l.clave === `bicicletas:${rinUnico || 'todas'}`)) {
        ctx.listasCauchos.push({
          clave: `bicicletas:${rinUnico || 'todas'}`,
          categoria: 'bicicletas',
          enlace: enlaceBici,
          bs: listasBici.mensaje_lista_bs,
          divisas: listasBici.mensaje_lista_divisas,
          oferta: listasBici.mensaje_oferta_divisas,
          preguntaUnidades: 'Puede revisar los modelos y colores disponibles en el enlace enviado arriba e indicarnos cuál le interesa 🙌',
        })
      }
    }
    let sinRinOtros = {}
    if (input.rin && !dispBici.length) {
      const rinesDisp = [...new Set(bicicletas().filter(x => enCiudad(x, 'maracay') && (x.stock?.tienda_2 ?? 0) > 0 && usdDe(x, 'maracay') > 0).map(x => x.rin).filter(Boolean))].sort((a, b) => a - b)
      if (rinesDisp.length) {
        const listaRines = rinesDisp.length > 1 ? `${rinesDisp.slice(0, -1).join(', ')} y ${rinesDisp.at(-1)}` : String(rinesDisp[0])
        const mensaje_oficial = `Por los momentos no tenemos disponibilidad de bicicletas rin ${input.rin} 🚲\n\nTenemos disponibles en rin ${listaRines}. ¿Le interesaría algún otro rin? 🙌`
        sinRinOtros = {
          rin_sin_disponibilidad: Number(input.rin),
          rines_disponibles: rinesDisp,
          mensaje_oficial,
          instruccion: `No hay bicicletas rin ${input.rin}. Responde con mensaje_oficial (no inventes precios) y pregunta si le interesa otro rin. Si además preguntó por Cashea, confirma las condiciones (solo presencial en tienda) después de ese mensaje.`,
        }
      }
    }
    return {
      tienda: 'Master Cauchos (Maracay)',
      ...sinRinOtros,
      sede_exclusiva: 'Master Cauchos · Av. Bolívar Este #150, diagonal al C.C. Parque Aragua, Maracay · WhatsApp +58 414-4885724',
      ...(!esMaster && { aviso_sede: 'Este artículo solo está disponible en nuestra tienda aliada Master Cauchos (Av. Bolívar Este #150, diagonal al C.C. Parque Aragua, Maracay · Lunes a Sábado 8:00 am - 5:30 pm · WhatsApp +58 414-4885724).' }),
      etiqueta_tasa: t.etiqueta_tasa,
      ...agrupaTasa(resultados),
      ...listasBici,
      total_coincidencias: r.length,
      resultados,
      nota: !r.length ? 'Sin coincidencias en inventario' : r.length > MAX_RESULTADOS ? `Se muestran ${MAX_RESULTADOS} de ${r.length}; pide el rin para afinar` : undefined,
    }
  }
  if (nombre === 'buscar_otros') {
    if (!tienda) return FALTA_TIENDA
    const STOP_OTROS = new Set(['O', 'Y', 'E', 'U', 'DE', 'DEL', 'LA', 'EL', 'LOS', 'LAS', 'PARA', 'CON', 'POR', 'UN', 'UNA', 'PRECIO', 'MODELOS', 'MODELO'])
    const SINONIMOS_OTROS = [
      ['SCOOTER', 'SCOTER', 'ESCOTER', 'ESCUTER', 'SCCOTER', 'MONOPATIN', 'PATINETA'],
    ]
    const normSinTilde = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    const palabras = String(input.texto ?? '').replace(/mono\s+pat[ií]n/gi, 'monopatin').split(/\s+/).map(p => normSinTilde(p).replace(/[^A-Z0-9]/g, '')).filter(p => p && !STOP_OTROS.has(p))
    const raiz = p => p.replace(/ES$/, '').replace(/S$/, '')
    const esSimilar = (a, b) => {
      if (a === b || a.startsWith(b) || b.startsWith(a)) return true
      if (Math.abs(a.length - b.length) > 2 || a.length < 5 || b.length < 5) return false
      let dif = 0, i = 0, j = 0
      while (i < a.length && j < b.length) {
        if (a[i] === b[j]) { i++; j++; continue }
        if (++dif > 2) return false
        if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++ }
      }
      return dif + (a.length - i) + (b.length - j) <= 2
    }
    const coincidePalabra = (txtItem, p) => {
      const rz = raiz(p)
      const grupo = SINONIMOS_OTROS.find(g => g.some(s => esSimilar(rz, s)))
      if (grupo) return grupo.some(s => txtItem.includes(s))
      return txtItem.includes(rz)
    }
    const txtItemOtros = x => normSinTilde(`${x.marca} ${x.descripcion}`)
    let r = otros().filter(x => enCiudad(x, tienda) && palabras.every(p => coincidePalabra(txtItemOtros(x), p)))
    if (!r.length && palabras.length > 1) {
      r = otros().filter(x => enCiudad(x, tienda) && palabras.some(p => raiz(p).length >= 3 && coincidePalabra(txtItemOtros(x), p)))
    }
    if (!r.length) {
      const nEsp = norm(`${input.texto || ''} ${ctx?.ultimoTextoCliente || ''}`)
      const tipoAcEsp = /\b(octanaje|elevador|octanol|super\s+octano)\b/.test(nEsp) ? 'Elevador de octanaje'
        : /\b(refrigerant\w*|coolant)\b/.test(nEsp) ? 'Refrigerante (Galón)'
        : /\b(ligas?\s+de\s+frenos?|liquido\s+de\s+frenos?|dot\s*[34])\b/.test(nEsp) ? 'Ligas de freno'
        : /\b(limpia\s*motor\w*|flush)\b/.test(nEsp) ? 'Limpia motor'
        : /\baditivos?\b/.test(nEsp) ? 'Aditivos de aceites'
        : null
      if (tipoAcEsp) {
        return ejecutar('buscar_aceites', { tienda, tipo: tipoAcEsp }, Object.assign(ctx || {}, { clienteDioViscosidadAceite: true, clienteDioBaseAceite: true, clienteDioPresentacionAceite: true }))
      }
    }
    const orden = { disponible: 0, pocas_unidades: 0, por_confirmar: 1, agotado: 2 }
    const todos = r.map(x => ({ x, d: disponibilidad(x.stock, tienda) })).sort((a, b) => orden[a.d.estado] - orden[b.d.estado] || sinPrecio(a.x, tienda) - sinPrecio(b.x, tienda) || usdDe(a.x, tienda) - usdDe(b.x, tienda))
    const limiteOtros = Math.max(MAX_RESULTADOS, 30)
    const esMasterOt = esMasterCtx(tienda, ctx)
    const soloEnMaster = tienda === 'maracay' && !esMasterOt && todos.length > 0 && todos.every(o => (o.x.stock?.tienda_1 ?? 0) <= 0 && (o.x.stock?.tienda_2 ?? 0) > 0)
    const resultados = []
    for (const { x, d } of todos.slice(0, limiteOtros)) resultados.push({ articulo: x.marca, descripcion: x.descripcion, ...(await precioONada(x, tienda, esMasterOt, 'otros')), disponibilidad: d })
    conTotales(resultados, input.cantidad)
    if (!soloEnMaster && resultados.some(x => x.pagando_en_dolares_usd)) ctx.enlace = enlaceWeb('otros', {}, tienda)
    const t = tiendaEfectiva((await import('./store.js')).tiendas()[tienda], esMasterOt)
    const dispOt = resultados.filter(x => x.disponibilidad?.estado === 'disponible' && x.pagando_en_dolares_usd > 0)
    let mensajeOtros = null, listasOtros = {}
    if (soloEnMaster) {
      mensajeOtros = 'Este artículo solo está disponible en nuestra tienda aliada Master Cauchos (donde también contamos con bicicletas disponibles 🚲).\n\nPuede comunicarse con ellos por WhatsApp para consultar disponibilidad y precios ✨\n\n📲 WhatsApp Master Cauchos: https://wa.me/584144885724\n📍 Av. Bolívar Este #150, diagonal al C.C. Parque Aragua, Maracay (La Pirelli de Parque Aragua)\n🕒 Lunes a Sábado: 8:00 am - 5:30 pm'
      if (ctx) ctx.mensajeTotalCauchos = mensajeOtros
    } else if (dispOt.length && !input.cantidad) {
      const sufD = esMasterOt ? '$' : '', sufCont = esMasterOt ? ' al contado' : ''
      const subM = esMasterOt ? `\n${SUB_MASTER_BS}` : ''
      const limpiarColor = s => String(s || '').replace(/\s*-\s*(GRIS|NEGRO|NEGRA|ROSADO|ROSADA|BLANCO|BLANCA|AZUL|ROJO|ROJA|VERDE|AMARILLO|AMARILLA|NARANJA|MORADO|MORADA|PLATEADO|DORADO)\b/gi, '').replace(/\s+/g, ' ').trim()
      const esScooter = dispOt.some(x => /\b(monopatin|scooter|patineta)\b/i.test(normSinTilde(`${x.articulo} ${x.descripcion || ''}`)))
      const nombreItem = x => {
        const base = `${x.articulo}${x.descripcion ? ` ${x.descripcion}` : ''}`.trim()
        return esScooter ? limpiarColor(base) : base
      }
      const dedupOt = []
      const vistosOt = new Set()
      for (const x of dispOt) {
        const nomOt = nombreItem(x)
        const pBs = x.pagando_en_bolivares_equivale_usd ?? x.pagando_en_dolares_usd
        const k = `${norm(nomOt)}|${pBs}|${x.pagando_en_dolares_usd}`
        if (!vistosOt.has(k)) { vistosOt.add(k); dedupOt.push({ x, nomOt, pBs, pUsd: x.pagando_en_dolares_usd }) }
      }
      const ordBs = [...dedupOt].sort((a, b) => a.pBs - b.pBs || a.pUsd - b.pUsd)
      const ordUsd = [...dedupOt].sort((a, b) => a.pUsd - b.pUsd || a.pBs - b.pBs)
      const titOt = esScooter ? '🛴 MONOPATINES ELÉCTRICOS / SCOOTERS DISPONIBLES' : 'Artículos disponibles ✅'
      const pieUsd = `Oferta válida por 12 horas.\nOFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS${esMasterOt ? ' AL CONTADO' : ''}, BINANCE Y ZELLE.`
      listasOtros = {
        mensaje_lista_bs: `${titOt}${subM}\n\n${ordBs.map(o => `-${o.nomOt} = ${o.pBs}${sufD}`).join('\n')}\n\n${pieListaBs(t, esMasterOt)}`,
        mensaje_lista_divisas: `${titOt}\n\n${ordUsd.map(o => `-${o.nomOt} = ${o.pUsd}${sufD}`).join('\n')}\n\n${pieUsd}`,
        mensaje_oferta_divisas: ofertaDivisasDe(dispOt, tienda, esMasterOt, 'otros'),
      }
      mensajeOtros = listasOtros.mensaje_lista_bs
      if (Array.isArray(ctx?.listasCauchos)) {
        const claveOt = `otros:${norm(input.texto || 'general')}`
        if (!ctx.listasCauchos.some(l => l.clave === claveOt)) {
          ctx.listasCauchos.push({
            clave: claveOt,
            categoria: 'otros',
            enlace: ctx.enlace || null,
            bs: listasOtros.mensaje_lista_bs,
            divisas: listasOtros.mensaje_lista_divisas,
            oferta: listasOtros.mensaje_oferta_divisas,
            preguntaUnidades: 'Puede revisar los modelos y colores disponibles en el enlace enviado arriba e indicarnos cuál le interesa 🙌',
          })
        }
      }
    }
    return { tienda: nombreTienda(tienda), ...(soloEnMaster && { aviso_sede: 'Este artículo solo está disponible en nuestra tienda aliada Master Cauchos (https://wa.me/584144885724).' }), etiqueta_tasa: t.etiqueta_tasa, ...agrupaTasa(resultados), ...listasOtros, ...(mensajeOtros && !listasOtros.mensaje_lista_bs && { mensaje_oficial: mensajeOtros }), total_coincidencias: r.length, resultados, nota: !r.length ? 'Sin coincidencias en inventario' : r.length > limiteOtros ? `Se muestran ${limiteOtros} de ${r.length}; pide más detalle para afinar` : undefined }
  }
  if (nombre === 'listar_servicios') {
    if (!tienda) return FALTA_TIENDA
    return ejecutarServicios(input, tienda, ctx)
  }
  if (nombre === 'guardar_cliente') {
    const data = { custom_attributes: {} }
    if (input.nombre) data.name = input.nombre
    if (input.telefono) data.phone_number = input.telefono.startsWith('+') ? input.telefono : `+58${input.telefono.replace(/^0/, '').replace(/\D/g, '')}`
    for (const k of ['vehiculo', 'placa', 'medida_caucho', 'marca_caucho', 'cantidad_cauchos']) if (input[k]) data.custom_attributes[k] = input[k]
    if (tienda) data.custom_attributes.tienda = nombreTienda(tienda)
    await cw.updateContact(ctx.contactId, data).catch(e => console.error(e.message))
    return { ok: true }
  }
  if (nombre === 'agendar_cita') {
    const malaHora = revisarHorario(input, tienda, ctx)
    if (malaHora) return { ok: false, error: malaHora }
    const propia = citas().find(c => c.conversacion === ctx.conversationId)
    if (propia && !input.reemplazar) return { ok: false, error: `Esta conversación ya tiene la cita #${propia.id} (${propia.fecha} ${propia.hora}). No agendes otra: confírmala al cliente. Si quiere cambiarla, vuelve a llamar con reemplazar=true.` }
    const { reemplazar, ...datos } = input
    if (!datos.telefono || /pendiente/i.test(datos.telefono)) datos.telefono = ctx.telefono   // en WhatsApp ya lo conocemos
    const cita = propia ? updateCita(propia.id, { ...datos, tienda }) : addCita({ ...datos, tienda, conversacion: ctx.conversationId })
    await cw.addLabels(ctx.conversationId, ['cita-agendada']).catch(() => {})
    if (ctx.contactId) await cw.updateContact(ctx.contactId, { custom_attributes: { proxima_cita: `${input.fecha} ${input.hora} · ${nombreTienda(tienda) || ''}` } }).catch(() => {})
    await cw.sendMessage(ctx.conversationId, `📅 Cita #${cita.id}${propia ? ' (reprogramada)' : ''}: ${input.nombre} · ${input.servicio} · ${input.fecha} ${input.hora}${tienda ? ' · ' + nombreTienda(tienda) : ''}`, true).catch(() => {})
    ctx.citaOk = true                                   // agent.js solo deja afirmar «cita agendada» si esto es verdad
    return { ok: true, cita }
  }
  if (nombre === 'pasar_a_humano') {
    await cw.addLabels(ctx.conversationId, ['requiere-humano']).catch(() => {})
    await traspasar(ctx.conversationId, ctx.equipo, `🙋 Handoff solicitado por el bot: ${input.motivo}`)
    ctx.handoff = true
    const hor = fueraDeHorarioLaboral(tienda || ctx?.tienda, ctx?.marca, ctx?.ahoraPrueba)
    if (hor.fuera) {
      ctx.fueraDeHorarioHandoff = hor.horarioTexto
      return {
        ok: true,
        fuera_de_horario_laboral: true,
        horario_laboral: hor.horarioTexto,
        mensaje_oficial: `Se ha asignado tu consulta a un asesor, quien te responderá dentro de nuestro horario laboral 🙌\n\n🕒 Horario de atención:\n${hor.horarioTexto}`,
      }
    }
    return { ok: true }
  }
  return { error: 'herramienta desconocida' }
}
