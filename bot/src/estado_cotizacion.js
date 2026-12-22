// Estado único y determinista de cotización de aceite por conversación (forward pass cronológico).
// Evita arrastrar marcas viejas al cambiar de aceite, mezclar precios de divisas con Bs,
// contaminar otros rubros (cauchos/baterías/servicios), doble-sumar recargos (+2 Millard)
// o perder la bandera de factura fiscal (+16% IVA).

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

export function extraerItemsDeLista(texto) {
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
  // Priorizar marcas más largas primero (ej. "sky evolub" antes que "sky")
  const bases = [...new Set(items.map(it => it.marcaBase).filter(Boolean))].sort((a, b) => b.length - a.length)
  for (const b of bases) {
    if (new RegExp(`\\b${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(n)) return b
  }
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

const OTRO_RUBRO_BOT = /(?:🛞|🔋|🚲|🛴)|Alineaci[oó]n computarizada 3D|CADA MONTURA|REVISION DE TREN/iu
const OTRO_RUBRO_CLI = /\b(cauch\w*|llant\w*|neumatic\w*|bateri\w*|biciclet\w*|bicis?|alinea\w*|balance\w*|montur\w*|rotaci\w*|revisi\w*\s+de\s+tren)\b|\b\d{3}\s*[/ -]\s*\d{2}\s*[/ rR-]\s*\d{2}\b/i

/**
 * Construye el estado único y cronológico de la cotización de aceite activa.
 */
export function construirEstadoAceite(mensajes = [], ctx = null) {
  const estado = {
    activo: false,
    viscosidad: null,
    base: null,
    presentacion: null,
    marca: null,                  // marcaBase normalizada (ej. 'valvoline', 'shell', 'sky', 'sky evolub')
    variante: null,               // 'galon' | 'litro' | null
    moneda: 'bs',                 // 'bs' | 'divisas'
    conFactura: false,
    filtroMarca: null,            // 'MILLARD' | 'FC' | ...
    filtroAdic: 0,
    adicPorMarca: {},             // ej. { millard: 2 }
    marcasFiltroDisponibles: [],  // ej. ['FC', 'MILLARD']
    vehiculoConfirmado: false,
    listaBs: null,
    listaDiv: null,
    itemsBs: [],
    itemsDiv: [],
  }

  let ultBotFueListaFiltros = false

  for (const m of mensajes) {
    if (!m || m.private || !m.content) continue
    const c = String(m.content)

    if (m.message_type === 1) {
      ultBotFueListaFiltros = false
      // Si el bot pasó a atender otro rubro (cauchos, baterías, bicicletas, servicios) sin aceite, desactivar estado de aceite
      if (!/🛢️/.test(c) && OTRO_RUBRO_BOT.test(c)) {
        estado.activo = false
        continue
      }
      if (/🛢️/.test(c)) {
        estado.activo = true
        const esAjustada = /CON FILTRO\s+|Con factura fiscal/i.test(c)
        const esDiv = /OFERTA EXCLUSIVA|Oferta v[aá]lida para pagos en divisas|oferta (?:para pagos )?en divisas/i.test(c) && !/Monto en Bs|Precio en Bs|seg[uú]n la tasa BCV/i.test(c)
        const mPresLitros = c.match(/\b([4-8]\s*Litros)\b/i)
        const mPres = mPresLitros || c.match(/\b(Litro|Gal[oó]n|Paila)\b/i)
        const mCab = c.match(/🛢️\s*([^\n(]+)/)
        const cambioCab = mCab ? extraerCambioAceiteEnTexto(mCab[1]) : {}

        const cambioTipo = (
          (cambioCab.viscosidad && estado.viscosidad && cambioCab.viscosidad !== estado.viscosidad) ||
          (cambioCab.base && estado.base && cambioCab.base !== estado.base && !(estado.base === 'SINTETICO' && cambioCab.base === 'FULL SINTETICO')) ||
          (mPresLitros && estado.presentacion && norm(mPresLitros[1]) !== norm(estado.presentacion))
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
        if (mPresLitros) estado.presentacion = mPresLitros[1]
        else if (mPres && !estado.presentacion) estado.presentacion = mPres[1]

        if (!esAjustada) {
          const items = extraerItemsDeLista(c)
          const marcasUnicas = [...new Set(items.map(it => it.marcaBase).filter(Boolean))]
          if (esDiv) {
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
          }
          if (marcasUnicas.length === 1) estado.marca = marcasUnicas[0]
        } else {
          const mConFil = c.match(/CON FILTRO\s+(MILLARD|WIX|FC|MARUSSI|VEGA|QUALID|XYAISIN|KEYSTONE|A1)\b/i)
          if (mConFil) {
            estado.filtroMarca = mConFil[1].toUpperCase()
            estado.filtroAdic = estado.adicPorMarca[norm(estado.filtroMarca)] ?? (norm(estado.filtroMarca) === 'millard' ? 2 : 0)
          }
          if (/Con factura fiscal/i.test(c)) estado.conFactura = true
          if (esDiv) estado.moneda = 'divisas'
        }
      } else {
        if (/excelente elecci[oó]n|tenemos disponible/i.test(c)) {
          const itemsRef = estado.itemsDiv.length ? estado.itemsDiv : estado.itemsBs
          const mConf = detectarMarcaEnLista(c, itemsRef)
          if (mConf) {
            if (estado.marca && estado.marca !== mConf) estado.variante = null
            estado.marca = mConf
          }
        }
        if (/disponemos del aceite y del filtro para su|filtro de aceite disponible|marcas de filtro disponibles/i.test(c)) {
          estado.vehiculoConfirmado = true
          ultBotFueListaFiltros = true
          const mFilList = [...c.matchAll(/^\s*-\s*([A-Z0-9ÁÉÍÓÚÑ .\-]+)$/gm)].map(x => x[1].trim().toUpperCase()).filter(Boolean)
          if (mFilList.length) estado.marcasFiltroDisponibles = mFilList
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
      // Si el cliente cambia de rubro (pide cauchos, baterías, bicicletas o alineación sin hablar de aceite/filtro), pausar estado de aceite
      const mencionaAceiteOFil = /\b(aceit\w*|lubricant\w*|filtr\w*|millard|viscosidad|\d{1,2}\s*w\s*-?\s*\d{2}|mineral|sint[eé]tic\w*|semisint[eé]tic\w*)\b/i.test(c)
      if (!mencionaAceiteOFil && OTRO_RUBRO_CLI.test(norm(c))) {
        estado.activo = false
        continue
      }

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

      if (!estado.activo) continue

      const pideBsCli = /\b(bs|bol[ií]vares|pago\s*m[oó]vil|transferencia|punto)\b/i.test(c)
      const pideDivCli = /\b(divisas?|d[oó]lares?|usd|zelle|binance|usdt)\b/i.test(c)
      if (pideBsCli && !pideDivCli) estado.moneda = 'bs'
      else if (pideDivCli && !pideBsCli) estado.moneda = 'divisas'

      if (/\b(sin\s+factura|con\s+nota\s+de\s+entrega|solo\s+nota)\b/i.test(c)) {
        estado.conFactura = false
      } else if (/\b(con\s+factura(?:\s+fiscal)?|factura\s+fiscal|quiero\s+factura|necesito\s+factura|con\s+iva|m[aá]s\s+iva|sum[aá](?:le)?\s+el\s+iva)\b/i.test(c)) {
        estado.conFactura = true
      }

      const itemsAct = estado.moneda === 'divisas' && estado.itemsDiv.length ? estado.itemsDiv : (estado.itemsBs.length ? estado.itemsBs : estado.itemsDiv)
      const mCli = detectarMarcaEnLista(c, itemsAct)
      // Evitar confundir "filtro FC" con aceite marca "FC"
      const pideExplicitoFiltro = /\b(filtro|marca\s+de\s+filtro)\s+(millard|wix|fc|marussi|vega|qualid|xyaisin|keystone|a1)\b/i.test(c)
      if (mCli && !(pideExplicitoFiltro && mCli === 'fc')) {
        if (estado.marca && estado.marca !== mCli) estado.variante = null
        estado.marca = mCli
      }

      if (estado.marca && /\b(gal[oó]n|normal|litro|litros|botella)\b/i.test(c) && !/\b[4-8]\s*litros?\b/i.test(c)) {
        if (/\bgal[oó]n\b/i.test(c)) estado.variante = 'galon'
        else if (/\b(litro|litros|normal|botella)\b/i.test(c)) estado.variante = 'litro'
      }

      const mFilCli = c.match(/\b(millard|wix|fc|marussi|vega|qualid|xyaisin|keystone|a1)\b/i)
      if (mFilCli && (estado.vehiculoConfirmado || Object.keys(estado.adicPorMarca).length > 0)) {
        const mf = mFilCli[1].toUpperCase()
        const esFcAmbiguo = mf === 'FC' && !ultBotFueListaFiltros && !pideExplicitoFiltro
        const estaDisponible = !estado.marcasFiltroDisponibles.length || estado.marcasFiltroDisponibles.some(x => norm(x) === norm(mf))
        if (!esFcAmbiguo && estaDisponible && (pideExplicitoFiltro || ultBotFueListaFiltros || norm(mf) !== estado.marca)) {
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
 * Genera la cotización oficial desde el estado único de aceite.
 * Si falta la lista de la moneda pedida (p. ej. empezó en divisas y luego pide Bs, o viceversa),
 * consulta el inventario real con `ejecutar('buscar_aceites', ...)` para nunca mezclar precios de divisas con Bs.
 */
export async function cotizarDesdeEstadoAceite(estado, ctx, { tiendas, tasaPara, ejecutar = null, marcaFiltroOverride = null, adicOverride = null } = {}) {
  if (!estado || !estado.activo) return null
  const esDiv = estado.moneda === 'divisas'
  let itemsFuente = esDiv ? estado.itemsDiv : estado.itemsBs

  // Si el cliente cambió a una moneda cuya lista nunca se mostró en el chat, consultarla en vivo del inventario
  if (!itemsFuente?.length && ejecutar && ctx?.tienda && (estado.viscosidad || estado.marca)) {
    const tipoQ = [estado.viscosidad, estado.base].filter(Boolean).join(' ')
    const ctxFetch = {
      ...ctx,
      listasCauchos: [],
      mensajeTotalCauchos: null,
      clienteDioViscosidadAceite: true,
      clienteDioBaseAceite: true,
      clienteDioPresentacionAceite: true,
    }
    const resFetch = await ejecutar('buscar_aceites', {
      tienda: ctx.tienda,
      ...(tipoQ ? { tipo: tipoQ } : {}),
      ...(estado.presentacion ? { presentacion: estado.presentacion } : {}),
    }, ctxFetch).catch(() => null)
    const txtLista = esDiv ? resFetch?.mensaje_lista_divisas : resFetch?.mensaje_lista_bs
    if (txtLista) {
      itemsFuente = extraerItemsDeLista(txtLista)
      if (esDiv) estado.itemsDiv = itemsFuente
      else estado.itemsBs = itemsFuente
    }
  }
  if (!itemsFuente?.length) return null

  let itemsMatch = []
  if (estado.marca) {
    // 1) Coincidencia exacta primero (evita que 'sky' arrastre 'sky evolub')
    itemsMatch = itemsFuente.filter(it => it.marcaBase === estado.marca)
    // 2) Solo si no hubo coincidencia exacta, permitir prefijo de línea (ej. 'shell' <-> 'shell helix hx5')
    if (!itemsMatch.length) {
      itemsMatch = itemsFuente.filter(it =>
        (it.marcaBase && it.marcaBase.startsWith(`${estado.marca} `)) ||
        (it.marcaBase && estado.marca.startsWith(`${it.marcaBase} `))
      )
    }
  } else {
    const basesUnicas = new Set(itemsFuente.map(it => it.marcaBase).filter(Boolean))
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
  const adic = adicOverride !== null ? adicOverride : (marcaFiltro ? (estado.adicPorMarca[norm(marcaFiltro)] ?? (norm(marcaFiltro) === 'millard' ? 2 : 0)) : 0)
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
