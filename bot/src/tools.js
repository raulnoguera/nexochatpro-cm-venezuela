import fs from 'node:fs'
import path from 'node:path'
import { inventario, baterias, aceites, filtros, bicicletas, otros, compatibilidad, compatibilidadFiltros, servicios, addCita, updateCita, citas, tiendas } from './store.js'
import { precio, disponibilidad, nombreTienda, horarioDe, ahoraCaracas } from './precios.js'
import * as cw from './chatwoot.js'
import { traspasar } from './equipos.js'
import { gruposDe, serviciosDe, marcasConGrupos, gruposParaBateria, sirvePolaridad, soloEnPar, stockTotalCiudad } from './lista.js'

const MAX_RESULTADOS = 6
const MAX_CAUCHOS = 14        // el protocolo de la tienda lista TODAS las opciones de una medida
const WEB = (process.env.WEB_URL || 'https://cmvenezuela.com').replace(/\/$/, '')
// Enlace a la web con esos mismos productos: se agrega después del mensaje con precios (ver agent.js)
const enlaceWeb = (cat, params, tienda) => `${WEB}/catalogo.html?${new URLSearchParams({ ciudad: tienda, cat, ...params })}`
const unico = (rs, campo) => { const v = [...new Set(rs.map(r => r[campo]).filter(Boolean))]; return v.length === 1 ? v[0] : null }
const norm = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const normMed = s => String(s || '').toUpperCase().replace(/\b([123]\d5)([3-8][05])(1[2-9]|2[0-2])(?!\d)/g, '$1/$2R$3').replace(/(\d{2,3})\s*[\/\-R\s]+\s*(\d{2,3})\s*[\/\-R\s]+R?\s*(\d{2}(?:[.,]5)?)(?!\d)/g, '$1/$2R$3').replace(/(\b1[789]5)\s*[\/\-R\s]+R?\s*(1[45])(?!\d)/g, '$1/$2').replace(/[^A-Z0-9]/g, '')
export const TIENE_MEDIDA_CAUCHO = /\b[123]\d5[3-8][05](?:1[2-9]|2[0-2])(?!\d)|\b[123]\d{2}\s*[\/\-R\s]\s*\d{2}\s*[\/\-R\s]*R?\s*[12]\d(?:[.,]5)?(?!\d)|\b1[789]5\s*(?:[\/\-]\s*1[45]|R\s*1[45])(?!\d)|\b3[0-7]\s*[xX*\/ ]\s*\d{1,2}[.,]\d{1,2}\s*[\/\-R\s]*1[567](?!\d)|\b(?:[789][.,]\d{1,2}|700|750|825)\s*[\/\-R\s]+R?\s*(?:1[567]|20)(?:[.,]5)?(?!\d)/i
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
        cantidad: { type: 'integer', description: 'Unidades que quiere el cliente. Pásala cuando ya eligió una opción: cada resultado trae entonces los totales exactos.' },
        tipo: { type: 'string', description: 'Viscosidad y/o tipo, ej. 20W-50, SEMISINTETICO, ATF, 2 Tiempos' },
        presentacion: { type: 'string', description: 'Ej. Litro, "4 Litros"' },
        marca: { type: 'string' },
      },
    },
  },
  {
    name: 'buscar_filtros',
    description: 'Busca filtros de aceite disponibles en inventario según el vehículo del cliente (marca, modelo, año y motor opcional, usando el catálogo oficial Millard Venezuela) o por código/referencia del filtro (ej. ML-3593, 51348, WL-7570). Solo se venden filtros de aceite.',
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
    description: 'Lista servicios del taller (montaje, balanceo, alineación, etc.) con precio en dólares y en bolívares según la tienda.',
    input_schema: { type: 'object', properties: { tienda: TIENDA } },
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
    description: 'Transfiere la conversación a un asesor humano. Úsala si el cliente lo pide, hay un reclamo, quiere negociar, pagar o el tema no está en tus herramientas.',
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
    if (fijas.includes(norm(x.marca))) return true
    const g = por.get(grupoKey(x, tienda)), k = grupoKey(x, tienda) + '|' + usdDe(x, tienda) + '|' + usdBsDe(x, tienda)
    x.modelo_oculto = new Set(g.map(y => usdDe(y, tienda) + '|' + usdBsDe(y, tienda))).size === 1          // un solo precio en el grupo: sin modelo
    return !usados.has(k) && usados.add(k)                                           // una línea por precio distinto
  })
}
const modeloVisible = (x, input) => Boolean(input.codigo) || !x.modelo_oculto
// Productos sin precio en la lista: no se inventa ningún monto; Nexo debe decir que un asesor lo confirma
// Cada ciudad tiene su precio: Maracay usa usd y usd_bs; Caracas, usd_c y usd_bs_c. Los productos que solo se venden en Caracas no se ofrecen en Maracay.
const usdDe = (x, tienda) => (tienda === 'caracas' ? x.usd_c : x.usd) || 0
const usdBsDe = (x, tienda) => (tienda === 'caracas' ? x.usd_bs_c : x.usd_bs)
const enCiudad = (x, tienda) => !(x.solo === 'caracas' && tienda !== 'caracas')
const sinPrecio = (x, tienda) => (usdDe(x, tienda) > 0 ? 0 : 1)
const precioONada = async (x, tienda) => (usdDe(x, tienda) > 0 ? precio(usdDe(x, tienda), tienda, usdBsDe(x, tienda)) : { precio: 'por_consultar', instruccion: 'No hay precio publicado: dile al cliente que un asesor le confirma el precio; no des ningún monto.' })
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
    const maxSt = r._stock_total; delete r._stock_total
    if (!(q >= 1) || r.pagando_en_dolares_usd === undefined) continue
    if (r.venta_minima === 'solo_en_par' && q % 2 === 1) {
      const cand = q === 1 ? [2] : [q - 1, q + 1]
      let pares = cand.filter(p => maxSt <= 0 || maxSt >= 999 || p <= maxSt)
      if (!pares.length) pares = maxSt >= 2 && maxSt % 2 === 0 ? [maxSt] : [2]
      r.cantidad_impar_no_permitida = {
        cantidad_solicitada: q,
        motivo: 'Este caucho solo está disponible para venta en cantidades pares (2, 4, 6…). No des monto total para cantidad impar; explícale al cliente que se vende en par y ofrécele el total en cantidad par.',
        opciones_en_par: pares.map(p => ({ cantidad: p, pagando_en_dolares_usd: por(r.pagando_en_dolares_usd, p), ...(r.pagando_en_bolivares_equivale_usd && { pagando_en_bolivares_equivale_usd: por(r.pagando_en_bolivares_equivale_usd, p) }), pagando_en_bolivares_bs: por(r.pagando_en_bolivares_bs, p) })),
      }
    } else if (q > 1) {
      r.totales = { cantidad: q, pagando_en_dolares_usd: por(r.pagando_en_dolares_usd, q), ...(r.pagando_en_bolivares_equivale_usd && { pagando_en_bolivares_equivale_usd: por(r.pagando_en_bolivares_equivale_usd, q) }), pagando_en_bolivares_bs: por(r.pagando_en_bolivares_bs, q) }
    }
  }
}
// La cita debe tener fecha y hora válidas, no estar en el pasado y caer dentro del horario de la tienda (el modelo no lo cumplía solo)
const aMin = h => { const m = String(h).match(/^(\d{1,2}):(\d{2})$/); return m ? +m[1] * 60 + +m[2] : null }
function revisarHorario({ fecha, hora }, tienda, ctx) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha)) || aMin(hora) === null) return 'La fecha debe ser YYYY-MM-DD y la hora HH:MM en 24 h. Corrígelas y vuelve a llamar.'
  const hoy = ahoraCaracas()
  if (`${fecha} ${String(hora).padStart(5, '0')}` < hoy) return `Esa fecha y hora ya pasaron (ahora son las ${hoy.slice(11)} del ${hoy.slice(0, 10)}). Pídele al cliente otra hora y no digas que quedó agendada.`
  const h = tienda && horarioDe(tienda, ctx?.marca)
  if (new Date(`${fecha}T12:00:00-04:00`).getDay() === 0) return 'Los domingos la tienda está cerrada. Ofrece otro día de lunes a sábado y no digas que quedó agendada.'
  if (h && (aMin(hora) < h.desde || aMin(hora) > h.hasta)) return `Esa hora está fuera del horario de la tienda (${h.texto}). Ofrécele una hora dentro del horario y no digas que quedó agendada.`
  return null
}
const FALTA_TIENDA = { error: 'tienda_desconocida', instruccion: 'Pregunta al cliente si comprará en Maracay o en Caracas y vuelve a llamar la herramienta con la ciudad.' }

export async function ejecutar(nombre, input, ctx) {
  const tienda = input.tienda || ctx.tienda
  if (input.tienda && !ctx.tienda) ctx.tienda = input.tienda     // la recordamos durante la conversación

  if (nombre === 'buscar_cauchos') {
    if (!tienda) return FALTA_TIENDA
    if (!input.codigo && (!input.medida || !TIENE_MEDIDA_CAUCHO.test(String(input.medida)) || ctx?.clienteDioMedida === false)) {
      return {
        sin_medida: true,
        instruccion: 'PROHIBIDO buscar o sugerir cauchos sin que el cliente haya dado la medida completa (nunca deduzcas medida por modelo o año del vehículo, ni busques solo por rin o marca). Responde pidiendo únicamente la medida exacta: «¿Qué medida exacta de cauchos necesita? 🛞» (si el cliente nombró su vehículo y no sabe la medida, indícale que está en el lateral del caucho o en la etiqueta del marco de la puerta del conductor). No muestres precios ni sugieras medidas.',
      }
    }
    let r = inventario().filter(x => enCiudad(x, tienda))
    if (input.medida) r = r.filter(x => normMed(x.medida).includes(normMed(input.medida)))
    if (input.rin) r = r.filter(x => x.rin === input.rin)
    if (input.marca) r = r.filter(x => x.marca.toLowerCase().includes(input.marca.toLowerCase()))
    if (input.codigo) { const k = String(input.codigo).trim(); r = r.filter(x => x.codigo_cm === k || x.codigo_mc === k || x.codigo_ccs === k) }     // código exacto, sin tolerancia
    else {
      // En listas por medida nunca se mezclan opciones agotadas ni sin precio cuando sí hay opciones disponibles con precio
      const vendibles = r.filter(x => usdDe(x, tienda) > 0 && disponibilidad(x.stock, tienda).estado === 'disponible')
      if (vendibles.length) r = vendibles
      const medidasUnicas = [...new Set(r.map(x => x.medida).filter(Boolean))]
      if (medidasUnicas.length > 1) {
        return {
          medida_incompleta: true,
          instruccion: 'La medida indicada coincide con varias medidas distintas. Pídele al cliente la medida exacta completa con su rin (viene en el lateral del caucho); no muestres precios aún.',
        }
      }
      r = agrupaModelos(r, tienda)
    }
    const t = (await import('./store.js')).tiendas()[tienda]
    const resultados = []
    const orden = { disponible: 0, pocas_unidades: 0, por_confirmar: 1, agotado: 2 }
    // Orden estricto de menor a mayor precio (primero referencia Bs, luego divisa)
    const todos = r.map(x => ({ x, d: disponibilidad(x.stock, tienda) })).sort((a, b) => orden[a.d.estado] - orden[b.d.estado] || sinPrecio(a.x, tienda) - sinPrecio(b.x, tienda) || (usdBsDe(a.x, tienda) || usdDe(a.x, tienda)) - (usdBsDe(b.x, tienda) || usdDe(b.x, tienda)) || usdDe(a.x, tienda) - usdDe(b.x, tienda))
    // En rin 13 y rin 14 se omite el tipo HT (se sobreentiende); solo se muestra si es AT u otro tipo especial
    const tipoLista = x => (x.tipo && !((x.rin === 13 || x.rin === 14) && /^HT$/i.test(x.tipo.trim())) ? x.tipo.trim() : '')
    const marcaLista = x => ((x.rin === 13 || x.rin === 14) ? String(x.marca || '').replace(/\s+HT$/i, '').trim() : x.marca)
    for (const { x, d } of todos.slice(0, MAX_CAUCHOS)) {
      const tip = tipoLista(x)
      resultados.push({ marca: marcaLista(x), ...(x.modelo && modeloVisible(x, input) && { modelo: x.modelo }), ...(tip && { tipo: tip }), ...(x.lonas && { lonas: x.lonas }), ...(soloEnPar(x, tienda) && { venta_minima: 'solo_en_par' }), _stock_total: stockTotalCiudad(x.stock, tienda), ...(serviciosDe(x).length && { servicios_incluidos: serviciosDe(x) }), ...(x.espec?.length && { especificaciones: x.espec.map(e => `${e.k}: ${e.v}`).join('; ') }), medida: x.medida, ...(x.detalle && { presentacion: x.detalle }), ...(x.nota && { nota: x.nota }), ...(await precioONada(x, tienda)), disponibilidad: d })
    }
    conTotalesCauchos(resultados, input.cantidad)
    const disp = resultados.filter(x => x.disponibilidad?.estado === 'disponible' && x.pagando_en_dolares_usd !== undefined)
    const nom = x => [x.marca, x.modelo && !norm(x.marca).includes(norm(x.modelo)) ? x.modelo : '', x.tipo].filter(Boolean).join(' ')
    const enPar = disp.filter(x => x.venta_minima === 'solo_en_par')
    const avisoPar = !input.cantidad && enPar.length
      ? (enPar.length === disp.length
          ? 'Mantén las líneas de precios limpias (solo el precio unitario, sin texto extra). Cuando preguntes al cliente cuántas unidades necesita, indícale que esta medida disponible se vende en cantidades pares (2, 4, 6…).'
          : `Mantén las líneas de precios limpias (solo el precio unitario, sin texto extra). Cuando preguntes al cliente cuántas unidades necesita, indícale que ${enPar.map(nom).join(', ')} está disponible solo para venta en cantidades pares (2, 4, 6…).`)
      : undefined
    const med = unico(r.map(x => ({ m: x.medida })), 'm'), rin = unico(r.map(x => ({ r: x.rin })), 'r')
    const enlaceMedida = disp.length && (med || rin) ? enlaceWeb('cauchos', { ...(med && { medida: med }), ...(rin && { rin }) }, tienda) : null
    if (enlaceMedida) ctx.enlace = enlaceMedida
    let listas = {}
    if (!input.cantidad && med && disp.length) {
      const tit = `🛞 ${med.replace(/R/i, '/')}`
      const incluye = '✅ INCLUYE:  Montura + Balanceo + válvulas + Calibración + 5 años de garantía.'
      const ordBs = [...disp].sort((a, b) => (a.pagando_en_bolivares_equivale_usd ?? a.pagando_en_dolares_usd) - (b.pagando_en_bolivares_equivale_usd ?? b.pagando_en_dolares_usd))
      const ordUsd = [...disp].sort((a, b) => a.pagando_en_dolares_usd - b.pagando_en_dolares_usd)
      const pieBs = t.moneda_bs === 'EUR'
        ? 'Oferta válida por 12 horas\nPara con el tipo de cambio oficial de la moneda extranjera de mayor valor publicada por el BCV/€.'
        : 'Oferta válida por 12 horas\nPara pagos en bolívares al tipo de cambio oficial publicado por el BCV.'
      const pieUsd = 'Oferta válida por 12 horas.\nOFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS, BINANCE Y ZELLE.'
      listas = {
        mensaje_lista_bs: `${tit}\n\n${ordBs.map(x => `-${nom(x)} = ${x.pagando_en_bolivares_equivale_usd ?? x.pagando_en_dolares_usd}`).join('\n')}\n\n${incluye}\n\n${pieBs}`,
        mensaje_lista_divisas: `${tit}\n\n${ordUsd.map(x => `-${nom(x)} = ${x.pagando_en_dolares_usd}`).join('\n')}\n\n${incluye}\n\n${pieUsd}`,
        mensaje_oferta_divisas: 'Si desea cancelar en divisas podemos realizarle un descuento adicional ✨\n\n¿Desea que le envíe la lista del precio de descuento para con pagos en divisas?',
      }
      if (!input.marca && !input.codigo && Array.isArray(ctx?.listasCauchos) && !ctx.listasCauchos.some(l => l.medida === med)) {
        const preguntaUnidades = enPar.length
          ? (enPar.length === disp.length
              ? '¿Cuántas unidades necesita y qué marca prefiere?\n(Esta medida disponible se vende en cantidades pares: 2, 4, 6…).'
              : `¿Cuántas unidades necesita y qué marca prefiere?\n(${enPar.map(nom).join(', ')} está disponible solo para venta en cantidades pares: 2, 4, 6…).`)
          : '¿Cuántas unidades necesita y qué marca prefiere?'
        ctx.listasCauchos.push({
          medida: med,
          enlace: enlaceMedida,
          bs: listas.mensaje_lista_bs,
          divisas: listas.mensaje_lista_divisas,
          oferta: listas.mensaje_oferta_divisas,
          preguntaUnidades,
        })
      }
    }
    return { tienda: nombreTienda(tienda), acepta_cashea: t.cashea, etiqueta_tasa: t.etiqueta_tasa, ...agrupaTasa(resultados), ...listas, ...(avisoPar && { aviso_venta_en_par: avisoPar }), total_coincidencias: r.length, resultados, nota: !r.length ? 'Sin coincidencias en inventario' : r.length > MAX_CAUCHOS ? `Se muestran ${MAX_CAUCHOS} de ${r.length}; pide medida o marca para afinar` : undefined }
  }
  if (nombre === 'buscar_baterias' || nombre === 'buscar_aceites') {
    if (!tienda) return FALTA_TIENDA
    const bat = nombre === 'buscar_baterias'
    let r = (bat ? baterias() : aceites()).filter(x => enCiudad(x, tienda))
    const tiene = (campo, v) => r.filter(x => norm(x[campo]).includes(norm(v)))
    if (input.marca) r = r.filter(x => norm(x.marca).includes(norm(input.marca)) || norm(x.descripcion).includes(norm(input.marca)))
    let compat
    if (bat && (input.vehiculo_marca || input.vehiculo_modelo)) {                     // el grupo sale SOLO de la tabla de compatibilidad, nunca de la memoria del modelo
      const filas = compatibilidad().filter(c => (!input.vehiculo_marca || norm(c.marca).includes(norm(input.vehiculo_marca))) && (!input.vehiculo_modelo || norm(c.modelo).includes(norm(input.vehiculo_modelo))) && (!input.anio || (input.anio >= c.desde && input.anio <= c.hasta)))
      if (!filas.length) return { tienda: nombreTienda(tienda), sin_datos_compatibilidad: true, instruccion: 'Ese vehículo no está en la tabla de compatibilidad. No adivines el grupo: pide el grupo que dice la batería actual o pasa a un asesor (pasar_a_humano).' }
      const conDatos = marcasConGrupos(compatibilidad())
      const porMarca = {}; for (const c of filas) for (const [k, t] of Object.entries(c.grupos || {})) porMarca[k] = [...new Set([...(porMarca[k] || []), ...gruposDe(t)])]
      compat = { vehiculo: [...new Set(filas.map(c => `${c.marca} ${c.modelo}`))].join(', '), ...([...new Set(filas.map(c => c.polaridad).filter(Boolean))].length && { polaridad_vehiculo: [...new Set(filas.map(c => c.polaridad).filter(Boolean))].join(' / '), nota_polaridad: 'Solo se muestran baterías de esa polaridad; los grupos 30H, 30HCT, 4D y 8D no dependen de la polaridad.' }), ...(Object.keys(porMarca).length ? { grupo_segun_marca_de_bateria: porMarca, aviso: 'El grupo depende de la marca de la batería: no mezcles grupos de otras marcas. Las marcas que no salen aquí no tienen dato para este vehículo: no las recomiendes por vehículo, pide el grupo de la batería actual o pasa a un asesor.' } : { grupos_compatibles: [...new Set(filas.map(c => c.grupo))] }) }
      r = r.filter(x => filas.some(c => gruposParaBateria(c, x.marca, conDatos).some(g => gruposDe(x.grupo).includes(g)) && sirvePolaridad(c.polaridad, x.grupo, x.descripcion)))      // el grupo depende de la marca de la batería
    }
    if (bat) { if (input.grupo) r = tiene('grupo', input.grupo); if (input.amperaje) r = r.filter(x => x.amp === input.amperaje) }
    else {
      if (input.tipo) r = tiene('tipo', input.tipo)
      if (input.presentacion) r = r.filter(x => norm(x.presentacion) === norm(input.presentacion) || norm(x.presentacion).startsWith(norm(input.presentacion)))
      const vendibles = r.filter(x => usdDe(x, tienda) > 0 && disponibilidad(x.stock, tienda).estado === 'disponible')
      if (vendibles.length) r = vendibles
    }
    const t = (await import('./store.js')).tiendas()[tienda]
    const orden = { disponible: 0, pocas_unidades: 0, por_confirmar: 1, agotado: 2 }
    const todos = r.map(x => ({ x, d: disponibilidad(x.stock, tienda) })).sort((a, b) => orden[a.d.estado] - orden[b.d.estado] || sinPrecio(a.x, tienda) - sinPrecio(b.x, tienda) || usdDe(a.x, tienda) - usdDe(b.x, tienda))
    const resultados = []
    for (const { x, d } of todos.slice(0, MAX_RESULTADOS)) resultados.push({
      marca: x.marca, ...(bat ? { descripcion: x.descripcion, grupo: x.grupo, ...(x.garantia && { garantia_meses: x.garantia }), ...((x.servicios || []).filter(z => !z.startsWith('-')).length && { servicios_incluidos: x.servicios.filter(z => !z.startsWith('-')) }), ...(x.espec?.length && { especificaciones: x.espec.map(e => `${e.k}: ${e.v}`).join('; ') }) } : { tipo: x.tipo, presentacion: x.presentacion }),
      ...(x.nota && { nota: x.nota }), ...(await precioONada(x, tienda)), disponibilidad: d })
    conTotales(resultados, input.cantidad)
    if (resultados.some(x => x.pagando_en_dolares_usd)) {
      const g = bat ? unico(r.map(x => ({ g: x.grupo })), 'g') : null, ti = bat ? null : unico(r.map(x => ({ t: x.tipo })), 't'), pr = bat ? null : unico(r.map(x => ({ p: x.presentacion })), 'p')
      ctx.enlace = enlaceWeb(bat ? 'baterias' : 'aceites', { ...(g && { grupo: g }), ...(ti && { tipo: ti }), ...(pr && { presentacion: pr }) }, tienda)
    }
    return { tienda: nombreTienda(tienda), acepta_cashea: t.cashea, etiqueta_tasa: t.etiqueta_tasa, ...agrupaTasa(resultados), ...(compat && { compatibilidad: compat, aviso: 'Dile que confirme con la batería actual (grupo y polaridad) antes de comprar.' }), total_coincidencias: r.length, resultados, nota: !r.length ? 'Sin coincidencias en inventario' : r.length > MAX_RESULTADOS ? `Se muestran ${MAX_RESULTADOS} de ${r.length}; pide grupo, marca o presentación para afinar` : undefined }
  }
  if (nombre === 'buscar_filtros') {
    if (!tienda) return FALTA_TIENDA
    let r = filtros().filter(x => enCiudad(x, tienda))
    let compatFiltro = null
    if (input.vehiculo_marca || input.vehiculo_modelo) {
      const toksMod = String(input.vehiculo_modelo || '').split(/\s+/).map(norm).filter(Boolean)
      let filas = compatibilidadFiltros().filter(c => {
        if (input.vehiculo_marca && !norm(c.marca).includes(norm(input.vehiculo_marca))) return false
        if (toksMod.length && !toksMod.every(tk => norm(`${c.marca} ${c.modelo} ${c.motor || ''}`).includes(tk))) return false
        if (input.anio && !((c.desde || 0) <= input.anio && input.anio <= (c.hasta || 9999))) return false
        return true
      })
      if (input.motor && filas.length) {
        const porMotor = filas.filter(c => norm(c.motor).includes(norm(input.motor)))
        if (porMotor.length) filas = porMotor
      }
      if (!filas.length) {
        return {
          tienda: nombreTienda(tienda),
          sin_datos_compatibilidad: true,
          instruccion: 'Ese vehículo/año no aparece en el catálogo Millard Venezuela de filtros de aceite. NUNCA adivines el filtro: pídele al cliente el código del filtro que tiene puesto actualmente o pasa la conversación a un asesor (pasar_a_humano).',
        }
      }
      const refs = [...new Set(filas.map(c => norm(c.referencia)).filter(Boolean))]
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
    const t = (await import('./store.js')).tiendas()[tienda]
    const orden = { disponible: 0, pocas_unidades: 0, por_confirmar: 1, agotado: 2 }
    const todos = r.map(x => ({ x, d: disponibilidad(x.stock, tienda) })).sort((a, b) => orden[a.d.estado] - orden[b.d.estado] || sinPrecio(a.x, tienda) - sinPrecio(b.x, tienda) || usdDe(a.x, tienda) - usdDe(b.x, tienda))
    const resultados = []
    for (const { x, d } of todos.slice(0, MAX_RESULTADOS + 2)) {
      resultados.push({
        marca: x.marca,
        modelo_filtro: x.modelo,
        ...(x.equivalencia && { equivalencia_millard: x.equivalencia }),
        ...(x.tipo && { tipo_filtro: x.tipo }),
        ...(await precioONada(x, tienda)),
        disponibilidad: d,
      })
    }
    conTotales(resultados, input.cantidad)
    return {
      tienda: nombreTienda(tienda),
      etiqueta_tasa: t.etiqueta_tasa,
      ...agrupaTasa(resultados),
      ...(compatFiltro && { compatibilidad: compatFiltro }),
      regla_filtros: 'Solo vendemos filtros de aceite. Todas las marcas cuestan REF 6 excepto Millard que cuesta REF 8 (si el cliente lleva combo de cambio de aceite y quiere filtro marca Millard, cancela solo REF 2 adicionales).',
      total_coincidencias: r.length,
      resultados,
      nota: !r.length ? 'Sin existencia disponible de ese filtro en esta ciudad' : undefined,
    }
  }
  if (nombre === 'buscar_bicicletas') {
    // Las bicicletas están disponibles únicamente en la sede Master Cauchos (Maracay, +58 414-4885724)
    let r = bicicletas().filter(x => enCiudad(x, 'maracay'))
    if (input.rin) r = r.filter(x => x.rin === Number(input.rin))
    if (input.modelo) r = r.filter(x => norm(x.modelo) === norm(input.modelo))
    const dispMaster = st => ((st?.tienda_2 ?? 0) > 0
      ? { estado: 'disponible', detalle: 'Disponible únicamente en Master Cauchos (Maracay)' }
      : { estado: 'agotado', detalle: 'Sin existencia en Master Cauchos' })
    const orden = { disponible: 0, pocas_unidades: 0, por_confirmar: 1, agotado: 2 }
    const todos = r.map(x => ({ x, d: dispMaster(x.stock) })).sort((a, b) => orden[a.d.estado] - orden[b.d.estado] || sinPrecio(a.x, 'maracay') - sinPrecio(b.x, 'maracay') || usdDe(a.x, 'maracay') - usdDe(b.x, 'maracay'))
    const resultados = []
    for (const { x, d } of todos.slice(0, MAX_RESULTADOS)) resultados.push({ modelo: x.modelo, rin: x.rin, ...(x.para && { para: x.para }), ...(x.colores && { colores: x.colores }), ...(await precioONada(x, 'maracay')), disponibilidad: d })
    conTotales(resultados, input.cantidad)
    if (resultados.some(x => x.pagando_en_dolares_usd)) { const rin = unico(r.map(x => ({ r: x.rin })), 'r'); ctx.enlace = enlaceWeb('bicicletas', rin ? { rin } : {}, 'maracay') }
    const t = (await import('./store.js')).tiendas().maracay
    const esMaster = /master/i.test(ctx?.marca || '')
    return {
      tienda: 'Master Cauchos (Maracay)',
      sede_exclusiva: 'Master Cauchos · Av. Bolívar Este #150, diagonal al C.C. Parque Aragua, Maracay · WhatsApp +58 414-4885724',
      ...(!esMaster && { aviso_sede: 'Las bicicletas están disponibles únicamente en nuestra sede Master Cauchos en Maracay (diagonal al C.C. Parque Aragua). Acláraselo al cliente y dale el contacto directo de Master Cauchos: +58 414-4885724.' }),
      etiqueta_tasa: t.etiqueta_tasa,
      ...agrupaTasa(resultados),
      total_coincidencias: r.length,
      resultados,
      nota: !r.length ? 'Sin coincidencias en inventario' : r.length > MAX_RESULTADOS ? `Se muestran ${MAX_RESULTADOS} de ${r.length}; pide el rin para afinar` : undefined,
    }
  }
  if (nombre === 'buscar_otros') {
    if (!tienda) return FALTA_TIENDA
    const palabras = String(input.texto ?? '').split(/\s+/).map(norm).filter(Boolean)
    const r = otros().filter(x => enCiudad(x, tienda) && palabras.every(p => norm(`${x.marca} ${x.descripcion}`).includes(p)))
    const orden = { disponible: 0, pocas_unidades: 0, por_confirmar: 1, agotado: 2 }
    const todos = r.map(x => ({ x, d: disponibilidad(x.stock, tienda) })).sort((a, b) => orden[a.d.estado] - orden[b.d.estado] || sinPrecio(a.x, tienda) - sinPrecio(b.x, tienda) || usdDe(a.x, tienda) - usdDe(b.x, tienda))
    const resultados = []
    for (const { x, d } of todos.slice(0, MAX_RESULTADOS)) resultados.push({ articulo: x.marca, descripcion: x.descripcion, ...(await precioONada(x, tienda)), disponibilidad: d })
    conTotales(resultados, input.cantidad)
    if (resultados.some(x => x.pagando_en_dolares_usd)) ctx.enlace = enlaceWeb('otros', {}, tienda)
    const t = (await import('./store.js')).tiendas()[tienda]
    return { tienda: nombreTienda(tienda), etiqueta_tasa: t.etiqueta_tasa, ...agrupaTasa(resultados), total_coincidencias: r.length, resultados, nota: !r.length ? 'Sin coincidencias en inventario' : r.length > MAX_RESULTADOS ? `Se muestran ${MAX_RESULTADOS} de ${r.length}; pide más detalle para afinar` : undefined }
  }
  if (nombre === 'listar_servicios') {
    if (!tienda) return FALTA_TIENDA
    const lista = []
    for (const s of servicios()) lista.push({ servicio: s.nombre, duracion_min: s.min, ...(await precio(s.usd, tienda)) })
    return { tienda: nombreTienda(tienda), etiqueta_tasa: tiendas()[tienda].etiqueta_tasa, ...agrupaTasa(lista), servicios: lista }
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
    await cw.sendMessage(ctx.conversationId, `🙋 Handoff solicitado por el bot: ${input.motivo}`, true).catch(() => {})
    await cw.addLabels(ctx.conversationId, ['requiere-humano']).catch(() => {})
    await traspasar(ctx.conversationId, ctx.equipo)
    ctx.handoff = true
    return { ok: true }
  }
  return { error: 'herramienta desconocida' }
}
