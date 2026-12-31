// Estado único y determinista de cotización por conversación (forward pass cronológico)
// para los 4 rubros principales con seguimiento multi-turno: ACEITES, CAUCHOS, BATERÍAS y TALLER.
// Evita arrastrar marcas/cantidades viejas al cambiar de producto o medida, mezclar precios
// de divisas con Bs, contaminar otros rubros, doble-sumar recargos (+2 Millard / sin chatarra)
// o perder/dejar pegada la bandera de factura fiscal (+16% IVA).

import { TIENE_MEDIDA_CAUCHO, normMed, expandirMedidasCompartidas, extraerVehiculoConocidoCompat, extraerVehiculoConocidoAlineacion } from './tools.js'
import { compatibilidad } from './store.js'

const norm = s => String(s || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/\s+/g, ' ').trim()

// Evita que preguntas aclaratorias o de política muten banderas de cobro (moneda / +16% IVA)
const esPreguntaPoliticaMoneda = c =>
  (/\biva\b/i.test(c) && /\b(bol[ií]vares|bs|bcv|pago\s*m[oó]vil|transferencia|punto)\b/i.test(c) &&
    (/\b(divisas?|d[oó]lares?|efectivo|zelle|binance|base(?:\s+imponible)?|puedo|se\s+puede|aceptan|reciben)\b/i.test(c) || /\b(?:pagar|cancelar)\s+(?:el\s+|solo\s+el\s+)?iva\s+en\s+(?:bs|bol[ií]vares)\b/i.test(c)) &&
    !/\b(cu[aá]nto\s+(?:es|queda|sale|ser[ií]a)|total\s+en\s+(?:bs|bol[ií]vares)|en\s+(?:bs|bol[ií]vares)\s+con\s+(?:el\s+)?iva)\b/i.test(c)) ||
  (/\b(aceptan|reciben|trabajan\s+(?:con|a)|manejan|tienen\s+(?:punto|pago\s*m[oó]vil|zelle|binance))\b/i.test(c) && !/\b(cu[aá]nto|precio|queda|sale|ser[ií]a|dame|quiero|cotiz\w*)\b/i.test(c)) ||
  (/\b(esos\s+precios\s+son|eso\s+es\s+a|son\s+(?:para\s+(?:pagos?\s+)?)?(?:a|en)\b|a\s+qu[eé]\s+tasa|qu[eé]\s+tasa\s+(?:usan|manejan|trabajan))\b/i.test(c) && !/\b(cu[aá]nto|queda|sale|ser[ií]a|dame|quiero|necesito|llevo|cotiz\w*)\b/i.test(c))

// "dólar BCV" / "euro BCV" / "tasa BCV" / "a BCV" significa SIEMPRE pago en Bolívares a tasa oficial BCV (nunca divisas)
const limpiarMencionBcv = c => String(c || '')
  .replace(/\b(?:d[oó]lar(?:es)?|usd|euros?)\s+(?:del\s+|de\s+|a\s+|al\s+)?bcv\b/gi, 'bcv')
  .replace(/\bbcv\s+(?:d[oó]lar(?:es)?|usd|euros?)\b/gi, 'bcv')

const esPreguntaPoliticaFactura = c =>
  /\b(incluye\w*|entregan|dan|emiten|manejan|trabajan\s+con|c[oó]mo\s+es\s+lo\s+de)\b/i.test(c) &&
  !/\b(cu[aá]nto|precio|queda|sale|ser[ií]a|dame|quiero|necesito|cotiz\w*|con\s+(?:el\s+)?iva|m[aá]s\s+(?:el\s+)?iva)\b/i.test(c)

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
  const sinPagoMovil = String(texto || '').replace(/\bpago\s*m[oó]?[vb]il\b|\bpagom[oó]?[vb]il\b/gi, ' ')
  const n = norm(sinPagoMovil)
  const NO_MARCA_FUZZY = new Set(['movil', 'celular', 'telefono', 'pago', 'transferencia', 'cuenta', 'numero'])
  const toks = n.split(/[^a-z0-9]+/).filter(tk => tk.length >= 4 && !NO_MARCA_FUZZY.has(tk))
  // Priorizar marcas más largas primero (ej. "sky evolub" antes que "sky")
  const bases = [...new Set(items.map(it => it.marcaBase).filter(Boolean))].sort((a, b) => b.length - a.length)
  for (const b of bases) {
    if (new RegExp(`\\b${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(n)) return b
  }
  for (const b of bases) {
    const p0 = b.split(/\s+/)[0]
    if (p0 && p0.length >= 3 && p0 !== 'sky' && new RegExp(`\\b${p0.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(n)) return b
  }
  for (const b of bases) {
    if (b.length >= 4 && toks.some(tk => dist1(tk, b))) return b
  }
  return null
}

function extraerCambioAceiteEnTexto(t) {
  let viscosidad = null, base = null, litros = null
  const mv = t.match(/\b(0|5|10|15|20|25)\s*(?:w\s*[-/ ]?\s*|[-/ ]\s*)(20|30|40|50|60)w?(?=$|[^0-9a-zA-Z]|y(?:\s|$))/i)
    || t.match(/\b(5|10|15|20|25)(20|30|40|50|60)(?=$|[^0-9a-zA-Z]|y(?:\s|$))/)
  if (mv && !/^20(2\d|30)$/.test(`${mv[1]}${mv[2]}`)) viscosidad = `${mv[1]}W-${mv[2]}`

  if (/\b(full\s*sint[eé]tic\w*)\b/i.test(t)) base = 'FULL SINTETICO'
  else if (/\b(semi\s*sint[eé]tic\w*|semisint[eé]tic\w*|semisintet\w*|semisntetic\w*|semi)\b/i.test(t)) base = 'SEMISINTETICO'
  else if (/\b(sint[eé]tic\w*|sintetco|sinteico|sintetcio|sintetio|syntetic\w*)\b/i.test(t)) base = 'SINTETICO'
  else if (/\b(mineral\w*|muneral|minerla|minerl|minral|meneral|minereal)\b/i.test(t)) base = 'MINERAL'

  const sinRuido = t
    .replace(/\b(0|5|10|15|20|25)\s*(?:w\s*[-/ ]?\s*|[-/ ]\s*)(20|30|40|50|60)w?(?=$|[^0-9a-zA-Z]|y(?:\s|$))/gi, ' ')
    .replace(/\b(5|10|15|20|25)(20|30|40|50|60)\b/g, ' ')
    .replace(/\bcuatro\b/gi, '4').replace(/\bcinco\b/gi, '5').replace(/\bseis\b/gi, '6')
    .replace(/\bsiete\b/gi, '7').replace(/\bocho\b/gi, '8')
  const mp = sinRuido.match(/\b0?([4-8])\s*(?:litros?|lts?|l)\b|\b(?:combo|cambio)\s+(?:de\s+)?0?([4-8])\b/i)
  if (mp) litros = `${mp[1] || mp[2]} Litros`
  return { viscosidad, base, litros }
}

const OTRO_RUBRO_BOT = /🛞\s*[0-9]|medida exacta de cauchos|cat=cauchos|🔋\s*(?:BATERIAS|\d{3,4}\s*AMP|Si tenemos bater)|necesita la bater[ií]a|cat=baterias|🚲\s*BICICLETAS|🛴\s*MONOPATINES|cat=bicicletas|Alineaci[oó]n computarizada 3D|CADA MONTURA|REVISION DE TREN/iu
const OTRO_RUBRO_CLI = /\b(cauch\w*|llant\w*|neumatic\w*|bateri\w*|biciclet\w*|bicis?|alinea\w*|balance\w*|montur\w*|rotaci\w*|revisi\w*\s+de\s+tren)\b|\b\d{3}\s*[/ -]\s*\d{2}\s*[/ rR-]\s*\d{2}\b/i

const MARCAS_ACEITES_CONOCIDAS = [
  'Sky Evolub', 'Lubrichampions', 'Lubrichampion', 'Motorcraft', 'Marketlub',
  'Valvoline', 'Ultralub', 'Preston', 'Teamlub', 'Chronus',
  'Proelf', 'Castrol', 'Chevron', 'Havoline', 'Pennzoil', 'Repsol',
  'Venoco', 'Kendall', 'Amalie', 'Bitoil', 'Voltex', 'Oilven', 'Gonher',
  'Mexlub', 'Dauer', 'Mobil', 'Shell', 'Motul', 'Wolf', 'Inca',
  'Sky', 'PDV', 'Elf',
]

function detectarMarcaAceiteAusente(texto, itemsAct = []) {
  const n = norm(texto)
  if (!n) return null
  const palabras = n.split(/[^a-z0-9]+/).filter(Boolean)
  const presentes = new Set(
    itemsAct.flatMap(it => {
      const mb = it.marcaBase
      if (!mb) return []
      const p0 = mb.split(/\s+/)[0]
      return p0 && p0 !== 'sky' ? [mb, p0] : [mb]
    })
  )
  const ordenadas = [...MARCAS_ACEITES_CONOCIDAS].sort((a, b) => b.length - a.length)
  for (const m of ordenadas) {
    const nm = norm(m)
    if (presentes.has(nm)) continue
    const toks = nm.split(/\s+/).filter(Boolean)
    if (toks.length && toks.every(tk => palabras.includes(tk))) return m
  }
  return null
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
    esListaMultimarcaActiva: false,
    cambioMarcaEnTurno: false,
    cambioVarianteEnTurno: false,
    cambioLitrosEnTurno: false,
    cambioMonedaEnTurno: false,
    cambioFacturaEnTurno: false,
    cambioFiltroEnTurno: false,
    marcaNoDisponiblePedida: null,
  }

  const resetTurnFlags = () => {
    estado.cambioMarcaEnTurno = false
    estado.cambioVarianteEnTurno = false
    estado.cambioLitrosEnTurno = false
    estado.cambioMonedaEnTurno = false
    estado.cambioFacturaEnTurno = false
    estado.cambioFiltroEnTurno = false
    estado.marcaNoDisponiblePedida = null
  }

  let ultBotFueListaFiltros = false

  let vioBsEnTurnoBotCau = false
  let vioDivEnTurnoBotCau = false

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
        if (/debe cancelar el IVA correspondiente/i.test(c)) estado.conFactura = true
        const esAjustada = (/CON FILTRO\s+|Con factura fiscal/i.test(c)) && !/debe cancelar el IVA/i.test(c)
        const tienePieBs = /Monto en Bs|Precio en Bs|seg[uú]n la tasa BCV|Para con el tipo de cambio|Para pagos en bol[ií]vares|Cashea y tasa d[oó]lar BCV|Tasa d[oó]lar BCV/i.test(c)
        const esDiv = !tienePieBs && (/OFERTA EXCLUSIVA PARA (?:CON )?PAGOS|Oferta v[aá]lida para pagos en divisas|oferta (?:para pagos )?en divisas/i.test(c) || estado.moneda === 'divisas')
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
        if (cambioCab.base && !(estado.base === 'SINTETICO' && cambioCab.base === 'FULL SINTETICO')) estado.base = cambioCab.base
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
          if (marcasUnicas.length === 1) {
            estado.marca = marcasUnicas[0]
            estado.esListaMultimarcaActiva = false
          } else if (marcasUnicas.length > 1) {
            estado.esListaMultimarcaActiva = true
          }
        } else {
          estado.esListaMultimarcaActiva = false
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
            estado.esListaMultimarcaActiva = false
          }
        }
        const mFilOk = c.match(/combo con filtro\s+(MILLARD|WIX|FC|MARUSSI|VEGA|QUALID|XYAISIN|KEYSTONE|A1)\b/i)
        if (mFilOk) {
          estado.vehiculoConfirmado = true
          estado.filtroMarca = mFilOk[1].toUpperCase()
          estado.filtroAdic = estado.adicPorMarca[norm(estado.filtroMarca)] ?? (norm(estado.filtroMarca) === 'millard' ? 2 : 0)
        }
      }
      if (/disponemos del aceite y del filtro para su|filtro de aceite disponible|marcas de filtro disponibles/i.test(c)) {
        estado.vehiculoConfirmado = true
        ultBotFueListaFiltros = true
        const mFilList = [...c.matchAll(/^\s*-\s*([A-Za-zÁÉÍÓÚÑáéíóúñü][A-Za-z0-9ÁÉÍÓÚÑáéíóúñü .\-]*)$/gm)].map(x => x[1].trim().toUpperCase()).filter(Boolean)
        if (mFilList.length) estado.marcasFiltroDisponibles = mFilList
        for (const mAd of c.matchAll(/si desea marca\s+([a-z0-9]+)\s+debe cancelar\s+(\d+)\s+adicional/gi)) {
          estado.adicPorMarca[norm(mAd[1])] = Number(mAd[2])
        }
      }
    } else if (m.message_type === 0) {
      resetTurnFlags()
      if (/#prueba\b/i.test(c)) estado.conFactura = false
      // Si el cliente cambia de rubro (pide cauchos, baterías, bicicletas o alineación sin hablar de aceite/filtro), pausar estado de aceite
      const mencionaAceiteOFil = /\b(aceit\w*|lubricant\w*|filtr\w*|millard|viscosidad|\d{1,2}\s*w\s*-?\s*\d{2}|mineral|sint[eé]tic\w*|semisint[eé]tic\w*)\b/i.test(c)
      if (!mencionaAceiteOFil && OTRO_RUBRO_CLI.test(norm(c))) {
        estado.activo = false
        continue
      }
      if (mencionaAceiteOFil) estado.activo = true

      const cambioCli = extraerCambioAceiteEnTexto(c)
      const cambioViscOBase = (
        (cambioCli.viscosidad && estado.viscosidad && cambioCli.viscosidad !== estado.viscosidad) ||
        (cambioCli.base && estado.base && cambioCli.base !== estado.base && !(estado.base === 'SINTETICO' && cambioCli.base === 'FULL SINTETICO'))
      )
      const cambioLitros = Boolean(cambioCli.litros && estado.presentacion && norm(cambioCli.litros) !== norm(estado.presentacion))
      if (cambioViscOBase || (cambioLitros && !estado.marca)) {
        estado.marca = null
        estado.variante = null
        estado.listaBs = null
        estado.listaDiv = null
        estado.itemsBs = []
        estado.itemsDiv = []
        estado.moneda = 'bs'
      } else if (cambioLitros && estado.marca) {
        estado.listaBs = null
        estado.listaDiv = null
        estado.itemsBs = []
        estado.itemsDiv = []
        estado.cambioLitrosEnTurno = true
      }
      if (cambioCli.viscosidad) { estado.activo = true; estado.viscosidad = cambioCli.viscosidad }
      if (cambioCli.base) estado.base = cambioCli.base
      if (cambioCli.litros) estado.presentacion = cambioCli.litros

      if (!esPreguntaPoliticaMoneda(c)) {
        const cMonAc = limpiarMencionBcv(c)
        const esRegateoAc = /\b(rebaj\w*|negoci\w*|me\s+lo\s+dejas|lo\s+menos|precio\s+al\s+mayor|otro\s+descuento|m[aá]s\s+descuento|descuento\s+por\s+(?:cantidad|llevar|comprar))\b/i.test(cMonAc)
        const pideBsCli = /\b(bs|bol[ií]vares|bcv|pago\s*m[oó]vil|transferencia|punto)\b/i.test(cMonAc)
        const pideDivCli = /\$/.test(cMonAc) ||
          /\b(divisas?|d[oó]lares?|d[oó]lar|usd|zelle|binance|usdt|efectivo|en\s+f[ií]sico|f[ií]sico|verdes)\b/i.test(cMonAc) ||
          (!esRegateoAc && estado.activo && /\b((?:ese|el|su)\s+descuento|precio\s+de\s+descuento|(?:ese|el)\s+\d{1,2}\s*%|\d{1,2}\s*%\s+de\s+descuento)\b/i.test(cMonAc))
        if (pideBsCli && !pideDivCli) { estado.moneda = 'bs'; estado.cambioMonedaEnTurno = true }
        else if (pideDivCli && !pideBsCli) { estado.moneda = 'divisas'; estado.cambioMonedaEnTurno = true }
      }

      if (!estado.activo) continue
      if (esPreguntaReposicionStock(c)) continue

      if (!esPreguntaPoliticaFactura(c)) {
        if (/\b(sin\s+factura|con\s+nota\s+de\s+entrega|solo\s+nota)\b/i.test(c)) {
          estado.conFactura = false
          estado.cambioFacturaEnTurno = true
        } else if (/\b(con\s+factura(?:\s+(?:fiscal|jur[ií]dica|personalizada))?|factura\s+(?:fiscal|jur[ií]dica|personalizada)|(?:quiero|necesito|requiero|pido|dame)\s+factura(?:\s+(?:fiscal|jur[ií]dica|personalizada))?|con\s+(?:el\s+)?iva|m[aá]s\s+(?:el\s+)?iva|incluyendo\s+(?:el\s+)?iva|sum[aá](?:le|ndo)?\s+(?:el\s+)?iva)\b/i.test(c)) {
          estado.conFactura = true
          estado.cambioFacturaEnTurno = true
        }
      }

      const itemsAct = estado.itemsBs.length >= estado.itemsDiv.length
        ? [...estado.itemsBs, ...estado.itemsDiv]
        : [...estado.itemsDiv, ...estado.itemsBs]
      const mCli = detectarMarcaEnLista(c, itemsAct)
      // Evitar confundir "filtro FC" con aceite marca "FC"
      const pideExplicitoFiltro = /\b(filtro|marca\s+de\s+filtro)\s+(millard|wix|fc|marussi|vega|qualid|xyaisin|keystone|a1)\b/i.test(c)
      if (mCli && !(pideExplicitoFiltro && mCli === 'fc')) {
        if (estado.marca && estado.marca !== mCli) estado.variante = null
        estado.marca = mCli
        estado.esListaMultimarcaActiva = false
        estado.cambioMarcaEnTurno = true
      } else if (!mCli && itemsAct.length > 0 && !ultBotFueListaFiltros) {
        const ausenteAc = detectarMarcaAceiteAusente(c, itemsAct)
        if (ausenteAc) estado.marcaNoDisponiblePedida = ausenteAc
      }

      const esPreguntaDif = /\b(diferencia|es\s+lo\s+mismo|cambia)\b/i.test(c)
      if (/\b(los\s+dos|ambos|las\s+dos(?:\s+opciones)?)\b/i.test(c)) {
        estado.variante = null
        estado.cambioVarianteEnTurno = true
      } else if (!esPreguntaDif && estado.marca && /\b(gal[oó]n|normal|litro|litros|botellas?)\b/i.test(c) && !/\b[4-8]\s*litros?\b/i.test(c)) {
        if (/\bgal[oó]n\b/i.test(c)) { estado.variante = 'galon'; estado.cambioVarianteEnTurno = true }
        else if (/\b(litro|litros|normal|botellas?)\b/i.test(c)) { estado.variante = 'litro'; estado.cambioVarianteEnTurno = true }
      }

      const mFilCli = c.match(/\b(millard|wix|fc|marussi|vega|qualid|xyaisin|keystone|a1)\b/i)
      if (mFilCli && (estado.vehiculoConfirmado || Object.keys(estado.adicPorMarca).length > 0)) {
        const mf = mFilCli[1].toUpperCase()
        const esFcAmbiguo = mf === 'FC' && !ultBotFueListaFiltros && !pideExplicitoFiltro
        const estaDisponible = !estado.marcasFiltroDisponibles.length || estado.marcasFiltroDisponibles.some(x => norm(x) === norm(mf))
        if (!esFcAmbiguo && estaDisponible && (pideExplicitoFiltro || ultBotFueListaFiltros || norm(mf) !== estado.marca)) {
          estado.filtroMarca = mf
          estado.filtroAdic = estado.adicPorMarca[norm(mf)] ?? (norm(mf) === 'millard' ? 2 : 0)
          estado.cambioFiltroEnTurno = true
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

  const coincideMarcaFuente = it =>
    it.marcaBase === estado.marca ||
    (!/^sky\b/.test(it.marcaBase || '') && !/^sky\b/.test(estado.marca || '') &&
      Boolean(it.marcaBase && (it.marcaBase.startsWith(`${estado.marca} `) || estado.marca.startsWith(`${it.marcaBase} `))))
  const faltaMarcaEnFuente = Boolean(
    estado.marca &&
    itemsFuente?.length &&
    !itemsFuente.some(coincideMarcaFuente)
  )
  const faltaVarianteEnFuente = Boolean(
    estado.marca &&
    estado.variante &&
    itemsFuente?.length === 1 &&
    !itemsFuente.some(it => it.esGalon === (estado.variante === 'galon'))
  )
  const fuenteIncompletaAusente = Boolean(estado.marcaNoDisponiblePedida && (itemsFuente?.length || 0) <= 1)

  // Si el cliente cambió a una moneda o presentación cuya lista completa nunca se mostró en el chat (o solo tenía 1 ítem cacheado), consultarla en vivo del inventario
  if ((!itemsFuente?.length || faltaMarcaEnFuente || faltaVarianteEnFuente || fuenteIncompletaAusente) && ejecutar && ctx?.tienda && (estado.viscosidad || estado.marca)) {
    const tipoQ = [estado.viscosidad, estado.base].filter(Boolean).join(' ')
    const ctxFetch = {
      ...ctx,
      listasCauchos: [],
      mensajeTotalCauchos: null,
      ultimoTextoCliente: '',
      ultimoContextoAceite: null,
      aceiteParcial: null,
      yaOfrecioOpcionesMarcaAc: false,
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

  if (estado.marcaNoDisponiblePedida) {
    const marcasDisp = [...new Set(itemsFuente.map(it => it.marca.split('(')[0].trim()).filter(Boolean))]
    const etqTipo = [estado.viscosidad, estado.base].filter(Boolean).join(' ')
    const etqPres = estado.presentacion ? ` (${estado.presentacion})` : ''
    return `Por los momentos no contamos con disponibilidad de aceite marca ${estado.marcaNoDisponiblePedida}${etqTipo ? ` en ${etqTipo}${etqPres}` : ''} 🛢️\n\nLas marcas disponibles son: ${marcasDisp.join(', ')}.\n\n¿Cuál de estas opciones prefiere? 🙌`
  }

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

  if (itemsMatch.length >= 1 && estado.variante) {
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

// ============================================================================
// MOTOR DE ESTADO CRONOLÓGICO PARA CAUCHOS (🛞)
// ============================================================================

const OTRO_RUBRO_SIN_CAUCHO_BOT = /🛢️\s*[0-9A-Z]|combos promocionales para cambio de aceite|cat=aceites|🔋\s*(?:BATERIAS|\d{3,4}\s*AMP|Si tenemos bater)|necesita la bater[ií]a|cat=baterias|🚲\s*BICICLETAS|🛴\s*MONOPATINES|cat=bicicletas|Alineaci[oó]n computarizada 3D|CADA MONTURA|REVISION DE TREN/iu
const OTRO_RUBRO_SIN_CAUCHO_CLI = /\b(aceit\w*|lubricant\w*|viscosidad|\d{1,2}\s*w\s*-?\s*\d{2}|bateri\w*|acumulador\w*|chatarra|biciclet\w*|bicis?|alinea\w*|balance\w*|montur\w*|rotaci\w*|revisi\w*\s+de\s+tren)\b/i

const MARCAS_CAUCHOS_CONOCIDAS = [
  'Sportrak', 'Haida', 'Milemax', 'Bearway', 'Vinmax', 'Habilead', 'Triangle', 'Kumho',
  'Copartner', 'Pirelli', 'Pneus Pirelli', 'Pneus', 'Alix Firestone', 'Alix Vendetta', 'Alix', 'Firestone',
  'Maxtrek', 'Cotechoo', 'Rockblade', 'Duringon', 'Roatiger', 'Sonix', 'Charmhoo', 'Timax',
  'Zextour', 'Dovroad', 'Goddard', 'Arietis', 'Aurunze', 'Olivine', 'Linglong', 'Sailun',
  'Novamaxx', 'Roadcruza', 'Mileking', 'Suretrac', 'Powertrac', 'Roadiamond', 'Kapsen', 'Nereus',
  'Compasal', 'TDI', 'Zelda', 'Greatway', 'Longway', 'Saferun', 'Roadshine', 'Roadking',
  'Frideric', 'Bossway', 'Taitong', 'Black Eagle', 'Aoqishi', 'ILINK', 'Yusta', 'Yeada', 'Durun',
  'Westlake', 'Goodride', 'Joyroad', 'Kenda', 'Fujisaki', 'Austone', 'Double Coin', 'Goodyear',
  'Bridgestone', 'Michelin', 'Continental', 'Dunlop', 'Yokohama', 'Hankook', 'Toyo', 'Falken', 'Nexen',
]

function normalizarAliasMarcasCaucho(s) {
  return String(s || '')
    .replace(/\bsport\s*trac?k\b/gi, 'Sportrak')
    .replace(/\bgood\s*year\b/gi, 'Goodyear')
    .replace(/\balix\s*firestone\b/gi, 'Alix Firestone')
    .replace(/\balix\s*vendetta\b/gi, 'Alix Vendetta')
    .replace(/\bpneus\s*pirelli\b/gi, 'Pneus Pirelli')
    .replace(/\bblack\s*eagle\b/gi, 'Black Eagle')
    .replace(/\bdouble\s*coin\b/gi, 'Double Coin')
    .replace(/\bfire\s*hawk\b/gi, 'Firehawk')
    .replace(/\bmulti\s*hawk\b/gi, 'Multihawk')
    .replace(/\broc?k\s*blade\b/gi, 'Rockblade')
    .replace(/\bmile\s*max\b/gi, 'Milemax')
    .replace(/\bvin\s*max\b/gi, 'Vinmax')
    .replace(/\bmax\s*tre(?:k|ck)\b/gi, 'Maxtrek')
    .replace(/\bzex\s*tour\b/gi, 'Zextour')
    .replace(/\bdov\s*road\b/gi, 'Dovroad')
    .replace(/\broa\s*tiger\b/gi, 'Roatiger')
}

function detectarMarcaCauchoAusente(texto, marcasDisponibles = []) {
  const rawNorm = norm(normalizarAliasMarcasCaucho(texto))
  if (!rawNorm || /\b(que\s+marcas|cuales\s+marcas|todas\s+las\s+marcas)\b/.test(rawNorm)) return null
  const palabras = rawNorm.split(/[^a-z0-9]+/).filter(Boolean)
  const presentes = new Set(
    marcasDisponibles
      .flatMap(m => {
        const l = limpiarEtiquetaMarcaCaucho(m).replace(/\bgood\s+year\b/gi, 'Goodyear')
        return [norm(l), norm(l.split(/\s+/)[0]), ...l.split(/[^A-Za-z0-9]+/).filter(w => w.length >= 4).map(norm)]
      })
      .filter(Boolean)
  )
  const ordenadas = [...MARCAS_CAUCHOS_CONOCIDAS].sort((a, b) => b.length - a.length)
  for (const m of ordenadas) {
    const nm = norm(m)
    const baseNm = norm(m.split(/\s+/)[0])
    if (presentes.has(nm) || presentes.has(baseNm)) continue
    const toks = nm.split(/[^a-z0-9]+/).filter(Boolean)
    if (toks.length && toks.every(tk => palabras.includes(tk))) return m
  }
  return null
}

function limpiarEtiquetaMarcaCaucho(s) {
  return String(s || '')
    .replace(/^\s*-\s*/, '')
    .replace(/\s*\((?:\d+\s*a[nñ]os?[^)]*|venta en pares[^)]*|solo [^)]*|por unidad)\)\s*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function analizarConsultaAtributosCaucho(texto, { enHiloCauchos = false, marcasLista = [] } = {}) {
  const raw = String(texto || '').trim()
  const n = norm(normalizarAliasMarcasCaucho(raw))
  if (!n || OTRO_RUBRO_SIN_CAUCHO_CLI.test(n)) {
    return { pideCalidad: false, pideFechaFab: false, marcaMencionada: null, esSoloPreguntaAtributo: false }
  }
  const poolMarcas = [...new Set([
    ...marcasLista.map(limpiarEtiquetaMarcaCaucho),
    ...MARCAS_CAUCHOS_CONOCIDAS,
  ].filter(Boolean))].sort((a, b) => b.length - a.length)
  const palabras = n.split(/[^a-z0-9]+/).filter(Boolean)
  let marcaMencionada = null
  for (const m of poolMarcas) {
    const toks = norm(m).split(/[^a-z0-9]+/).filter(Boolean)
    if (toks.length && toks.every(tk => palabras.includes(tk))) {
      marcaMencionada = m
      break
    }
  }
  const mencionaCauchoOMarca = /\b(cauch\w*|llant\w*|neumatic\w*)\b/.test(n) || Boolean(marcaMencionada)
  const enContextoCau = enHiloCauchos || mencionaCauchoOMarca || TIENE_MEDIDA_CAUCHO.test(raw)
  const esReclamo = /\b(reclam\w*|da[nñ]\w*|deform\w*|explot\w*|abomb\w*|compr[eé]|defectuos\w*|factura\s+de\s+compra)\b/i.test(raw)

  const pideFechaFab = !esReclamo && enContextoCau && (
    /\b(fecha\s+de\s+(?:fabricaci[oó]n|elaboraci[oó]n|producci[oó]n|vencimiento)|a[nñ]o\s+de\s+(?:fabricaci[oó]n|elaboraci[oó]n|producci[oó]n)|fabricad[oa]s?\s+en\s+qu[eé]\s+a[nñ]o|cu[aá]ndo\s+fueron\s+fabricad[oa]s?|fabricaci[oó]n\s+reciente|(?:de\s+)?qu[eé]\s+(?:fecha|a[nñ]o)\s+(?:son|vienen|traen|tienen)\s+(?:los\s+|esos\s+|estos\s+|sus\s+)?(?:cauchos?|llantas?|neum[aá]ticos?)|\bdot\b[\s\S]{0,30}\b(?:fecha|a[nñ]o|fabricaci[oó]n|semana|cauch\w*))\b/i.test(raw) ||
    (enHiloCauchos && /\b((?:de\s+)?qu[eé]\s+(?:fecha|a[nñ]o(?:\s+de\s+fabricaci[oó]n)?)\s+(?:son|vienen|traen|tienen)|(?:son\s+|de\s+|tienen\s+|traen\s+)?fechas?\s+recientes?|no\s+son\s+(?:viejos|vencidos))\b/i.test(raw))
  )

  const pideCalidad = !esReclamo && enContextoCau &&
    /\b((?:es|son|sale[n]?|resulta[n]?)\s+(?:muy\s+|de\s+)?buen[oa]s?|qu[eé]\s+tan\s+buen[oa]s?\b|buen[oa]s?\s+(?:esos?|estos?|esa|esta)\s+(?:marca|cauchos?|llantas?)|qu[eé]\s+tal\s+(?:es|son|sale[n]?|resulta[n]?)\b|(?:esa|esta)\s+marca\s+qu[eé]\s+tal\b|(?:de\s+)?qu[eé]\s+calidad\b|son\s+de\s+buena\s+calidad|calidad\s+(?:tienen|traen|es|son|del|de\s+los|de\s+esos)|recomendabl\w*)\b/i.test(raw)

  const pideCotizarEnMismoTurno = TIENE_MEDIDA_CAUCHO.test(raw) ||
    /\b((?:quiero|necesito|busco)(?!\s+(?:saber|preguntar|consultar|confirmar|averiguar)\b)|dame|llevo|tienen\s+medida|cotiz\w*|precio\w*|cu[aá]nto\s+(?:sale|salen|queda|quedan|cuesta|cuestan|vale|valen|es|son|ser[ií]a)|[1-9]\s*(?:cauchos?|unidades?|llantas?)|(?:un|el)\s+(?:par|juego)|en\s+(?:divisas?|d[oó]lares?|bs|bol[ií]vares)|con\s+factura)\b/i.test(raw)

  return {
    pideCalidad,
    pideFechaFab,
    marcaMencionada,
    esSoloPreguntaAtributo: (pideCalidad || pideFechaFab) && !pideCotizarEnMismoTurno,
  }
}

function extraerMedidasTexto(texto) {
  const exp = expandirMedidasCompartidas(String(texto || ''))
  return [...exp.matchAll(new RegExp(TIENE_MEDIDA_CAUCHO.source, 'gi'))].map(m => m[0].trim())
}

export function extraerCantidadCauchosTurno(texto, tieneMedidaEnMsg = false) {
  const raw = String(texto || '')
  const limpio = expandirMedidasCompartidas(raw)
    .replace(new RegExp(TIENE_MEDIDA_CAUCHO.source, 'gi'), ' ')
    .replace(/\b\d{2,3}\s*[/ -]\s*\d{2}\b/g, ' ')
    .replace(/\b(0|5|10|15|20|25)\s*w?\s*[-/ ]\s*(20|30|40|50|60)\b/gi, ' ')
    .replace(/\brings?\s*\d+(?:[.,]\d)?\b|\brin\s*\d+(?:[.,]\d)?\b/gi, ' ')
    .replace(/\b\d+\s*(?:lonas?|pr|amp\w*|litros?|lts?|meses?|a[nñ]os?|%|horas?|cuotas?|niveles?)\b/gi, ' ')
    .replace(/\b(?:nivel|sport|primacy|maximus|pilot|contact|eagle)\s*\d+\b/gi, ' ')
    .replace(/\b\d+[.,]\d+\b/g, ' ')
    .replace(/\b(19[6-9]\d|20[0-2]\d)\b/g, ' ')
    .replace(/\b\d{1,2}\s*(?::\d{2})?\s*(?:am|pm)\b/gi, ' ')
    .replace(/\b\d{1,2}\s+de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|ene|dic)\b/gi, ' ')
    .replace(/\b(?:abren|trabajan|laboran|atienden|empiezan|retoman)\s+(?:el\s+)?\d{1,2}\b/gi, ' ')
    .replace(/(?:=|\$)\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s*\$/g, ' ')

  const mExpl = limpio.match(/\b([1-9]|1\d|20)\s*(?:sol[oa]s?\s+)?(?:cauchos?|unidades?|llantas?|neum[aá]ticos?)\b/i)
  if (mExpl) return Number(mExpl[1])
  if (/\b(?:(?:un|el|ese|este)\s+juego(?:\s+completo)?|juego\s+completo|los\s+cuatro|las\s+cuatro|esos\s+cuatro|esas\s+cuatro|los\s+4|las\s+4)\b/i.test(limpio)) return 4
  if (/\b(?:(?:un|el|ese|este)\s+par|los\s+dos|las\s+dos|esos\s+dos|esas\s+dos|ambos(?:\s+cauchos)?)\b/i.test(limpio) || /^\s*par\s*[.!?]*$/i.test(limpio)) return 2
  if (/\b(?:1\s+sol[oa]|solo\s+1|solo\s+un[oa]?|un\s+solo|un[oa]\s+sol[oa]|ese\s+solo|esa\s+sola|un\s+caucho|una\s+unidad|una\s+llanta)\b/i.test(limpio)) return 1

  const palMap = { dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8 }
  for (const [pal, num] of Object.entries(palMap)) {
    if (new RegExp(`\\b${pal}\\b`, 'i').test(limpio)) return num
  }
  if (tieneMedidaEnMsg) {
    const mConMed = limpio.match(/\b([2-8])\b/)
    if (mConMed) return Number(mConMed[1])
  } else {
    const mSinMed = limpio.match(/\b([1-8])\b/)
    if (mSinMed) return Number(mSinMed[1])
    if (/\b(?:(?:ese|este)\s+caucho|(?:esa|esta)\s+(?:unidad|llanta))(?!\s+(?:es|sale|resulta|tiene|trae|viene)\b)/i.test(limpio)) return 1
    const mUno = limpio.trim().match(/^(?:(?:hola|buenas|ok|perfecto|fino|dale|mejor)[,\s]+)*(?:de\s+|para\s+|quiero\s+|dame\s+|necesito\s+)?(uno|una)\s*(?:por\s*favor|porfa|gracias|en\s+(?:bs|bol[ií]vares|divisas?|d[oó]lares?))?[.!?🙌✨\s]*$/i)
    if (mUno) return 1
  }
  return null
}

function detectarMarcaCauchoEnLista(texto, marcasDisponibles = []) {
  const rawNorm = norm(normalizarAliasMarcasCaucho(texto))
  if (!rawNorm || /\b(que\s+marcas|cuales\s+marcas|todas\s+las\s+marcas)\b/.test(rawNorm)) return null
  const palabras = rawNorm.split(/[^a-z0-9]+/).filter(Boolean)

  const cands = marcasDisponibles.length ? marcasDisponibles : MARCAS_CAUCHOS_CONOCIDAS
  const limpios = [...new Set(cands.map(limpiarEtiquetaMarcaCaucho).filter(Boolean))]
    .sort((a, b) => b.length - a.length)

  // 1) Coincidencia completa de marca + modelo (ej. "Sportrak SP716", "Haida HT", "Alix Firestone")
  for (const c of limpios) {
    const toks = norm(c.replace(/\bgood\s+year\b/gi, 'Goodyear')).split(/[^a-z0-9]+/).filter(Boolean)
    if (toks.length && toks.every(tk => palabras.includes(tk))) return c
  }

  const lonasPedidas = new Set([...String(texto || '').matchAll(/\b(\d{1,2})\s*(?:lonas?|pr)\b/gi)].map(x => x[1]))
  // 2) Coincidencia por marca base (primera palabra, ej. "Sportrak", "Haida", "Zextour"), afinando subvariante/lonas si el cliente la indicó
  const bases = [...new Set(limpios.map(c => c.split(/\s+/)[0]).filter(b => b.length >= 3))]
    .sort((a, b) => b.length - a.length)
  for (const b of bases) {
    const nb = norm(b)
    if (palabras.includes(nb)) {
      const delMismoBase = limpios.filter(c => norm(c.split(/\s+/)[0]) === nb)
      if (delMismoBase.length === 1) return delMismoBase[0]
      const palsSub = new Set(palabras.filter(tk => !/^\d+$/.test(tk) || lonasPedidas.has(tk)))
      const punt = delMismoBase.map(op => {
        const lonaOp = op.match(/\b(\d{1,2})\s*(?:lonas?|pr)\b/i)?.[1] || null
        if (lonasPedidas.size > 0 && lonaOp && !lonasPedidas.has(lonaOp)) return { op, hits: 0, all: false, len: 99 }
        const tks = norm(op).slice(nb.length).trim().split(/[^a-z0-9]+/).filter(tk => tk && tk !== 'lonas' && tk !== 'pr')
        const hits = tks.filter(tk => palsSub.has(tk)).length
        return { op, hits, all: tks.length > 0 && hits === tks.length, len: tks.length }
      }).filter(x => x.hits > 0).sort((a, b) => Number(b.all) - Number(a.all) || b.hits - a.hits || a.len - b.len)
      if (punt.length === 1 || (punt.length > 1 && ((punt[0].all && !punt[1].all) || punt[0].hits > punt[1].hits || (punt[0].hits === punt[1].hits && punt[0].len < punt[1].len)))) {
        return punt[0].op
      }
      return b
    }
  }

  // 2b) Coincidencia por submarca distintiva en nombres compuestos (ej. "Pirelli" -> "Pneus Pirelli", "Goodyear" -> "Black Eagle (Good Year)")
  const TOKENS_GENERICOS_CAUCHO = new Set(['pneus', 'tire', 'tires', 'plus', 'taco', 'mixto', 'direccional', 'urban', 'ranch', 'warrior', 'terra', 'prime', 'lonas', 'carga', 'radial'])
  for (const c of limpios) {
    const subToks = norm(c.replace(/\bgood\s+year\b/gi, 'Goodyear'))
      .split(/[^a-z0-9]+/)
      .filter(tk => tk.length >= 5 && !/^(?:sp|hd|rs|mk|ct|dp|tc|xr|fa|da|df|cp)\d/i.test(tk) && !TOKENS_GENERICOS_CAUCHO.has(tk))
    for (const st of subToks) {
      if (palabras.includes(st)) {
        const coinc = limpios.filter(x => norm(x.replace(/\bgood\s+year\b/gi, 'Goodyear')).split(/[^a-z0-9]+/).includes(st))
        return coinc.length === 1 ? coinc[0] : st
      }
    }
  }

  // 3) Tolerancia a typo de 1 letra en marcas >= 5 letras (ej. "zextor" -> "Zextour", "habiled" -> "Habilead")
  const toksLargos = palabras.filter(w => w.length >= 5)
  for (const b of bases) {
    const nb = norm(b)
    if (nb.length >= 5 && toksLargos.some(tk => dist1(tk, nb))) {
      const delMismoBase = limpios.filter(c => norm(c.split(/\s+/)[0]) === nb)
      return delMismoBase.length === 1 ? delMismoBase[0] : b
    }
  }
  return null
}

export function esPreguntaReposicionStock(texto) {
  const n = norm(texto)
  if (!n) return false
  if (/\bcuando\s+(?:yo\s+)?llegue(?:\s+(?:a\s+la\s+tienda|alla|por\s+alla|hoy|manana))?\b/.test(n) && !/\bles\s+llegue\b/.test(n)) return false
  return (
    /\b(?:para\s+)?cuando\s+(?:(?:les?|te)\s+(?:llega\w*|recib\w*|entr\w*|trae\w*|viene\w*)|(?:volver\w*|vuelven?)\s+a\s+(?:tener|traer|recibir|llegar)|(?:llega(?:n|ra|ran|ria|rian)?|recib(?:en|iran)?|entr(?:a|an|ara|aran)?|trae(?:n|ran)?|tendr(?:a|an)|repon(?:en|dran)?)\b)/.test(n) ||
    /\b(?:saben?|tienen\s+fecha)\s+(?:de\s+)?(?:para\s+)?cuando\s+(?:les?\s+)?(?:llega\w*|recib\w*|entr\w*|trae\w*)\b/.test(n) ||
    /\bfecha\s+de\s+(?:llegada|reposicion|ingreso)\b/.test(n)
  ) && !/\b(a\s+que\s+hora|horario|abren|cierran)\b/.test(n)
}

export function esPreguntaPoliticaOAislada(texto, rubroActual = 'cauchos') {
  const n = norm(texto)
  if (!n) return false
  if (esPreguntaReposicionStock(texto)) return true
  if (/\b(aceptan|reciben|manejan|trabajan\s+con|puedo\s+(?:pagar|cancelar)|se\s+puede\s+(?:pagar|cancelar))\b/.test(n) && /\b(paypal|zinli|wally|pipol\s*pay|reserve|airtm|payoneer)\b/.test(n)) return true
  // Preguntas aclaratorias sobre tasa/moneda de la lista ("Esos precios son a BCV o en $?", "Esos precios son para pago a dólar bcv?", "¿A qué tasa trabajan?")
  if (/\b(esos\s+precios\s+son|eso\s+es\s+a\s+(?:dolar(?:es)?\s+|euro\s+|tasa\s+)?bcv|son\s+(?:para\s+(?:pagos?\s+)?)?a\s+(?:dolar(?:es)?\s+|euro\s+|tasa\s+)?bcv|a\s+que\s+tasa|que\s+tasa\s+(?:usan|manejan|trabajan)|tasa\s+del\s+dia)\b/.test(n) && !/\b(quiero|dame|necesito|llevo|cotiz\w*|cuanto\s+(?:queda|sale|seria))\b/.test(n)) return true
  // Pregunta sobre IVA general o pago mixto de IVA en Bs
  if (/\b(incluye\w*\s+iva|lleva\s+iva|tiene\s+iva)\b/.test(n) && !/\b(con\s+factura|factura\s+fiscal)\b/.test(n)) return true
  if (/\biva\b/.test(n) && /\b(bolivares|bs|pago\s*movil|transferencia|punto)\b/.test(n) && /\b(divisas?|dolares?|efectivo|zelle|binance|usdt|base|puedo|se\s+puede)\b/.test(n)) return true
  if (rubroActual === 'baterias' && !/\bbornes?\b/.test(n) && /\b(instalaci\w*|instalan|colocaci\w*|montaje)\b/.test(n)) return true
  // Políticas generales, ubicación, horario, servicios, garantías o explicación
  const pideRecalculoConCashea = /\b(cashea|cachea|caschea|kashea)\b/.test(n) && /\b(en\s+(?:bs|bolivares|divisas|dolares)|cuanto\s+(?:queda|sale|seria|cuesta|es|vale)|precio\s+en)\b/.test(n) && !/\b(inicial|nivel\s*\d|cuotas?)\b/.test(n)
  const pideDescuentoDivisas = /\bdescuent\w*\b/.test(n) &&
    !/\b(rebaj\w*|negoci\w*|me\s+lo\s+dejas|lo\s+menos|precio\s+al\s+mayor|otro\s+descuento|mas\s+descuento|descuento\s+por\s+(?:cantidad|llevar|comprar))\b/.test(n) &&
    (
      /\$/.test(texto) ||
      /\b(divisas?|dolares?|dolar|usd|usdt|efectivo|en\s+fisico|fisico|zelle|binance|verdes)\b/.test(n) ||
      /\b((?:ese|el|su)\s+descuento|con\s+descuento|precio\s+de\s+descuento|\d{1,2}\s*%)\b/.test(n)
    )
  if (!pideRecalculoConCashea && !pideDescuentoDivisas && /\b(cashea|cachea|caschea|kashea|financiamiento|financiacion|inicial|cuotas?|nivel\s*(?:\d|uno|dos|tres|cuatro|cinco|seis)|tarjeta\w*|apart\w*|reserv\w*|citas?|agend\w*|descuent\w*|rebaj\w*|negoci\w*|ubicad\w*|ubicacion|direccion(?!\s+(?:hidraulic\w*|automatic\w*|asistid\w*))|donde\s+(?:estan|quedan|queda)|mapa|horari\w*|envio\w*|delivery|mrw|zoom|tealca|garanti\w*|reclam\w*|que\s+significa|significa\s+con\s+set|diferencia)\b/.test(n)) return true
  if (rubroActual !== 'taller' && /\b(alinea\w*|alienaci\w*|balance\w*|montur\w*|rotaci\w*|revisi\w*|tren\s+delantero|tren\s+trasero)\b/.test(n)) return true
  if (rubroActual !== 'aceites' && /\b(aceit\w*|lubricant\w*|viscosidad|\d{1,2}\s*w\s*-?\s*\d{2}|filtr\w*|millard)\b/.test(n)) return true
  if (rubroActual !== 'baterias' && /\b(bateri\w*|acumulador\w*|\d{3,4}\s*amp|grupo\s*[0-9a-z]+)\b/.test(n)) return true
  const esServicioRuedasTaller = rubroActual === 'taller' && !TIENE_MEDIDA_CAUCHO.test(texto) && /\b(montur\w*|montar|montaje|balance\w*|rotaci\w*|rotar)\b/.test(n)
  if (rubroActual !== 'cauchos' && !esServicioRuedasTaller && (/\b(cauch\w*|llant\w*|neumatic\w*)\b/.test(n) || TIENE_MEDIDA_CAUCHO.test(texto))) return true
  if (rubroActual === 'cauchos' && analizarConsultaAtributosCaucho(texto, { enHiloCauchos: true }).esSoloPreguntaAtributo) return true
  if (/\b(biciclet\w*|bicis?|mono\s*patin\w*|scooter\w*)\b/.test(n)) return true
  return false
}

export function construirEstadoCauchos(mensajes = []) {
  const estado = {
    activo: false,
    medida: null,
    medidaNorm: null,
    marca: null,
    cantidad: null,
    tipoSet: null,          // 'con_set' | 'sin_set' | null
    moneda: null,           // null | 'bs' | 'divisas' | 'ambos'
    vioListaDivisas: false,
    conFactura: false,
    marcasDisponibles: [],
    marcasStockParcial: [],
    medidasValidas: new Set(),
    // Banderas del último turno del cliente
    cambioMedidaEnTurno: false,
    cambioMarcaEnTurno: false,
    cambioCantidadEnTurno: false,
    cambioMonedaEnTurno: false,
    cambioFacturaEnTurno: false,
    cambioSetEnTurno: false,
    marcaNoDisponiblePedida: null,
    esListaMultimarcaActiva: false,
  }

  const resetTurnFlags = () => {
    estado.cambioMedidaEnTurno = false
    estado.cambioMarcaEnTurno = false
    estado.cambioCantidadEnTurno = false
    estado.cambioMonedaEnTurno = false
    estado.cambioFacturaEnTurno = false
    estado.cambioSetEnTurno = false
    estado.marcaNoDisponiblePedida = null
  }

  const fijarMedida = (medRaw, desdeCliente = false) => {
    const mLim = String(medRaw || '').replace(/\s+(?:SIN\s+SET|CON\s+SET).*$/i, '').replace(/\s*\(.*$/, '').trim()
    if (!mLim || !TIENE_MEDIDA_CAUCHO.test(mLim)) return false
    const nMed = normMed(mLim)
    estado.medidasValidas.add(nMed)
    if (estado.medidaNorm && estado.medidaNorm !== nMed) {
      estado.marca = null
      estado.cantidad = null
      estado.tipoSet = null
      estado.marcasDisponibles = []
      estado.marcasStockParcial = []
      estado.vioListaDivisas = false
      if (desdeCliente) estado.moneda = null
    }
    estado.medida = mLim
    estado.medidaNorm = nMed
    return true
  }

  let vioBsEnTurnoBotCau = false
  let vioDivEnTurnoBotCau = false

  for (const m of mensajes) {
    if (!m || m.private || !m.content) continue
    const c = String(m.content)

    if (m.message_type === 1) {
      if (!/🛞/.test(c) && !/cat=cauchos/i.test(c) && OTRO_RUBRO_SIN_CAUCHO_BOT.test(c)) {
        estado.activo = false
        estado.esListaMultimarcaActiva = false
        continue
      }
      const um = c.match(/https?:\/\/\S*catalogo\.html\?(\S+)/)
      if (um) {
        const p = new URLSearchParams(um[1])
        if (p.get('cat') === 'cauchos' && p.get('medida')) {
          estado.activo = true
          fijarMedida(p.get('medida'), false)
        }
      }
      const mParcial = c.match(/No contamos con las \d+ unidades de ([^\n(]+?)\s*\(([0-9][^)]+)\);\s*por los momentos solo quedan?\s+\d+\s+unidad/i)
      if (mParcial) {
        estado.activo = true
        fijarMedida(mParcial[2], false)
        const marPar = limpiarEtiquetaMarcaCaucho(mParcial[1])
        if (marPar && !estado.marcasStockParcial.includes(marPar)) estado.marcasStockParcial.push(marPar)
      }
      if (/🛞/.test(c)) {
        estado.activo = true
        if (/debe cancelar el IVA correspondiente/i.test(c)) estado.conFactura = true
        const mh = c.match(/🛞\s*([0-9][^\n—(]*)/)
        if (mh?.[1]) fijarMedida(mh[1], false)
        const mSug = c.match(/¿La medida que usted necesita es ([0-9/]+)\?/i)
        if (mSug?.[1] && TIENE_MEDIDA_CAUCHO.test(mSug[1])) estado.medidasValidas.add(normMed(mSug[1]))
        for (const ms of c.matchAll(/•\s*([0-9/]{7,12})/g)) {
          if (TIENE_MEDIDA_CAUCHO.test(ms[1])) estado.medidasValidas.add(normMed(ms[1]))
        }

        const esDiv = /OFERTA EXCLUSIVA PARA (?:CON )?PAGOS|Oferta v[aá]lida para pagos en divisas|oferta (?:para pagos )?en divisas/i.test(c) &&
          !/Monto (?:total )?en Bs|Total monto en Bs|Precio (?:calculado |en Bs )?seg[uú]n la tasa BCV|Para con el tipo de cambio oficial|Para pagos en bol[ií]vares|seg[uú]n la tasa (?:d[oó]lar )?BCV|Cashea y tasa d[oó]lar BCV|Tasa d[oó]lar BCV/i.test(c)
        const marcasLin = [...c.matchAll(/^\s*-([A-Za-z0-9ÁÉÍÓÚÑáéíóúñü .()/\-]+?)\s*=\s*\d/gm)]
          .map(x => limpiarEtiquetaMarcaCaucho(x[1]))
          .filter(Boolean)
        const basesUnicasLin = new Set(marcasLin.map(m => norm(m.split(/\s+/)[0])).filter(Boolean))

        if (esDiv) {
          vioDivEnTurnoBotCau = true
          estado.moneda = vioBsEnTurnoBotCau ? 'ambos' : 'divisas'
          if (/OFERTA EXCLUSIVA PARA (?:CON )?PAGOS/i.test(c)) estado.vioListaDivisas = true
        } else if (marcasLin.length >= 1) {
          vioBsEnTurnoBotCau = true
          if (vioDivEnTurnoBotCau) estado.moneda = 'ambos'
        }

        if (basesUnicasLin.size > 1) {
          estado.marcasDisponibles = [...new Set(marcasLin)]
          estado.esListaMultimarcaActiva = true
        } else {
          const mMar = c.match(/MARCA:\s*([^\n]+)/i)
          if (mMar || marcasLin.length >= 1) estado.esListaMultimarcaActiva = false
          if (marcasLin.length >= 1 && !estado.marcasDisponibles.length && !/Monto total|Total monto/i.test(c)) {
            estado.marcasDisponibles = [...new Set(marcasLin)]
          }
          if (mMar) estado.marca = limpiarEtiquetaMarcaCaucho(mMar[1])
          else if (marcasLin.length === 1) estado.marca = marcasLin[0]
          else if (basesUnicasLin.size === 1) estado.marca = marcasLin[0].split(/\s+/)[0]
          const mCantB = c.match(/🛞\s*[^\n]+\((\d+)\s+unidad/i)
          if (mCantB) estado.cantidad = Number(mCantB[1])
          if (/Con factura fiscal/i.test(c)) estado.conFactura = true
        }
      } else {
        const mElec = c.match(/Excelente elecci[oó]n:\s*caucho\s+([^\n(]+?)\s*\(([0-9][^)]+)\)/i)
        if (mElec) {
          estado.activo = true
          estado.esListaMultimarcaActiva = false
          fijarMedida(mElec[2], false)
          estado.marca = limpiarEtiquetaMarcaCaucho(mElec[1])
        }
      }
    } else if (m.message_type === 0) {
      vioBsEnTurnoBotCau = false
      vioDivEnTurnoBotCau = false
      resetTurnFlags()
      if (/#prueba\b/i.test(c)) estado.conFactura = false
      const medsCli = extraerMedidasTexto(c)
      for (const mc of medsCli) estado.medidasValidas.add(normMed(mc))

      const mencionaCaucho = /\b(cauch\w*|llant\w*|neumatic\w*)\b/i.test(c) || medsCli.length > 0
      const preguntaSiCauchoIncluye = estado.activo && /\b(incluy\w*|incluid[oa]s?|trae\w*|viene\w*\s+con|con\s+instalaci[oó]n)\b/i.test(c) && /\b(montur\w*|balance\w*|v[aá]lvul\w*|instalaci[oó]n|calibraci[oó]n|alineaci[oó]n)\b/i.test(c)
      if (!mencionaCaucho && !preguntaSiCauchoIncluye && OTRO_RUBRO_SIN_CAUCHO_CLI.test(norm(c))) {
        estado.activo = false
        continue
      }

      if (medsCli.length === 1) {
        const prevNorm = estado.medidaNorm
        if (fijarMedida(medsCli[0], true)) {
          estado.activo = true
          if (prevNorm !== estado.medidaNorm) estado.cambioMedidaEnTurno = true
        }
      } else if (medsCli.length > 1) {
        estado.activo = true
        estado.cambioMedidaEnTurno = true
      }

      if (!estado.activo) continue
      if (esPreguntaReposicionStock(c)) continue

      if (!esPreguntaPoliticaMoneda(c)) {
        const cMon = limpiarMencionBcv(c)
        const esRegateoMon = /\b(rebaj\w*|negoci\w*|me\s+lo\s+dejas|lo\s+menos|precio\s+al\s+mayor|otro\s+descuento|m[aá]s\s+descuento|descuento\s+por\s+(?:cantidad|llevar|comprar))\b/i.test(cMon)
        const pideBs = /\b(bs|bol[ií]vares|bcv|pago\s*m[oó]vil|transferencia|punto)\b/i.test(cMon)
        const pideDiv = /\$/.test(cMon) ||
          /\b(divisas?|d[oó]lares?|d[oó]lar|usd|zelle|binance|usdt|efectivo|en\s+f[ií]sico|f[ií]sico|verdes)\b/i.test(cMon) ||
          (!esRegateoMon && estado.activo && /\b((?:ese|el|su)\s+descuento|precio\s+de\s+descuento|(?:ese|el)\s+\d{1,2}\s*%|\d{1,2}\s*%\s+de\s+descuento)\b/i.test(cMon))
        const pideAmbos = (pideBs && pideDiv) || /\b(las\s+dos\s+monedas|ambas\s+monedas)\b/i.test(cMon)
        if (pideAmbos) { estado.moneda = 'ambos'; estado.cambioMonedaEnTurno = true }
        else if (pideBs && !pideDiv) { estado.moneda = 'bs'; estado.cambioMonedaEnTurno = true }
        else if (pideDiv && !pideBs) { estado.moneda = 'divisas'; estado.cambioMonedaEnTurno = true }
      }

      if (!esPreguntaPoliticaFactura(c)) {
        if (/\b(sin\s+factura|con\s+nota\s+de\s+entrega|solo\s+nota)\b/i.test(c)) {
          estado.conFactura = false
          estado.cambioFacturaEnTurno = true
        } else if (/\b(con\s+factura(?:\s+(?:fiscal|jur[ií]dica|personalizada))?|factura\s+(?:fiscal|jur[ií]dica|personalizada)|(?:quiero|necesito|requiero|pido|dame)\s+factura(?:\s+(?:fiscal|jur[ií]dica|personalizada))?|con\s+(?:el\s+)?iva|m[aá]s\s+(?:el\s+)?iva|incluyendo\s+(?:el\s+)?iva|sum[aá](?:le|ndo)?\s+(?:el\s+)?iva)\b/i.test(c)) {
          estado.conFactura = true
          estado.cambioFacturaEnTurno = true
        }
      }

      if (/\bcon\s+set\b/i.test(c) && !/\bsin\s+set\b/i.test(c)) {
        estado.tipoSet = 'con_set'
        estado.cambioSetEnTurno = true
      } else if (/\bsin\s+set\b/i.test(c) && !/\bcon\s+set\b/i.test(c)) {
        estado.tipoSet = 'sin_set'
        estado.cambioSetEnTurno = true
      }

      const qTurno = extraerCantidadCauchosTurno(c, medsCli.length > 0)
      if (qTurno > 0) {
        estado.cantidad = qTurno
        estado.cambioCantidadEnTurno = true
      }

      const poolMarcasCau = [...new Set([...estado.marcasDisponibles, ...estado.marcasStockParcial])]
      const attrTurnoCau = analizarConsultaAtributosCaucho(c, { enHiloCauchos: estado.activo, marcasLista: poolMarcasCau })
      if (!attrTurnoCau.esSoloPreguntaAtributo) {
        let mDet = detectarMarcaCauchoEnLista(c, poolMarcasCau)
        if (!mDet && estado.marca && poolMarcasCau.length > 1) {
          const baseAct = norm(estado.marca.split(/\s+/)[0])
          const subOps = poolMarcasCau.filter(x => norm(x).startsWith(`${baseAct} `))
          if (subOps.length > 1) {
            const lonasPedidas = new Set([...c.matchAll(/\b(\d{1,2})\s*(?:lonas?|pr)\b/gi)].map(x => x[1]))
            const palsCli = new Set(norm(c).split(/[^a-z0-9]+/).filter(tk => tk && (!/^\d+$/.test(tk) || lonasPedidas.has(tk))))
            const punt = subOps.map(op => {
              const lonaOp = op.match(/\b(\d{1,2})\s*(?:lonas?|pr)\b/i)?.[1] || null
              if (lonasPedidas.size > 0 && lonaOp && !lonasPedidas.has(lonaOp)) return { op, hits: 0, all: false, len: 99 }
              const tks = norm(op).slice(baseAct.length).trim().split(/[^a-z0-9]+/).filter(tk => tk && tk !== 'lonas' && tk !== 'pr')
              const hits = tks.filter(tk => palsCli.has(tk)).length
              return { op, hits, all: tks.length > 0 && hits === tks.length, len: tks.length }
            }).filter(x => x.hits > 0).sort((a, b) => Number(b.all) - Number(a.all) || b.hits - a.hits || a.len - b.len)
            if (punt.length === 1 || (punt.length > 1 && (punt[0].all && !punt[1].all || punt[0].hits > punt[1].hits || (punt[0].hits === punt[1].hits && punt[0].len < punt[1].len)))) {
              mDet = punt[0].op
            }
          }
        }
        const mLonasExp = c.match(/\b(\d{1,2})\s*(?:lonas?|pr)\b/i)
        if (!mDet && mLonasExp && estado.marca) {
          const baseSinLona = estado.marca.replace(/\s*\(\d{1,2}\s*(?:lonas?|pr)\)/i, '').trim()
          mDet = `${baseSinLona} (${mLonasExp[1]} Lonas)`
        } else if (mDet && mLonasExp && !/\b(?:lonas?|pr)\b/i.test(mDet)) {
          mDet = `${mDet} (${mLonasExp[1]} Lonas)`
        }
        if (mDet) {
          estado.marca = mDet
          estado.cambioMarcaEnTurno = true
        } else if (poolMarcasCau.length > 0 && (!medsCli.length || !estado.cambioMedidaEnTurno)) {
          const mAusenteCau = detectarMarcaCauchoAusente(c, poolMarcasCau)
          if (mAusenteCau) estado.marcaNoDisponiblePedida = mAusenteCau
        }
      }
    }
  }

  return estado
}

/**
 * Recalcula o cotiza determinísticamente en 0 tokens desde el estado único de cauchos
 * delegando en `ejecutar('buscar_cauchos', ...)` para respetar `solo_en_par`, stock real,
 * alternativas, `CON SET`/`SIN SET`, `INCLUYE`, tasa BCV/€ vs USD y +16% IVA.
 */
export async function cotizarDesdeEstadoCauchos(estado, ctx, { ejecutar } = {}) {
  if (!estado?.activo || !estado.medida || (!estado.marca && !estado.marcaNoDisponiblePedida) || !ejecutar || !ctx?.tienda) return null
  if (estado.marcaNoDisponiblePedida && estado.marcasDisponibles.length > 0) {
    const medFmt = String(estado.medida)
      .replace(/\s*[/\-R\s]+\s*(?:RIN\s*|R\s*)?(\d{2}(?:[.,]5)?)$/i, '/$1')
      .replace(/(\d)R(?=\d)/i, '$1/')
    const marcasUnicas = [...new Set(estado.marcasDisponibles.map(m => m.replace(/\s+(?:HT|AT|MT|LT|AT\/LT)\b.*$/i, '').trim()).filter(Boolean))]
    return `Por los momentos no contamos con disponibilidad de cauchos marca ${estado.marcaNoDisponiblePedida} en la medida ${medFmt} 🛞\n\nLas marcas disponibles son: ${marcasUnicas.join(', ')}.\n\n¿Cuál de estas opciones desea cotizar? 🙌`
  }
  if (!estado.marca) return null
  const partesSint = [estado.marca]
  if (estado.cantidad > 0) partesSint.push(`${estado.cantidad} unidades`)
  if (estado.moneda === 'bs') partesSint.push('precio en bolívares')
  else if (estado.moneda === 'divisas') partesSint.push('precio en divisas')
  else if (estado.moneda === 'ambos') partesSint.push('precio en las dos monedas')
  else if (estado.cambioFacturaEnTurno || /\b(precio\w*|cu[aá]nto|cuesta|vale|sale|cotiz\w*)\b/i.test(ctx?.ultimoTextoCliente || '')) partesSint.push('precio')
  if (estado.conFactura) partesSint.push('con factura fiscal')
  if (estado.tipoSet === 'con_set') partesSint.push('con set')
  else if (estado.tipoSet === 'sin_set') partesSint.push('sin set')

  const ctxQuote = {
    ...ctx,
    listasCauchos: [],
    mensajeTotalCauchos: null,
    ultimaMedidaCauchos: estado.medida,
    monedaPreferidaCliente: estado.moneda === 'bs' || estado.moneda === 'divisas' ? estado.moneda : null,
    ultimoTextoCliente: partesSint.join(' '),
    // Limpiar mensajesCliente/mensajesBot sintéticos para que "mejor sin factura" no herede factura vieja
    // y un cambio de moneda/factura/cantidad no sea suprimido por `yaCotizoEsaOpcion`.
    mensajesCliente: estado.conFactura ? ['con factura fiscal'] : [],
    mensajesBot: [],
  }
  await ejecutar('buscar_cauchos', {
    tienda: ctx.tienda,
    medida: estado.medida,
    marca: estado.marca,
    ...(estado.cantidad > 0 ? { cantidad: estado.cantidad } : {}),
  }, ctxQuote).catch(() => null)
  if (ctxQuote.mensajeTotalCauchos) return ctxQuote.mensajeTotalCauchos
  if (ctxQuote.listasCauchos?.length) {
    const l0 = ctxQuote.listasCauchos[0]
    return estado.moneda === 'divisas'
      ? l0.divisas
      : `${l0.bs}${l0.oferta ? `\n\n${l0.oferta}` : ''}`
  }
  return null
}

// ============================================================================
// MOTOR DE ESTADO CRONOLÓGICO PARA BATERÍAS (🔋)
// ============================================================================

const OTRO_RUBRO_SIN_BAT_BOT = /🛞\s*[0-9]|medida exacta de cauchos|cat=cauchos|🛢️\s*[0-9A-Z]|combos promocionales para cambio de aceite|disponemos del aceite y del filtro|cat=aceites|🚲\s*BICICLETAS|🛴\s*MONOPATINES|cat=bicicletas|Alineaci[oó]n computarizada 3D|CADA MONTURA|REVISION DE TREN/iu
const OTRO_RUBRO_SIN_BAT_CLI = /\b(aceit\w*|lubricant\w*|viscosidad|\d{1,2}\s*w\s*-?\s*\d{2}|filtr\w*|millard|cauch\w*|llant\w*|neumatic\w*|biciclet\w*|bicis?|alinea\w*|balance\w*|montur\w*|rotaci\w*|revisi\w*\s+de\s+tren|bornes?|buji\w*|tuerc\w*|esparrag\w*)\b/i

const MARCAS_BATERIAS_CONOCIDAS = [
  'AC Power', 'AC Delco', 'New Earth', 'Marussi', 'Fulgor', 'Duncan', 'Moura',
  'Titan', 'Velko', 'Durfen', 'Energon', 'PGT', 'Aokly', 'Supremo', 'Everlite', 'Navigator', 'Quattro',
]

function limpiarLineaMarcaBat(s) {
  return String(s || '')
    .replace(/^[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ]+/u, '')
    .trim()
}

function detectarMarcaBateriaEnTexto(texto, opcionesDisponibles = []) {
  const raw = String(texto || '')
  const n = norm(raw)
  if (!n || /\b(reclam\w*|da[nñ]\w*|fall\w*|no\s+(?:carga|sirve|prende|funciona)|compr[eé])\b/.test(n)) return null
  const palabras = n.split(/[^a-z0-9/]+/).filter(Boolean)

  // 1) Coincidencia por etiqueta completa de la lista (ej. "Marussi 34M", "Fulgor 24MR")
  const etiqs = [...new Set(opcionesDisponibles.map(o => o.etiqueta).filter(Boolean))].sort((a, b) => b.length - a.length)
  for (const e of etiqs) {
    const toks = norm(e).split(/[^a-z0-9/]+/).filter(Boolean)
    if (toks.length && toks.every(tk => palabras.includes(tk))) return e
  }

  // 2) Coincidencia por nombre de marca (en opcionesDisponibles primero, luego conocidas)
  const marcasBase = [...new Set([
    ...opcionesDisponibles.map(o => o.marca).filter(Boolean),
    ...MARCAS_BATERIAS_CONOCIDAS,
  ])].sort((a, b) => b.length - a.length)

  for (const m of marcasBase) {
    const toks = norm(m).split(/\s+/).filter(Boolean)
    if (toks.length && toks.every(tk => palabras.includes(tk))) return m
  }

  // 3) Tolerancia a typo de 1 letra en marcas >= 5 letras (ej. "marusi" -> "Marussi", "dunkan" -> "Duncan", "fulgur" -> "Fulgor")
  const toksLargos = palabras.filter(w => w.length >= 5)
  for (const m of marcasBase) {
    const nm = norm(m)
    if (!nm.includes(' ') && nm.length >= 5 && toksLargos.some(tk => dist1(tk, nm))) return m
  }
  return null
}

function resolverVersionPendiente(texto, versiones = []) {
  if (!versiones?.length) return null
  if (/\b(normal|sencill[oa]|b[aá]sic[oa]|est[aá]ndar|standard|cl[aá]sic[oa]|tradicional|gasolina)\b/i.test(texto || '')) {
    const sinSufijo = versiones.filter(v => !/\b(DIESEL|GNV|HYBRID|H[IÍ]BRID[OA]|LIMITED|TOURING|XL7|SPORT|BELTA|ADVENTURE|TITANIUM|VXR|DUBAI|KAVAK|LT|LTZ)\b/i.test(v))
    if (sinSufijo.length === 1) return sinSufijo[0]
    if (sinSufijo.length > 1) return [...sinSufijo].sort((a, b) => a.length - b.length)[0]
  }
  const limpio = String(texto || '')
    .replace(/\b(es|el|la|un|una|version|versión|modelo|mi|carro|vehiculo|vehículo|camioneta|por\s*favor|porfa|gracias)\b/gi, ' ')
    .replace(/\bdesign\b/gi, 'desing')
  const nCli = norm(limpio)
  const toksCli = nCli.split(/[^a-z0-9.]+/).filter(tk => tk.length >= 2)
  if (!toksCli.length) return null
  const puntuadas = versiones.map(v => {
    const nv = norm(String(v).replace(/\bdesign\b/gi, 'desing'))
    const toksV = nv.split(/[^a-z0-9.]+/).filter(Boolean)
    const hits = toksCli.filter(tk => toksV.some(w => w === tk || (tk.length >= 4 && dist1(tk, w))))
    return { v, hits: hits.length, exact: nv === nCli, len: toksV.length }
  }).filter(x => x.hits > 0).sort((a, b) => Number(b.exact) - Number(a.exact) || b.hits - a.hits || a.len - b.len)

  if (puntuadas.length === 1) return puntuadas[0].v
  if (puntuadas.length > 1 && (puntuadas[0].exact || puntuadas[0].hits > puntuadas[1].hits || puntuadas[0].len < puntuadas[1].len)) {
    return puntuadas[0].v
  }
  return null
}

const MARCAS_BATERIAS_MERCADO = [
  ...MARCAS_BATERIAS_CONOCIDAS,
  'ACDelco', 'Interstate', 'DieHard', 'Willard', 'Optima',
  'Titán', 'Bosch', 'Varta', 'Exide', 'Deka', 'MAC', 'LTH',
]

function detectarMarcaBateriaAusente(texto, opcionesDisponibles = []) {
  if (!texto || !opcionesDisponibles?.length) return null
  if (/\b(garant[ií]a|reclam\w*|compr[eé]|da[nñ]\w*|fall\w*)\b/i.test(texto)) return null
  const n = norm(texto)
  const disp = new Set(opcionesDisponibles.flatMap(o => [norm(o.marca), norm(o.etiqueta)]).filter(Boolean))
  for (const mk of MARCAS_BATERIAS_MERCADO) {
    const nMk = norm(mk)
    if (new RegExp(`\\b${nMk.replace(/\s+/g, '\\s*')}\\b`).test(n)) {
      const esta = [...disp].some(d => d === nMk || d.includes(nMk) || nMk.includes(d))
      if (!esta) return mk
    }
  }
  return null
}

export function construirEstadoBaterias(mensajes = []) {
  const estado = {
    activo: false,
    vehiculoMarca: null,
    vehiculoModelo: null,
    modeloExacto: false,
    anio: null,
    grupo: null,
    versionesPendientes: [],
    esperandoAnio: false,
    marca: null,
    amperaje: null,
    moneda: null,             // null | 'bs' | 'divisas' | 'ambos'
    conFactura: false,
    sinChatarra: false,
    chatarraBs: 0,
    chatarraDiv: 0,
    opcionesDisponibles: [],  // [{ etiqueta, marca, amp, precio }]
    // Banderas del último turno del cliente
    cambioVersionEnTurno: false,
    cambioMarcaEnTurno: false,
    cambioAmperajeEnTurno: false,
    cambioMonedaEnTurno: false,
    cambioFacturaEnTurno: false,
    cambioChatarraEnTurno: false,
    cambioGrupoEnTurno: false,
    esListaMultimarcaActiva: false,
    marcaNoDisponiblePedida: null,
  }

  const resetTurnFlags = () => {
    estado.cambioVersionEnTurno = false
    estado.cambioMarcaEnTurno = false
    estado.cambioAmperajeEnTurno = false
    estado.cambioMonedaEnTurno = false
    estado.cambioFacturaEnTurno = false
    estado.cambioChatarraEnTurno = false
    estado.cambioGrupoEnTurno = false
    estado.marcaNoDisponiblePedida = null
  }

  const resetSeleccion = () => {
    estado.marca = null
    estado.amperaje = null
    estado.sinChatarra = false
    estado.conFactura = false
    estado.opcionesDisponibles = []
    estado.chatarraBs = 0
    estado.chatarraDiv = 0
  }

  let vioBsEnTurnoBotCau = false
  let vioDivEnTurnoBotCau = false

  for (const m of mensajes) {
    if (!m || m.private || !m.content) continue
    const c = String(m.content)

    if (m.message_type === 1) {
      if (!/🔋/.test(c) && !/cat=baterias/i.test(c) && OTRO_RUBRO_SIN_BAT_BOT.test(c)) {
        estado.activo = false
        estado.versionesPendientes = []
        estado.esperandoAnio = false
        estado.esListaMultimarcaActiva = false
        continue
      }

      const um = c.match(/https?:\/\/\S*catalogo\.html\?(\S+)/)
      if (um) {
        const p = new URLSearchParams(um[1])
        if (p.get('cat') === 'baterias') {
          estado.activo = true
          const vdUrl = p.get('vd'), vaUrl = p.get('va') ? Number(p.get('va')) : null, grpUrl = p.get('grupo')
          if (
            (vdUrl && estado.vehiculoModelo && norm(estado.vehiculoModelo) !== norm(vdUrl)) ||
            (vaUrl && estado.anio && vaUrl !== estado.anio) ||
            (grpUrl && estado.grupo && norm(estado.grupo) !== norm(grpUrl))
          ) {
            resetSeleccion()
          }
          if (p.get('vm')) estado.vehiculoMarca = p.get('vm')
          if (vdUrl) { estado.vehiculoModelo = vdUrl; estado.modeloExacto = true }
          if (vaUrl) estado.anio = vaUrl
          if (grpUrl) estado.grupo = grpUrl
        }
      }

      const mVer = c.match(/Para ese veh[ií]culo(?:\s+del a[nñ]o\s+(\d{4}))?\s+tenemos estas versiones:\s*([^\n?]+?)\.(?:\s*¿|$)/i)
      if (mVer) {
        estado.activo = true
        estado.esListaMultimarcaActiva = false
        if (mVer[1]) estado.anio = Number(mVer[1])
        estado.versionesPendientes = mVer[2].split(',').map(s => s.trim()).filter(Boolean)
        continue
      }

      if (/de qu[eé] a[nñ]o es tu veh[ií]culo|A[nñ]o de su veh[ií]culo/i.test(c)) {
        estado.activo = true
        estado.esperandoAnio = true
        const mVerAnio = c.match(/cu[aá]l versi[oó]n tiene\s*\(([^)]+)\)/i)
        if (mVerAnio) estado.versionesPendientes = mVerAnio[1].split(',').map(s => s.trim()).filter(Boolean)
      }

      if (/🔋/.test(c)) {
        estado.activo = true
        if (/ind[ií]queme el grupo o c[oó]digo que aparece en la etiqueta/i.test(c)) {
          estado.esperandoGrupo = true
        }
        if (/debe cancelar el IVA correspondiente/i.test(c)) estado.conFactura = true
        const esDiv = /OFERTA EXCLUSIVA PARA (?:CON )?PAGOS|Oferta v[aá]lida para pagos en divisas|oferta (?:para pagos )?en divisas/i.test(c) &&
          !/Monto en Bs|Precio en Bs|seg[uú]n la tasa BCV|Para con el tipo de cambio oficial|Para pagos en bol[ií]vares|seg[uú]n la tasa (?:d[oó]lar )?BCV|Cashea y tasa d[oó]lar BCV|Tasa d[oó]lar BCV/i.test(c)
        const mHdrVeh = c.match(/🔋\s*BATERIAS\s+PARA\s+(.+?)(?:\s*\((\d{4})\))?\s+NUEVAS\s*🔋/i)
        const mHdrGrp = !mHdrVeh && c.match(/🔋\s*BATER[IÍ]AS\s+GRUPO\s+([A-Z0-9,\sY-]+?)\s+NUEVAS\s*🔋/i)
        if (esDiv) {
          vioDivEnTurnoBotCau = true
          estado.moneda = vioBsEnTurnoBotCau ? 'ambos' : 'divisas'
        } else if (mHdrVeh || mHdrGrp) {
          vioBsEnTurnoBotCau = true
          if (vioDivEnTurnoBotCau) estado.moneda = 'ambos'
        }
        if (mHdrVeh || mHdrGrp) {
          estado.versionesPendientes = []
          estado.esperandoAnio = false
          estado.esListaMultimarcaActiva = true
          if (mHdrVeh) {
            const nuevoMod = mHdrVeh[1].trim()
            const nuevoAnio = mHdrVeh[2] ? Number(mHdrVeh[2]) : estado.anio
            if ((estado.vehiculoModelo && norm(estado.vehiculoModelo) !== norm(nuevoMod)) || (nuevoAnio && estado.anio && nuevoAnio !== estado.anio)) {
              resetSeleccion()
            }
            estado.vehiculoModelo = nuevoMod
            estado.modeloExacto = true
            if (nuevoAnio) estado.anio = nuevoAnio
            estado.grupo = null
          } else if (mHdrGrp) {
            const nuevoGrp = mHdrGrp[1].trim()
            if (estado.grupo && norm(estado.grupo) !== norm(nuevoGrp)) resetSeleccion()
            estado.grupo = nuevoGrp
            estado.vehiculoMarca = null
            estado.vehiculoModelo = null
          }

          const mChat = c.match(/Sin\s+chatarra\s*\+\s*(\d+(?:[.,]\d+)?)/i)
          if (mChat) {
            const valChat = Number(mChat[1].replace(',', '.'))
            if (esDiv) estado.chatarraDiv = valChat
            else estado.chatarraBs = valChat
          }

          let ampAct = null
          const opts = []
          for (const rawLin of c.split('\n')) {
            const lin = rawLin.trim()
            const mAmpH = lin.match(/^🔋\s*(\d{3,4})\s*AMP\b/i)
            if (mAmpH) { ampAct = Number(mAmpH[1]); continue }
            const mIt = lin.match(/^([^=\n]+?)=\s*(\d+(?:[.,]\d+)?)/)
            if (mIt && !/Monto|Precio|Total/i.test(mIt[1])) {
              const etiq = limpiarLineaMarcaBat(mIt[1])
              if (!etiq) continue
              const mBase = MARCAS_BATERIAS_CONOCIDAS.find(mb => norm(etiq).startsWith(norm(mb))) || etiq.split(/\s+/)[0]
              opts.push({ etiqueta: etiq, marca: mBase, amp: ampAct, precio: Number(mIt[2].replace(',', '.')) })
            }
          }
          if (opts.length) estado.opcionesDisponibles = opts
        } else {
          if (/no contamos con disponibilidad de bater[ií]as marca/i.test(c)) {
            estado.marca = null
            estado.amperaje = null
          }
          // Cotización o confirmación individual de batería
          const mMarS = c.match(/MARCA:\s*([^\n]+)/i)
          const mModS = c.match(/MODELO:\s*([^\n]+)/i)
          const mAmpS = c.match(/🔋\s*(\d{3,4})\s*AMP\b/i)
          const mVehS = c.match(/🔋\s*(?:\d{3,4}\s*AMP|BATER[IÍ]A)\s+PARA\s+([^\n(]+?)(?:\s*\((\d{4})\))?(?=\s*$|\n)/i)
          if (mVehS) {
            estado.vehiculoModelo = mVehS[1].trim()
            estado.modeloExacto = true
            if (mVehS[2]) estado.anio = Number(mVehS[2])
          }
          if (mMarS) {
            estado.esListaMultimarcaActiva = false
            const mLim = limpiarLineaMarcaBat(mMarS[1])
            estado.marca = mLim
            if (mAmpS) estado.amperaje = Number(mAmpS[1])
            if (/Con factura fiscal/i.test(c)) estado.conFactura = true
          }
        }
      } else {
        const mElB = c.match(/Excelente elecci[oó]n:\s*bater[ií]a\s+([^\n,(]+)(?:\s*\((\d{3,4})\s*AMP\))?/i)
        if (mElB) {
          estado.activo = true
          estado.esListaMultimarcaActiva = false
          estado.marca = limpiarLineaMarcaBat(mElB[1])
          if (mElB[2]) estado.amperaje = Number(mElB[2])
        }
      }
    } else if (m.message_type === 0) {
      vioBsEnTurnoBotCau = false
      vioDivEnTurnoBotCau = false
      resetTurnFlags()
      if (/#prueba\b/i.test(c)) { estado.conFactura = false; estado.esperandoGrupo = false }
      const cCodBat = String(c || '').replace(/[_\-/]+/g, ' ')
      const RE_NOMENCLATURA_BAT = /\b(30h(?:ct)?|[48]d|22nf|n40r?|ns40|ns60|(?:22|24|26|27|34|35|36|41|42|43|45|47|48|49|51|58|65|75|78|86|94)(?:hpi|fxr|hp|mr|fa|fp|bi|bd|ai|ad|xa|xr|r|m|d|i|f))\b/i
      const RE_GRUPO_NUM_BAT = /^\s*(?:es\s+|dice\s+|c[oó]digo\s+|modelo\s+)?(30h(?:ct)?|[48]d|22nf|n40r?|ns40|ns60|22|24|26|27|34|35|36|41|42|43|45|47|48|49|51|58|65|75|78|86|94)\b/i
      const mGrpExpl =
        c.match(/me interesa la bater[ií]a\s+[^\n.]+?\(([0-9a-z]{2,6})\)/i) ||
        cCodBat.match(/\bgrupo\s+([0-9a-z]{2,6})\b/i) ||
        cCodBat.match(/\bbater[ií]as?\s+(?:grupo\s+|modelo\s+|c[oó]digo\s+)?(30h(?:ct)?|[48]d|22nf|24r|27r|34r|36r|51r|58r|n40r?|ns40|ns60|(?:22|24|26|27|34|35|36|41|42|43|45|47|48|49|51|58|65|75|78|86|94)(?:hpi|fxr|hp|mr|fa|fp|bi|bd|ai|ad|xa|xr|r|m|d|i|f)?)\b/i) ||
        ((estado.activo || /\b(amp\w*|[6-9]\d0|1[0-5]\d0)\b/i.test(cCodBat)) && !TIENE_MEDIDA_CAUCHO.test(c) && cCodBat.match(RE_NOMENCLATURA_BAT)) ||
        (estado.esperandoGrupo && !TIENE_MEDIDA_CAUCHO.test(c) && cCodBat.match(RE_GRUPO_NUM_BAT))
      const mencionaBat = Boolean(mGrpExpl) || /\b(bateri\w*|acumulador\w*|chatarra|\d{3,4}\s*amp\w*|grupo\s*[0-9a-z]{2,6})\b/i.test(norm(c))
      if (!mencionaBat && !estado.versionesPendientes.length && !estado.esperandoAnio && !estado.esperandoGrupo && (TIENE_MEDIDA_CAUCHO.test(c) || OTRO_RUBRO_SIN_BAT_CLI.test(norm(c)))) {
        estado.activo = false
        estado.esperandoGrupo = false
        continue
      }

      if (mencionaBat) estado.activo = true
      if (!estado.activo) continue

      const mGrpCli = mGrpExpl
      if (mGrpCli) {
        const gNuevo = mGrpCli[1].toUpperCase()
        if (!estado.grupo || norm(estado.grupo) !== norm(gNuevo)) {
          resetSeleccion()
          estado.cambioGrupoEnTurno = true
        }
        estado.grupo = gNuevo
        estado.esperandoGrupo = false
        estado.vehiculoMarca = null
        estado.vehiculoModelo = null
      }

      // Año del vehículo (aislado estrictamente dentro del flujo activo de baterías, reutilizando extractor unificado)
      const { anio: anioExt } = extraerAnioDeTextoVehiculo(c)
      const mAnioSoloEsp = !anioExt && estado.esperandoAnio && c.trim().match(/^(?:del?\s+|a[nñ]o\s+)?([6-9]\d|0\d|1\d|2[0-6])[.!?🙌✨\s]*$/i)
      const anioDetectado = anioExt || (mAnioSoloEsp ? ((Number(mAnioSoloEsp[1]) >= 50 ? 1900 : 2000) + Number(mAnioSoloEsp[1])) : null)

      // Detectar si el cliente cambió a OTRO vehículo distinto del ya listado usando las 886 filas reales de compatibilidad.json
      if (estado.vehiculoModelo && !estado.versionesPendientes.length) {
        const filaAct = !estado.vehiculoMarca
          ? compatibilidad().find(x => norm(x.modelo) === norm(estado.vehiculoModelo))
          : null
        const marcaAct = estado.vehiculoMarca || filaAct?.marca || ''
        const vehActualNorm = norm(`${marcaAct} ${estado.vehiculoModelo}`)
        const toksActual = new Set(vehActualNorm.split(/\s+/).filter(Boolean))
        const otroVehCat = extraerVehiculoConocidoCompat(c)
        const toksOtro = otroVehCat ? norm(otroVehCat).split(/\s+/).filter(Boolean) : []
        const cliPideGrand = /\bgran(?:d)?\s+(?:cherokee|vitara|tiggo|tigger|blazer|caravan|wagoneer)\b/i.test(c)
        const cambioGrand = toksOtro.length > 0 && (cliPideGrand !== toksActual.has('grand'))
        const pideOtroModelo = Boolean(toksOtro.length && (toksOtro.some(tk => !toksActual.has(tk)) || cambioGrand))
        const pideOtroAnio = Boolean(anioDetectado && estado.anio && anioDetectado !== estado.anio && !estado.esperandoAnio)
        if (pideOtroModelo || pideOtroAnio) {
          estado.vehiculoMarca = null
          estado.vehiculoModelo = null
          estado.modeloExacto = false
          estado.grupo = null
          estado.anio = null
          resetSeleccion()
        }
      }

      if (anioDetectado) {
        estado.anio = anioDetectado
        estado.esperandoAnio = false
      }

      if (estado.versionesPendientes.length) {
        const cliPideGrandVer = /\bgran(?:d)?\s+(?:cherokee|vitara|tiggo|tigger|blazer|caravan|wagoneer)\b/i.test(c)
        const ningunaPendienteEsGrand = cliPideGrandVer && !estado.versionesPendientes.some(v => /\bgrand\b/i.test(v))
        const cambioAnioDuranteVersion = Boolean(anioDetectado && estado.anio && anioDetectado !== estado.anio && !estado.esperandoAnio)
        if (ningunaPendienteEsGrand || cambioAnioDuranteVersion) {
          estado.versionesPendientes = []
          estado.vehiculoMarca = null
          estado.vehiculoModelo = null
          estado.modeloExacto = false
          resetSeleccion()
        } else {
          const verRes = resolverVersionPendiente(c, estado.versionesPendientes)
          if (verRes) {
            resetSeleccion()
            estado.vehiculoModelo = verRes
            estado.modeloExacto = true
            estado.versionesPendientes = []
            estado.cambioVersionEnTurno = true
          }
        }
      }

      if (!esPreguntaPoliticaMoneda(c)) {
        const cMon = limpiarMencionBcv(c)
        const esRegateoMon = /\b(rebaj\w*|negoci\w*|me\s+lo\s+dejas|lo\s+menos|precio\s+al\s+mayor|otro\s+descuento|m[aá]s\s+descuento|descuento\s+por\s+(?:cantidad|llevar|comprar))\b/i.test(cMon)
        const pideBs = /\b(bs|bol[ií]vares|bcv|pago\s*m[oó]vil|transferencia|punto)\b/i.test(cMon)
        const pideDiv = /\$/.test(cMon) ||
          /\b(divisas?|d[oó]lares?|d[oó]lar|usd|zelle|binance|usdt|efectivo|en\s+f[ií]sico|f[ií]sico|verdes)\b/i.test(cMon) ||
          (!esRegateoMon && estado.activo && /\b((?:ese|el|su)\s+descuento|precio\s+de\s+descuento|(?:ese|el)\s+\d{1,2}\s*%|\d{1,2}\s*%\s+de\s+descuento)\b/i.test(cMon))
        const pideAmbos = (pideBs && pideDiv) || /\b(las\s+dos\s+monedas|ambas\s+monedas)\b/i.test(cMon)
        if (pideAmbos) { estado.moneda = 'ambos'; estado.cambioMonedaEnTurno = true }
        else if (pideBs && !pideDiv) { estado.moneda = 'bs'; estado.cambioMonedaEnTurno = true }
        else if (pideDiv && !pideBs) { estado.moneda = 'divisas'; estado.cambioMonedaEnTurno = true }
      }

      if (!esPreguntaPoliticaFactura(c)) {
        if (/\b(sin\s+factura|con\s+nota\s+de\s+entrega|solo\s+nota)\b/i.test(c)) {
          estado.conFactura = false
          estado.cambioFacturaEnTurno = true
        } else if (/\b(con\s+factura(?:\s+(?:fiscal|jur[ií]dica|personalizada))?|factura\s+(?:fiscal|jur[ií]dica|personalizada)|(?:quiero|necesito|requiero|pido|dame)\s+factura(?:\s+(?:fiscal|jur[ií]dica|personalizada))?|con\s+(?:el\s+)?iva|m[aá]s\s+(?:el\s+)?iva|incluyendo\s+(?:el\s+)?iva|sum[aá](?:le|ndo)?\s+(?:el\s+)?iva)\b/i.test(c)) {
          estado.conFactura = true
          estado.cambioFacturaEnTurno = true
        }
      }

      const NOM_CHATARRA = '(?:chatarra|bater[ií]a\\s+(?:vieja|usada|anterior|da[nñ]ada))'
      const VERBO_NO_CHAT = '(?:(?:puedo|podr[ií]a|voy\\s+a|tengo\\s+para|tiene\\s+para)\\s+)?(?:tengo|tiene|tenemos|entrego|entregar|entrega|llevo|llevar|lleva|dejo|dejar|deja)'
      const VERBO_SI_CHAT = '(?:(?:puedo|podr[ií]a|voy\\s+a)\\s+)?(?:entrego|entregando|entregar|llevo|llevando|llevar|dejo|dejando|dejar)'
      const esPregAclaratoriaChatarra = /\b(c[oó]mo\s+es\s+eso|qu[eé]\s+(?:es|significa|quiere\s+decir)|a\s+qu[eé]\s+se\s+refiere|es\s+obligatori[oa]|qu[eé]\s+pasa\s+si)\b/i.test(c) && !/\b(cu[aá]nto\s+(?:sale|queda|ser[ií]a|cuesta|es)|precio\s+sin|no\s+(?:tengo|tiene)\s+(?:la\s+|mi\s+|su\s+)?(?:chatarra|bater[ií]a))\b/i.test(c)
      if (!esPregAclaratoriaChatarra && new RegExp(`\\b(sin\\s+(?:la\\s+|mi\\s+|su\\s+|entregar\\s+(?:la\\s+|mi\\s+|su\\s+)?|dejar\\s+(?:la\\s+|mi\\s+|su\\s+)?|llevar\\s+(?:la\\s+|mi\\s+|su\\s+)?)?${NOM_CHATARRA}|no(?:\\s+(?:te|le|les))?\\s+${VERBO_NO_CHAT}\\s+(?:la\\s+|mi\\s+|su\\s+)?${NOM_CHATARRA})\\b`, 'i').test(c)) {
        estado.sinChatarra = true
        estado.cambioChatarraEnTurno = true
      } else if (!esPregAclaratoriaChatarra && new RegExp(`\\b(con\\s+(?:la\\s+|mi\\s+|su\\s+)?${NOM_CHATARRA}|${VERBO_SI_CHAT}\\s+(?:la\\s+|mi\\s+|su\\s+)?${NOM_CHATARRA}|s[ií](?:\\s+(?:te|le|les))?\\s+${VERBO_NO_CHAT}\\s+(?:la\\s+|mi\\s+|su\\s+)?${NOM_CHATARRA})\\b`, 'i').test(c)) {
        estado.sinChatarra = false
        estado.cambioChatarraEnTurno = true
      }

      const mAmpCli = c.match(/\b(\d{3,4})\s*amp\w*\b/i)
        || (estado.activo && !estado.esperandoGrupo ? (
          c.match(/\b(?:es(?:\s+de)?|de|una\s+de)\s*(450|500|550|600|650|700|750|800|850|900|950|1000|1050|1100)\b/i) ||
          c.match(/^\s*(450|500|550|600|650|700|750|800|850|900|950|1000|1050|1100)\s*[.!?🙌✨]*$/)
        ) : null)
      if (esPreguntaReposicionStock(c)) continue
      const ausenteBat = estado.opcionesDisponibles.length > 0 ? detectarMarcaBateriaAusente(c, estado.opcionesDisponibles) : null
      const mBatCli = ausenteBat ? null : detectarMarcaBateriaEnTexto(c, estado.opcionesDisponibles)
      if (mAmpCli && !(estado.cambioGrupoEnTurno && !mBatCli)) {
        estado.amperaje = Number(mAmpCli[1])
        estado.cambioAmperajeEnTurno = true
      }
      if (ausenteBat) {
        estado.marcaNoDisponiblePedida = ausenteBat
      } else if (mBatCli) {
        if (estado.marca && norm(estado.marca) !== norm(mBatCli) && !mAmpCli) estado.amperaje = null
        estado.marca = mBatCli
        estado.cambioMarcaEnTurno = true
      }
    }
  }

  return estado
}

/**
 * Recalcula o cotiza determinísticamente en 0 tokens desde el estado único de baterías
 * (incluyendo selección de marca/amperaje, cambio Bs <-> divisas, factura fiscal +16% IVA
 * y recargo opcional cuando el cliente indica que NO tiene/entrega la chatarra).
 */
export async function cotizarDesdeEstadoBaterias(estado, ctx, { tiendas, tasaPara, ejecutar } = {}) {
  if (!estado?.activo || (!estado.vehiculoModelo && !estado.grupo) || (!estado.marca && !estado.amperaje && !estado.marcaNoDisponiblePedida) || !ejecutar || !ctx?.tienda) {
    return null
  }

  if (estado.marcaNoDisponiblePedida) {
    const marcasDisp = [...new Set((estado.opcionesDisponibles || []).map(o => o.marca).filter(Boolean))]
    const listaTxt = marcasDisp.length ? `\n\nLas marcas disponibles para su vehículo son: ${marcasDisp.join(', ')}.` : ''
    return `Por los momentos no contamos con batería marca ${estado.marcaNoDisponiblePedida} disponible para su vehículo 🔋${listaTxt}\n\n¿Cuál de las opciones disponibles desea cotizar? 🙌`
  }

  const pidioPrecioExplicito = Boolean(
    estado.moneda || estado.conFactura || estado.sinChatarra ||
    estado.cambioMonedaEnTurno || estado.cambioFacturaEnTurno || estado.cambioChatarraEnTurno ||
    /\b(precio\w*|cu[aá]nto|total|monto|sale|vale|cuesta|queda|cotiz\w*)\b/i.test(ctx?.ultimoTextoCliente || '')
  )

  const partesSint = [estado.marca || `${estado.amperaje} amp`]
  if (pidioPrecioExplicito) {
    if (estado.moneda === 'bs') partesSint.push('precio en bolívares')
    else if (estado.moneda === 'divisas') partesSint.push('precio en divisas')
    else if (estado.moneda === 'ambos') partesSint.push('precio en las dos monedas')
    else partesSint.push('precio en bolívares')
  }
  if (estado.conFactura) partesSint.push('con factura fiscal')

  const ctxQuote = {
    ...ctx,
    listasCauchos: [],
    mensajeTotalCauchos: null,
    clienteDioAnio: Boolean(estado.anio),
    ultimoContextoBat: {
      ...(estado.vehiculoMarca && { vm: estado.vehiculoMarca }),
      ...(estado.vehiculoModelo && { vd: estado.vehiculoModelo }),
      ...(estado.anio && { va: estado.anio }),
      ...(estado.grupo && { grupo: estado.grupo }),
    },
    monedaPreferidaCliente: estado.moneda === 'bs' || estado.moneda === 'divisas' ? estado.moneda : null,
    ultimoTextoCliente: partesSint.join(' '),
    mensajesCliente: estado.conFactura ? ['con factura fiscal'] : [],
    mensajesBot: [],
  }

  const res = await ejecutar('buscar_baterias', {
    tienda: ctx.tienda,
    ...(estado.vehiculoMarca ? { vehiculo_marca: estado.vehiculoMarca } : {}),
    ...(estado.vehiculoModelo ? { vehiculo_modelo: estado.vehiculoModelo, modelo_exacto: Boolean(estado.modeloExacto) } : {}),
    ...(estado.anio ? { anio: estado.anio } : {}),
    ...(estado.grupo ? { grupo: estado.grupo } : {}),
    ...(estado.marca ? { marca: estado.marca } : {}),
    ...(estado.amperaje ? { amperaje: estado.amperaje } : {}),
  }, ctxQuote).catch(() => null)

  // Si la marca pedida no existe entre las opciones disponibles para ese vehículo/grupo, informar claramente las disponibles en 0 tokens
  const resDispCheck = (res?.resultados || []).filter(x => x.disponibilidad?.estado === 'disponible' && x.pagando_en_dolares_usd > 0)
  const marcaEstaEnLista = estado.marca && estado.opcionesDisponibles.some(o => norm(o.marca) === norm(estado.marca) || norm(o.etiqueta).includes(norm(estado.marca)))
  if (!resDispCheck.length && estado.marca && !marcaEstaEnLista && estado.opcionesDisponibles.length > 0) {
    const marcasDispBat = [...new Set(estado.opcionesDisponibles.map(o => o.marca).filter(Boolean))]
    const etqVeh = estado.vehiculoModelo
      ? `su ${estado.vehiculoModelo}${estado.anio ? ` (${estado.anio})` : ''}`
      : (estado.grupo ? `el grupo ${estado.grupo}` : 'ese modelo')
    return `Por los momentos no contamos con disponibilidad de baterías marca ${estado.marca} para ${etqVeh} 🔋\n\nLas marcas disponibles son: ${marcasDispBat.join(', ')}.\n\n¿Cuál de estas opciones desea cotizar? 🙌`
  }

  // Si no hay recargo "sin chatarra", devolvemos el mensaje oficial generado por buscar_baterias
  if (!estado.sinChatarra) {
    return ctxQuote.mensajeTotalCauchos || null
  }

  // Cálculo determinista con recargo "Sin entregar chatarra" (+chatarra antes de IVA)
  const dispRes = (res?.resultados || []).filter(x => x.disponibilidad?.estado === 'disponible' && x.pagando_en_dolares_usd > 0)
  if (!dispRes.length || !tiendas || !tasaPara) return ctxQuote.mensajeTotalCauchos || null

  const t = tiendas()[ctx.tienda]
  const esMaster = /master/i.test(ctx.marca || '')
  const monTasa = esMaster || t?.moneda_bs !== 'EUR' ? 'USD' : 'EUR'
  const esDiv = estado.moneda === 'divisas'
  const tasa = !esDiv ? await tasaPara(monTasa).catch(() => null) : null
  const etqTasa = monTasa === 'EUR' ? 'tasa BCV/€' : (esMaster ? 'tasa dólar BCV' : 'tasa BCV')
  const multFact = estado.conFactura ? 1.16 : 1
  const sufD = esMaster ? '$' : ''
  const fmtBs = n => (Math.trunc(n * 100) / 100).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const fmtRef = n => { const r = Math.round(n * 100) / 100; return Number.isInteger(r) ? String(r) : r.toFixed(2).replace('.', ',') }

  const sufVeh = estado.vehiculoModelo ? ` PARA ${estado.vehiculoModelo}${estado.anio ? ` (${estado.anio})` : ''}` : (estado.grupo ? ` GRUPO ${estado.grupo}` : '')
  const lineas = dispRes.slice(0, 4).map(u => {
    const addDiv = Number(u.chatarra?.usd ?? estado.chatarraDiv ?? 0)
    const addBs = Number((esMaster ? (u.chatarra?.bs_mc ?? u.chatarra?.bs) : u.chatarra?.bs) ?? estado.chatarraBs ?? addDiv)
    const baseDiv = (Number(u.pagando_en_dolares_usd) || 0) + addDiv
    const baseBs = (Number(u.pagando_en_bolivares_equivale_usd ?? u.pagando_en_dolares_usd) || 0) + addBs
    const totDiv = baseDiv * multFact
    const totBsRef = baseBs * multFact
    const cab = `🔋 ${u.amperaje ? `${u.amperaje} AMP` : 'BATERIA'}${sufVeh}\n\nMARCA: ${u.marca}`
    const notaChat = (esDiv ? addDiv : addBs) > 0 ? `\nSin entregar chatarra (+${esDiv ? addDiv : addBs}${sufD} incluido)` : ''
    const linPrecio = esDiv
      ? `Precio = ${fmtRef(totDiv)}${sufD} (oferta para pagos en divisas${esMaster ? ' al contado' : ''})${notaChat}`
      : (tasa?.rate > 0
          ? `Referencia = ${fmtRef(totBsRef)}${sufD}${notaChat}\nMonto en Bs = ${fmtBs(totBsRef * tasa.rate)} Bs según la ${etqTasa} de hoy`
          : `Referencia = ${fmtRef(totBsRef)}${sufD}${notaChat}`)
    const gar = u.garantia_meses ? `\n\nGarantía: ${u.garantia_meses} Meses ${u.marca}` : ''
    return `${cab}\n\n${linPrecio}${gar}`
  }).join('\n\n')

  const pieFis = estado.conFactura ? 'Con factura fiscal (incluye 16% de IVA)' : 'Con nota de entrega\nNo incluye IVA'
  return `${lineas}\n\nOferta válida por 12 horas.\n\n${pieFis}`
}

// ============================================================================
// MOTOR DE ESTADO CRONOLÓGICO PARA SERVICIOS DE TALLER (ALINEACIÓN, RUEDAS, REVISIÓN)
// ============================================================================

export function extraerAnioDeTextoVehiculo(texto) {
  let txt = String(texto || '').trim()
    .replace(/(19[6-9]\d|20[0-2]\d)(?=[a-zA-ZáéíóúñÁÉÍÓÚÑ])/g, '$1 ')
    .replace(/(?<=[a-zA-ZáéíóúñÁÉÍÓÚÑ])(19[6-9]\d|20[0-2]\d)/g, ' $1')
  let anio = null
  const m4 = txt.match(/\b(19[6-9]\d|20[0-2]\d)\b/)
  if (m4) {
    anio = Number(m4[1])
    txt = txt.replace(m4[0], ' ')
  } else {
    const m2 = txt.match(/(?:\b(?:del?|a[nñ]o)\s+)([6-9]\d|0\d|1\d|2[0-6])\b/i)
      || txt.match(/\b(?!grupo\b|rin\b|rings?\b|cil\w*\b|amp\w*\b|precio\b|son\b|en\b|de\b|del\b|a[nñ]o\b)[a-záéíóúñ]{3,}\s+([6-9]\d|0\d|1\d|2[0-6])(?=\s*(?:$|[.,!?]))/i)
    if (m2) {
      const n2 = Number(m2[1])
      anio = n2 >= 50 ? 1900 + n2 : 2000 + n2
      txt = txt.replace(new RegExp(`\\b(?:(?:del?|a[nñ]o)\\s+)?${m2[1]}\\b`, 'i'), ' ')
    }
  }
  return { anio, textoSinAnio: txt }
}

function extraerVehiculoTallerAlineacion(texto) {
  const conocido = extraerVehiculoConocidoAlineacion(texto)
  if (conocido) return conocido
  return String(texto || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(19[6-9]\d|20[0-2]\d)\b/g, ' ')
    .replace(/\b(hola|buenas|buenos|dias|tardes|noches|amigo|pana|chamo|jefe|hermano|disculp\w*|precio\w*|cuanto|cuesta\w*|cobran|sale\w*|vale\w*|seria|queda\w*|es|son|esta|estan|este|ese|eso|igual|mismo|misma|descuento|rebaja|servicio\w*|de|del|la|el|los|las|un|una|mi|tu|su|me|te|se|le|lo|nos|para|pa|por\s*favor|favor|por|con|en|tambien|si|sip|claro|dale|ok|okay|vale|entiendo|entendido|perfecto|excelente|fino|chevere|listo|bueno|vez|cotiz\w*|quiero|necesito|dame|entonces|no|hago|hacer|hacen|realizar|cancelo|cancelar|cancelando|pagar|pagas|pagamos|alineacion|alienacion|alinear|computarizada|3d|tren|eje|delantero|delantera|trasero|trasera|ambos|dos|trenes|pagando|pago|divisas?|dolares?|dolar|usd|efectivo|zelle|binance|bcv|tasa|euro|al|contado|bolivares?|bs|carro|vehiculo|camioneta|auto|porfa|gracias|y)\b/gi, ' ')
    .replace(/[^a-zA-Z0-9 -]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function construirEstadoTaller(mensajes = []) {
  const estado = {
    activo: false,
    modo: null, // 'alineacion' | 'ruedas' | 'revision'
    vehiculoModelo: null,
    ultimoVehiculoMostrado: null,
    eje: 'delantero',
    rin: null,
    tipoCarro: null,
    vehiculoRuedas: null,
    cantMontura: 0,
    cantBalanceo: 0,
    cantRotacion: 0,
    esperandoRinOVehiculo: false,
    pideRuedasSinRin: false,
    incluirAlineacionEnTurno: false,
    incluirRevisionEnTurno: false,
    moneda: 'bs',
    cambioMonedaDivisasEnTurno: false,
    huboMutacionEnTurno: false,
  }

  let vehiculoChat = null
  let botTurnoTexto = ''
  let huboCauchosPrevios = false

  const resetTurn = () => {
    estado.pideRuedasSinRin = false
    estado.incluirAlineacionEnTurno = false
    estado.incluirRevisionEnTurno = false
    estado.cambioMonedaDivisasEnTurno = false
    estado.huboMutacionEnTurno = false
  }

  let vioBsEnTurnoBotCau = false
  let vioDivEnTurnoBotCau = false

  for (const m of mensajes) {
    if (!m || m.private || !m.content) continue
    const c = String(m.content)

    if (m.message_type === 1) {
      botTurnoTexto += `\n${c}`
      if (/🛞\s*[0-9]|cat=cauchos/iu.test(c)) huboCauchosPrevios = true
      if (/(?:🛞|🔋|🛢|🚲)/u.test(c) || /cat=(?:cauchos|baterias|aceites|bicicletas)/i.test(c)) {
        estado.activo = false
        estado.esperandoRinOVehiculo = false
        continue
      }
      if (/Alineaci[oó]n computarizada 3D|^Si contamos con alineaci|solo aplica para alineaci[oó]n en el tren delantero|Mismo precio para tren trasero/im.test(c)) {
        estado.activo = true
        estado.modo = 'alineacion'
        estado.esperandoRinOVehiculo = false
        const mVehA = c.match(/Alineaci[oó]n computarizada 3D[^\n]*\n+([A-Z0-9ÁÉÍÓÚÑ ./-]+?)\s*=/i)
          || c.match(/Este veh[ií]culo\s*\(([^)]+)\)/i)
        if (mVehA?.[1]) {
          estado.vehiculoModelo = mVehA[1].trim()
          estado.ultimoVehiculoMostrado = mVehA[1].trim()
          vehiculoChat = mVehA[1].trim()
        }
      } else if (/(?:CADA\s+(?:MONTURA|BALANCEO|ROTACI[OÓ]N)|\d+\s+(?:MONTURAS?|BALANCEOS?|ROTACI[OÓ]N(?:ES)?))\s+[^\n]*\bRIN\s+\d/i.test(c)) {
        estado.activo = true
        estado.modo = 'ruedas'
        estado.esperandoRinOVehiculo = false
        const mR = c.match(/\bRIN\s+(\d+(?:[.,]\d)?)\b/i)
        if (mR) estado.rin = mR[1].replace(',', '.')
        const mT = c.match(/\b(CAMIONETA\s+CON\s+CAUCHO\s+MT|CAMIONETA\s+BLINDADA|CAMIONETA\s+GRANDE|CAMIONETA\s+PEQUE[NÑ]A|CAMIONETA|CAMI[OÓ]N|GANDOLA|VEH[IÍ]CULO)\b/i)
        if (mT) {
          const tn = norm(mT[1])
          estado.tipoCarro = tn.includes('mt') ? 'camioneta_mt' : tn.replace(/\s+/g, '_')
        }
        const mQm = c.match(/(\d+)\s+MONTURAS?\b/i)
        const mQb = c.match(/(\d+)\s+BALANCEOS?\b/i)
        const mQr = c.match(/(\d+)\s+ROTACI[OÓ]N(?:ES)?\b/i)
        estado.cantMontura = mQm ? Number(mQm[1]) : 0
        estado.cantBalanceo = mQb ? Number(mQb[1]) : 0
        estado.cantRotacion = mQr ? Number(mQr[1]) : 0
      } else if (/¿Qué modelo de vehículo tiene\?[\s\S]*¿Qué número de rin usa\?|^¿Qué modelo de vehículo tiene\?$/i.test(c.trim())) {
        estado.activo = true
        estado.modo = 'ruedas'
        estado.esperandoRinOVehiculo = true
      } else if (/REVISION DE TREN/i.test(c)) {
        estado.activo = true
        estado.modo = 'revision'
        estado.esperandoRinOVehiculo = false
        estado.eje = /TRASERO/i.test(c) ? 'trasero' : 'delantero'
      }
    } else if (m.message_type === 0) {
      const prevBotTexto = botTurnoTexto
      botTurnoTexto = ''
      resetTurn()
      if (/#prueba\b/i.test(c)) {
        vehiculoChat = null
        huboCauchosPrevios = false
        estado.activo = false
        estado.modo = null
        estado.vehiculoModelo = null
        estado.ultimoVehiculoMostrado = null
        estado.esperandoRinOVehiculo = false
      }
      const vehConocidoMsg = extraerVehiculoConocidoAlineacion(c)
      if (vehConocidoMsg) vehiculoChat = vehConocidoMsg

      const n = norm(c)
      const cSinCauchoMt = n.replace(/\bcauchos?\s+mt\b/g, 'mt')
      const mencionaAli = /\b(alineaci[oó]n|alienaci[oó]n|alinear)\b/i.test(c)
      const mencionaRuedas = /\b(monturas?|montar|montaje|balanceos?|balancear|rotaci[oó]n(?:es)?|rotar)\b/i.test(c)
      const mencionaRev = /\brevisi[oó]n\s+de\s+tren\b/i.test(c)
      const pidePrecioServicioRuedas = /\b(precio\w*|cu[aá]nto\s+(?:cuesta\w*|cobra\w*|sale\w*|vale\w*|es|ser[ií]a)|costo)\b[\s\S]{0,35}\b(monturas?|montar|balanceos?|balancear|rotaci[oó]n(?:es)?|rotar)\b/i.test(c)
      const compraCauchosConMontura = !pidePrecioServicioRuedas && (
        /\b(compr\w*|llev\w*|adquir\w*)\b[\s\S]{0,45}\b(cauch\w*|llant\w*|neumatic\w*)\b/i.test(c) ||
        (huboCauchosPrevios && /\b(cauch\w*|llant\w*|neumatic\w*)\b/.test(cSinCauchoMt) && /\b(me\s+da(?:r[aá])?\s+chance|da(?:r[aá])?\s+tiempo|de\s+una\s+vez|hoy\s+mismo|antes\s+de\s+cerrar|compr\w*)\b/i.test(c))
      )
      const hablaCauchosSinServicioRuedas = (!mencionaRuedas && /\b(cauch\w*|llant\w*|neumatic\w*)\b/.test(cSinCauchoMt)) || compraCauchosConMontura
      const mencionaOtroRubro = TIENE_MEDIDA_CAUCHO.test(c) ||
        hablaCauchosSinServicioRuedas ||
        /\b(bateri\w*|acumulador\w*|aceit\w*|lubricant\w*|filtr\w*|biciclet\w*|bicis?|monopatin\w*|scooter\w*|bornes?|buji\w*|tuerc\w*|esparrag\w*|valvul\w*)\b/.test(cSinCauchoMt)
      if (mencionaOtroRubro) {
        estado.activo = false
        estado.esperandoRinOVehiculo = false
        continue
      }

      const esPregServicioIncluido = /\b(cup[oó]n\w*|incluy\w*|incluid[oa]s?|trae\w*|viene\w*|gratis|horari\w*|citas?|agend\w*|factura|iva|cashea|cachea|kashea)\b/i.test(c) ||
        (!pidePrecioServicioRuedas && /\b(me\s+da(?:r[aá])?\s+chance|da(?:r[aá])?\s+tiempo|alcanz\w*\s+a\s+llegar|antes\s+de\s+(?:que\s+)?cierr\w*)\b/i.test(c))
      if (esPregServicioIncluido) continue

      const botOfrecioAli = /cotizar tambi[eé]n la alineaci[oó]n|cotice tambi[eé]n la alineaci[oó]n/i.test(prevBotTexto)
      const esperandoVehiculoAli = /Si contamos con alineaci[oó]n[\s\S]*¿Para qu[eé] veh[ií]culo la necesita\?/i.test(prevBotTexto)
      const vehLim = extraerVehiculoTallerAlineacion(c)
      const confirmaAliTrasOferta = botOfrecioAli && !/\bno\b/.test(n) && !mencionaRev &&
        (Boolean(vehConocidoMsg) || vehLim.length >= 2 || (n.split(' ').length <= 10 && /\b(si|sip|claro|dale|ok|okay|vale|por\s*favor|porfa|cotiz\w*|cuanto|precio)\b/.test(n)))
      const respondeVehiculoAli = esperandoVehiculoAli && !/\bno\b/.test(n) && !mencionaRev &&
        (Boolean(vehConocidoMsg) || vehLim.length >= 2)
      const segEjeAli = estado.activo && estado.modo === 'alineacion' && !mencionaRuedas && !mencionaRev &&
        /\b(tren\s+trasero|eje\s+trasero|y\s+(?:el\s+)?trasero|ambos\s+trenes|los\s+dos\s+trenes|las\s+dos|delanter[oa]\s+y\s+traser[oa])\b/i.test(c)

      if ((mencionaAli || segEjeAli || confirmaAliTrasOferta || respondeVehiculoAli) && !mencionaRuedas) {
        const cMonAli = limpiarMencionBcv(c)
        estado.activo = true
        estado.modo = 'alineacion'
        estado.moneda = /\b(divisas?|d[oó]lares?|d[oó]lar|usd)\b/i.test(cMonAli) ? 'divisas' : 'bs'
        estado.eje = /\b(ambos|los\s+dos|las\s+dos|delanter[oa]\s+y\s+traser[oa])\b/i.test(c)
          ? 'ambos'
          : (/\btraser[oa]\b/i.test(c) ? 'trasero' : 'delantero')
        if (vehConocidoMsg) estado.vehiculoModelo = vehLim.length >= vehConocidoMsg.length ? vehLim : vehConocidoMsg
        else if (vehLim.length >= 2 && (mencionaAli || respondeVehiculoAli || !vehiculoChat)) estado.vehiculoModelo = vehLim
        else if (!estado.vehiculoModelo && vehiculoChat) estado.vehiculoModelo = vehiculoChat
        else if (mencionaAli && !segEjeAli && !vehiculoChat) estado.vehiculoModelo = null
        estado.huboMutacionEnTurno = true
        continue
      }

      if (mencionaRev && !mencionaRuedas && !mencionaAli) {
        estado.activo = true
        estado.modo = 'revision'
        estado.eje = /\btraser[oa]\b/i.test(c) ? 'trasero' : 'delantero'
        estado.moneda = /\b(divisas?|d[oó]lares?|usd)\b/i.test(c) ? 'divisas' : 'bs'
        estado.huboMutacionEnTurno = true
        continue
      }

      const mRinTurno = c.match(/\brin(?:gs?)?\s*(\d{2}(?:[.,]5)?)\b/i)
        || ((mencionaRuedas || estado.esperandoRinOVehiculo) ? c.match(/\b(1[2-9](?:[.,]5)?|2[0-4](?:[.,]5)?)\b/) : null)
      if (mencionaRuedas || (estado.activo && estado.modo === 'ruedas' && estado.esperandoRinOVehiculo && mRinTurno)) {
        const estabaEsperandoRin = estado.esperandoRinOVehiculo
        estado.activo = true
        estado.modo = 'ruedas'
        estado.moneda = /\b(divisas?|d[oó]lares?|usd)\b/i.test(c) ? 'divisas' : 'bs'
        if (mencionaAli) {
          estado.incluirAlineacionEnTurno = true
          estado.eje = /\b(ambos|los\s+dos|las\s+dos|delanter[oa]\s+y\s+traser[oa])\b/i.test(c)
            ? 'ambos'
            : (/\btraser[oa]\b/i.test(c) ? 'trasero' : 'delantero')
          if (vehConocidoMsg) estado.vehiculoModelo = vehConocidoMsg
          else if (vehLim.length >= 2) estado.vehiculoModelo = vehLim
          else if (!estado.vehiculoModelo && vehiculoChat) estado.vehiculoModelo = vehiculoChat
        }
        if (mencionaRev) {
          estado.incluirRevisionEnTurno = true
        }
        if (mRinTurno) {
          const nuevoRin = mRinTurno[1].replace(',', '.')
          if (estado.rin && estado.rin !== nuevoRin) {
            estado.tipoCarro = null
            estado.cantMontura = 0
            estado.cantBalanceo = 0
            estado.cantRotacion = 0
          }
          estado.rin = nuevoRin
          estado.vehiculoRuedas = !extraerVehiculoConocidoAlineacion(c) && estado.vehiculoModelo
            ? `${c} ${estado.vehiculoModelo}`
            : c
          estado.esperandoRinOVehiculo = false
        }
        const pideMontEnMsg = /\bmont(?:ar|ura|aje)\w*\b/i.test(c)
        const pideBalEnMsg = /\bbalance\w*\b/i.test(c)
        const pideRotEnMsg = /\brot(?:ar|aci[oó]n)\w*\b/i.test(c)
        const mMont = c.match(/\b(\d+)\s*monturas?\b/i)?.[1] || c.match(/\bmontar(?:\s+(?:los|las|mis|sus))?\s+(\d+)\b/i)?.[1]
        const mBal = c.match(/\b(\d+)\s*balanceos?\b/i)?.[1] || c.match(/\bbalancear(?:\s+(?:los|las|mis|sus))?\s+(\d+)\b/i)?.[1]
        const mRot = c.match(/\b(\d+)\s*rotaci[oó]n(?:es)?\b/i)?.[1] || c.match(/\brotar(?:\s+(?:los|las|mis|sus))?\s+(\d+)\b/i)?.[1]
        const mCoord = c.match(/\b(?:mont(?:ar|ura|aje)\w*|balance\w*|rot(?:ar|aci[oó]n)\w*)(?:\s*(?:,|y)\s*(?:mont(?:ar|ura|aje)\w*|balance\w*|rot(?:ar|aci[oó]n)\w*))+\s+(?:de\s+|para\s+)?(?:los\s+|las\s+|mis\s+|sus\s+)?(\d+)\b/i)?.[1]
        const qM = Number(mMont || (pideMontEnMsg && mCoord) || 0)
        const qB = Number(mBal || (pideBalEnMsg && mCoord) || 0)
        const qR = Number(mRot || (pideRotEnMsg && mCoord) || 0)
        if (qM + qB + qR > 0) {
          estado.cantMontura = qM
          estado.cantBalanceo = qB
          estado.cantRotacion = qR
        } else if (mRinTurno && !estabaEsperandoRin) {
          estado.cantMontura = 0
          estado.cantBalanceo = 0
          estado.cantRotacion = 0
        }
        if (!estado.rin) estado.pideRuedasSinRin = true
        estado.huboMutacionEnTurno = true
        continue
      }

      // Seguimiento de pago en divisas sobre un servicio de taller recién cotizado
      if (
        estado.activo && estado.modo &&
        /\b(divisas?|d[oó]lares?|d[oó]lar|usd|efectivo|zelle|binance)\b/i.test(c) &&
        !extraerVehiculoConocidoAlineacion(c)
      ) {
        estado.moneda = 'divisas'
        estado.cambioMonedaDivisasEnTurno = true
        estado.huboMutacionEnTurno = true
      }
    }
  }

  return estado
}

export async function cotizarDesdeEstadoTaller(estado, ctx, { tiendas, ejecutar, nombreSede, tieneBotPrevio = true } = {}) {
  if (!estado?.activo || !estado.huboMutacionEnTurno || !ctx?.tienda || !ejecutar) return null

  // 1) Seguimiento "¿Y en divisas?" sobre servicio ya cotizado
  if (estado.cambioMonedaDivisasEnTurno) {
    if (!/master/i.test(ctx.marca || '') && tiendas?.()[ctx.tienda]?.moneda_bs === 'EUR') {
      return 'En nuestros servicios de taller aplica exactamente el mismo monto tanto para pagos en bolívares (a tasa oficial BCV/€) como para pagos en divisas 🙌'
    }
    if (/master/i.test(ctx.marca || '')) {
      const argsDiv = estado.modo === 'ruedas' && estado.rin
        ? {
            tipo_consulta: 'ruedas',
            rin: estado.rin,
            ...(estado.tipoCarro ? { tipo_carro: estado.tipoCarro } : {}),
            ...(estado.vehiculoRuedas ? { vehiculo_modelo: estado.vehiculoRuedas } : {}),
            ...(estado.cantMontura > 0 ? { cant_montura: estado.cantMontura } : {}),
            ...(estado.cantBalanceo > 0 ? { cant_balanceo: estado.cantBalanceo } : {}),
            ...(estado.cantRotacion > 0 ? { cant_rotacion: estado.cantRotacion } : {}),
          }
        : estado.modo === 'revision'
          ? { tipo_consulta: 'revision', eje: estado.eje || 'delantero' }
          : estado.modo === 'alineacion' && estado.vehiculoModelo
            ? { tipo_consulta: 'alineacion', vehiculo_modelo: estado.vehiculoModelo, eje: estado.eje || 'delantero' }
            : null
      if (!argsDiv) return null
      const ctxSrvDiv = { ...ctx, mensajeServicioOficial: null }
      await ejecutar('listar_servicios', { tienda: ctx.tienda, ...argsDiv }, ctxSrvDiv).catch(() => null)
      return ctxSrvDiv.mensajeServicioOficial || null
    }
    return null
  }

  // 2) Alineación 3D
  if (estado.modo === 'alineacion') {
    const ctxAli = {
      ...ctx,
      mensajeServicioOficial: null,
      yaMostroAlineacion: Boolean(estado.ultimoVehiculoMostrado),
      ultimoVehiculoAlineacion: estado.ultimoVehiculoMostrado,
    }
    await ejecutar('listar_servicios', {
      tienda: ctx.tienda,
      tipo_consulta: 'alineacion',
      eje: estado.eje || 'delantero',
      ...(estado.vehiculoModelo ? { vehiculo_modelo: estado.vehiculoModelo } : {}),
    }, ctxAli).catch(() => null)
    if (!ctxAli.mensajeServicioOficial) return null
    const pref = !tieneBotPrevio && /^Si contamos con alineaci/i.test(ctxAli.mensajeServicioOficial) && nombreSede
      ? `Gracias por comunicarte con ${nombreSede(ctx)} 🏁\n\n`
      : ''
    return pref + ctxAli.mensajeServicioOficial
  }

  // 3) Revisión de tren delantero o trasero
  if (estado.modo === 'revision') {
    const ctxRev = { ...ctx, mensajeServicioOficial: null }
    await ejecutar('listar_servicios', {
      tienda: ctx.tienda,
      tipo_consulta: 'revision',
      eje: estado.eje || 'delantero',
    }, ctxRev).catch(() => null)
    return ctxRev.mensajeServicioOficial || null
  }

  // 4) Montura, balanceo y rotación por rin (y alineación / revisión si se pidieron juntas en el mismo mensaje)
  if (estado.modo === 'ruedas') {
    let msgAliComb = null
    if (estado.incluirAlineacionEnTurno) {
      const ctxAliComb = {
        ...ctx,
        mensajeServicioOficial: null,
        yaMostroAlineacion: Boolean(estado.ultimoVehiculoMostrado),
        ultimoVehiculoAlineacion: estado.ultimoVehiculoMostrado,
      }
      await ejecutar('listar_servicios', {
        tienda: ctx.tienda,
        tipo_consulta: 'alineacion',
        eje: estado.eje || 'delantero',
        ...(estado.vehiculoModelo ? { vehiculo_modelo: estado.vehiculoModelo } : {}),
      }, ctxAliComb).catch(() => null)
      msgAliComb = ctxAliComb.mensajeServicioOficial || null
    }
    let msgRevComb = null
    if (estado.incluirRevisionEnTurno) {
      const ctxRevComb = { ...ctx, mensajeServicioOficial: null }
      await ejecutar('listar_servicios', {
        tienda: ctx.tienda,
        tipo_consulta: 'revision',
        eje: estado.eje || 'delantero',
      }, ctxRevComb).catch(() => null)
      msgRevComb = ctxRevComb.mensajeServicioOficial || null
    }
    const combinarPartes = msgR => [msgAliComb, msgRevComb, msgR].filter(Boolean).join('\n---\n') || null
    if (estado.pideRuedasSinRin && !estado.rin) {
      const pref = !tieneBotPrevio && !msgAliComb && !msgRevComb && nombreSede ? `Gracias por comunicarte con ${nombreSede(ctx)} 🏁\n\n` : ''
      return combinarPartes(`${pref}¿Qué modelo de vehículo tiene?\n¿Qué número de rin usa?`)
    }
    if (!estado.rin) return combinarPartes(null)
    const ctxRued = { ...ctx, mensajeServicioOficial: null }
    await ejecutar('listar_servicios', {
      tienda: ctx.tienda,
      tipo_consulta: 'ruedas',
      rin: estado.rin,
      ...(estado.vehiculoRuedas ? { vehiculo_modelo: estado.vehiculoRuedas } : {}),
      ...(!estado.vehiculoRuedas && estado.tipoCarro ? { tipo_carro: estado.tipoCarro } : {}),
      ...(estado.cantMontura > 0 ? { cant_montura: estado.cantMontura } : {}),
      ...(estado.cantBalanceo > 0 ? { cant_balanceo: estado.cantBalanceo } : {}),
      ...(estado.cantRotacion > 0 ? { cant_rotacion: estado.cantRotacion } : {}),
    }, ctxRued).catch(() => null)
    return combinarPartes(ctxRued.mensajeServicioOficial || null)
  }

  return null
}
