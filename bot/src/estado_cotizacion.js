// Estado único y determinista de cotización de aceite por conversación (forward pass cronológico).
// Evita arrastrar marcas viejas al cambiar de aceite, mezclar precios de divisas con Bs,
// doble-sumar recargos (+2 Millard) o perder la bandera de factura fiscal (+16% IVA).

const norm = s => String(s || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/\s+/g, ' ').trim()

const dist1 = (a, b) => {
  if (!a || !b || Math.abs(a.length - b.length) > 1) return false
  if (a.length === b.length) {
    let diff = 0
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++diff > 1) return false
    return diff <= 1
  }
  const [s, l] = a.length < b.length ? [a, b] : [b, a]
  let i = 0, j = 0, diff = 0
  while (i < s.length && j < l.length) {
    if (s[i] === l[j]) { i++; j++ }
    else { if (++diff > 1) return false; j++ }
  }
  return true
}

function extraerItemsDeLista(texto) {
  const items = []
  let cabActual = null
  for (const raw of String(texto || '').split('\n')) {
    const l = raw.trim()
    if (/^🛢️/.test(l)) { cabActual = l; continue }
    const mm = l.match(/^-([^=]+)=\s*(\d+(?:[.,]\d+)?)/)
    if (mm) {
      const marca = mm[1].trim()
      items.push({
        marca,
        marcaBase: norm(marca.split('(')[0].trim()),
        esGalon: /\bgal[oó]n\b/i.test(marca),
        ref: Number(mm[2].replace(',', '.')),
        cab: cabActual,
      })
    }
  }
  if (!items.length) {
    const mRef = String(texto || '').match(/(?:Precio(?:\s+unitario)?|Referencia|=)\s*=?\s*(\d+(?:[.,]\d+)?)/i)
    const mMar = String(texto || '').match(/MARCA:\s*([^\n]+)/i)
    const mCab = String(texto || '').match(/(🛢️[^\n]+)/)
    if (mRef) {
      const marca = mMar ? mMar[1].trim() : null
      items.push({
        marca,
        marcaBase: marca ? norm(marca.split('(')[0].trim()) : null,
        esGalon: Boolean(marca && /\bgal[oó]n\b/i.test(marca)),
        ref: Number(mRef[1].replace(',', '.')),
        cab: mCab ? mCab[1].trim() : null,
      })
    }
  }
  return items
}

function detectarMarcaEnLista(texto, items) {
  if (!texto || !items?.length) return null
  const n = norm(texto)
  const toks = n.split(/[^a-z0-9]+/).filter(tk => tk.length >= 4)
  // Primero coincidencia exacta de marcaBase (priorizar las más largas para evitar colisiones parciales)
  const bases = [...new Set(items.map(it => it.marcaBase).filter(Boolean))].sort((a, b) => b.length - a.length)
  for (const b of bases) {
    if (new RegExp(`\\b${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(n)) return b
  }
  // Luego tolerancia de 1 letra por typo (ej. "motuñ" -> "motul", "chronos" -> "chronus")
  for (const b of bases) {
    if (b.length >= 4 && toks.some(tk => dist1(tk, b))) return b
  }
  return null
}

function extraerCambioAceiteEnTexto(t) {
  let viscosidad = null, base = null, litros = null
  const mv = t.match(/\b(0|5|10|15|20|25)\s*(?:w\s*[-/ ]?\s*|[-/ ]\s*)(20|30|40|50|60)\b/i)
    || t.match(/\b(5|10|15|20|25)(20|30|40|50|60)\b/)
  if (mv && !/^20(2\d|30)$/.test(`${mv[1]}${mv[2]}`)) viscosidad = `${mv[1]}W-${mv[2]}`

  if (/\b(full\s*sint[eé]tic\w*)\b/i.test(t)) base = 'FULL SINTETICO'
  else if (/\b(semi\s*sint[eé]tic\w*|semisint[eé]tic\w*|semisintet\w*|semisntetic\w*|semi)\b/i.test(t)) base = 'SEMISINTETICO'
  else if (/\b(sint[eé]tic\w*|sintetco|sinteico|sintetcio|sintetio|syntetic\w*)\b/i.test(t)) base = 'SINTETICO'
  else if (/\b(mineral\w*|muneral|minerla|minerl|minral|meneral|minereal)\b/i.test(t)) base = 'MINERAL'

  const sinRuido = t
    .replace(/\b(0|5|10|15|20|25)\s*(?:w\s*[-/ ]?\s*|[-/ ]\s*)(20|30|40|50|60)\b/gi, ' ')
    .replace(/\b(5|10|15|20|25)(20|30|40|50|60)\b/g, ' ')
    .replace(/\bcuatro\b/gi, '4').replace(/\bcinco\b/gi, '5').replace(/\bseis\b/gi, '6')
    .replace(/\bsiete\b/gi, '7').replace(/\bocho\b/gi, '8')
  const mp = sinRuido.match(/\b0?([4-8])\s*(?:litros?|lts?|l)\b|\b(?:combo|cambio)\s+(?:de\s+)?0?([4-8])\b/i)
  if (mp) litros = `${mp[1] || mp[2]} Litros`
  return { viscosidad, base, litros }
}

/**
 * Construye el estado único y cronológico de la cotización de aceite activa.
 */
export function construirEstadoAceite(mensajes = [], ctx = null) {
  const estado = {
    activo: false,
    viscosidad: null,
    base: null,
    presentacion: null,
    marca: null,           // marcaBase normalizada (ej. 'valvoline', 'shell', 'motul')
    variante: null,        // 'galon' | 'litro' | null
    moneda: 'bs',          // 'bs' | 'divisas'
    conFactura: false,
    filtroMarca: null,     // 'MILLARD' | 'FC' | ...
    filtroAdic: 0,
    adicPorMarca: {},      // ej. { millard: 2 }
    vehiculoConfirmado: false,
    listaBs: null,         // texto de la última lista Bs sin IVA/CON FILTRO del aceite actual
    listaDiv: null,        // texto de la última lista divisas sin IVA/CON FILTRO del aceite actual
    itemsBs: [],
    itemsDiv: [],
  }

  for (const m of mensajes) {
    if (!m || m.private || !m.content) continue
    const c = String(m.content)

    if (m.message_type === 1) {
      // Mensaje del bot
      if (/🛢️/.test(c)) {
        estado.activo = true
        const esAjustada = /CON FILTRO\s+|Con factura fiscal/i.test(c)
        const esDiv = /OFERTA EXCLUSIVA|divisas al contado|pagos en divisas/i.test(c) && !/Monto en Bs/i.test(c)
        const mPres = c.match(/\b([4-8]\s*Litros|Litro|Gal[oó]n|Paila)\b/i)
        const mCab = c.match(/🛢️\s*([^\n(]+)/)
        const cambioCab = mCab ? extraerCambioAceiteEnTexto(mCab[1]) : {}

        // Si el bot mostró una lista base de un aceite distinto (otra viscosidad, base o litros), resetear marca/variante
        const cambioTipo = (
          (cambioCab.viscosidad && estado.viscosidad && cambioCab.viscosidad !== estado.viscosidad) ||
          (cambioCab.base && estado.base && cambioCab.base !== estado.base && !(estado.base === 'SINTETICO' && cambioCab.base === 'FULL SINTETICO')) ||
          (mPres && estado.presentacion && norm(mPres[1]) !== norm(estado.presentacion) && /\d+\s*litros/i.test(mPres[1]))
        )
        if (cambioTipo && !esAjustada) {
          estado.marca = null
          estado.variante = null
          estado.listaBs = null
          estado.listaDiv = null
          estado.itemsBs = []
          estado.itemsDiv = []
        }
        if (cambioCab.viscosidad) estado.viscosidad = cambioCab.viscosidad
        if (cambioCab.base) estado.base = cambioCab.base
        if (mPres && /\d+\s*litros/i.test(mPres[1])) estado.presentacion = mPres[1]
        else if (mPres && !estado.presentacion) estado.presentacion = mPres[1]

        if (!esAjustada) {
          const items = extraerItemsDeLista(c)
          const marcasUnicas = [...new Set(items.map(it => it.marcaBase).filter(Boolean))]
          if (esDiv) {
            // Si es lista completa (>1 marca) o todavía no hay listaDiv, guardar
            if (marcasUnicas.length > 1 || !estado.itemsDiv.length) {
              estado.listaDiv = c
              estado.itemsDiv = items
            }
            estado.moneda = 'divisas'
          } else {
            if (marcasUnicas.length > 1 || !estado.itemsBs.length) {
              estado.listaBs = c
              estado.itemsBs = items
            }
            if (marcasUnicas.length === 1 && !estado.marca) estado.marca = marcasUnicas[0]
          }
          if (marcasUnicas.length === 1) estado.marca = marcasUnicas[0]
        } else {
          const mConFil = c.match(/CON FILTRO\s+(MILLARD|WIX|FC|MARUSSI|VEGA|QUALID|XYAISIN|KEYSTONE|A1)\b/i)
          if (mConFil) {
            estado.filtroMarca = mConFil[1].toUpperCase()
            estado.filtroAdic = estado.adicPorMarca[norm(estado.filtroMarca)] ?? (norm(estado.filtroMarca) === 'millard' ? 2 : 0)
          }
          if (/Con factura fiscal/i.test(c)) estado.conFactura = true
        }
      } else {
        // Confirmación de marca sin emoji 🛢️
        if (/excelente elecci[oó]n|tenemos disponible/i.test(c)) {
          const itemsRef = estado.itemsDiv.length ? estado.itemsDiv : estado.itemsBs
          const mConf = detectarMarcaEnLista(c, itemsRef)
          if (mConf) {
            if (estado.marca && estado.marca !== mConf) estado.variante = null
            estado.marca = mConf
          }
        }
        // Confirmación de filtros disponibles y recargo Millard
        if (/disponemos del aceite y del filtro para su|filtro de aceite disponible|marcas de filtro disponibles/i.test(c)) {
          estado.vehiculoConfirmado = true
          for (const mAd of c.matchAll(/si desea marca\s+([a-z0-9]+)\s+debe cancelar\s+(\d+)\s+adicional/gi)) {
            estado.adicPorMarca[norm(mAd[1])] = Number(mAd[2])
          }
        }
        const mFilOk = c.match(/combo con filtro\s+(MILLARD|WIX|FC|MARUSSI|VEGA|QUALID|XYAISIN|KEYSTONE|A1)\b/i)
        if (mFilOk) {
          estado.vehiculoConfirmado = true
          estado.filtroMarca = mFilOk[1].toUpperCase()
          estado.filtroAdic = estado.adicPorMarca[norm(estado.filtroMarca)] ?? (norm(estado.filtroMarca) === 'millard' ? 2 : 0)
        }
      }
    } else if (m.message_type === 0) {
      // Mensaje del cliente
      const cambioCli = extraerCambioAceiteEnTexto(c)
      const cambioAceiteReal = (
        (cambioCli.viscosidad && estado.viscosidad && cambioCli.viscosidad !== estado.viscosidad) ||
        (cambioCli.base && estado.base && cambioCli.base !== estado.base && !(estado.base === 'SINTETICO' && cambioCli.base === 'FULL SINTETICO')) ||
        (cambioCli.litros && estado.presentacion && norm(cambioCli.litros) !== norm(estado.presentacion))
      )
      if (cambioAceiteReal) {
        estado.marca = null
        estado.variante = null
        estado.listaBs = null
        estado.listaDiv = null
        estado.itemsBs = []
        estado.itemsDiv = []
        estado.moneda = 'bs'
      }
      if (cambioCli.viscosidad) { estado.activo = true; estado.viscosidad = cambioCli.viscosidad }
      if (cambioCli.base) estado.base = cambioCli.base
      if (cambioCli.litros) estado.presentacion = cambioCli.litros

      // Cambio de moneda explícito
      const pideBsCli = /\b(bs|bol[ií]vares|pago\s*m[oó]vil|transferencia|punto)\b/i.test(c)
      const pideDivCli = /\b(divisas?|d[oó]lares?|usd|zelle|binance|usdt)\b/i.test(c)
      if (pideBsCli && !pideDivCli) estado.moneda = 'bs'
      else if (pideDivCli && !pideBsCli) estado.moneda = 'divisas'

      // Factura fiscal explícita (sin dispararse en preguntas genéricas "¿incluye IVA?")
      if (/\b(sin\s+factura|con\s+nota\s+de\s+entrega|solo\s+nota)\b/i.test(c)) {
        estado.conFactura = false
      } else if (/\b(con\s+factura(?:\s+fiscal)?|factura\s+fiscal|quiero\s+factura|necesito\s+factura|con\s+iva|m[aá]s\s+iva|sum[aá](?:le)?\s+el\s+iva)\b/i.test(c)) {
        estado.conFactura = true
      }

      // Selección de marca del aceite actual
      const itemsAct = estado.moneda === 'divisas' && estado.itemsDiv.length ? estado.itemsDiv : (estado.itemsBs.length ? estado.itemsBs : estado.itemsDiv)
      const mCli = detectarMarcaEnLista(c, itemsAct)
      if (mCli) {
        if (estado.marca && estado.marca !== mCli) estado.variante = null
        estado.marca = mCli
      }

      // Selección de variante (galón / litro)
      if (estado.marca && /\b(gal[oó]n|normal|litro|litros|botella)\b/i.test(c) && !/\b[4-8]\s*litros?\b/i.test(c)) {
        if (/\bgal[oó]n\b/i.test(c)) estado.variante = 'galon'
        else if (/\b(litro|litros|normal|botella)\b/i.test(c)) estado.variante = 'litro'
      }

      // Selección de marca de filtro
      const mFilCli = c.match(/\b(millard|wix|fc|marussi|vega|qualid|xyaisin|keystone|a1)\b/i)
      if (mFilCli && (estado.vehiculoConfirmado || Object.keys(estado.adicPorMarca).length > 0)) {
        const mf = mFilCli[1].toUpperCase()
        if (norm(mf) !== estado.marca) {
          estado.filtroMarca = mf
          estado.filtroAdic = estado.adicPorMarca[norm(mf)] ?? (norm(mf) === 'millard' ? 2 : 0)
        }
      }
    }
  }

  if (ctx?.aceiteParcial?.presentacion && !estado.presentacion && /\d+\s*litros/i.test(ctx.aceiteParcial.presentacion)) {
    estado.presentacion = ctx.aceiteParcial.presentacion
  }
  return estado
}

/**
 * Genera la cotización oficial desde el estado único de aceite (0 riesgo de doble suma o mezcla de moneda).
 */
export async function cotizarDesdeEstadoAceite(estado, ctx, { tiendas, tasaPara, marcaFiltroOverride = null, adicOverride = null } = {}) {
  if (!estado) return null
  const esDiv = estado.moneda === 'divisas'
  const itemsFuente = esDiv
    ? (estado.itemsDiv.length ? estado.itemsDiv : estado.itemsBs)
    : (estado.itemsBs.length ? estado.itemsBs : null)
  if (!itemsFuente?.length) return null

  let itemsMatch = []
  if (estado.marca) {
    itemsMatch = itemsFuente.filter(it =>
      it.marcaBase === estado.marca ||
      (it.marcaBase && it.marcaBase.startsWith(`${estado.marca} `)) ||
      (it.marcaBase && estado.marca.startsWith(`${it.marcaBase} `))
    )
  } else {
    const basesUnicas = new Set(itemsFuente.map(it => it.marcaBase).filter(Boolean))
    // NUNCA caer al primer precio si la lista tiene varias marcas y no se identificó cuál eligió
    if (basesUnicas.size > 1) return null
    itemsMatch = [...itemsFuente]
  }
  if (!itemsMatch.length) return null

  if (itemsMatch.length > 1 && estado.variante) {
    const quiereGalon = estado.variante === 'galon'
    const filtrado = itemsMatch.filter(it => it.esGalon === quiereGalon)
    if (filtrado.length) itemsMatch = filtrado
  }

  const marcaFiltro = marcaFiltroOverride !== null ? marcaFiltroOverride : estado.filtroMarca
  const adic = adicOverride !== null ? adicOverride : (marcaFiltro ? (estado.filtroAdic || (norm(marcaFiltro) === 'millard' ? 2 : 0)) : 0)
  const multFact = estado.conFactura ? 1.16 : 1

  const t = tiendas()[ctx.tienda]
  const esMaster = /master/i.test(ctx.marca || '')
  const mon = esMaster || t?.moneda_bs !== 'EUR' ? 'USD' : 'EUR'
  const tasa = !esDiv ? await tasaPara(mon).catch(() => null) : null
  const etqTasa = mon === 'EUR' ? 'tasa BCV/€' : 'tasa dólar BCV'
  const fmtBs = n => (Math.trunc(n * 100) / 100).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const fmtRef = n => { const r = Math.round(n * 100) / 100; return Number.isInteger(r) ? String(r) : r.toFixed(2).replace('.', ',') }

  const cabList = itemsMatch[0]?.cab || `🛢️ ${[estado.viscosidad, estado.base].filter(Boolean).join(' ') || 'Combo de aceite'}`
  const presList = !/\(\d+\s*Litros\)/i.test(cabList) && estado.presentacion ? ` (${estado.presentacion})` : ''

  const bloques = itemsMatch.map(it => {
    const totalRef = (it.ref + adic) * multFact
    const nom = it.marca || 'Combo'
    const linBs = !esDiv && tasa?.rate > 0 ? `\nMonto en Bs = ${fmtBs(totalRef * tasa.rate)}` : ''
    return `-${nom} = ${fmtRef(totalRef)}${esMaster ? '$' : ''}${linBs}`
  }).join('\n\n')

  const linFiltro = marcaFiltro ? `\n\nCON FILTRO ${marcaFiltro.toUpperCase()}` : ''
  const linFact = estado.conFactura ? '\n\nCon factura fiscal (incluye 16% de IVA)' : ''
  const pieTasa = esDiv
    ? '\n\nOferta válida para pagos en divisas al contado'
    : (tasa?.rate > 0 ? `\n\nPrecio en Bs según la ${etqTasa} de hoy` : '')
  const pregOpt = itemsMatch.length >= 2 ? '\n\n¿Cuál opción prefiere: galón o por litro? 🙌' : ''
  return `${cabList}${presList}\n\n${bloques}${linFiltro}${linFact}\n\nOferta válida por 12 horas.${pieTasa}${pregOpt}`
}
