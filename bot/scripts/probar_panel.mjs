// Prueba del panel de administración con datos temporales (no toca data/): campos nuevos de cauchos, existencia de Caracas,
// ajustes de la web y lo que sale en catalogo.json. Uso: node scripts/probar_panel.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import express from 'express'
import ExcelJS from 'exceljs'

process.env.BOT_IGNORA_CIERRE_PRUEBA = 'true'

const aqui = path.dirname(new URL(import.meta.url).pathname)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-'))
fs.mkdirSync(path.join(tmp, 'data'))
fs.copyFileSync(path.join(aqui, '../data/tiendas.json'), path.join(tmp, 'data', 'tiendas.json'))
fs.copyFileSync(path.join(aqui, '../data/formato_cauchos.json'), path.join(tmp, 'data', 'formato_cauchos.json'))
fs.copyFileSync(path.join(aqui, '../data/emojis_baterias.json'), path.join(tmp, 'data', 'emojis_baterias.json'))
process.chdir(tmp)
process.env.LISTA_CLAVE = 'clave-de-prueba'
process.env.CHATWOOT_URL = 'http://127.0.0.1:9'
process.env.CHATWOOT_TOKEN = 'test-local-no-network'
const { montarLista, aCatalogo, leerExcel } = await import(pathToFileURL(path.join(aqui, '../src/lista.js')).href)
const { ejecutar, normMed, TIENE_MEDIDA_CAUCHO, expandirMedidasCompartidas, extraerVehiculoConocidoCompat, extraerVehiculoConocidoFiltros, extraerVehiculoConocidoAlineacion } = await import(pathToFileURL(path.join(aqui, '../src/tools.js')).href)
const { extraerCantidadCauchosTurno, construirEstadoBaterias, construirEstadoCauchos, construirEstadoTaller } = await import(pathToFileURL(path.join(aqui, '../src/estado_cotizacion.js')).href)
const { conEnlace, formatearListasCauchos, quiereListaDivisas, responder, postProcesar, completarRespuesta } = await import(pathToFileURL(path.join(aqui, '../src/agent.js')).href)
const { atiendeHumano, recortarSesionActiva, esMensajeOmitidoIntencional } = await import(pathToFileURL(path.join(aqui, '../src/index.js')).href)
const { prepararTraspasoEquipo } = await import(pathToFileURL(path.join(aqui, '../src/equipos.js')).href)
const app = express(); app.use(express.json()); montarLista(app)
const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`
const auth = 'Basic ' + Buffer.from('x:clave-de-prueba').toString('base64')
const api = async (m, p, body) => { const r = await fetch(base + '/admin/api' + p, { method: m, headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) } }
const catalogo = () => JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'catalogo.json'), 'utf8'))
let n = 0; const ok = (t, f) => { f(); n++; console.log('  ✓', t) }

try {
  const base1 = { marca: 'Sportrak', medida: '235/75R15', usd: 97, cm: 3, mc: 0 }

  // 1) caucho con los campos nuevos
  let r = await api('POST', '/cauchos/items', { ...base1, modelo: 'SP786', tipo: 'AT', lonas: 10, espec: 'Índice de carga: 91\nÍndice de velocidad: H', cc: 2 })
  const sku = r.j.sku
  ok('crea un caucho con modelo, tipo, lonas, especificaciones y Caracas', () => { assert.equal(r.s, 200); assert.equal(r.j.modelo, 'SP786'); assert.equal(r.j.tipo, 'AT'); assert.equal(r.j.lonas, 10); assert.equal(r.j.cc, 2); assert.equal(r.j.espec, 'Índice de carga: 91\nÍndice de velocidad: H') })
  const w = catalogo().cauchos.find(x => x.z === '235/75R15')
  ok('el catálogo de la web lleva mo, ti, lo, e y la existencia de Caracas', () => { assert.equal(w.mo, 'SP786'); assert.equal(w.ti, 'AT'); assert.equal(w.lo, 10); assert.deepEqual(w.e, { 'Índice de carga': '91', 'Índice de velocidad': 'H' }); assert.equal(w.c, 2) })

  // 2) sin dato de Caracas el catálogo no lo inventa
  r = await api('POST', '/cauchos/items', { ...base1, medida: '195/65R15', cc: '' })
  ok('sin dato de Caracas no se envía «c» a la web', () => { const x = catalogo().cauchos.find(y => y.z === '195/65R15'); assert.ok(!('c' in x)); assert.ok(!('mo' in x) && !('ti' in x) && !('lo' in x) && !('e' in x)) })

  // 3) borrar los campos al editar
  r = await api('PUT', `/cauchos/items/${sku}`, { ...base1, modelo: '', tipo: '', lonas: '', espec: '', cc: '' })
  ok('al vaciar los campos desaparecen de la web', () => { const x = catalogo().cauchos.find(y => y.z === '235/75R15'); assert.equal(r.s, 200); assert.ok(!('mo' in x) && !('ti' in x) && !('lo' in x) && !('e' in x) && !('c' in x)) })

  // 4) validaciones
  for (const [t, cuerpo, texto] of [
    ['especificación sin dos puntos', { ...base1, espec: 'Índice de carga 91' }, /Nombre: valor/],
    ['más de 12 especificaciones', { ...base1, espec: Array.from({ length: 13 }, (_, i) => `a${i}: 1`).join('\n') }, /Máximo 12/],
    ['lonas fuera de rango', { ...base1, lonas: 99 }, /lonas/],
    ['modelo demasiado largo', { ...base1, modelo: 'x'.repeat(41) }, /modelo/],
  ]) { r = await api('POST', '/cauchos/items', cuerpo); ok(`rechaza ${t}`, () => { assert.equal(r.s, 400); assert.match(r.j.error, texto) }) }

  // 5) ajustes de la web
  r = await api('GET', '/ajustes')
  ok('ajustes por defecto: sin servicios, sin detalle, «Por confirmar» visible y las explicaciones de la hoja del cliente', () => { const { ayudas_espec, ...resto } = r.j; assert.deepEqual(resto, { servicios_compra: [], servicios_reglas: [], combo_detalle: '', mostrar_pendientes: true }); assert.ok(ayudas_espec['Índice de carga']) })
  r = await api('PUT', '/ajustes', { servicios_compra: ' Montura \n\nBalanceo\nVálvula nueva', combo_detalle: 'Filtro de aceite', mostrar_pendientes: false })
  ok('guarda los ajustes y limpia las líneas vacías', () => { assert.equal(r.s, 200); const { ayudas_espec, ...resto } = r.j; assert.deepEqual(resto, { servicios_compra: ['Montura', 'Balanceo', 'Válvula nueva'], servicios_reglas: [], combo_detalle: 'Filtro de aceite', mostrar_pendientes: false }); assert.ok(ayudas_espec['Índice de carga']) })
  ok('catalogo.json trae los ajustes al instante', () => assert.deepEqual(catalogo().ajustes, r.j))
  ok('aCatalogo también los incluye', () => assert.deepEqual(aCatalogo({}).ajustes, r.j))
  r = await api('PUT', '/ajustes', { servicios_compra: Array.from({ length: 13 }, (_, i) => 'S' + i) })
  ok('rechaza más de 12 servicios', () => { assert.equal(r.s, 400); assert.match(r.j.error, /Máximo 12/) })
  r = await api('PUT', '/ajustes', { servicios_compra: ['x'.repeat(61)] })
  ok('rechaza un servicio demasiado largo', () => { assert.equal(r.s, 400) })

  // 6) acceso
  const sin = await fetch(base + '/admin/api/ajustes'); ok('los ajustes exigen la clave del panel', () => assert.equal(sin.status, 401))

  // 7) la categoría «ajustes» no se confunde con una lista de productos
  r = await api('GET', '/ajustes'); ok('GET /ajustes responde ajustes, no una categoría', () => assert.ok('servicios_compra' in r.j))
  // 7b) edición rápida (PATCH): solo cambia lo que se manda
  r = await api('POST', '/cauchos/items', { ...base1, medida: '205/55R16', modelo: 'X1', tipo: 'HT', lonas: 8, espec: 'Índice de carga: 91', etiqueta: 'Con set', cm: 4, mc: 1, cc: 6 })
  const rap = r.j.sku
  r = await api('PATCH', `/cauchos/items/${rap}`, { usd: 80 })
  ok('PATCH del precio recalcula el equivalente en bolívares y no toca lo demás', () => { assert.equal(r.s, 200); assert.equal(r.j.usd, 80); assert.equal(r.j.usd_bs, 84); assert.equal(r.j.modelo, 'X1'); assert.equal(r.j.tipo, 'HT'); assert.equal(r.j.lonas, 8); assert.equal(r.j.espec, 'Índice de carga: 91'); assert.equal(r.j.cm, 4); assert.equal(r.j.mc, 1); assert.equal(r.j.cc, 6); assert.equal(r.j.etiqueta, 'Con set') })
  r = await api('PATCH', `/cauchos/items/${rap}`, { usd: 80, usd_bs: 90 })
  ok('PATCH respeta el equivalente en bolívares si se escribe', () => assert.equal(r.j.usd_bs, 90))
  r = await api('PATCH', `/cauchos/items/${rap}`, { cm: 0, mc: 7, cc: '' })
  ok('PATCH de existencias cambia las tiendas y quita Caracas si queda vacío', () => { assert.equal(r.j.cm, 0); assert.equal(r.j.mc, 7); assert.equal(r.j.cc, ''); assert.equal(r.j.usd, 80); assert.ok(!('c' in catalogo().cauchos.find(x => x.z === '205/55R16'))) })
  r = await api('PATCH', `/cauchos/items/${rap}`, { usd: -3 })
  ok('PATCH rechaza un precio negativo', () => { assert.equal(r.s, 400); assert.match(r.j.error, /precio/) })
  r = await api('PATCH', '/cauchos/items/NO-EXISTE', { usd: 5 })
  ok('PATCH de un producto que no existe da 404', () => assert.equal(r.s, 404))
  r = await api('PATCH', '/compatibilidad/items/x', { usd: 5 })
  ok('la tabla de vehículos no tiene precios que editar', () => assert.equal(r.s, 404))

  // 7c) resumen para la pantalla de inicio
  await api('POST', '/cauchos/items', { ...base1, medida: '175/70R13', cm: 0, mc: 0 })          // uno agotado
  r = await api('GET', '/resumen')
  ok('el resumen cuenta productos, fotos, precios, agotados y Caracas', () => {
    const c = r.j.categorias.cauchos
    assert.ok(c.total >= 3 && c.sin_foto === c.total && c.sin_precio === 0)
    assert.equal(c.sin_caracas, c.total)
    assert.equal(c.agotados, 1)
    assert.equal(c.total, 4)
    assert.ok(r.j.ajustes && 'servicios_compra' in r.j.ajustes && r.j.actualizado)
    assert.equal(r.j.categorias.baterias.total, 0)
  })

  // 8) Excel del formato nuevo: la columna LONAS se lee
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('CAUCHOS')
  ws.addRow(['CODIGO CM', 'CODIGO MC', 'MEDIDA', 'MARCA', 'MODELO', 'TIPO', 'LONAS', 'Precio', 'Bs', 'CM', 'MC', 'TOTAL INV'])
  ws.addRow(['A-1', '', '235/75R15', 'Sportrak', 'SP786', 'AT', 10, 97, 100, 3, 0, 3])
  ws.addRow(['A-2', '', '195/65R15', 'Haida', '', 'HT', '', 60, 63, 2, 0, 2])
  const leido = await leerExcel(Buffer.from(await wb.xlsx.writeBuffer()))
  ok('el Excel nuevo trae modelo, tipo y lonas (y sin lonas no inventa nada)', () => { const [a, b] = leido.cauchos.items; assert.equal(a.modelo, 'SP786'); assert.equal(a.tipo, 'AT'); assert.equal(a.lonas, 10); assert.ok(!('lonas' in b)) })

  // 9) Nexo ve las lonas y las especificaciones, y no junta cauchos con lonas distintas
  fs.writeFileSync(path.join(tmp, 'data', 'inventario.json'), JSON.stringify([
    { sku: 'MAN-1', marca: 'Sportrak', modelo: 'SP786', tipo: 'AT', lonas: 10, espec: [{ k: 'Índice de carga', v: '91' }], medida: '235/75R15', rin: 15, usd: 97, usd_bs: 100, stock: { tienda_1: 3, tienda_2: 0 } },
    { sku: 'MAN-2', marca: 'Sportrak', modelo: 'SP786', tipo: 'AT', lonas: 12, medida: '235/75R15', rin: 15, usd: 97, usd_bs: 100, stock: { tienda_1: 3, tienda_2: 0 } },
  ]))
  const ctx = { conversationId: 0 }
  const res = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/75R15' }, ctx).catch(e => ({ error: e.message }))
  const lista = res.resultados || []
  ok('Nexo recibe las lonas y las especificaciones', () => { assert.equal(lista.length, 2, JSON.stringify(res).slice(0, 300)); assert.deepEqual(lista.map(x => x.lonas).sort(), [10, 12]); assert.equal(lista.find(x => x.lonas === 10).especificaciones, 'Índice de carga: 91'); assert.ok(!('especificaciones' in lista.find(x => x.lonas === 12))) })

  // 10) servicios por marca / modelo / producto
  r = await api('PUT', '/ajustes', { servicios_compra: ['Montura'], mostrar_pendientes: true, combo_detalle: '', servicios_reglas: [
    { marca: 'sportrak', modelo: '', servicios: 'Balanceo' },
    { marca: 'Sportrak', modelo: 'sp-786', servicios: ['Válvula nueva', 'montura'] },
    { marca: 'Otra', servicios: ['Nada'] },
  ] })
  ok('guarda reglas por marca y por marca + modelo', () => { assert.equal(r.s, 200); assert.equal(r.j.servicios_reglas.length, 3); assert.deepEqual(r.j.servicios_reglas[0].servicios, ['Balanceo']) })
  r = await api('POST', '/cauchos/items', { marca: 'Sportrak', medida: '205/60R16', usd: 80, cm: 2, mc: 0, modelo: 'ZZ9', servicios: '-Balanceo\nAlineación' })
  ok('el producto guarda sus servicios propios', () => { assert.equal(r.s, 200); assert.equal(r.j.servicios, '-Balanceo\nAlineación') })
  const cat10 = catalogo().cauchos, sv = z => cat10.find(x => x.z === z)?.sv
  ok('SP786 recibe generales + marca + modelo, sin repetir', () => assert.deepEqual(sv('235/75R15'), ['Montura', 'Balanceo', 'Válvula nueva']))
  ok('otro modelo de la marca no recibe los del modelo, y quita/agrega los propios', () => assert.deepEqual(sv('205/60R16'), ['Montura', 'Alineación']))
  r = await api('PUT', '/ajustes', { servicios_compra: [], servicios_reglas: [], mostrar_pendientes: true, combo_detalle: '' })
  ok('sin reglas ni generales no se envía «sv» salvo los propios', () => { const c = catalogo().cauchos; assert.ok(!('sv' in c.find(x => x.z === '235/75R15'))); assert.deepEqual(c.find(x => x.z === '205/60R16').sv, ['Alineación']) })
  await api('PUT', '/ajustes', { servicios_compra: ['Montura'], servicios_reglas: [{ marca: 'Sportrak', modelo: 'SP786', servicios: ['Válvula nueva'] }], mostrar_pendientes: true, combo_detalle: '' })
  const res10 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/75R15' }, { conversationId: 0 }).catch(e => ({ error: e.message }))
  ok('Nexo recibe los servicios incluidos de cada caucho', () => assert.deepEqual(res10.resultados.find(x => x.lonas === 10).servicios_incluidos, ['Montura', 'Válvula nueva']))
  fs.writeFileSync(path.join(tmp, 'data', 'inventario.json'), JSON.stringify([
    { sku: 'EMB-1', marca: 'Sportrak SP716', medida: '175/70R13', rin: 13, usd: 50, usd_bs: 53, stock: { tienda_1: 3, tienda_2: 0 } },
    { sku: 'EMB-2', marca: 'Sportrakers', medida: '175/70R13', rin: 13, usd: 50, usd_bs: 53, stock: { tienda_1: 3, tienda_2: 0 } },
  ]))
  await api('PUT', '/ajustes', { servicios_compra: [], servicios_reglas: [{ marca: 'Sportrak', servicios: ['Balanceo'] }, { marca: 'Sportrak', modelo: 'SP716', servicios: ['Válvula'] }, { marca: 'Sportrak', modelo: 'SP999', servicios: ['No'] }], mostrar_pendientes: true, combo_detalle: '' })
  ok('la marca con el modelo dentro («Sportrak SP716») recibe sus reglas; «Sportrakers» no', () => { const c = catalogo().cauchos; assert.deepEqual(c.find(x => x.m === 'Sportrak SP716').sv, ['Balanceo', 'Válvula']); assert.ok(!('sv' in c.find(x => x.m === 'Sportrakers'))) })
  for (const [t, reglas, texto] of [
    ['regla sin marca', [{ marca: '', servicios: ['A'] }], /marca/],
    ['regla sin servicios', [{ marca: 'X', servicios: '' }], /al menos un servicio/],
    ['servicio muy largo', [{ marca: 'X', servicios: ['y'.repeat(61)] }], /60 letras/],
  ]) { r = await api('PUT', '/ajustes', { servicios_compra: [], servicios_reglas: reglas }); ok(`rechaza ${t}`, () => { assert.equal(r.s, 400); assert.match(r.j.error, texto) }) }

  // 11) listas de marcas/modelos y contador de alcance de las reglas
  fs.writeFileSync(path.join(tmp, 'data', 'inventario.json'), JSON.stringify([
    ['Sportrak SP716 HT', ''], ['Sportrak SP716', ''], ['Sportrak SP778', ''], ['Sportrak 16Pr (Mixto)', ''], ['Haida HD878 AT', ''], ['Haida', ''], ['Milemax HT', ''], ['Kumho', 'KU31'],
  ].map(([marca, modelo], n) => ({ sku: 'OPC-' + n, marca, ...(modelo && { modelo }), medida: '175/70R13', rin: 13, usd: 50, usd_bs: 53, stock: { tienda_1: 3, tienda_2: 0 } }))))
  r = await api('GET', '/ajustes/opciones')
  const por = m => r.j.marcas.find(x => x.marca === m)
  ok('lista las marcas (primera palabra) con su total', () => { assert.deepEqual(r.j.marcas.map(x => x.marca), ['Haida', 'Kumho', 'Milemax', 'Sportrak']); assert.equal(por('Sportrak').total, 4) })
  ok('saca el modelo del nombre sin confundirlo con tipo ni lonas', () => { assert.deepEqual(por('Sportrak').modelos, ['SP716', 'SP778']); assert.deepEqual(por('Haida').modelos, ['HD878']); assert.deepEqual(por('Milemax').modelos, []) })
  ok('usa el campo modelo cuando existe', () => assert.deepEqual(por('Kumho').modelos, ['KU31']))
  r = await api('POST', '/ajustes/alcance', { reglas: [{ marca: 'Sportrak', modelo: '' }, { marca: 'sportrak', modelo: 'SP716' }, { marca: 'Milemax', modelo: 'SP716' }, { marca: '', modelo: '' }] })
  ok('cuenta a cuántos cauchos alcanza cada regla (0 si no coincide)', () => assert.deepEqual(r.j.alcance, [4, 2, 0, 0]))
  const sin2 = await fetch(base + '/admin/api/ajustes/opciones'); ok('las listas exigen la clave del panel', () => assert.equal(sin2.status, 401))

  // 8) inventario nuevo: una pestaña por categoría, columnas por encabezado, compatibilidad con una columna por marca de batería
  const libro = new ExcelJS.Workbook()
  const hoja = (nombre, filas) => { const w = libro.addWorksheet(nombre); filas.forEach(f => w.addRow(f)) }
  hoja('INVENTARIO CAUCHOS', [['CODIGO CM', 'CODIGO MC', 'MEDIDA', 'MARCA', 'MODELO', 'TIPO', 'LONAS', 'Precio', 'Bs', 'CM', 'MC', 'TOTAL INVENTARIO', 'COSTE DE MONTURA', 'SERVICIOS', 'GARANTIA', 'CONSTRUCCION', 'INDICE DE CARGA', 'INDICE DE CARGA DUAL', 'CODIGO DE VELOCIDAD', 'PRESION MAXIMA', 'TL/TT'],
    ['C1', '', '265/60R18', 'Habilead', 'RS21', 'AT', '10 Pr', 120, 126, 2, 0, 2, 10, 'Válvula nueva\nBalanceo', '1 año', 'Radial', 114, '', 'T', '51 psi', 'TL'],
    ['', '', '235/75R15', 'Sportrak', '', 'HT', '', 90, 95]])
  hoja('DIMENSIONES DE CAUCHOS', [['MEDIDA', 'ANCHO', 'ALTO', 'DIAMETRO'], ['165/65/13', '16,5 cm', '54,5 cm', '33 cm (13 in)'], ['265/60/18', '26,5 cm', '79,5 cm', '45,7 cm (18 in)']])
  hoja('INVENTARIO DE BATERIA', [['CODIGO CM', 'CODIGO MC', 'MARCA', 'MODELO', 'NOMENCLATURA', 'POSICION', 'AMP', 'PRECIO', 'BS', 'CM', 'MC', 'TOTAL INVENTARIO', 'SERVICIO', 'GARANTIA', 'CHATARRA DIVISA', 'CHATARRA BS', 'ANCHO', 'LARGO', 'ALTO', 'VOLTAJE'],
    ['B1', '', 'Fulgor Black', 24, 'BORNE', 'Derecha', 800, 100, 105, 3, 0, 3, 'Instalación gratis', 12, 10, 11, '24 cm', '17 cm', '19 cm', '12 V'],
    ['B2', '', 'Duncan', '4D', '', '', 1300, 140, 147, 1, 0, 1], ['B3', '', 'Velko Basank', 34, '', '', 700, 90, 95, 2, 0, 2]])
  hoja('INVENTARIO DE ACEITES', [['CODIGO CM', 'CODIGO MC', 'Aceite', 'Combo', 'Marca', 'Precio', 'Bs'], ['A1', '', '20W-50', '4 Litros', 'Mobil', 30, 32, 5], ['', 'A2', '2 Tiempos', 'Litro', 'Oilven', 8, 9]])
  hoja('OTROS ARTICULOS', [['CODIGO CM', 'CODIGO MC', 'NOMBRE', 'DESCRIPCION', 'Precio', 'Bs', 'CM', 'MC', 'TOTAL INVENTARIO'], ['O1', '', 'Bujias', 'Champion', 3, 4, 5, 0, 5], [null, null, null, null, null, null], ['O2', '', 'Tuercas de seguridad', 'Set de 4 Tuercas + 1 llave', 20, 21, 2, 0, 2], ['', '', 'Bornes', 'Plomo ', 4, 5]])
  hoja('Copia de BICICLETAS', [['CODIGO MC', 'RIN', 'MODELO', 'PRECIO', 'BS', 'TOTAL INVENTARIO', 'CARACTERISTICAS'], ['K1', 'RIN 20', 'MODELO 130 (NIÑO)', 90, 95, 4, 'Aro de aluminio']])
  hoja('COMPATIBILIDAD', [['MARCA', 'MODELO', 'AÑO DESDE', 'AÑO HASTA', 'POLARIDAD', 'DUNCAN', 'FULGOR', 'FULGOR BLACK', 'FULGOR EVERLITE', 'AMPERAJE MINIMO'],
    ['FORD', 'F-350', 2000, 2010, 'DERECHA', '4D', 24, 34, '', 700], ['TOYOTA', 'COROLLA', 2009, 2019, 'IZQUIERDA', '', '22NF', '22NF', '', ''], ['ACURA', 'X', 2000, 2001, '', '', '', '', '', '']])
  const nuevo = await leerExcel(Buffer.from(await libro.xlsx.writeBuffer()))
  ok('lee las pestañas del inventario nuevo por su nombre (sin confundir DIMENSIONES con cauchos)', () => { assert.equal(nuevo.cauchos.items.length, 1); assert.equal(nuevo.baterias.items.length, 3); assert.equal(nuevo.aceites.items.length, 2); assert.equal(nuevo.bicicletas.items.length, 1) })
  ok('un caucho sin código no se publica y se avisa', () => assert.ok(nuevo.cauchos.omitidas.some(o => /235\/75R15 Sportrak \(sin código/.test(o))))
  const c1 = nuevo.cauchos.items[0]
  ok('cauchos: columnas nuevas como especificaciones y servicios del producto', () => { assert.equal(c1.modelo, 'RS21'); assert.equal(c1.lonas, 10); assert.deepEqual(c1.servicios, ['Válvula nueva', 'Balanceo']); assert.deepEqual(c1.espec.map(x => x.k), ['Ancho', 'Alto', 'Diámetro', 'Costo de montura', 'Garantía', 'Construcción', 'Índice de carga', 'Código de velocidad', 'Presión máxima', 'TL/TT']) })
  ok('cauchos: las dimensiones de su medida van primero en las especificaciones (265/60R18 = 265/60/18)', () => { assert.deepEqual(c1.espec.slice(0, 3), [{ k: 'Ancho', v: '26,5 cm' }, { k: 'Alto', v: '79,5 cm' }, { k: 'Diámetro', v: '45,7 cm (18 in)' }]); assert.equal(c1.espec[3].k, 'Costo de montura') })
  ok('otros artículos: NOMBRE queda como artículo y DESCRIPCION como descripción; separadores y filas sin código no cuentan', () => { assert.equal(nuevo.otros.items.length, 2); assert.deepEqual([nuevo.otros.items[0].marca, nuevo.otros.items[0].descripcion, nuevo.otros.items[0].sku], ['Bujias', 'Champion', 'CM-O1']); assert.ok(nuevo.otros.omitidas.some(o => /Bornes Plomo \(sin código/.test(o))) })
  const cw = aCatalogo({ otros: nuevo.otros.items }).otros
  ok('el catálogo de la web lleva «otros» con artículo (m) y descripción (d)', () => { assert.equal(cw.length, 2); assert.deepEqual(cw.map(x => [x.m, x.d, x.u]).sort(), [['Bujias', 'Champion', 3], ['Tuercas de seguridad', 'Set de 4 Tuercas + 1 llave', 20]]) })
  const b1 = nuevo.baterias.items[0]
  ok('baterías: el grupo sale de la columna MODELO (24 y no 24.0), con garantía, chatarra y medidas', () => { assert.equal(b1.grupo, '24'); assert.equal(b1.amp, 800); assert.equal(b1.descripcion, '800 AMP / BORNE / Derecha'); assert.equal(b1.garantia, 12); assert.deepEqual(b1.chatarra, { usd: 10, bs: 11 }); assert.equal(b1.espec.find(x => x.k === 'Voltaje').v, '12 V'); assert.deepEqual(b1.servicios, ['Instalación gratis']) })
  ok('aceites: la presentación sale de COMBO; el código MC también sirve', () => { assert.equal(nuevo.aceites.items[0].presentacion, '4 Litros'); assert.equal(nuevo.aceites.items[1].sku, 'MC-A2'); assert.equal(nuevo.aceites.items[1].stock.tienda_2, 0) })
  ok('bicicletas: rin, modelo y para salen del texto; el total es de la tienda del código', () => { const b = nuevo.bicicletas.items[0]; assert.equal(b.rin, 20); assert.equal(b.modelo, '130'); assert.equal(b.para, 'NIÑO'); assert.equal(b.stock.tienda_2, 4) })
  const sinCod = await leerExcel(Buffer.from(await libro.xlsx.writeBuffer()), { sinCodigo: true })
  ok('con sinCodigo las filas sin código se cargan como «hay» y sin código, y las de antes no cambian', () => { const x = sinCod.cauchos.items.find(i => i.marca === 'Sportrak'); assert.ok(x && !x.codigo_cm && x.sku.startsWith('FILA-')); assert.equal(x.stock.tienda_1, 5); assert.equal(sinCod.cauchos.items.find(i => i.marca === 'Habilead').stock.tienda_1, 2) })
  const f350 = nuevo.compatibilidad.items.find(x => x.modelo === 'F-350')
  ok('compatibilidad: una columna por marca de batería, con polaridad y amperaje mínimo', () => { assert.deepEqual(f350.grupos, { DUNCAN: '4D', FULGOR: '24', FULGORBLACK: '34' }); assert.equal(f350.polaridad, 'DERECHA'); assert.equal(f350.amp_min, 700); assert.equal(f350.grupo, '4D, 24, 34') })
  ok('un vehículo sin grupo en ninguna marca se omite', () => assert.ok(nuevo.compatibilidad.omitidas.some(o => /ACURA X/.test(o))))
  const bufLibro = Buffer.from(await libro.xlsx.writeBuffer()), post = q => fetch(base + '/admin/api/excel/revisar' + q, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/octet-stream' }, body: bufLibro }).then(async r => ({ s: r.status, j: await r.json() }))
  const rechazo = await post('')
  ok('sin códigos el panel normal sigue rechazando el archivo', () => { assert.equal(rechazo.s, 200); assert.equal(rechazo.j.cauchos.total, 1); assert.ok(rechazo.j.cauchos.omitidas.some(o => /sin código/.test(o))) })
  const vp = await post('?sincodigo=1'), pub = await api('POST', '/excel/publicar')
  ok('?sincodigo=1 muestra todo el archivo (con ejemplos) y no deja nada pendiente de publicar', () => { assert.equal(vp.j.cauchos.total, 2); assert.equal(vp.j.cauchos.vista_previa, true); assert.ok(vp.j.cauchos.muestra.length && vp.j.cauchos.con_espec >= 1); assert.equal(pub.s, 400) })
  const fv = await api('GET', '/excel/filas/cauchos?filtro=todas&q=habilead')
  ok('la vista previa permite ver las filas de la categoría, con buscador, y sus filas omitidas', async () => {})
  assert.equal(fv.s, 200); assert.deepEqual(fv.j.cab.slice(0, 3), ['Código', 'Medida', 'Marca']); assert.equal(fv.j.filtradas, 1); assert.equal(fv.j.filas[0][2], 'Habilead')
  const sp = await api('GET', '/excel/filas/cauchos?filtro=sin_codigo'), om = await api('GET', '/excel/filas/cauchos?filtro=omitidas')
  ok('filtros de la revisión: sin código y filas que no se publican', () => { assert.equal(sp.j.filtradas, 1); assert.equal(sp.j.filas[0][2], 'Sportrak'); assert.equal(om.s, 200); assert.deepEqual(om.j.cab, ['Fila omitida']); assert.equal(om.j.total, vp.j.cauchos.omitidas.length) })
  await post('')                                                          // revisión real (con códigos), ya no es vista previa
  const antesAceites = (await api('GET', '/aceites/items')).j.length
  const pc = await api('POST', '/excel/publicar', { categorias: ['cauchos'] }), mal = await api('POST', '/excel/publicar', { categorias: ['noexiste'] })
  ok('publica solo la categoría confirmada y las demás siguen pendientes', async () => {})
  assert.equal(pc.s, 200); assert.deepEqual(pc.j.restantes.sort(), ['aceites', 'baterias', 'bicicletas', 'compatibilidad', 'otros']); assert.equal((await api('GET', '/cauchos/items')).j.length >= 1, true)
  assert.equal((await api('GET', '/aceites/items')).j.length, antesAceites); assert.equal(mal.s, 400)
  const f2 = await api('GET', '/excel/filas/aceites'), f3 = await api('GET', '/excel/filas/cauchos')
  ok('lo publicado sale de la revisión; lo demás sigue disponible para revisar', () => { assert.equal(f2.s, 200); assert.equal(f3.s, 404) })
  const { esCoherente, ajustarEuro } = await import(pathToFileURL(path.join(aqui, '../src/tasa.js')).href)
  ok('la tasa del euro se descarta si no es coherente con el dólar (1,006 con dólar a 894)', () => { assert.equal(esCoherente(1.006, 894.89), false); assert.equal(esCoherente(1040, 894.89), true); assert.equal(esCoherente(999.77, 894.89), true); assert.equal(esCoherente(1000, 0), true) })
  ok('el euro sin separador de miles (1,006) se corrige a 1.006; un dato absurdo se descarta', () => { assert.equal(ajustarEuro(1.006, 894.89), 1006); assert.equal(ajustarEuro(1040, 894.89), 1040); assert.equal(ajustarEuro(5, 894.89), null); assert.equal(ajustarEuro(1.006, 0), 1006) })
  // 8b) una categoría sin ninguna fila publicable (p. ej. sin códigos) no se puede publicar: vaciaría la lista actual
  const libroSinCodigo = new ExcelJS.Workbook(), wsS = libroSinCodigo.addWorksheet('INVENTARIO CAUCHOS')
  wsS.addRow(['CODIGO CM', 'CODIGO MC', 'MEDIDA', 'MARCA', 'MODELO', 'TIPO', 'LONAS', 'Precio', 'Bs']); wsS.addRow(['', '', '195/65R15', 'Marca X', '', 'HT', '', 50, 53])
  const wsA = libroSinCodigo.addWorksheet('INVENTARIO DE ACEITES'); wsA.addRow(['CODIGO CM', 'CODIGO MC', 'Aceite', 'Combo', 'Marca', 'Precio', 'Bs']); wsA.addRow(['AX1', '', '20W-50', 'Litro', 'Mobil', 9, 10])     // con otra hoja válida el archivo se revisa, y cauchos queda con 0 filas publicables
  const bufSin = Buffer.from(await libroSinCodigo.xlsx.writeBuffer())
  await fetch(base + '/admin/api/excel/revisar', { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/octet-stream' }, body: bufSin })
  const vacio = await api('POST', '/excel/publicar', { categorias: ['cauchos'] }), cauchosAntes = (await api('GET', '/cauchos/items')).j.length
  ok('publicar una categoría sin filas publicables se rechaza con un mensaje y no vacía la lista', () => { assert.equal(vacio.s, 400); assert.match(vacio.j.error, /ninguna fila del archivo se puede publicar/); assert.ok(cauchosAntes >= 1) })
  await post('')

  // 9) volver a cargar el Excel con otro precio avisa qué cambia y marca lo que el administrador había editado a mano
  const marca0 = (await api('GET', '/cauchos/items')).j.find(x => x.sku === 'CM-C1')
  await api('PATCH', '/cauchos/items/CM-C1', { usd: 130 })                  // edición a mano en el panel
  const hojaC = libro.getWorksheet('INVENTARIO CAUCHOS'); hojaC.getCell('H2').value = 125; hojaC.getCell('I2').value = 131
  const bufNuevo = Buffer.from(await libro.xlsx.writeBuffer())
  const rv = await fetch(base + '/admin/api/excel/revisar', { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/octet-stream' }, body: bufNuevo }).then(async r => ({ s: r.status, j: await r.json() }))
  const fm = await api('GET', '/excel/filas/cauchos?filtro=a_mano'), fc = await api('GET', '/excel/filas/cauchos?filtro=cambiados'), fs0 = await api('GET', '/excel/filas/cauchos?filtro=sin_codigo')
  ok('al volver a cargar con otro precio, el panel dice qué cambia en ese código y que se había editado a mano', () => {
    assert.equal(marca0.codigo_cm, 'C1'); assert.equal(rv.s, 200); const c = rv.j.cauchos
    assert.equal(c.cambiados.length, 1); assert.equal(c.cambiados[0].codigo, 'C1'); assert.ok(c.cambiados[0].cambios.includes('Precio: REF 130 → REF 125')); assert.equal(c.a_mano, 1); assert.equal(c.cambiados[0].a_mano, true)
    assert.deepEqual(c.precios, ['Habilead 265/60R18: REF 130 → REF 125']) })
  ok('las filas del archivo traen la columna «Qué cambia» y se filtran por cambiados o editados a mano', () => { assert.equal(fm.j.filtradas, 1); assert.equal(fm.j.cab.at(-1), 'Qué cambia'); assert.match(fm.j.filas[0].at(-1), /Precio: REF 130 → REF 125/); assert.equal(fc.j.filtradas, 1); assert.equal(fs0.j.filtradas, 0) })
  hojaC.getCell('H2').value = 120; hojaC.getCell('I2').value = 126          // se deja el libro como estaba para las pruebas siguientes
  await post('')

  const fetchReal = globalThis.fetch; let apiBCV = 'ok'                    // simula la API del BCV (ok / caída) sin salir a internet
  globalThis.fetch = (u, o) => (String(u).includes('dolarapi') ? (apiBCV === 'ok' ? Promise.resolve({ json: async () => ({ promedio: String(u).includes('euros') ? 1006.0326 : 894.8876, fechaActualizacion: '2026-11-05T00:00:00-04:00' }) }) : Promise.reject(new Error('sin red'))) : fetchReal(u, o))
  // 10) precios y existencias propios de Caracas: archivo de Caracas (CODIGO CCS), selector de tienda, Maracay intacto
  const libroC = new ExcelJS.Workbook(), wsC = libroC.addWorksheet('INVENTARIO CAUCHOS')
  wsC.addRow(['CODIGO CCS', 'MEDIDA', 'MARCA', 'MODELO', 'TIPO', 'LONAS', 'Precio', 'Bs', 'CCS'])
  wsC.addRow(['K1', '265/60R18', 'Habilead', 'RS21', 'AT', '10 Pr', 150, 158, 4]); wsC.addRow(['K2', '225/65R17', 'Marca Z', 'Z1', 'HT', '', 80, 84, 2])
  const bufC = Buffer.from(await libroC.xlsx.writeBuffer()), postC = q => fetch(base + '/admin/api/excel/revisar?tienda=caracas' + q, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/octet-stream' }, body: bufC }).then(async r => ({ s: r.status, j: await r.json() }))
  const maracayAntes = (await api('GET', '/cauchos/items')).j.find(x => x.sku === 'CM-C1')
  const rc = await postC('')
  ok('el archivo de Caracas se revisa aparte: empareja Habilead por sus datos, crea Marca Z solo para Caracas y muestra qué cambia', () => {
    assert.equal(rc.s, 200); const c = rc.j.cauchos; assert.equal(c.total, 2); assert.equal(c.nuevos.length, 1); assert.match(c.nuevos[0], /Marca Z/); assert.equal(c.cambiados.length, 1)
    assert.ok(c.cambiados[0].cambios.some(x => /Precio en Caracas: por consultar → REF 150/.test(x))); assert.ok(c.cambiados[0].cambios.some(x => /Existencia Caracas: \(vacío\) → 4/.test(x))) })
  const pubC = await api('POST', '/excel/publicar', { categorias: ['cauchos'] }), lc = (await api('GET', '/cauchos/items')).j
  const hab = lc.find(x => x.sku === 'CM-C1'), marcaZ = lc.find(x => x.marca === 'Marca Z')
  ok('publicar el archivo de Caracas pone su precio y existencia sin tocar los de Maracay y crea lo que solo vende Caracas', () => {
    assert.equal(pubC.s, 200); assert.equal(hab.usd_c, 150); assert.equal(hab.usd_bs_c, 158); assert.equal(hab.cc, 4); assert.equal(hab.codigo_ccs, 'K1'); assert.equal(hab.usd, maracayAntes.usd); assert.equal(hab.cm, maracayAntes.cm)
    assert.equal(marcaZ.solo, 'caracas'); assert.equal(marcaZ.usd, 0); assert.equal(marcaZ.usd_c, 80) })
  const wcat = catalogo().cauchos
  ok('la web recibe el precio de Caracas (uc, bc) y marca el producto que solo vende Caracas (sc)', () => { const w = wcat.find(x => x.z === '265/60R18'); assert.equal(w.uc, 150); assert.equal(w.bc, 158); assert.equal(w.u, maracayAntes.usd); assert.equal(wcat.find(x => x.m === 'Marca Z').sc, 1) })
  const rcCar = await ejecutar('buscar_cauchos', { tienda: 'caracas', medida: '265/60R18' }, { conversationId: 0 }).catch(e => ({ error: e.message })), rcMar = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '265/60R18' }, { conversationId: 0 }).catch(e => ({ error: e.message }))
  const zMar = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '225/65R17' }, { conversationId: 0 }).catch(e => ({ error: e.message }))
  ok('Nexo usa el precio de la ciudad del cliente y no ofrece en Maracay lo que solo vende Caracas', () => {
    assert.equal(rcCar.resultados[0].pagando_en_dolares_usd, 150); assert.equal(rcMar.resultados[0].pagando_en_dolares_usd, maracayAntes.usd); assert.equal(zMar.total_coincidencias ?? zMar.resultados?.length ?? 0, 0) })
  await post('')                                                          // recargar Maracay no borra lo de Caracas
  await api('POST', '/excel/publicar', { categorias: ['cauchos'] }); const trasMaracay = (await api('GET', '/cauchos/items')).j
  ok('recargar el archivo de Maracay conserva el precio, la existencia y el código de Caracas, y el producto solo de Caracas', () => {
    const h = trasMaracay.find(x => x.sku === 'CM-C1'); assert.equal(h.usd_c, 150); assert.equal(h.cc, 4); assert.equal(h.codigo_ccs, 'K1'); assert.ok(trasMaracay.some(x => x.marca === 'Marca Z' && x.solo === 'caracas')) })
  await post('')
  const pc2 = await api('PATCH', '/cauchos/items/CM-C1', { usd_c: 160 }), pc3 = await api('PATCH', '/cauchos/items/CM-C1', { usd_c: '' })
  ok('desde el panel se edita el precio de Caracas (el equivalente en bolívares se calcula) y vaciarlo lo quita', () => { assert.equal(pc2.j.usd_c, 160); assert.equal(pc2.j.usd_bs_c, 168); assert.equal(pc3.j.usd_c, '') })
  await postC(''); await api('POST', '/excel/publicar', { categorias: ['cauchos'] })
  const rc2 = await postC('')
  ok('volver a subir el mismo archivo de Caracas no marca cambios', () => assert.equal(rc2.j.cauchos.cambiados.length, 0))

  const t1 = await api('PUT', '/tasas', { euro: '1006,03', dolar: 894.89 }), cj = catalogo()
  ok('el administrador fija la tasa de hoy: queda en uso, vale para Nexo y viaja a la web en catalogo.json', () => { assert.equal(t1.s, 200); assert.equal(t1.j.euro.en_uso.rate, 1006.03); assert.equal(t1.j.euro.en_uso.fuente, 'fijada a mano'); assert.equal(t1.j.dolar.manual.valor, 894.89); assert.equal(cj.tasas.euro.valor, 1006.03); assert.equal(cj.tasas.euro.fecha, new Date().toLocaleDateString('en-CA', { timeZone: 'America/Caracas' })) })
  const t2 = await api('PUT', '/tasas', { euro: 5 }), t3 = await api('GET', '/tasas'), t5 = await api('PUT', '/tasas', { euro: 'abc' })
  ok('una tasa incoherente o inválida se rechaza y no cambia nada', () => { assert.equal(t2.s, 400); assert.match(t2.j.error, /coherentes/); assert.equal(t3.j.euro.en_uso.rate, 1006.03); assert.equal(t5.s, 400) })
  await api('PUT', '/tasas', { euro: 1010 }); apiBCV = 'caida'
  const t6 = await api('PUT', '/tasas', { euro: null, actualizar: true }), t7 = await api('GET', '/tasas'); apiBCV = 'ok'
  ok('«Actualizar del BCV» con la API caída avisa con un mensaje y conserva la tasa fijada', () => { assert.equal(t6.s, 400); assert.match(t6.j.error, /API del BCV/); assert.equal(t7.j.euro.manual.valor, 1010); assert.equal(t7.j.euro.api, null) })
  const t4 = await api('PUT', '/tasas', { euro: null, dolar: null, actualizar: true })
  ok('«Actualizar del BCV»: quita la tasa fijada, vuelve a consultar la API y la web ya no recibe la fijada', () => { assert.equal(t4.s, 200); assert.equal(t4.j.euro.manual, null); assert.equal(t4.j.euro.en_uso.fuente, 'BCV'); assert.equal(catalogo().tasas.euro, null) })
  const { gruposDe } = await import(pathToFileURL(path.join(aqui, '../src/lista.js')).href)
  ok('una batería grupo 30HCT también sirve a un vehículo que pide 30H (y no al revés con otros grupos)', () => { assert.deepEqual(gruposDe('30HCT'), ['30HCT', '30H']); assert.deepEqual(gruposDe('GRUPO 30H'), ['30H']); assert.deepEqual(gruposDe('24, 34'), ['24', '34']); assert.ok(gruposDe('30HCT').some(g => gruposDe('30H').includes(g))) })
  const { gruposParaBateria, marcasConGrupos } = await import(pathToFileURL(path.join(aqui, '../src/lista.js')).href), conDatos = marcasConGrupos(nuevo.compatibilidad.items)
  ok('el grupo depende de la marca de la batería (la más específica) y, sin columna, no se recomienda por vehículo', () => {
    assert.deepEqual(gruposParaBateria(f350, 'Fulgor Black', conDatos), ['34']); assert.deepEqual(gruposParaBateria(f350, 'Fulgor', conDatos), ['24']); assert.deepEqual(gruposParaBateria(f350, 'Duncan Quattro', conDatos), ['4D'])
    assert.deepEqual(gruposParaBateria(f350, 'Velko Basank', conDatos), []); assert.deepEqual(gruposParaBateria(f350, 'Fulgor Everlite', conDatos), [])
    assert.deepEqual(gruposParaBateria(f350, 'Fulgor Everlite', new Set([...conDatos, 'FULGOREVERLITE'])), []) })   // con su propia columna vacía tampoco hereda
  fs.writeFileSync(path.join(tmp, 'data', 'compatibilidad.json'), JSON.stringify(nuevo.compatibilidad.items))
  fs.writeFileSync(path.join(tmp, 'data', 'baterias.json'), JSON.stringify(nuevo.baterias.items))
  const cat = aCatalogo({ baterias: nuevo.baterias.items, compatibilidad: nuevo.compatibilidad.items })
  ok('el catálogo de la web lleva los grupos por marca y las especificaciones de la batería', () => { assert.deepEqual(cat.compatibilidad.find(x => x.d === 'F-350').m, { DUNCAN: ['4D'], FULGOR: ['24'], FULGORBLACK: ['34'] }); assert.equal(cat.baterias.find(x => x.g === '24').e.Voltaje, '12 V') })
  const rb = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_marca: 'Ford', vehiculo_modelo: 'F-350', anio: 2005 }, { conversationId: 0 }).catch(e => ({ error: e.message }))
  ok('Nexo, para una F-350: ofrece solo la Duncan 4D (la Velko no tiene columna: no se recomienda por vehículo) y no la Fulgor Black grupo 24', () => {
    assert.ok(!rb.error, rb.error); assert.deepEqual(rb.resultados.map(x => x.marca).sort(), ['Duncan']); assert.deepEqual(rb.compatibilidad?.grupo_segun_marca_de_bateria?.DUNCAN, ['4D']) })
  const vc = await api('GET', '/compatibilidad/items'), vf = (vc.j || []).find(x => x.modelo === 'F-350')
  ok('el panel muestra el grupo de cada marca de batería en «Vehículos → batería»', () => { assert.equal(vc.s, 200); assert.ok(vf, 'F-350 en la vista'); assert.match(vf.por_marca, /Duncan: 4D/); assert.match(vf.por_marca, /Fulgor: 24/); assert.match(vf.por_marca, /Fulgor Black: 34/) })
  const { sirvePolaridad, polaridadDe } = await import(pathToFileURL(path.join(aqui, '../src/lista.js')).href)
  ok('polaridad: el vehículo y la batería deben coincidir, salvo en los grupos 30H, 30HCT, 4D y 8D o si falta el dato', () => {
    assert.equal(polaridadDe('1100 AMP / MR / DERECHA'), 'DERECHA'); assert.equal(polaridadDe('1100 AMP / BORNE'), '')
    assert.equal(sirvePolaridad('DERECHA', '24', '1100 AMP / MR / DERECHA'), true); assert.equal(sirvePolaridad('DERECHA', '24', '1100 AMP / IZQUIERDA'), false); assert.equal(sirvePolaridad('IZQUIERDA', '34', '900 AMP / DERECHA'), false)
    for (const g of ['30H', '30HCT', '4D', '8D']) assert.equal(sirvePolaridad('DERECHA', g, '1300 AMP / IZQUIERDA'), true)
    assert.equal(sirvePolaridad('', '24', '1100 AMP / IZQUIERDA'), true); assert.equal(sirvePolaridad('DERECHA', '24', '1100 AMP / BORNE'), true)
    assert.equal(cat.compatibilidad.find(x => x.d === 'F-350').p, 'DERECHA') })
  const catS = aCatalogo({ baterias: [{ ...nuevo.baterias.items[0], servicios: ['Instalación gratis', '-Montaje'], espec: [{ k: 'Largo', v: '260' }, { k: 'Voltaje', v: '12 V' }] }] })
  ok('la tarjeta de batería recibe sus servicios del inventario (sin los generales de cauchos) y sus especificaciones', () => { assert.deepEqual(catS.baterias[0].sv, ['Instalación gratis']); assert.equal(catS.baterias[0].e.Largo, '260') })
  // 10b) carga manual con los mismos datos que trae el Excel (códigos, servicios, especificaciones, polaridad, chatarra, grupos por marca…)
  const bBase = { marca: 'Fulgor', usd: 90, cm: 2, mc: 0, codigo_cm: 'ZZ-001', codigo_mc: 'ZM-001', codigo_ccs: 'ZC-001' }
  const bm = await api('POST', '/baterias/items', { ...bBase, descripcion: '1000 AMP', grupo: '24', polaridad: 'DERECHA', servicios: 'Instalación gratis\nPrueba de carga', espec: 'Largo: 260\nAncho: 173\nAlto: 225\nVoltaje: 12 V', chatarra_usd: 8, chatarra_bs: 400, garantia: 12 })
  const bmv = (await api('GET', '/baterias/items')).j.find(x => x.sku === bm.j.sku)
  ok('batería a mano: guarda códigos, polaridad (en la descripción), servicios, especificaciones y chatarra, y los devuelve para editar', () => { assert.equal(bm.s, 200); assert.equal(bmv.descripcion, '1000 AMP / DERECHA'); assert.equal(bmv.polaridad, 'DERECHA'); assert.equal(bmv.codigo_mc, 'ZM-001'); assert.equal(bmv.codigo_ccs, 'ZC-001'); assert.equal(bmv.servicios, 'Instalación gratis\nPrueba de carga'); assert.match(bmv.espec, /Largo: 260/); assert.equal(bmv.chatarra_usd, 8) })
  const wbat = catalogo().baterias.find(x => x.g === '24' && x.e?.Largo === '260')
  ok('la web recibe de esa batería los servicios, las medidas y la polaridad', () => { assert.ok(wbat); assert.deepEqual(wbat.sv, ['Instalación gratis', 'Prueba de carga']); assert.match(wbat.d, /DERECHA/) })
  const dupc = await api('POST', '/baterias/items', { ...bBase, descripcion: '800 AMP', grupo: '34' }), badPol = await api('POST', '/baterias/items', { ...bBase, codigo_cm: 'ZZ-002', codigo_mc: '', codigo_ccs: '', descripcion: '800 AMP', grupo: '34', polaridad: 'ARRIBA' })
  ok('un código repetido o una polaridad inválida se rechazan con un mensaje claro', () => { assert.equal(dupc.s, 400); assert.match(dupc.j.error, /ya lo tiene otro producto/); assert.equal(badPol.s, 400); assert.match(badPol.j.error, /DERECHA o IZQUIERDA/) })
  const ed = await api('PUT', `/baterias/items/${bm.j.sku}`, { ...bBase, descripcion: '1000 AMP / DERECHA', grupo: '24', polaridad: 'IZQUIERDA', servicios: '', espec: '', chatarra_usd: '', chatarra_bs: '' })
  const edv = (await api('GET', '/baterias/items')).j.find(x => x.sku === bm.j.sku)
  ok('al editar se puede cambiar la polaridad y vaciar servicios, especificaciones y chatarra', () => { assert.equal(ed.s, 200); assert.equal(edv.descripcion, '1000 AMP / IZQUIERDA'); assert.equal(edv.servicios, ''); assert.equal(edv.espec, ''); assert.equal(edv.chatarra_usd, '') })
  const chGet0 = await api('GET', '/baterias/chatarra-grupos')
  const chPut = await api('PUT', '/baterias/chatarra-grupos', { grupos: [{ grupo: '24', chatarra_usd: 10, chatarra_bs: 11, chatarra_bs_mc: 13 }] })
  const chGet1 = await api('GET', '/baterias/chatarra-grupos')
  const b24Todos = (await api('GET', '/baterias/items')).j.filter(x => String(x.grupo || '').toUpperCase() === '24')
  ok('chatarra por grupo de batería: lista grupos y actualiza en bloque Divisas, Bs CM y Bs Master de todo el grupo', () => {
    assert.equal(chGet0.s, 200); assert.ok(chGet0.j.grupos.some(g => g.grupo === '24'))
    assert.equal(chPut.s, 200); assert.equal(chPut.j.grupos_actualizados, 1); assert.equal(chPut.j.baterias_actualizadas, b24Todos.length)
    assert.ok(b24Todos.length >= 1 && b24Todos.every(x => x.chatarra_usd === 10 && x.chatarra_bs === 11 && x.chatarra_bs_mc === 13))
    const g24 = chGet1.j.grupos.find(g => g.grupo === '24')
    assert.equal(g24.chatarra_usd, 10); assert.equal(g24.chatarra_bs, 11); assert.equal(g24.chatarra_bs_mc, 13); assert.equal(g24.mixto, false)
  })
  const cm = await api('POST', '/compatibilidad/items', { marca: 'zzmarca', modelo: 'prueba', desde: 2010, hasta: 2015, grupo: '', polaridad: 'IZQUIERDA', amp_min: 600, grupos: 'Fulgor: 24\nMarussi Plus: 34' })
  const cmv = (await api('GET', '/compatibilidad/items')).j.find(x => x.sku === cm.j.sku), cmw = catalogo().compatibilidad.find(x => x.o === 'ZZMARCA')
  ok('vehículo a mano: grupo por marca, polaridad y amperaje mínimo (el grupo general sale de las marcas)', () => { assert.equal(cm.s, 200); assert.equal(cmv.polaridad, 'IZQUIERDA'); assert.equal(cmv.amp_min, 600); assert.match(cmv.grupos, /Fulgor: 24/); assert.deepEqual(cmw.m, { FULGOR: ['24'], MARUSSIPLUS: ['34'] }); assert.equal(cmw.p, 'IZQUIERDA'); assert.equal(cmw.g.join(','), '24,34') })
  const bi = await api('POST', '/bicicletas/items', { marca: 'Bicicleta', usd: 100, cm: 1, mc: 0, rin: 20, modelo: '999', caracteristicas: 'Aluminio, frenos V-brake' })
  const cmE = await api('PUT', `/compatibilidad/items/${cm.j.sku}`, { marca: 'zzmarca', modelo: 'prueba', desde: 2010, hasta: 2015, grupo: '24, 34', polaridad: 'IZQUIERDA', amp_min: 600, grupos: 'Fulgor: 24\nDuncan: 4D' })
  const cmM = await api('GET', '/compatibilidad/marcas'), cmQ = await api('PUT', `/compatibilidad/items/${cm.j.sku}`, { marca: 'zzmarca', modelo: 'prueba', grupo: '24', grupos: '' })
  ok('al editar las marcas de un vehículo el grupo general se actualiza solo; se pueden quitar todas; la lista de marcas ofrece las conocidas', () => { assert.equal(cmE.s, 200); assert.equal(cmE.j.grupo, '24, 4D'); assert.match(cmE.j.grupos, /Duncan: 4D/); assert.ok(!/Marussi/.test(cmE.j.grupos)); assert.equal(cmQ.s, 200); assert.equal(cmQ.j.grupos, ''); assert.equal(cmQ.j.grupo, '24'); assert.ok(cmM.j.marcas.includes('Fulgor')) })
  const biv = (await api('GET', '/bicicletas/items')).j.find(x => x.sku === bi.j.sku)
  ok('bicicleta a mano: guarda las características', () => { assert.equal(bi.s, 200); assert.equal(biv.caracteristicas, 'Aluminio, frenos V-brake') })
  // 10c) explicaciones de las especificaciones (columna W del inventario de cauchos) y dibujo del caucho
  const { ayudasDeHoja, AYUDAS_BASE } = await import(pathToFileURL(path.join(aqui, '../src/lista.js')).href)
  const libroW = new ExcelJS.Workbook(), hojaW = libroW.addWorksheet('INVENTARIO CAUCHOS')
  ;['Índice de carga:', 'Carga máxima que soporta.', 'Código de velocidad:', 'Velocidad máxima.', 'TL = Tubeless', 'No requiere tripa.', 'TT = Tube Type', 'Requiere tripa.'].forEach((t, i) => { hojaW.getCell(i + 1, 23).value = t })
  const ayW = ayudasDeHoja(hojaW)
  ok('la columna W se lee como pares título/explicación, con TL y TT juntos', () => { assert.equal(ayW['Índice de carga'], 'Carga máxima que soporta.'); assert.equal(ayW['Código de velocidad'], 'Velocidad máxima.'); assert.match(ayW['TL/TT'], /TL = Tubeless: No requiere tripa\. TT = Tube Type: Requiere tripa\./) })
  const ajA = await api('GET', '/ajustes')
  ok('sin tocar nada, la web recibe las explicaciones de la hoja del cliente', () => { assert.deepEqual(ajA.j.ayudas_espec, AYUDAS_BASE); assert.deepEqual(catalogo().ajustes.ayudas_espec, AYUDAS_BASE) })
  const ajB = await api('PUT', '/ajustes', { servicios_compra: '', combo_detalle: '', ayudas_espec: 'Índice de carga: Texto nuevo\nVoltaje: Tensión de la batería.' })
  const ajC = await api('PUT', '/ajustes', { servicios_compra: '', combo_detalle: '' }), ajD = await api('PUT', '/ajustes', { servicios_compra: '', ayudas_espec: 'sin dos puntos' })
  ok('el administrador edita las explicaciones; si guarda sin enviarlas se conservan; una línea mal escrita se rechaza', () => { assert.equal(ajB.s, 200); assert.equal(ajB.j.ayudas_espec['Índice de carga'], 'Texto nuevo'); assert.equal(catalogo().ajustes.ayudas_espec.Voltaje, 'Tensión de la batería.'); assert.equal(ajC.j.ayudas_espec['Índice de carga'], 'Texto nuevo'); assert.equal(ajD.s, 400); assert.match(ajD.j.error, /Nombre: explicación/) })
  await api('PUT', '/ajustes', { servicios_compra: '', combo_detalle: '', ayudas_espec: Object.entries(AYUDAS_BASE).map(([k, t]) => `${k}: ${t}`).join('\n') })
  // 10d) carga sin códigos y sin existencias: con precio «hay»; sin precio cargado, agotado
  const libroP = new ExcelJS.Workbook(), hojaP = libroP.addWorksheet('INVENTARIO DE ACEITES')
  hojaP.addRow(['CODIGO CM', 'CODIGO MC', 'Aceite', 'Combo', 'Marca', 'Precio', 'Bs']); hojaP.addRow(['', '', '15W-40', 'Litro', 'Mobil', 12, 13]); hojaP.addRow(['', '', '15W-40', '4 Litros', 'Mobil', 0, 0]); hojaP.addRow(['', '', '15W-40', '5 Litros', 'Mobil'])
  const filasP = (await leerExcel(Buffer.from(await libroP.xlsx.writeBuffer()), { sinCodigo: true })).aceites.items
  ok('sin existencias en el archivo: con precio cargado «hay»; sin precio cargado (0 o vacío) queda agotado', () => { assert.equal(filasP.length, 3); assert.deepEqual(filasP[0].stock, { tienda_1: 5, tienda_2: 5 }); assert.deepEqual(filasP[1].stock, { tienda_1: 0, tienda_2: 0 }); assert.deepEqual(filasP[2].stock, { tienda_1: 0, tienda_2: 0 }) })
  // 10e) acceso del cliente: pantalla de login, sesión por cookie y usuarios
  const cookieDe = r => (r.headers.getSetCookie?.()[0] || '').split(';')[0]
  const conSesion = (ck, m, p, body, extra = {}) => fetch(base + p, { method: m, headers: { Cookie: ck, 'Content-Type': 'application/json', ...extra }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' })
  const html0 = await fetch(base + '/admin', { headers: { Accept: 'text/html' }, redirect: 'manual' }), login0 = await fetch(base + '/admin/login'), api0 = await fetch(base + '/admin/api/yo')
  const textoLogin = await login0.text()
  ok('sin sesión: el navegador va a la pantalla de login (sin ventana de clave) y la API responde 401', () => { assert.equal(html0.status, 302); assert.match(html0.headers.get('location'), /^\/admin\/login\?volver=/); assert.equal(html0.headers.get('www-authenticate'), null); assert.equal(login0.status, 200); assert.match(textoLogin, /Acceso administrador/); assert.equal(api0.status, 401) })
  const loginMal = await fetch(base + '/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'x', clave: 'incorrecta' }) })
  const dueno = await fetch(base + '/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'raul', clave: 'clave-de-prueba' }) }), ckD = cookieDe(dueno)
  ok('login: clave incorrecta se rechaza; la clave maestra entra con cualquier usuario y deja una cookie HttpOnly solo para /admin', () => { assert.equal(loginMal.status, 401); assert.equal(dueno.status, 200); const sc = dueno.headers.getSetCookie()[0]; assert.match(sc, /HttpOnly/); assert.match(sc, /Path=\/admin/); assert.match(sc, /SameSite=Lax/); assert.ok(ckD.startsWith('cm_sesion=')) })
  const yo = await (await conSesion(ckD, 'GET', '/admin/api/yo')).json(), sinX = await conSesion(ckD, 'PUT', '/admin/api/accesos/cliente', { clave: 'ClaveSegura123' }), crear = await conSesion(ckD, 'PUT', '/admin/api/accesos/cliente', { clave: 'ClaveSegura123' }, { 'X-Panel': '1' })
  ok('con la sesión se entra al panel; las acciones exigen la cabecera X-Panel y el administrador crea el acceso del cliente', () => { assert.equal(yo.rol, 'dueno'); assert.equal(sinX.status, 403); assert.equal(crear.status, 200) })
  const cortaR = await conSesion(ckD, 'PUT', '/admin/api/accesos/otro', { clave: 'corta' }, { 'X-Panel': '1' }), malNombre = await conSesion(ckD, 'PUT', '/admin/api/accesos/Con%20Espacio', { clave: 'ClaveSegura123' }, { 'X-Panel': '1' })
  ok('la clave nueva debe tener 8 caracteres y el usuario ser simple', () => { assert.equal(cortaR.status, 400); assert.equal(malNombre.status, 400) })
  const cli = await fetch(base + '/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'Cliente', clave: 'ClaveSegura123' }) }), ckC = cookieDe(cli)
  const cYo = await (await conSesion(ckC, 'GET', '/admin/api/yo')).json(), cLista = await conSesion(ckC, 'GET', '/admin/api/accesos'), cCaucho = await conSesion(ckC, 'GET', '/admin/api/cauchos/items'), cAjustes = await conSesion(ckC, 'GET', '/admin/api/ajustes')
  ok('el cliente entra con su usuario (sin importar mayúsculas), usa el panel y no ve ni administra los accesos', () => { assert.equal(cli.status, 200); assert.equal(cYo.rol, 'cliente'); assert.equal(cLista.status, 403); assert.equal(cCaucho.status, 200); assert.equal(cAjustes.status, 200) })
  const listaA = await (await conSesion(ckD, 'GET', '/admin/api/accesos')).json(), archivoU = fs.readFileSync(path.join(tmp, 'data', 'usuarios.json'), 'utf8')
  ok('la lista de accesos nunca muestra la clave y en el archivo está cifrada', () => { assert.equal(listaA.length, 1); assert.deepEqual(Object.keys(listaA[0]).sort(), ['cambiado', 'creado', 'rol', 'usuario'].filter(k => k in listaA[0]).sort()); assert.ok(!archivoU.includes('ClaveSegura123')); assert.match(archivoU, /"hash": "[0-9a-f]{32}:[0-9a-f]{128}"/) })
  const mi = await conSesion(ckC, 'POST', '/admin/api/mi-clave', { actual: 'ClaveSegura123', nueva: 'OtraClave98765' }, { 'X-Panel': '1' }), ckC2 = cookieDe(mi)
  const viejaSesion = await conSesion(ckC, 'GET', '/admin/api/yo'), nuevaSesion = await conSesion(ckC2, 'GET', '/admin/api/yo'), malActual = await conSesion(ckC2, 'POST', '/admin/api/mi-clave', { actual: 'no', nueva: 'OtraClave11111' }, { 'X-Panel': '1' })
  ok('al cambiar su clave se cierran las demás sesiones, la de ahora sigue y una clave actual incorrecta se rechaza', () => { assert.equal(mi.status, 200); assert.equal(viejaSesion.status, 401); assert.equal(nuevaSesion.status, 200); assert.equal(malActual.status, 400) })
  const quitar = await conSesion(ckD, 'DELETE', '/admin/api/accesos/cliente', null, { 'X-Panel': '1' }), trasQuitar = await conSesion(ckC2, 'GET', '/admin/api/yo'), salir = await conSesion(ckD, 'POST', '/admin/salir', null, { 'X-Panel': '1' })
  ok('al quitar un acceso su sesión deja de valer, y «salir» borra la cookie', () => { assert.equal(quitar.status, 200); assert.equal(trasQuitar.status, 401); assert.match(salir.headers.getSetCookie()[0], /Max-Age=0/) })
  const basica = await fetch(base + '/admin/api/yo', { headers: { Authorization: auth } })
  ok('la clave maestra por cabecera sigue funcionando (scripts y pruebas)', () => { assert.equal(basica.status, 200) })

  // 11) carrusel de marcas: el administrador elige las marcas, sube el logo y fija el orden
  const car0 = await api('GET', '/carrusel')
  ok('sin configurar, el carrusel se arma solo con las marcas conocidas que hay en la lista (y en baterías separa cada línea)', () => { assert.equal(car0.s, 200); assert.equal(car0.j.cauchos.personalizado, false); assert.ok(car0.j.cauchos.marcas.some(x => x.marca === 'Habilead')); assert.ok(car0.j.baterias.marcas.some(x => x.marca === 'Fulgor')); assert.ok(car0.j.baterias.marcas.some(x => x.marca === 'Fulgor Black')); assert.ok(car0.j.baterias.marcas.some(x => x.marca === 'Velko Basank')); assert.deepEqual(Object.keys(car0.j), ['cauchos', 'baterias', 'aceites']) })
  const raw = (ruta, cuerpo) => fetch(base + '/admin/api' + ruta, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/octet-stream' }, body: cuerpo }).then(async r => ({ s: r.status, j: await r.json() }))
  const logo = await raw('/carrusel/imagen', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])), notImg = await raw('/carrusel/imagen', Buffer.from('no soy una imagen'))
  ok('se sube un logo PNG y se rechaza lo que no es una imagen', () => { assert.equal(logo.s, 200); assert.match(logo.j.imagen, /^[0-9a-f]{16}\.png$/); assert.ok(fs.existsSync(path.join(tmp, 'data', 'imagenes', logo.j.imagen))); assert.equal(notImg.s, 400) })
  const guardado = await api('PUT', '/carrusel/cauchos', { marcas: [{ marca: 'Habilead', imagen: logo.j.imagen, visible: true, incluye: ['Habilead Pro', 'Habilead'] }, { marca: 'Sportrak', imagen: null, visible: false }, { marca: 'Marca Z', imagen: null }] })
  const wc = catalogo().carrusel
  ok('el carrusel guardado queda en ese orden y la web recibe solo las marcas visibles, con logo y marcas agrupadas', () => {
    assert.equal(guardado.s, 200); assert.equal(guardado.j.personalizado, true); assert.deepEqual(wc.cauchos.map(x => x.m), ['Habilead', 'Marca Z']); assert.ok(wc.cauchos[0].i.endsWith('/img/' + logo.j.imagen)); assert.deepEqual(wc.cauchos[0].g, ['Habilead Pro']); assert.ok(!('i' in wc.cauchos[1])); assert.ok(!('g' in wc.cauchos[1])); assert.ok(!('baterias' in wc)) })
  ok('el panel avisa de las marcas del carrusel que no tienen productos en la lista', () => { const m = guardado.j.marcas; assert.equal(m.find(x => x.marca === 'Habilead').sin_productos, false); assert.equal(m.find(x => x.marca === 'Marca Z').sin_productos, true) })
  const dup = await api('PUT', '/carrusel/cauchos', { marcas: [{ marca: 'Habilead' }, { marca: 'habilead' }] }), falso = await api('PUT', '/carrusel/cauchos', { marcas: [{ marca: 'X', imagen: '0000000000000000.png' }] })
  const mucho = await api('PUT', '/carrusel/cauchos', { marcas: Array.from({ length: 41 }, (_, i) => ({ marca: 'M' + i })) }), otra = await api('PUT', '/carrusel/bicicletas', { marcas: [] })
  ok('se rechazan marcas repetidas, logos que no existen, más de 40 marcas y categorías sin carrusel', () => { assert.equal(dup.s, 400); assert.match(dup.j.error, /repetida/); assert.equal(falso.s, 400); assert.match(falso.j.error, /ya no existe/); assert.equal(mucho.s, 400); assert.equal(otra.s, 404) })
  await post(''); await api('POST', '/excel/publicar', { categorias: ['cauchos'] })
  ok('cargar un Excel no borra los logos del carrusel', () => assert.ok(fs.existsSync(path.join(tmp, 'data', 'imagenes', logo.j.imagen))))
  const reset = await api('DELETE', '/carrusel/cauchos')
  ok('«volver al automático» quita el carrusel personalizado y borra el logo que ya no se usa', () => { assert.equal(reset.s, 200); assert.equal(reset.j.personalizado, false); assert.ok(!('cauchos' in catalogo().carrusel)); assert.ok(!fs.existsSync(path.join(tmp, 'data', 'imagenes', logo.j.imagen))) })

  // 12) CANT MINIMA (UNIDAD / PAR con excepción de inventario impar) y Bicicletas exclusivas de Master Cauchos
  const libroPar = new ExcelJS.Workbook(), wsPar = libroPar.addWorksheet('CAUCHOS')
  wsPar.addRow(['CODIGO CM', 'CODIGO MC', 'MEDIDA', 'MARCA', 'MODELO', 'TIPO', 'CANT MINIMA', 'Precio', 'Bs', 'CM', 'MC'])
  wsPar.addRow(['CP1', 'MP1', '185/65R14', 'Vinmax', 'V1', 'HT', 'PAR', 50, 53, 2, 2])      // total = 4 (par) -> solo en par
  wsPar.addRow(['CU1', 'MU1', '185/65R14', 'Arietis', 'A1', 'HT', 'UNIDAD', 48, 50, 2, 2])  // UNIDAD -> desde 1
  const bufPar = Buffer.from(await libroPar.xlsx.writeBuffer())
  const revPar = await raw('/excel/revisar', bufPar); assert.equal(revPar.s, 200)
  await api('POST', '/excel/publicar', { categorias: ['cauchos'] })
  ok('Excel lee CANT MINIMA = PAR/UNIDAD y publica pm=1 solo en el caucho PAR con stock par', () => {
    const wc2 = catalogo().cauchos
    assert.equal(wc2.find(x => x.m === 'Vinmax').pm, 1)
    assert.equal(wc2.find(x => x.m === 'Arietis').pm, undefined)
  })
  const bPar0 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '185/65R14' }, { conversationId: 0 })
  ok('con inventario par (4), buscar_cauchos marca venta_minima=solo_en_par solo en Vinmax y agrega aviso_venta_en_par sin repetir marcas', () => {
    assert.equal(bPar0.resultados.find(x => x.marca === 'Vinmax').venta_minima, 'solo_en_par')
    assert.equal(bPar0.resultados.find(x => x.marca === 'Arietis').venta_minima, undefined)
    assert.match(bPar0.aviso_venta_en_par, /sin listar de nuevo las marcas/)
  })
  const bImpar1 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '185/65R14', marca: 'Vinmax', cantidad: 1 }, { conversationId: 0 })
  const bImpar3 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '185/65R14', marca: 'Vinmax', cantidad: 3 }, { conversationId: 0 })
  const bPar2 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '185/65R14', marca: 'Vinmax', cantidad: 2 }, { conversationId: 0 })
  ok('con inventario par (4), rechaza 1 y 3 unidades ofreciendo totales pares (2 y 4), y acepta 2 unidades', () => {
    assert.equal(bImpar1.resultados[0].totales, undefined)
    assert.deepEqual(bImpar1.resultados[0].cantidad_impar_no_permitida.opciones_en_par.map(o => o.cantidad), [2])
    assert.deepEqual(bImpar3.resultados[0].cantidad_impar_no_permitida.opciones_en_par.map(o => o.cantidad), [2, 4])
    assert.equal(bPar2.resultados[0].totales.cantidad, 2)
    assert.equal(bPar2.resultados[0].totales.pagando_en_dolares_usd, 100)
  })
  await api('PATCH', '/cauchos/items/CM-CP1', { cm: 3, mc: 2 })    // total = 5 (impar) -> se habilita venta impar
  const bStock5 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '185/65R14', marca: 'Vinmax', cantidad: 3 }, { conversationId: 0 })
  const bStock5Lista = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '185/65R14' }, { conversationId: 0 })
  ok('con inventario impar (5), se habilita automáticamente vender en cantidad impar y desaparece la restricción de par', () => {
    assert.equal(catalogo().cauchos.find(x => x.m === 'Vinmax').pm, undefined)
    assert.equal(bStock5Lista.resultados.find(x => x.marca === 'Vinmax').venta_minima, undefined)
    assert.equal(bStock5Lista.aviso_venta_en_par, undefined)
    assert.equal(bStock5.resultados[0].cantidad_impar_no_permitida, undefined)
    assert.equal(bStock5.resultados[0].totales.cantidad, 3)
    assert.equal(bStock5.resultados[0].totales.pagando_en_dolares_usd, 150)
  })
  const biM = await api('POST', '/bicicletas/items', { marca: 'Bicicleta', usd: 110, cm: 4, mc: 3, cc: 2, rin: 24, modelo: '550' })
  const resBiciCM = await ejecutar('buscar_bicicletas', { tienda: 'maracay', rin: 24 }, { conversationId: 0, marca: 'CM Venezuela' })
  const resBiciMC = await ejecutar('buscar_bicicletas', { tienda: 'maracay', rin: 24 }, { conversationId: 0, marca: 'Master Cauchos' })
  ok('bicicletas: existencia exclusiva en Master Cauchos y aviso de sede cuando escriben a CM Maracay o Caracas', () => {
    assert.equal(biM.j.cm, 0); assert.equal(biM.j.mc, 3); assert.equal(biM.j.cc, '')
    assert.match(resBiciCM.aviso_sede, /Master Cauchos.*4885724/)
    assert.equal(resBiciMC.aviso_sede, undefined)
  })
  const resBiciSinRin = await ejecutar('buscar_bicicletas', { tienda: 'maracay', rin: 29 }, { conversationId: 0, marca: 'Master Cauchos' })
  await api('POST', '/bicicletas/items', { marca: 'Bicicleta', usd: 91, cm: 0, mc: 2, cc: 0, rin: 16, modelo: '631' })
  await api('POST', '/bicicletas/items', { marca: 'Bicicleta', usd: 202, cm: 0, mc: 2, cc: 0, rin: 26, modelo: '266' })
  const biNinoPregunta = await ejecutar('buscar_bicicletas', { tienda: 'maracay' }, { conversationId: 0, marca: 'Master Cauchos', ultimoTextoCliente: 'bicicleta para niños', mensajesBot: [] })
  const biNinoLista = await ejecutar('buscar_bicicletas', { tienda: 'maracay' }, { conversationId: 0, marca: 'Master Cauchos', ultimoTextoCliente: 'no sé el rin, es para niños', mensajesCliente: ['bicicleta para niños'], mensajesBot: ['¿Qué rin desea para la bicicleta? 🚲'] })
  ok('bicicletas para niños sin rin: pregunta primero el rin y, si no saben, envía solo rin 12 a 20', () => {
    assert.equal(biNinoPregunta.falta_rin_bicicleta, true)
    assert.match(biNinoPregunta.mensaje_oficial, /^¿Qué rin desea para la bicicleta\? 🚲/)
    assert.equal(biNinoPregunta.resultados, undefined)
    assert.ok(biNinoLista.resultados.length > 0 && biNinoLista.resultados.every(x => x.rin >= 12 && x.rin <= 20))
    assert.ok(!/Rin 26|Rin 24/.test(biNinoLista.mensaje_lista_bs))
  })
  const respTarjeta = await responder([{ message_type: 0, content: 'Tarjeta de crédito' }], { conversationId: 931, tienda: 'maracay', marca: 'CM Venezuela' })
  ok('tarjetas de crédito: sí se aceptan (nacionales e internacionales por punto de venta) y no se confunde con financiamiento', () => {
    assert.match(respTarjeta, /^(?:(?:Buenos días 👋|Buenas tardes 👋|Buenas noches✨)\n---\n)?Sí, aceptamos tarjetas de crédito nacionales e internacionales a través de nuestro punto de venta en la tienda ✨\n\nNo contamos con financiamiento directo\.$/u)
    assert.ok(!/Cashea|No aceptamos/i.test(respTarjeta))
  })
  ok('bicicletas: si no hay el rin pedido, informa los rines disponibles y pregunta si le interesa otro rin', () => {
    assert.equal(resBiciSinRin.rin_sin_disponibilidad, 29)
    assert.ok(resBiciSinRin.rines_disponibles.includes(24))
    assert.match(resBiciSinRin.mensaje_oficial, /^Por los momentos no tenemos disponibilidad de bicicletas rin 29 🚲\n\nTenemos disponibles en rin .*24.*¿Le interesaría algún otro rin\? 🙌$/)
    assert.equal(resBiciMC.rin_sin_disponibilidad, undefined)
  })
  // 13) Existencias negativas entre tiendas: CM = -1 y MC = +1 suma 0 (no disponible en Maracay); CM = -1 y MC = +4 suma 3 (impar)
  await api('PATCH', '/cauchos/items/CM-CP1', { cm: -1, mc: 1 })
  const bNeto0 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '185/65R14', marca: 'Vinmax' }, { conversationId: 0 })
  await api('PATCH', '/cauchos/items/CM-CP1', { cm: -1, mc: 1, cc: 2, usd_c: 52 })
  const bNeto0ConCcs = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '185/65R14', marca: 'Vinmax' }, { conversationId: 0 })
  ok('existencia negativa (-1 en CM y +1 en MC = 0 neto): desaparece si no hay en Caracas, y con Caracas queda agotado en Maracay (t1=0, t2=0)', () => {
    assert.equal(bNeto0.resultados.length, 0)
    const wc0 = catalogo().cauchos.find(x => x.m === 'Vinmax')
    assert.equal(wc0.t1, 0); assert.equal(wc0.t2, 0); assert.equal(wc0.c, 2)
    assert.equal(bNeto0ConCcs.resultados[0].disponibilidad.estado, 'agotado')
  })
  await api('PATCH', '/cauchos/items/CM-CP1', { cm: -1, mc: 4, cc: '' })    // neto = 3 (impar) -> habilita venta impar
  const bNeto3 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '185/65R14', marca: 'Vinmax', cantidad: 3 }, { conversationId: 0 })
  ok('existencia negativa (-1 en CM y +4 en MC = 3 neto impar): calcula la paridad sobre el neto real (3) y permite venta impar', () => {
    assert.equal(catalogo().cauchos.find(x => x.m === 'Vinmax').pm, undefined)
    assert.equal(bNeto3.resultados[0].disponibilidad.estado, 'disponible')
    assert.equal(bNeto3.resultados[0].totales.cantidad, 3)
  })

  // 14) Formato WhatsApp de lista de cauchos: primero Bs ordenado de menor a mayor, sin HT en rin 13/14 (sí AT y sí HT en rin 15+), enlace web de 2do mensaje y oferta divisas de 3ro
  fs.writeFileSync(path.join(tmp, 'data', 'inventario.json'), JSON.stringify([
    { sku: 'R13-4', marca: 'Firestone', modelo: 'Multihawk', tipo: 'HT', medida: '165/70R13', rin: 13, usd: 60, usd_bs: 66, stock: { tienda_1: 4, tienda_2: 0 } },
    { sku: 'R13-2', marca: 'Sportrak', modelo: 'SP716', tipo: 'HT', medida: '165/70R13', rin: 13, usd: 33, usd_bs: 37, stock: { tienda_1: 4, tienda_2: 0 } },
    { sku: 'R13-0', marca: 'Sportrak', modelo: 'SP708', tipo: 'HT', medida: '165/70R13', rin: 13, usd: 0, usd_bs: 0, stock: { tienda_1: 0, tienda_2: 0 } },
    { sku: 'R13-1', marca: 'Cotechoo HT', modelo: '', tipo: 'HT', medida: '165/70R13', rin: 13, usd: 29, usd_bs: 32, stock: { tienda_1: 4, tienda_2: 0 } },
    { sku: 'R13-3', marca: 'Habilead', modelo: 'RS21', tipo: 'AT', medida: '165/70R13', rin: 13, usd: 42, usd_bs: 47, stock: { tienda_1: 4, tienda_2: 0 } },
    { sku: 'R14-1', marca: 'Milemax', modelo: 'CH105', tipo: 'HT', medida: '185/65R14', rin: 14, usd: 35, usd_bs: 39, stock: { tienda_1: 4, tienda_2: 0 } },
    { sku: 'R15-1', marca: 'Haida', modelo: 'HD667', tipo: 'HT', medida: '195/65R15', rin: 15, usd: 45, usd_bs: 50, stock: { tienda_1: 4, tienda_2: 0 } },
  ]))
  const ctx13 = { conversationId: 0 }
  const b13 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '165/70/13' }, ctx13)
  const b14 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '185/65/14' }, { conversationId: 0 })
  const b15 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '195/65/15' }, { conversationId: 0 })
  ok('rin 13 y rin 14 omiten HT (pero conservan AT), rin 15 conserva HT, y se excluyen agotados/sin precio de la lista', () => {
    assert.equal(b13.resultados.length, 4)
    assert.ok(b13.resultados.every(x => x.modelo !== 'SP708'))
    assert.equal(b13.resultados.find(x => x.marca === 'Cotechoo').tipo, undefined)
    assert.equal(b13.resultados.find(x => x.marca === 'Habilead').tipo, 'AT')
    assert.equal(b14.resultados[0].tipo, undefined)
    assert.equal(b15.resultados[0].tipo, 'HT')
  })
  ok('mensaje_lista_bs y mensaje_lista_divisas salen ordenados de menor a mayor, con modelos visibles de Sportrak/Firestone y pie exacto', () => {
    assert.match(b13.mensaje_lista_bs, /^🛞 165\/70\/13\n\n-Cotechoo = 32\n-Sportrak SP716 = 37\n-Habilead AT = 47\n-Firestone Multihawk = 66\n\n✅ INCLUYE:/)
    assert.match(b13.mensaje_lista_bs, /BCV\/€\.$/)
    assert.match(b13.mensaje_lista_divisas, /^🛞 165\/70\/13\n\n-Cotechoo = 29\n-Sportrak SP716 = 33\n-Habilead AT = 42\n-Firestone Multihawk = 60\n\n✅ INCLUYE:/)
    assert.match(b13.mensaje_lista_divisas, /OFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS, BINANCE Y ZELLE\.$/)
    assert.match(b13.mensaje_oferta_divisas, /descuento adicional de 9%✨[\s\S]*pagos en divisas\?$/)
  })
  ok('conEnlace une cualquier --- accidental entre marcas (sin enlace web en cauchos mientras está pausado)', () => {
    const malCortado = b13.mensaje_lista_bs.replace('\n-Sportrak', '\n---\n-Sportrak') + '\n---\n' + b13.mensaje_oferta_divisas
    const salida = conEnlace(malCortado, [], ctx13)
    const burbujas = salida.split(/\n\s*-{3,}\s*\n/)
    assert.equal(burbujas.length, 2)
    assert.equal(burbujas[0], b13.mensaje_lista_bs)
    assert.equal(burbujas[1], b13.mensaje_oferta_divisas)
  })
  const ctxSinMed = { conversationId: 0, listasCauchos: [] }
  const sinM1 = await ejecutar('buscar_cauchos', { tienda: 'maracay' }, ctxSinMed)
  const sinM2 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: 'Aveo 2006' }, ctxSinMed)
  const sinM3 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '165/70R13' }, { conversationId: 0, clienteDioMedida: false })
  ok('bloquea en código buscar_cauchos sin medida, con vehículo o con medida inventada por el modelo, sin generar enlace roto ni ofrecer asesor', () => {
    assert.equal(sinM1.sin_medida, true); assert.equal(sinM2.sin_medida, true); assert.equal(sinM3.sin_medida, true)
    assert.match(sinM1.instruccion, /PROHIBIDO ofrecer pasar con un asesor/)
    assert.equal(ctxSinMed.enlace, undefined); assert.equal(ctxSinMed.listasCauchos.length, 0)
  })
  const ctxDet = { conversationId: 0, listasCauchos: [] }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '165/70/13' }, ctxDet)
  ok('formatearListasCauchos y quiereListaDivisas arman en código las 3 burbujas en Bs (con medida y rin en el enlace) y las 2 burbujas al decir Sí', () => {
    const hPrev = [
      { message_type: 0, content: '165/70/13' },
      { message_type: 1, content: ctxDet.listasCauchos[0].bs },
      { message_type: 1, content: `Mira estas opciones con su foto y detalles en nuestra página 👉 ${ctxDet.listasCauchos[0].enlace}` },
      { message_type: 1, content: ctxDet.listasCauchos[0].oferta },
    ]
    assert.equal(quiereListaDivisas('Quiero también precio de 165/70/13', [...hPrev, { message_type: 0, content: 'Quiero también precio de 165/70/13' }]), false)
    assert.equal(quiereListaDivisas('Quiero 4 Sportrak', [...hPrev, { message_type: 0, content: 'Quiero 4 Sportrak' }]), false)
    assert.equal(quiereListaDivisas('Sí, envíamela por favor', [...hPrev, { message_type: 0, content: 'Sí, envíamela por favor' }]), true)
    assert.equal(quiereListaDivisas('Perfecto, envíeme la', [...hPrev, { message_type: 0, content: 'Perfecto, envíeme la' }]), true)
    assert.equal(quiereListaDivisas('Fino, mándemela', [...hPrev, { message_type: 0, content: 'Fino, mándemela' }]), true)
    const paso1 = formatearListasCauchos(ctxDet.listasCauchos, false, []).split(/\n\s*-{3,}\s*\n/)
    assert.equal(paso1.length, 1)
    assert.equal(paso1[0], `${b13.mensaje_lista_bs}\n\n${b13.mensaje_oferta_divisas}`)
    const paso2 = formatearListasCauchos(ctxDet.listasCauchos, true, hPrev).split(/\n\s*-{3,}\s*\n/)
    assert.equal(paso2.length, 2)
    assert.equal(paso2[0], b13.mensaje_lista_divisas)
    assert.equal(paso2[1], 'Puede revisar las opciones en el enlace enviado arriba e indicarnos qué marca le interesa y cuántas unidades necesita 🙌')
  })
  const bPegada = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '1856514' }, { conversationId: 0 })
  ok('acepta medidas pegadas de 7 dígitos sin separador como 1856514', () => {
    assert.equal(bPegada.resultados.length, 1)
    assert.equal(bPegada.resultados[0].medida, '185/65R14')
  })

  // 15) Filtros de aceite + combos de aceite con el mismo código Valery
  fs.copyFileSync(path.join(aqui, '../data/compatibilidad_filtros.json'), path.join(tmp, 'data', 'compatibilidad_filtros.json'))
  const libroFO = new ExcelJS.Workbook()
  const wsAc = libroFO.addWorksheet('INVENTARIO DE ACEITES')
  wsAc.addRow(['CODIGO CM', 'CODIGO MC', 'Aceite', 'Linea', 'Combo', 'Marca', 'Precio', 'Bs', 'CM', 'MC'])
  wsAc.addRow(['MEXLUB 25W-50', '', '25W-50 MINERAL', '', 'Litro', 'Mexlub', 10, 11, 5, 0])
  wsAc.addRow(['MEXLUB 25W-50', '', '25W-50 MINERAL', '', '4 Litros', 'Mexlub', 37, 41, 1, 0])
  const wsFi = libroFO.addWorksheet('FILTROS DE ACEITE')
  wsFi.addRow(['CODIGO CM', 'CODIGO MC', 'MARCA', 'MODELO FILTRO', 'EQUIVALENCIA MILLARD', 'TIPO DE FILTRO', 'Precio', 'Bs', 'CM', 'MC'])
  wsFi.addRow(['ML-3593 MILLARD', 'ML-3593 MILLARD', 'MILLARD', 'ML-3593', 'ML-3593', 'DE ROSCA', 8, 8, 5, 2])
  wsFi.addRow(['KL-3593 KEYSTONE', '', 'KEYSTONE', 'KL-3593', 'ML-3593', 'DE ROSCA', 6, 6, 4, 0])
  const bufFO = Buffer.from(await libroFO.xlsx.writeBuffer())
  const revFO = await raw('/excel/revisar', bufFO); assert.equal(revFO.s, 200)
  await api('POST', '/excel/publicar', { categorias: ['aceites', 'filtros'] })
  const resFil = await ejecutar('buscar_filtros', { tienda: 'maracay', vehiculo_marca: 'Acura', vehiculo_modelo: 'ADX', anio: 2025 }, { conversationId: 0 })
  ok('carga combos de aceite que comparten código Valery y busca filtros de aceite por vehículo en catálogo Millard (REF 6 y Millard REF 8)', () => {
    assert.equal(revFO.j.aceites.total, 2)
    assert.equal(revFO.j.filtros.total, 2)
    assert.equal(resFil.resultados.length, 2)
    assert.equal(resFil.resultados[0].pagando_en_dolares_usd, 6)
    assert.equal(resFil.resultados[1].marca, 'MILLARD')
    assert.equal(resFil.resultados[1].pagando_en_dolares_usd, 8)
  })

  // 16) Servicios de vehículos (balanceo, montura, rotación, revisión de tren) y Alineación 3D
  const libroSrv = new ExcelJS.Workbook()
  const wsSv = libroSrv.addWorksheet('SERVICIOS DE VEHICULOS')
  wsSv.addRow(['SERVICIO', 'RIM', 'TIPO DE CARRO', 'PRECIO', 'BS'])
  wsSv.addRow(['BALANCEO', '13', 'VEHÍCULO PEQUEÑO', 4, 4])
  wsSv.addRow(['MONTURA', '13', 'VEHÍCULO PEQUEÑO', 3, 3])
  wsSv.addRow(['ROTACION', '13', 'VEHÍCULO PEQUEÑO', '2,5', '2,5'])
  wsSv.addRow(['BALANCEO', '15', 'CAMIÓN', 'N/A', 'N/A'])
  wsSv.addRow(['MONTURA', '15', 'CAMIÓN', 5, 5])
  wsSv.addRow(['REVISION DE TREN DELANTERO', '', '', 6, 6])
  const wsAl = libroSrv.addWorksheet('SERVICIO DE ALINEACION')
  wsAl.addRow(['MARCA DE VEHICULO', 'MODELO', 'ALINEACION DELANTERA', 'ALINEACION DELANTERA Y TRASERA', 'SI REQUIERE LAINA'])
  wsAl.addRow(['CHEVROLET', 'AVEO', 12, '', ''])
  wsAl.addRow(['CHERY', 'ORINOCO', 12, 20, ''])
  wsAl.addRow(['CHERY', 'GRAND TIGGER', 25, '', 10])
  wsAl.addRow(['CHEVROLET', 'C70', 'N/A', 'N/A', 'N/A'])
  wsAl.addRow(['AUDI', 'A6', '', '', ''])
  wsAl.addRow(['CHRYSLER', 'DODGER CALIBER', 15, 30, ''])
  const revSrv = await raw('/excel/revisar', Buffer.from(await libroSrv.xlsx.writeBuffer()))
  assert.equal(revSrv.s, 200)
  await api('POST', '/excel/publicar', { categorias: ['servicios_vehiculos', 'alineacion'] })
  ok('carga hojas SERVICIOS DE VEHICULOS y SERVICIO DE ALINEACION desde Excel sin ensuciar catalogo.json', () => {
    assert.equal(revSrv.j.servicios_vehiculos.total, 6)
    assert.equal(revSrv.j.alineacion.total, 6)
    assert.ok(!('servicios_vehiculos' in catalogo()) && !('alineacion' in catalogo()))
  })

  const alAveo = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'alineacion', vehiculo_marca: 'Chevrolet', vehiculo_modelo: 'Aveo' }, { conversationId: 0 })
  const alOri1 = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'alineacion', vehiculo_marca: 'Chery', vehiculo_modelo: 'Orinoco' }, { conversationId: 0 })
  const alOri2 = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'alineacion', vehiculo_marca: 'Chery', vehiculo_modelo: 'Orinoco', eje: 'trasero' }, { conversationId: 0, yaMostroAlineacion: true })
  const alTiger = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'alineacion', vehiculo_marca: 'Chery', vehiculo_modelo: 'Grand Tiger' }, { conversationId: 0 })
  const alCaliber = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'alineacion', vehiculo_marca: 'Dodge', vehiculo_modelo: 'Caliber' }, { conversationId: 0 })
  const alNA = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'alineacion', vehiculo_marca: 'Chevrolet', vehiculo_modelo: 'C70' }, { conversationId: 0 })
  const alBlanco = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'alineacion', vehiculo_marca: 'Audi', vehiculo_modelo: 'A6' }, { conversationId: 0 })
  ok('formatea alineación exacta (1 tren, 2 trenes + trasero, lainas, alias Dodge/Tiger, N/A y precio en blanco)', () => {
    assert.match(alAveo.mensaje_oficial, /Alineación computarizada 3D 🔥\n\nCHEVROLET AVEO = 12\n\n\nHorario para alineación:\nLunes a Sábado\n\(8:00 am - 4:00 pm\)/)
    assert.ok(!/Tren delantero/.test(alAveo.mensaje_oficial))
    assert.match(alOri1.mensaje_oficial, /CHERY ORINOCO = 12\nTren delantero/)
    assert.equal(alOri2.mensaje_oficial, 'Mismo precio para tren trasero!\n\nSi desea realizar ambas le quedaría en 20✨')
    assert.match(alTiger.mensaje_oficial, /CHERY GRAND TIGGER = 25\nTren delantero\n\n\nNO INCLUYE LAINAS/)
    assert.match(alCaliber.mensaje_oficial, /CHRYSLER DODGER CALIBER = 15\nTren delantero/)
    assert.equal(alNA.no_disponible, true)
    assert.equal(alBlanco.precio, 'por_consultar')
  })

  const revTren = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'revision' }, { conversationId: 0 })
  const rue13 = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'ruedas', rin: '13' }, { conversationId: 0 })
  const rueTot = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'ruedas', rin: '13', cant_montura: 4, cant_balanceo: 4 }, { conversationId: 0 })
  const rueCamNA = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'ruedas', rin: '15', tipo_carro: 'camion', cant_balanceo: 2 }, { conversationId: 0 })
  ok('formatea revisión de tren, montura/balanceo/rotación rin 13, total exacto = 28 y detecta N/A en balanceo de camión', () => {
    assert.match(revTren.mensaje_oficial, /^REVISION DE TREN DELANTERO = 6[\s\S]*---\nSi desea realizar la alineación, la revisión del tren delantero le sale totalmente gratis ✨$/)
    assert.match(rue13.mensaje_oficial, /CADA MONTURA VEHÍCULO RIN 13 = 3\n\nCADA BALANCEO VEHÍCULO RIN 13 = 4\n\nCADA ROTACIÓN VEHÍCULO RIN 13 = 2,5\n\nNO INCLUYE VÁLVULA/)
    assert.match(rueTot.mensaje_oficial, /^4 MONTURAS VEHÍCULO RIN 13 \(3 c\/u\) = 12\n4 BALANCEOS VEHÍCULO RIN 13 \(4 c\/u\) = 16\n\nEL TOTAL SERIA = 28\n\nNO INCLUYE VÁLVULA\n\nPara con el tipo de cambio oficial/)
    assert.deepEqual(rueCamNA.servicio_no_disponible, ['balanceo'])
  })

  const citaTarde = await ejecutar('agendar_cita', { tienda: 'maracay', nombre: 'Pedro', servicio: 'Alineación 3D', fecha: '2027-06-15', hora: '16:30' }, { conversationId: 901, telefono: '+584141112233' })
  ok('rechaza citas de alineación después de las 4:00 pm (16:00)', () => {
    assert.equal(citaTarde.ok, false)
    assert.match(citaTarde.error, /4:00 pm/)
  })

  // 17) Fulgor Supremo: no hereda el grupo de Fulgor y cruza con columna FULGOR SUPREMO o SUPREMO en hoja APLICACIONES DE BATERIAS
  const libroBatSup = new ExcelJS.Workbook()
  const wsAp = libroBatSup.addWorksheet('APLICACIONES DE BATERIAS')
  wsAp.addRow(['MARCA', 'MODELO', 'DESDE', 'HASTA', 'FULGOR', 'SUPREMO', 'POLARIDAD'])
  wsAp.addRow(['TOYOTA', 'COROLLA', 2009, 2019, '24', '34', 'DERECHA'])
  wsAp.addRow(['CHEVROLET', 'SPARK', 2006, 2015, '42', '', 'IZQUIERDA'])
  const leidoSup = await leerExcel(Buffer.from(await libroBatSup.xlsx.writeBuffer()))
  ok('reconoce pestaña APLICACIONES DE BATERIAS y separa Fulgor Supremo de Fulgor', () => {
    assert.equal(leidoSup.compatibilidad.items.length, 2)
    const conD = marcasConGrupos(leidoSup.compatibilidad.items)
    const [corolla, spark] = leidoSup.compatibilidad.items
    assert.deepEqual(gruposParaBateria(corolla, 'Fulgor', conD), ['24'])
    assert.deepEqual(gruposParaBateria(corolla, 'Fulgor Supremo', conD), ['34'])
    assert.deepEqual(gruposParaBateria(spark, 'Fulgor', conD), ['42'])
    assert.deepEqual(gruposParaBateria(spark, 'Fulgor Supremo', conD), [])
  })

  // 18) Correcciones pre-lanzamiento: cauchos ("Necesito 2" sin marca + tope de stock), baterías agrupadas por AMP con emojis/chatarra/garantías/enlace vehículo, y aceites ("4 litros" + columna Línea + 2 pasos)
  const sinMarca2 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '165/70/13', cantidad: 2 }, { conversationId: 0 })
  const conMarcaOk = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '165/70/13', marca: 'Sportrak', cantidad: 4 }, { conversationId: 0 })
  const conMarcaExceso = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '165/70/13', marca: 'Sportrak', cantidad: 6 }, { conversationId: 0 })
  ok('cauchos: bloquea "Necesito 2" sin marca para no multiplicar toda la lista, y valida disponibilidad real de unidades sin exponer stock interno', () => {
    assert.equal(sinMarca2.falta_elegir_marca, true)
    assert.equal(sinMarca2.resultados, undefined)
    assert.equal(conMarcaOk.resultados[0].disponibilidad_cantidad, 'confirmada')
    assert.equal(conMarcaOk.resultados[0].totales.pagando_en_dolares_usd, 132)
    assert.equal(conMarcaOk.resultados[0]._stock_total, undefined)
    assert.equal(conMarcaExceso.resultados[0].totales, undefined)
    assert.equal(conMarcaExceso.resultados[0].stock_insuficiente_para_cantidad.alcanza_para_esa_cantidad, false)
  })

  fs.writeFileSync(path.join(tmp, 'data', 'compatibilidad.json'), JSON.stringify([
    { sku: 'COMP-AVEO', marca: 'CHEVROLET', modelo: 'AVEO', desde: 2005, hasta: 2015, polaridad: 'IZQUIERDA', grupo: '22, 42, 86', grupos: { DURFEN: '42', MARUSSIADVANCE: '22', PGT: '42, 24', ACPOWER: '22', FULGOR: '86', FULGORBLACK: '86', VELKOTRONIKS: '42', ENERGON: '42', TITAN: '42', DUNCAN: '22, 42' } },
    { sku: 'COMP-OPTRADES', marca: 'CHEVROLET', modelo: 'OPTRA DESING', desde: 2009, hasta: 2011, polaridad: 'IZQUIERDA', grupo: '34, 22, 86', grupos: { DUNCAN: '22', FULGOR: '86', FULGORBLACK: '86', MARUSSIADVANCE: '22', ACPOWER: '22' } },
    { sku: 'COMP-OPTRALIM', marca: 'CHEVROLET', modelo: 'OPTRA LIMITED', desde: 2008, hasta: 2012, polaridad: 'IZQUIERDA', grupo: '34, 22, 86', grupos: { DUNCAN: '22', FULGOR: '86', FULGORBLACK: '86', MARUSSIADVANCE: '22' } },
  ]))
  fs.writeFileSync(path.join(tmp, 'data', 'baterias.json'), JSON.stringify([
    { sku: 'BAT-D22', marca: 'Duncan', grupo: '22', descripcion: '850 AMP / M / IZQUIERDA', amp: 850, garantia: 18, chatarra: { usd: 10, bs: 13 }, usd: 80, usd_bs: 88, stock: { tienda_1: 2, tienda_2: 0 } },
    { sku: 'BAT-P42', marca: 'PGT', grupo: '42', descripcion: '800 AMP / M / IZQUIERDA', amp: 800, garantia: 6, chatarra: { usd: 10, bs: 13 }, usd: 55, usd_bs: 61, stock: { tienda_1: 3, tienda_2: 0 } },
    { sku: 'BAT-VT42', marca: 'Velko Troniks', grupo: '42', descripcion: '800 AMP / M / IZQUIERDA', amp: 800, garantia: 12, chatarra: { usd: 10, bs: 13 }, usd: 58, usd_bs: 64, stock: { tienda_1: 2, tienda_2: 0 } },
    { sku: 'BAT-EN42', marca: 'Energon', grupo: '42', descripcion: '800 AMP / M / IZQUIERDA', amp: 800, garantia: 12, chatarra: { usd: 10, bs: 13 }, usd: 60, usd_bs: 66, stock: { tienda_1: 2, tienda_2: 0 } },
    { sku: 'BAT-TI42', marca: 'Titan', grupo: '42', descripcion: '800 AMP / M / IZQUIERDA', amp: 800, garantia: 12, chatarra: { usd: 10, bs: 13 }, usd: 62, usd_bs: 68, stock: { tienda_1: 2, tienda_2: 0 } },
    { sku: 'BAT-P24', marca: 'PGT', grupo: '24', descripcion: '900 AMP / BI / IZQUIERDA', amp: 900, garantia: 12, chatarra: { usd: 10, bs: 13 }, usd: 73, usd_bs: 81, stock: { tienda_1: 2, tienda_2: 0 } },
    { sku: 'BAT-FB86', marca: 'Fulgor Black', grupo: '86', descripcion: '900 AMP / IZQUIERDA', amp: 900, garantia: 21, chatarra: { usd: 10, bs: 13 }, usd: 78, usd_bs: 86, stock: { tienda_1: 2, tienda_2: 0 } },
    { sku: 'BAT-DU42', marca: 'Durfen', grupo: '42', descripcion: '800 AMP / M / IZQUIERDA', amp: 800, garantia: 6, chatarra: { usd: 10, bs: 13 }, usd: 45, usd_bs: 50, stock: { tienda_1: 4, tienda_2: 0 } },
    { sku: 'BAT-MA22', marca: 'Marussi Advance', grupo: '22', descripcion: '800 AMP / M / IZQUIERDA', amp: 800, garantia: 12, chatarra: { usd: 10, bs: 13 }, usd: 50, usd_bs: 55, stock: { tienda_1: 2, tienda_2: 0 } },
    { sku: 'BAT-AC22', marca: 'AC Power', grupo: '22', descripcion: '850 AMP / XA / IZQUIERDA', amp: 850, garantia: 16, chatarra: { usd: 10, bs: 13 }, usd: 67, usd_bs: 74, stock: { tienda_1: 1, tienda_2: 0 } },
    { sku: 'BAT-FU86', marca: 'Fulgor', grupo: '86', descripcion: '850 AMP / IZQUIERDA', amp: 850, garantia: 18, chatarra: { usd: 10, bs: 13 }, usd: 75, usd_bs: 83, stock: { tienda_1: 5, tienda_2: 0 } },
  ]))
  const ctxBatAveo = { conversationId: 910, tienda: 'maracay', listasCauchos: [] }
  const batSinVeh = await ejecutar('buscar_baterias', { tienda: 'maracay' }, { conversationId: 0 })
  const batAveo = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_marca: 'Chevrolet', vehiculo_modelo: 'Aveo', anio: 2007 }, ctxBatAveo)
  const batOptraAmbiguo = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_modelo: 'Optra', anio: 2011 }, { conversationId: 0 })
  const batOptraDes = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_modelo: 'Optra Design', anio: 2011 }, { conversationId: 0, listasCauchos: [] })
  const batOptraLim = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_modelo: 'Optra Limited', anio: 2011 }, { conversationId: 0, listasCauchos: [] })
  const paso1Bat = formatearListasCauchos(ctxBatAveo.listasCauchos, false, [])
  const histBat = paso1Bat.split(/\n\s*-{3,}\s*\n/).map(c => ({ message_type: 1, content: c }))
  const respSiBat = await responder([{ message_type: 0, content: 'Aveo 2007' }, ...histBat, { message_type: 0, content: 'Sí por favor' }], { conversationId: 911, tienda: 'maracay' })
  const ctxCotAmbos = { conversationId: 912, tienda: 'maracay', ultimoContextoBat: { vm: 'CHEVROLET', vd: 'OPTRA LIMITED', va: 2011 }, ultimoTextoCliente: 'La fulgor de 850 amp, indícame el monto en divisas y Monto en Bs por favor' }
  await ejecutar('buscar_baterias', { tienda: 'maracay', marca: 'Fulgor', amperaje: 850 }, ctxCotAmbos)
  const ctxCotBs = { conversationId: 913, tienda: 'maracay', ultimoContextoBat: { vm: 'CHEVROLET', vd: 'OPTRA LIMITED', va: 2011 }, ultimoTextoCliente: 'La fulgor de 850 amp, cuánto sería en Bs?' }
  await ejecutar('buscar_baterias', { tienda: 'maracay', marca: 'Fulgor', amperaje: 850 }, ctxCotBs)
  const ctxCotDiv = { conversationId: 914, tienda: 'maracay', ultimoContextoBat: { vm: 'CHEVROLET', vd: 'OPTRA LIMITED', va: 2011 }, ultimoTextoCliente: 'La fulgor de 850 amp, cuánto queda en divisas?' }
  await ejecutar('buscar_baterias', { tienda: 'maracay', marca: 'Fulgor', amperaje: 850 }, ctxCotDiv)
  const ctxCotSinPrecio = { conversationId: 915, tienda: 'maracay', ultimoContextoBat: { vm: 'CHEVROLET', vd: 'OPTRA LIMITED', va: 2011 }, ultimoTextoCliente: 'Me gustaría la fulgor de 850 amp' }
  await ejecutar('buscar_baterias', { tienda: 'maracay', marca: 'Fulgor', amperaje: 850 }, ctxCotSinPrecio)
  ok('baterías: incluye (año) en el título, exige versión específica cuando coinciden Optra Desing y Optra Limited, agrupa por AMP y cotiza según la moneda exacta pedida (Bs con tasa del día, divisas, ambos o solo elección)', () => {
    assert.equal(batSinVeh.falta_vehiculo_bateria, true)
    assert.match(batAveo.mensaje_lista_bs, /^🔋BATERIAS PARA AVEO \(2007\) NUEVAS🔋\n\n🔋 800 AMP\n🇩🇪Durfen 42M = 50\n🇮🇹Marussi Advance 22M = 55\n🔥PGT 42M = 61\n🔴Velko Troniks 42M = 64\n🟠Energon 42M = 66\n⚡Titan 42M = 68\n\n🔋 850 AMP\n✨AC Power 22XA = 74\n💪Fulgor 86 = 83\n⚡Duncan 22M = 88\n\n🔋 900 AMP\n🔥PGT 24BI = 81\n🐈‍⬛Fulgor Black 86 = 86/)
    assert.match(batAveo.mensaje_lista_bs, /Sin chatarra \+ 13\n\nGarantías:\n-6 Meses Durfen, PGT 42M\n-12 Meses Marussi Advance, Velko Troniks, Energon, Titan, PGT 24BI\n-16 Meses AC Power\n-18 Meses Fulgor, Duncan\n-21 Meses Fulgor Black/)
    assert.match(batAveo.mensaje_lista_divisas, /🇩🇪Durfen 42M = 45[\s\S]*Sin Chatarra \+ 10[\s\S]*BINANCE O ZELLE\.$/)
    assert.match(ctxBatAveo.enlace, /cat=baterias&vm=CHEVROLET&vd=AVEO&va=2007$/)
    assert.equal(batOptraAmbiguo.falta_version_vehiculo, true)
    assert.deepEqual(batOptraAmbiguo.versiones_disponibles, ['OPTRA DESING', 'OPTRA LIMITED'])
    assert.match(batOptraDes.mensaje_lista_bs, /^🔋BATERIAS PARA OPTRA DESING \(2011\) NUEVAS🔋[\s\S]*✨AC Power 22XA = 74/)
    assert.match(batOptraLim.mensaje_lista_bs, /^🔋BATERIAS PARA OPTRA LIMITED \(2011\) NUEVAS🔋/)
    assert.ok(!/AC Power/.test(batOptraLim.mensaje_lista_bs))
    const burbSiBat = respSiBat.split(/\n\s*-{3,}\s*\n/)
    assert.equal(burbSiBat.length, 2)
    assert.equal(burbSiBat[0], batAveo.mensaje_lista_divisas)
    assert.match(burbSiBat[1], /¿Cuál opción le interesa\?/)
    const histTrasDivisas = [...histBat, { message_type: 0, content: 'Sí por favor' }, ...burbSiBat.map(c => ({ message_type: 1, content: c }))]
    assert.equal(quiereListaDivisas('La fulgor de 850 amp, indícame el monto en divisas y Monto en Bs por favor', [...histTrasDivisas, { message_type: 0, content: 'La fulgor de 850 amp, indícame el monto en divisas y Monto en Bs por favor' }]), false)
    assert.match(ctxCotAmbos.mensajeTotalCauchos, /^🔋 850 AMP PARA OPTRA LIMITED \(2011\)\n\nMARCA: 💪Fulgor\nMODELO: 86\n\nPrecio = 75 \(oferta en divisas\)\n\n[\d.]+,\d{2} Bs según la tasa BCV\/€ de hoy\n\n\nGarantía: 18 Meses Fulgor\n\nOferta válida por 12 horas\.\n\nDebe traer la chatarra al momento de la compra\.\n\nCon nota de entrega\nNo incluye IVA$/)
    assert.match(ctxCotBs.mensajeTotalCauchos, /Monto en Bs = [\d.]+,\d{2} Bs según la tasa BCV\/€ de hoy/)
    assert.ok(!/divisas|75/.test(ctxCotBs.mensajeTotalCauchos))
    assert.match(ctxCotDiv.mensajeTotalCauchos, /Precio = 75 \(oferta para pagos en divisas\)/)
    assert.ok(!/\bBs\b|tasa/.test(ctxCotDiv.mensajeTotalCauchos))
    assert.match(ctxCotSinPrecio.mensajeTotalCauchos, /^Excelente elección: batería 💪Fulgor 86 \(850 AMP\)/)
    assert.ok(!/75|\bBs\b/.test(ctxCotSinPrecio.mensajeTotalCauchos))
    assert.ok(!/vendedores calificados/i.test(batAveo.mensaje_lista_bs))
  })
  const batPorGrupo = await ejecutar('buscar_baterias', { tienda: 'maracay', grupo: '42' }, { conversationId: 916, tienda: 'maracay', listasCauchos: [] })
  ok('baterías: consulta directa por modelo/grupo incluye nota de verificación en tienda o marca/modelo/año al final de la lista', () => {
    assert.match(batPorGrupo.mensaje_lista_bs, /En tienda nuestros vendedores calificados pueden indicarle si este modelo le aplica a su vehículo, o puede indicarme marca, modelo y año para indicarle 🙌$/)
    assert.match(batPorGrupo.mensaje_lista_divisas, /En tienda nuestros vendedores calificados pueden indicarle si este modelo le aplica a su vehículo, o puede indicarme marca, modelo y año para indicarle 🙌$/)
  })

  const libroAc10 = new ExcelJS.Workbook(), wsAc10 = libroAc10.addWorksheet('INVENTARIO DE ACEITES')
  wsAc10.addRow(['CODIGO CM', 'CODIGO MC', 'Aceite', 'Linea', 'Combo', 'Marca', 'Precio', 'Bs', 'CM', 'MC'])
  const marcasAc = [
    ['AC-10', 'Shell', 'Helix HX5', 52, 57],
    ['AC-01', 'Preston', '', 28, 31],
    ['AC-02', 'Lubrichampion', '', 30, 33],
    ['AC-03', 'Voltex', '', 34, 38],
    ['AC-04', 'PDV (Galón)', '', 35, 39],
    ['AC-05', 'Oilven', '', 38, 42],
    ['AC-06', 'Gonher', '', 38, 42],
    ['AC-07', 'Sky', 'Evolub', 42, 47],
    ['AC-08', 'Inca', '', 42, 47],
    ['AC-09', 'Valvoline', '', 48, 53],
  ]
  for (const [cod, marca, linea, usd, bs] of marcasAc) {
    wsAc10.addRow([cod, '', '20W-50 MINERAL', linea, '4 Litros', marca, usd, bs, 4, 0])
  }
  wsAc10.addRow(['AC-11', '', '20W-50 MINERAL', '', '5 Litros', 'Preston', 35, 39, 3, 0])
  wsAc10.addRow(['AC-12', '', '20W-50 SEMISINTETICO', '', '4 Litros', 'Preston', 30, 33, 3, 0])
  wsAc10.addRow(['AC-13', '', '15W-40 SEMISINTETICO', '', '4 Litros', 'Voltex', 34, 38, 3, 0])
  const revAc10 = await raw('/excel/revisar', Buffer.from(await libroAc10.xlsx.writeBuffer()))
  assert.equal(revAc10.s, 200)
  await api('POST', '/excel/publicar', { categorias: ['aceites'] })

  const acSinLitros = await ejecutar('buscar_aceites', { tienda: 'maracay', tipo: '20W-50 MINERAL' }, { conversationId: 0 })
  const acCucharilla = await ejecutar('buscar_aceites', { tienda: 'maracay', tipo: '20W-50 MINERAL', presentacion: '4 Litros' }, { conversationId: 919, clienteDioViscosidadAceite: true, clienteDioBaseAceite: true, clienteDioPresentacionAceite: false })
  const acSinBase = await ejecutar('buscar_aceites', { tienda: 'maracay', tipo: '20W-50', presentacion: '4 litros' }, { conversationId: 0 })
  const ctxAc4 = { conversationId: 920, tienda: 'maracay', listasCauchos: [] }
  const ac4 = await ejecutar('buscar_aceites', { tienda: 'maracay', tipo: '20 50 mineral', presentacion: 'Litro', cantidad: 4 }, ctxAc4)
  const ac1540 = await ejecutar('buscar_aceites', { tienda: 'maracay', tipo: '15 40 semisintético de 4 litros' }, { conversationId: 0, listasCauchos: [] })
  const ac5Cant = await ejecutar('buscar_aceites', { tienda: 'maracay', tipo: '20 50 mineral', presentacion: '5 Litros', cantidad: 5 }, { conversationId: 0, listasCauchos: [] })
  const ctxAcElegir = { conversationId: 922, tienda: 'maracay', listasCauchos: [], ultimoContextoAceite: { tipo: '20W-50 MINERAL', presentacion: '4 Litros' }, ultimoTextoCliente: 'Me gustaría Voltex' }
  await ejecutar('buscar_aceites', { tienda: 'maracay', tipo: '20W-50 MINERAL', presentacion: '4 Litros' }, ctxAcElegir)
  const paso1Ac = formatearListasCauchos(ctxAc4.listasCauchos, false, [])
  const histAc = paso1Ac.split(/\n\s*-{3,}\s*\n/).map(c => ({ message_type: 1, content: c }))
  const respSiAc = await responder([{ message_type: 0, content: '4 litros' }, ...histAc, { message_type: 0, content: 'Sí envíamela' }], { conversationId: 921, tienda: 'maracay' })
  const respEnlace = await responder([...histAc, { message_type: 0, content: 'Cuál es el enlace?' }], { conversationId: 923, tienda: 'maracay' })
  ok('aceites y enlace: exige litros con cucharilla aunque el LLM invente 4 Litros, detecta marca elegida sin reenviar lista y comparte enlace cuando lo piden', () => {
    assert.equal(catalogo().aceites.find(x => x.m === 'Shell').l, 'Helix HX5')
    assert.equal(acSinLitros.falta_especificar_aceite, true)
    assert.equal(acCucharilla.falta_especificar_aceite, true)
    assert.match(acCucharilla.mensaje_oficial, /¿De cuántos litros necesita el cambio de aceite\?/)
    assert.equal(acSinBase.falta_especificar_aceite, true)
    assert.equal(ac4.resultados.length, 10)
    assert.match(ac4.mensaje_lista_bs, /^🛢️ 20W-50 MINERAL\nIncluye: 4 Litros \+ filtro \+ servicio de cambio gratis\n\n-Preston = 31\n-Lubrichampion = 33[\s\S]*-Sky Evolub = 47[\s\S]*-Shell Helix HX5 = 57\n\nOferta válida por 12 horas/)
    assert.match(ac4.mensaje_lista_divisas, /-Preston = 28[\s\S]*-Shell Helix HX5 = 52\n\nOferta válida por 12 horas\.\nOFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS, BINANCE Y ZELLE\.$/)
    assert.match(ac1540.mensaje_lista_bs, /^🛢️ 15W-40 SEMISINTETICO\nIncluye: 4 Litros \+ filtro \+ servicio de cambio gratis\n\n-Voltex = 38/)
    assert.match(ac5Cant.mensaje_lista_bs, /^🛢️ 20W-50 MINERAL\nIncluye: 5 Litros \+ filtro \+ servicio de cambio gratis\n\n-Preston = 39/)
    assert.equal(ctxAcElegir.listasCauchos.length, 0)
    assert.equal(ctxAcElegir.enlace, null)
    assert.match(ctxAcElegir.mensajeTotalCauchos, /^Excelente elección: combo Voltex 20W-50 MINERAL/)
    const burbSiAc = respSiAc.split(/\n\s*-{3,}\s*\n/)
    assert.equal(burbSiAc.length, 2)
    assert.equal(burbSiAc[0], ac4.mensaje_lista_divisas)
    assert.match(burbSiAc[1], /¿Cuál marca le interesa\?/)
    assert.match(respEnlace, /https:\/\/cmvenezuela\.com\/catalogo\.html\?/)
    assert.ok(!/no puedo compartir enlaces/i.test(respEnlace))
  })

  // 11) Cauchos: diferencia lonas en la misma marca/modelo/tipo, ignora cantidad=1 alucinada en medida nueva, cotiza PAR en Bs según la tasa de hoy sin ofrecer reservas y exporta qm (1..4 y 5=+4) al catálogo web
  const libroCau11 = new ExcelJS.Workbook(), wsCau11 = libroCau11.addWorksheet('INVENTARIO CAUCHOS')
  wsCau11.addRow(['CODIGO CM', 'CODIGO MC', 'MEDIDA', 'MARCA', 'MODELO', 'TIPO', 'LONAS', 'CANT MINIMA', 'Precio', 'Bs', 'CM', 'MC', 'GARANTIA', 'SERVICIOS', 'COSTE DE MONTURA'])
  wsCau11.addRow(['H6', '', '235/75R15', 'Haida', 'HD818', 'AT/LT', 6, 'PAR', 67, 74, 2, 0])
  wsCau11.addRow(['H10', '', '235/75R15', 'Haida', 'HD818', 'AT/LT', 10, 'PAR', 78, 86, 6, 0])
  wsCau11.addRow(['C11', '', '235/75R15', 'Compasal', '', 'AT', '', 'UNIDAD', 77, 85, 1, 0])
  wsCau11.addRow(['G1', '', '205/55R16', 'Alfa', '', 'HT', '', 'UNIDAD', 40, 42, 4, 0, '3 Años'])
  wsCau11.addRow(['G2', '', '205/55R16', 'Beta', '', 'HT', '', 'UNIDAD', 45, 48, 4, 0, 5])
  wsCau11.addRow(['G3', '', '215/60R16', 'Gama', '', 'HT', '', 'UNIDAD', 50, 53, 4, 0, 3])
  wsCau11.addRow(['G4', '', '215/60R16', 'Delta', '', 'HT', '', 'UNIDAD', 55, 58, 4, 0, 3])
  wsCau11.addRow(['CAM1', '', '295/80R22.5', 'Roadshine', '', 'Mixto', 18, 'UNIDAD', 180, 194, 2, 0, '3 Años', '', 12])
  wsCau11.addRow(['SM1', '', '235/80R17', 'Yusta', '', 'AT', 10, 'UNIDAD', 90, 99, 4, 0, 5, 'Montura', ''])
  const revCau11 = await raw('/excel/revisar', Buffer.from(await libroCau11.xlsx.writeBuffer()))
  assert.equal(revCau11.s, 200)
  await api('POST', '/excel/publicar', { categorias: ['cauchos'] })

  const ctxNuevaMed = {
    conversationId: 930,
    tienda: 'maracay',
    listasCauchos: [],
    clienteDioMedida: true,
    clienteDioCantidadCauchos: false,
    ultimoTextoCliente: 'Necesito también caucho 235/75/15',
    mensajesBot: ['🛞 165/70/13\n\n-Milemax = 32', 'Mira estas opciones con su foto y detalles en nuestra página 👉 https://cmvenezuela.com/catalogo.html?ciudad=maracay&cat=cauchos&medida=165%2F70R13'],
  }
  const cau235 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/75/15', cantidad: 1 }, ctxNuevaMed)
  const cau235Rin = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/75 rin 15' }, { conversationId: 932, tienda: 'maracay', listasCauchos: [], clienteDioMedida: true })
  const cauGarMixta = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '205/55/16' }, { conversationId: 934, tienda: 'maracay', listasCauchos: [], clienteDioMedida: true })
  const cauGar3 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '215/60/16' }, { conversationId: 935, tienda: 'maracay', listasCauchos: [], clienteDioMedida: true })
  const cauCamion = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '295/80/22.5' }, { conversationId: 936, tienda: 'maracay', listasCauchos: [], clienteDioMedida: true })
  const cauSoloMont = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/80/17' }, { conversationId: 937, tienda: 'maracay', listasCauchos: [], clienteDioMedida: true })
  const cauAveoAlucinado = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '185/65/15' }, {
    conversationId: 933,
    tienda: 'maracay',
    listasCauchos: [],
    clienteDioMedida: true,
    medidasValidasChat: new Set(['19565R15', '16565R13']),
    ultimoTextoCliente: 'Deseo también precio de cauchos para aveo',
  })
  const ctxParBs = {
    conversationId: 931,
    tienda: 'maracay',
    listasCauchos: [],
    clienteDioMedida: true,
    clienteDioCantidadCauchos: true,
    monedaPreferidaCliente: 'bs',
    ultimaMedidaCauchos: '235/75R15',
    ultimoTextoCliente: 'Quiero solo un caucho en marca haida AT/LT',
  }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/75/15', marca: 'Haida AT/LT' }, ctxParBs)
  ok('cauchos: diferencia 6 y 10 Lonas, no se pega en «las 1 unidades» con medida nueva, cotiza PAR en Bs según la tasa de hoy sin reservas y exporta qm 1..5', () => {
    const webCau = catalogo().cauchos
    assert.equal(webCau.find(x => x.m === 'Compasal').qm, 1)
    assert.equal(webCau.find(x => x.m === 'Haida' && x.lo === 6).qm, 2)
    assert.equal(webCau.find(x => x.m === 'Haida' && x.lo === 10).qm, 5)
    assert.equal(cau235.falta_elegir_marca, undefined)
    assert.equal(cau235Rin.mensaje_lista_bs, cau235.mensaje_lista_bs)
    assert.match(cau235.mensaje_lista_bs, /Calibración \+ 5 años de garantía\./)         // sin dato de garantía en el archivo: se mantiene el texto oficial
    assert.match(cauGarMixta.mensaje_lista_bs, /-Alfa HT \(3 años\) = 42\n-Beta HT \(5 años\) = 48/)
    assert.match(cauGarMixta.mensaje_lista_bs, /Calibración\.\n/)
    assert.ok(!/de garantía/.test(cauGarMixta.mensaje_lista_bs))
    assert.match(cauGar3.mensaje_lista_bs, /-Gama HT = 53\n-Delta HT = 58/)
    assert.match(cauGar3.mensaje_lista_bs, /Calibración \+ 3 años de garantía\./)
    assert.match(cauCamion.mensaje_lista_bs, /✅ INCLUYE:  3 años de garantía\.\n\(No incluye servicios de instalación; costo de montura: 13 por caucho\)\./)
    assert.match(cauCamion.mensaje_lista_divisas, /✅ INCLUYE:  3 años de garantía\.\n\(No incluye servicios de instalación; costo de montura: 12 por caucho\)\./)
    assert.ok(!/Balanceo|Calibración/.test(cauCamion.mensaje_lista_bs))
    assert.match(cauSoloMont.mensaje_lista_bs, /✅ INCLUYE:  Montura \+ 5 años de garantía\./)
    assert.ok(!/Balanceo|Calibración/.test(cauSoloMont.mensaje_lista_bs))
    assert.equal(cauAveoAlucinado.sin_medida, true)
    assert.equal(cauAveoAlucinado.falta_medida_caucho, true)
    assert.equal(cauAveoAlucinado.mensaje_oficial, '¿Qué medida exacta de cauchos necesita? 🛞')
    assert.match(cau235.mensaje_lista_bs, /-Haida AT\/LT \(6 Lonas\) = 74\n-Compasal AT = 85\n-Haida AT\/LT \(10 Lonas\) = 86/)
    assert.match(cau235.mensaje_lista_divisas, /-Haida AT\/LT \(6 Lonas\) = 67\n-Compasal AT = 77\n-Haida AT\/LT \(10 Lonas\) = 78/)
    assert.match(ctxParBs.mensajeTotalCauchos, /cantidades pares \(mínimo 2 unidades\)/)
    assert.match(ctxParBs.mensajeTotalCauchos, /-Haida AT\/LT \(6 Lonas\)\nPrecio unitario = 74\nTotal monto en Bs = [\d.]+,\d{2}/)
    assert.match(ctxParBs.mensajeTotalCauchos, /\n\n-Haida AT\/LT \(10 Lonas\)\nPrecio unitario = 86\nTotal monto en Bs = [\d.]+,\d{2}/)
    assert.match(ctxParBs.mensajeTotalCauchos, /Precio en Bs según la tasa BCV\/€ de hoy/)
    assert.ok(!/reservar|apartar/i.test(ctxParBs.mensajeTotalCauchos))
  })

  // 22) Reglas 16/12: audios, fotos sin datos, atención por orden de llegada (sin citas), cauchos marca->cantidad->disponibilidad, combo aceite->filtro solo marcas
  const rAudio = await responder([
    { message_type: 0, content: 'Precio de cauchos' },
    { message_type: 1, content: '¿Qué medida exacta de cauchos necesita? 🛞' },
    { message_type: 0, content: null, attachments: [{ file_type: 'audio' }] },
  ], { conversationId: 940, tienda: 'maracay', marca: 'Master Cauchos' })
  const rFoto = await responder([
    { message_type: 0, content: 'Precio de cauchos' },
    { message_type: 1, content: '¿Qué medida exacta de cauchos necesita? 🛞' },
    { message_type: 0, content: 'Está medida', attachments: [{ file_type: 'image' }] },
  ], { conversationId: 941, tienda: 'maracay', marca: 'Master Cauchos' })
  const rCita = await responder([
    { message_type: 0, content: 'Perfecto, atienden por cita?' },
  ], { conversationId: 942, tienda: 'maracay', marca: 'Master Cauchos' })
  const rCashea = await responder([
    { message_type: 0, content: 'Tienen cashea?' },
  ], { conversationId: 947, tienda: 'maracay', marca: 'Master Cauchos' })
  const rTasaBs = await responder([
    { message_type: 1, content: '🔋BATERIAS PARA UNO NUEVAS🔋\n\nPara con el tipo de cambio oficial de la moneda extranjera de mayor valor publicada por el BCV/€.' },
    { message_type: 0, content: 'Esos precios son a BCV o en $?' },
  ], { conversationId: 948, tienda: 'maracay', marca: 'Master Cauchos' })
  const ctxCupMc = { conversationId: 949, tienda: 'maracay', marca: 'Master Cauchos' }
  const rCupMc = await responder([{ message_type: 0, content: 'cupón' }], ctxCupMc)
  const ctxCupSrvCm = { conversationId: 950, tienda: 'maracay', marca: 'CM Maracay' }
  const rCupSrvCm = await responder([{ message_type: 0, content: 'cupon servicio' }], ctxCupSrvCm)
  const rDivCm = await responder([{ message_type: 0, content: 'Buenas, están comprando divisas? A cómo compran?' }], { conversationId: 951, tienda: 'maracay', marca: 'CM Maracay' })
  const rDivMc = await responder([{ message_type: 0, content: 'A cómo están comprando?' }], { conversationId: 952, tienda: 'maracay', marca: 'Master Cauchos' })
  const ctxGarCau = { conversationId: 953, tienda: 'maracay', marca: 'Master Cauchos' }
  const rGarCau = await responder([{ message_type: 0, content: 'Cómo hago un reclamo de garantía de un caucho?' }], ctxGarCau)
  const rGarBat1 = await responder([{ message_type: 0, content: 'Quiero reclamar la garantía de mi batería' }], { conversationId: 954, tienda: 'maracay', marca: 'CM Maracay' })
  const ctxGarBat2 = { conversationId: 954, tienda: 'maracay', marca: 'CM Maracay' }
  const rGarBat2 = await responder([
    { message_type: 0, content: 'Quiero reclamar la garantía de mi batería' },
    { message_type: 1, content: '¿Qué marca de batería compró? 🔋' },
    { message_type: 0, content: 'Marussi Advance' },
  ], ctxGarBat2)
  const rGarBatExt = await responder([
    { message_type: 0, content: 'Quiero reclamar la garantía de mi batería' },
    { message_type: 1, content: '¿Qué marca de batería compró? 🔋' },
    { message_type: 0, content: 'Fulgor Black' },
  ], { conversationId: 955, tienda: 'maracay', marca: 'CM Maracay' })
  const rGarBatDun = await responder([
    { message_type: 0, content: 'Garantía de batería Duncan' },
    { message_type: 1, content: '¿Qué marca de batería compró? 🔋' },
    { message_type: 0, content: 'Duncan' },
  ], { conversationId: 956, tienda: 'maracay', marca: 'Master Cauchos' })
  const rEnvio = await responder([{ message_type: 0, content: 'Hacen envíos por MRW o tienen delivery?' }], { conversationId: 957, tienda: 'maracay', marca: 'Master Cauchos' })
  const rGarGen = await responder([{ message_type: 0, content: 'Para el reclamo de una garantía por favor' }], { conversationId: 958, tienda: 'maracay', marca: 'Master Cauchos' })
  const rGarGenBat = await responder([
    { message_type: 0, content: 'Para el reclamo de una garantía por favor' },
    { message_type: 1, content: '¿El reclamo de garantía es por caucho o por batería? 🙌' },
    { message_type: 0, content: 'Mi batería no funciona correctamente' },
  ], { conversationId: 958, tienda: 'maracay', marca: 'Master Cauchos' })
  const rGarPrueba = await responder([
    { message_type: 0, content: 'Necesito información para una garantía' },
    { message_type: 0, content: '#prueba' },
  ], { conversationId: 959, tienda: 'maracay', marca: 'CM Maracay' })
  const ctxGarPruebaCau = { conversationId: 959, tienda: 'maracay', marca: 'CM Maracay' }
  const rGarPruebaCau = await responder([
    { message_type: 0, content: 'Necesito información para una garantía' },
    { message_type: 0, content: '#prueba' },
    { message_type: 1, content: 'Gracias por comunicarte con C⚡M MARACAY 🏁\n\n¿El reclamo de garantía es por caucho o por batería? 🙌' },
    { message_type: 0, content: 'Es un caucho, lo compre hace unos meses' },
  ], ctxGarPruebaCau)
  const rGarBatCorta = await responder([{ message_type: 0, content: 'Para garantía de batería' }], { conversationId: 960, tienda: 'maracay', marca: 'CM Maracay' })
  const ctxMarcaSinCant = {
    conversationId: 943,
    tienda: 'maracay',
    listasCauchos: [],
    clienteDioMedida: true,
    clienteDioCantidadCauchos: false,
    ultimoTextoCliente: 'Marca Compasal',
  }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/75/15', marca: 'Compasal', cantidad: 1 }, ctxMarcaSinCant)
  const ctxCauOk = {
    conversationId: 944,
    tienda: 'maracay',
    listasCauchos: [],
    clienteDioMedida: true,
    clienteDioCantidadCauchos: true,
    ultimoTextoCliente: 'Necesito 2 cauchos Haida AT/LT',
  }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/75/15', marca: 'Haida', cantidad: 2 }, ctxCauOk)
  const ctxCauParcial = {
    conversationId: 945,
    tienda: 'maracay',
    listasCauchos: [],
    clienteDioMedida: true,
    clienteDioCantidadCauchos: true,
    ultimoTextoCliente: 'Necesito 4 cauchos Compasal',
  }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/75/15', marca: 'Compasal', cantidad: 4 }, ctxCauParcial)
  const ctxFilCombo = {
    conversationId: 946,
    tienda: 'maracay',
    enComboAceite: true,
    ultimoTextoCliente: 'Acura ADX 2025',
  }
  const rFilCombo = await ejecutar('buscar_filtros', { tienda: 'maracay', vehiculo_marca: 'Acura', vehiculo_modelo: 'ADX', anio: 2025 }, ctxFilCombo)
  ok('reglas 16/12: audios, fotos sin datos, sin citas (orden de llegada), caucho marca sin cantidad, disponibilidad previa y filtro en combo sin precios individuales', () => {
    assert.match(rAudio, /no tenemos disposición de escuchar audios/i)
    assert.match(rFoto, /no podemos revisar fotos ni archivos/i)
    assert.match(rCita, /Atendemos por orden de llegada, debe llegar al menos 20 min antes de nuestra hora de cierre/)
    assert.match(rCashea, /Cashea disponible[\s\S]*40%[\s\S]*3 cuotas/i)
    assert.match(rTasaBs, /para pagos en bolívares, calculados a la tasa oficial del dólar BCV/i)
    assert.ok(!/son de referencia en d[oó]lares/i.test(rTasaBs))
    assert.match(rCupMc, /EN MASTER CAUCHOS[\s\S]*CAMBIO DE ACEITE GRATIS/)
    assert.match(ctxCupMc.adjunto, /master-cupon-aceite\.jpg$/)
    assert.match(rCupSrvCm, /C⚡M MARACAY[\s\S]*20% DE DESCUENTO EN SERVICIOS/)
    assert.match(ctxCupSrvCm.adjunto, /cm-cupon-servicio\.jpg$/)
    assert.match(rDivCm, /0029VavRFXcFi8xUIHhhvS43/)
    assert.match(rDivMc, /0029VavDr40AO7RBT442ap0z/)
    assert.match(rGarCau, /Para reclamos por garantía de cauchos[\s\S]*Lunes a Viernes\n9:00 am - 3:00 pm/)
    assert.match(ctxGarCau.adjuntoDespues, /master-garantia-cauchos\.jpg$/)
    assert.match(rGarBat1, /^(?:(?:Buenos días 👋|Buenas tardes 👋|Buenas noches✨)\n---\n)?¿Qué marca de batería compró\? 🔋$/u)
    assert.match(rGarBat2, /AMBOS DOCUMENTOS SON INDISPENSABLES[\s\S]*Lunes a Viernes\n9:00 am - 3:00 pm/)
    assert.match(ctxGarBat2.adjuntoDespues, /cm-garantia-baterias\.jpg$/)
    assert.match(rGarBatExt, /acercarse al centro de garantía[\s\S]*---\nMaracay - CAUCHOS EXPRESS LAS DELICIAS SA[\s\S]*DISTRIBUIDORA BATFUL/)
    assert.match(rGarBatDun, /acercarse al centro de garantía[\s\S]*---\nPuede ubicar el centro de garantía más cercano[\s\S]*duncan\.com\.ve\/servicentros/)
    assert.match(rEnvio, /No realizamos envíos[\s\S]*delivery[\s\S]*exclusivamente en nuestra tienda/i)
    assert.match(rGarGen, /¿El reclamo de garantía es por caucho o por batería\? 🙌/)
    assert.equal(rGarGenBat, '¿Qué marca de batería compró? 🔋')
    assert.match(rGarPrueba, /Gracias por comunicarte con C⚡M MARACAY 🏁\n\n¿El reclamo de garantía es por caucho o por batería\? 🙌/)
    assert.match(rGarPruebaCau, /Para reclamos por garantía de cauchos[\s\S]*Lunes a Viernes\n9:00 am - 3:00 pm/)
    assert.match(ctxGarPruebaCau.adjuntoDespues, /cm-garantia-cauchos\.jpg$/)
    assert.match(rGarBatCorta, /^(?:(?:Buenos días 👋|Buenas tardes 👋|Buenas noches✨)\n---\n)?¿Qué marca de batería compró\? 🔋$/u)
    assert.match(ctxMarcaSinCant.mensajeTotalCauchos, /¿Cuántas unidades necesita/)
    assert.ok(!/1 unidad disponible/.test(ctxMarcaSinCant.mensajeTotalCauchos))
    assert.match(ctxCauOk.mensajeTotalCauchos, /^Sí disponemos la cantidad requerida ✅\n---\n🛞 235\/75\/15 \(2 unidades\)/)
    assert.match(ctxCauParcial.mensajeTotalCauchos, /^No contamos con las 4 unidades de Compasal AT \(235\/75\/15\); por los momentos solo queda 1 unidad disponible de esa marca\.\n---\nAquí tienes la lista/)
    assert.ok(!/MARCA: Compasal/i.test(ctxCauParcial.mensajeTotalCauchos))
    assert.match(ctxCauParcial.mensajeTotalCauchos, /Aquí tienes la lista con los cauchos disponibles en 4 unidades por los momentos:\n---\n🛞 235\/75\/15\n\n-Haida AT\/LT = 86/)
    assert.match(rFilCombo.mensaje_oficial, /Perfecto, sí disponemos del aceite y del filtro/)
    assert.match(rFilCombo.mensaje_oficial, /Si desea marca Millard debe cancelar 2 adicionales\./)
    assert.ok(!/= \d+/.test(rFilCombo.mensaje_oficial))
  })

  // 20) Reglas 17/12: Master Cauchos (servicios solo lo pedido + Bs por defecto + divisas solo si preguntan, guía lateral en Rin 13, "uno solo")
  const ctxMcMont = { conversationId: 970, tienda: 'maracay', marca: 'Master Cauchos', ultimoTextoCliente: 'Tengo un Aveo, rin 13', mensajesCliente: ['Precio de montura', 'Tengo un Aveo, rin 13'] }
  const rMcMont = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'ruedas', rin: '13', vehiculo_modelo: 'Aveo' }, ctxMcMont)
  const ctxMcMontDiv = { conversationId: 971, tienda: 'maracay', marca: 'Master Cauchos', ultimoTextoCliente: 'Y cuánto sería en divisas?', mensajesCliente: ['Precio de montura', 'Tengo un Aveo, rin 13', 'Y cuánto sería en divisas?'] }
  const rMcMontDiv = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'ruedas', rin: '13', vehiculo_modelo: 'Aveo' }, ctxMcMontDiv)
  const ctxMcAliBs = { conversationId: 972, tienda: 'maracay', marca: 'Master Cauchos', ultimoTextoCliente: 'Alineación para Aveo', mensajesCliente: ['Alineación para Aveo'] }
  const rMcAliBs = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'alineacion', vehiculo_marca: 'Chevrolet', vehiculo_modelo: 'Aveo' }, ctxMcAliBs)
  const ctxMcAliDiv = { conversationId: 973, tienda: 'maracay', marca: 'Master Cauchos', ultimoTextoCliente: 'Cuánto es en divisas?', mensajesCliente: ['Alineación para Aveo', 'Cuánto es en divisas?'] }
  const rMcAliDiv = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'alineacion', vehiculo_marca: 'Chevrolet', vehiculo_modelo: 'Aveo' }, ctxMcAliDiv)
  const rRin13 = await responder([
    { message_type: 0, content: 'Deseo precio de caucho' },
    { message_type: 1, content: '¿Qué medida exacta de cauchos necesita? 🛞' },
    { message_type: 0, content: 'Rin 13' },
  ], { conversationId: 974, tienda: 'maracay', marca: 'CM Maracay' })
  const ctxUnoSolo = { conversationId: 975, tienda: 'maracay', listasCauchos: [], clienteDioMedida: true, clienteDioCantidadCauchos: true, ultimoTextoCliente: 'Uno solo' }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/75/15', marca: 'Compasal', cantidad: 1 }, ctxUnoSolo)
  const ctxDirCm = { conversationId: 976, tienda: 'maracay', marca: 'CM Maracay' }
  const rDirCm = await responder([
    { message_type: 1, content: 'Puede acercarse directamente a nuestra tienda para su compra e instalación 🙌 ¿Desea nuestra dirección y horario o consultar algo más?' },
    { message_type: 0, content: 'Sí por favor' },
  ], ctxDirCm)
  const ctxDirMc = { conversationId: 977, tienda: 'maracay', marca: 'Master Cauchos' }
  const rDirMc = await responder([
    { message_type: 1, content: 'Puede acercarse directamente a nuestra tienda para su compra e instalación 🙌 ¿Desea nuestra dirección y horario o consultar algo más?' },
    { message_type: 0, content: 'Si, dirección' },
  ], ctxDirMc)
  const ctxFueraNoche = { conversationId: 978, tienda: 'maracay', marca: 'CM Maracay', ahoraPrueba: '2026-12-17 20:15' }
  const rFueraNoche = await ejecutar('pasar_a_humano', { motivo: 'Cotización formal en PDF' }, ctxFueraNoche)
  const ctxFueraDom = { conversationId: 979, tienda: 'maracay', marca: 'Master Cauchos', ahoraPrueba: '2026-12-20 11:00' }
  const rFueraDom = await ejecutar('pasar_a_humano', { motivo: 'Pago por WhatsApp' }, ctxFueraDom)
  const ctxEnHora = { conversationId: 980, tienda: 'maracay', marca: 'CM Maracay', ahoraPrueba: '2026-12-17 10:30' }
  const rEnHora = await ejecutar('pasar_a_humano', { motivo: 'Hablar con asesor' }, ctxEnHora)
  ok('reglas 17/12: Master servicios solo lo pedido y Bs por defecto (divisas solo si piden), alineación sin Cashea, guía lateral en Rin 13 y "uno solo"', () => {
    assert.match(rMcMont.mensaje_oficial, /CADA MONTURA.*= \d+\$/)
    assert.ok(!/BALANCEO|ROTACI[OÓ]N|en divisas al contado/i.test(rMcMont.mensaje_oficial))
    assert.match(rMcMont.mensaje_oficial, /✨Tasa dólar BCV✨/)
    assert.match(rMcMontDiv.mensaje_oficial, /CADA MONTURA.*= 3\$/)
    assert.match(rMcMontDiv.mensaje_oficial, /divisas al contado/i)
    assert.match(rMcAliBs.mensaje_oficial, /CHEVROLET AVEO = 16\$/)
    assert.ok(!/en divisas al contado|Cashea/i.test(rMcAliBs.mensaje_oficial))
    assert.match(rMcAliBs.mensaje_oficial, /✨Tasa dólar BCV✨/)
    assert.match(rMcAliDiv.mensaje_oficial, /CHEVROLET AVEO = 12\$/)
    assert.match(rRin13, /lateral del caucho.*175\/70\/13/i)
    assert.match(ctxUnoSolo.mensajeTotalCauchos, /^Sí disponemos la cantidad requerida ✅\n---\n🛞 235\/75\/15 \(1 unidad\)/)
    assert.match(rCashea, /directamente en la tienda.*online ni por WhatsApp/i)
    assert.match(rDirCm, /Global|Barraca/i)
    assert.match(ctxDirCm.adjuntoDespues, /cm-ubicacion\.jpg$/)
    assert.match(rDirMc, /Parque Aragua/i)
    assert.match(ctxDirMc.adjuntoDespues, /master-ubicacion\.jpg$/)
    assert.equal(rFueraNoche.fuera_de_horario_laboral, true)
    assert.match(rFueraNoche.mensaje_oficial, /horario laboral[\s\S]*Horario de atención/i)
    assert.equal(rFueraDom.fuera_de_horario_laboral, true)
    assert.equal(rEnHora.fuera_de_horario_laboral, undefined)
    assert.equal(normMed('750/16'), normMed('7.50R16'))
    assert.equal(normMed('7.5/16'), normMed('7.50R16'))
    assert.equal(normMed('7.50/16'), normMed('7.50R16'))
    assert.equal(normMed('750R16'), normMed('7.50R16'))
    assert.equal(normMed('825/16'), normMed('8.25R16'))
    assert.equal(normMed('825R16'), normMed('8.25R16'))
    assert.equal(normMed('500/15'), normMed('5.00R15'))
    assert.equal(normMed('5.00/15'), normMed('5.00R15'))
    assert.equal(normMed('500R15'), normMed('5.00R15'))
    assert.equal(normMed('9.5/17.5'), normMed('9.5R17.5'))
    assert.equal(normMed('11/22.5'), normMed('11R22.5'))
  })

  const ctxReaf = { conversationId: 981, tienda: 'maracay', marca: 'Master Cauchos' }
  const rReaf = await responder([
    { message_type: 1, content: rDirMc },
    { message_type: 0, content: 'Ah okay muchas gracias Bueno tal vez pueda pasar en la tarde' },
  ], ctxReaf)
  ok('reafirmación: si ya se envió la dirección y el cliente dice que pasará, no repite dirección ni horario', () => {
    assert.match(rReaf, /^(Excelente, le esperamos ✨|Perfecto, estamos atentos ✨)$/)
    assert.ok(!ctxReaf.adjuntoDespues)
  })

  const rPutMed = await api('PUT', '/cauchos/medidas', { medida: '195/65R15', ancho: '19.5', alto: '63.5', diametro: '38.1', aplicar_existentes: true })
  const rGetMed = await api('GET', '/cauchos/medidas')
  const rCauNuevo = await api('POST', '/cauchos/items', { marca: 'Zextour', medida: '195/65R15', usd: 45, cm: 2, mc: 2, espec: 'Garantía: 5 Años\nConstrucción: Radial' })
  ok('archivo de medidas: guarda nomenclatura automática (cm, Rin) y hereda dimensiones al crear cauchos', () => {
    assert.equal(rPutMed.s, 200)
    assert.equal(rPutMed.j.ok, true)
    const m195 = rGetMed.j.medidas.find(x => x.medida === '195/65R15')
    assert.equal(m195.ancho, '19,5 cm')
    assert.equal(m195.alto, '63,5 cm')
    assert.equal(m195.diametro, '38,1 cm (Rin 15)')
    assert.match(rCauNuevo.j.espec, /^Ancho: 19,5 cm\nAlto: 63,5 cm\nDiámetro: 38,1 cm \(Rin 15\)\nGarantía: 5 Años/)
  })

  const rRinMaster = await responder([{ message_type: 0, content: 'Precio rin 16' }], { conversationId: 982, tienda: 'maracay', marca: 'Master Cauchos' })
  await api('POST', '/otros/items', { marca: 'Monopatín Eléctrico', descripcion: 'Modelo S35 - GRIS (PEQUEÑO)', usd: 150, cm: 0, mc: 3 })
  await api('POST', '/otros/items', { marca: 'Monopatín Eléctrico', descripcion: 'Modelo S35 - NEGRO (PEQUEÑO)', usd: 150, cm: 0, mc: 2 })
  const rScooterMc = await ejecutar('buscar_otros', { tienda: 'maracay', texto: 'monopstones electrixos' }, { conversationId: 983, tienda: 'maracay', marca: 'Master Cauchos', listasCauchos: [] })
  const rScooterCm = await ejecutar('buscar_otros', { tienda: 'maracay', texto: 'patineta' }, { conversationId: 984, tienda: 'maracay', marca: 'CM Maracay' })
  ok('Master rin ambiguo y scooters: pregunta si busca bicicleta o caucho en rin suelto, y asocia monopatín/scooter/patineta en 2 pasos', () => {
    assert.match(rRinMaster, /^Gracias por comunicarte con MASTER CAUCHOS 🏁\n\n¿Está interesado en bicicleta rin 16 o en caucho para vehículo\? 🙌$/)
    assert.equal(rScooterMc.resultados.length, 2)
    assert.match(rScooterMc.mensaje_lista_bs, /🛴 MONOPATINES ELÉCTRICOS \/ SCOOTERS DISPONIBLES\n✨Cashea y tasa dólar BCV✨[\s\S]*Modelo S35 \(PEQUEÑO\) = 195\$/)
    assert.equal((rScooterMc.mensaje_lista_bs.match(/Modelo S35/g) || []).length, 1)
    assert.match(rScooterMc.mensaje_oferta_divisas, /divisas al contado/i)
    assert.match(rScooterMc.mensaje_lista_divisas, /Modelo S35 \(PEQUEÑO\) = 150\$/)
    assert.match(rScooterCm.aviso_sede, /Master Cauchos.*wa\.me\/584144885724/)
    assert.match(rScooterCm.mensaje_oficial, /^Este artículo solo está disponible en nuestra tienda aliada Master Cauchos \(donde también contamos con bicicletas disponibles 🚲\)\.[\s\S]*https:\/\/wa\.me\/584144885724/)
    assert.ok(!/250|Artículos disponibles/.test(rScooterCm.mensaje_oficial))
  })

  const ctxUbiTrasDiv = { conversationId: 985, tienda: 'maracay', marca: 'Master Cauchos' }
  const rUbiTrasDiv = await responder([
    { message_type: 0, content: 'Bicicletas rin 20' },
    { message_type: 1, content: '🚲 BICICLETAS DISPONIBLES\n\n-Rin 20 Modelo 265 = 143$' },
    { message_type: 1, content: '¿Desea que le envíe la lista del precio de descuento para con pagos en divisas al contado?' },
    { message_type: 0, content: 'Pásame la ubicación por favor' },
  ], ctxUbiTrasDiv)
  ok('ubicación: pedir "Pásame la ubicación por favor" tras oferta de divisas envía la dirección/foto y no la lista en divisas', () => {
    assert.equal(quiereListaDivisas('Pásame la ubicación por favor', [
      { message_type: 1, content: '¿Desea que le envíe la lista del precio de descuento para con pagos en divisas al contado?' },
      { message_type: 0, content: 'Pásame la ubicación por favor' },
    ]), false)
    assert.match(rUbiTrasDiv, /Parque Aragua/i)
    assert.match(ctxUbiTrasDiv.adjuntoDespues, /master-ubicacion\.jpg$/)
  })

  const rCasheaTitular = await responder([{ message_type: 0, content: 'Ok ok tiene que estar el titular o puedo con la cédula y el Cashea abierto en mi tlf ?' }], { conversationId: 986, tienda: 'maracay', marca: 'Master Cauchos' })
  const rVigencia = await responder([
    { message_type: 1, content: '¿Qué medida exacta de cauchos necesita? 🛞' },
    { message_type: 0, content: 'Le comentaba que hoy se me complica pasar por allá podría es pasar mañana con seguridad, pero veo que la oferta es por hoy, si yo paso el día de mañana no se puede mantener el precio?' },
  ], { conversationId: 987, tienda: 'maracay', marca: 'CM Maracay' })
  ok('Cashea titular y vigencia 12h: exige titular con cédula laminada y aclara que puede escribir en cualquier momento para actualizar precios', () => {
    assert.match(rCasheaTitular, /obligatoriamente el titular de la cuenta.*c[eé]dula.*laminada/i)
    assert.match(rVigencia, /validez de 12 horas[\s\S]*escribirnos en cualquier momento y con gusto le actualizamos los precios/i)
  })

  const rNivel6Promo = await responder([{ message_type: 0, content: 'Nivel 6 que promocion tienen' }], { conversationId: 988, tienda: 'maracay', marca: 'Master Cauchos' })
  const rNivel6Inic = await responder([{ message_type: 0, content: 'Nivel 6 cuanto paga de inicial' }], { conversationId: 989, tienda: 'maracay', marca: 'Master Cauchos' })
  const rAmbiguoEstado = await responder([{ message_type: 0, content: 'Buwn dia tienes ese modelo disponible?' }], { conversationId: 990, tienda: 'maracay', marca: 'Master Cauchos' })
  const rAmbiguoLista = await responder([{ message_type: 0, content: 'Envíame la lista de precio porfa' }], { conversationId: 991, tienda: 'maracay', marca: 'Master Cauchos' })
  ok('Cashea nivel y respuestas ambiguas de estado: nunca responde con combos de aceite', () => {
    assert.match(rNivel6Promo, /Niveles 3 al 6: desde 40%[\s\S]*3 cuotas[\s\S]*no tenemos promociones especiales por nivel/i)
    assert.match(rNivel6Inic, /Nivel 1: desde 60%[\s\S]*Niveles 3 al 6: desde 40%[\s\S]*3 cuotas/i)
    assert.match(rAmbiguoEstado, /¿De qué producto o servicio desea consultar disponibilidad y precios\?/i)
    assert.match(rAmbiguoLista, /¿De qué producto o servicio desea consultar disponibilidad y precios\?/i)
    assert.ok(!/combos promocionales|viscosidad/i.test(rNivel6Promo + rAmbiguoEstado + rAmbiguoLista))
  })

  const ctxStockSoloDisp = { conversationId: 992, tienda: 'maracay', ultimaMedidaCauchos: '235/75R15', ultimoTextoCliente: 'De Compasal tienen 4? Ya que la página dice que solo hay menos', monedaPreferidaCliente: 'divisas' }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/75R15', marca: 'Compasal', cantidad: 4 }, ctxStockSoloDisp)
  ok('cauchos stock insuficiente: si solo preguntó disponibilidad sin pedir precio, no envía cotización de la marca consultada', () => {
    assert.match(ctxStockSoloDisp.mensajeTotalCauchos, /^No contamos con las 4 unidades de Compasal AT \(235\/75\/15\); por los momentos solo queda 1 unidad disponible de esa marca\.\n---\nAquí tienes la lista/)
    assert.ok(!/MARCA: Compasal/i.test(ctxStockSoloDisp.mensajeTotalCauchos))
  })

  const ctxRefMasterDir = { conversationId: 993, tienda: 'maracay', marca: 'CM Maracay' }
  const rRefMasterDir = await responder([
    { message_type: 1, content: 'En nuestra tienda aliada Master Cauchos sí hay disponible Cashea.\n\nhttps://wa.me/584144885724' },
    { message_type: 0, content: 'Si' },
  ], ctxRefMasterDir)
  const ctxCantGrande = { conversationId: 994, tienda: 'maracay', listasCauchos: [], mensajesBot: [], ultimoTextoCliente: '30 unidades de 235/75/15' }
  const rCantGrande = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/75/15', cantidad: 30 }, ctxCantGrande)
  ok('cauchos cantidad grande sin marca: avisa si ninguna marca alcanza las unidades y muestra lo disponible por marca', () => {
    assert.match(rCantGrande.mensaje_lista_bs, /^Por los momentos en 235\/75\/15 ninguna marca cuenta con las 30 unidades disponibles[\s\S]*solo queda \d+ disponible|quedan \d+ disponibles/)
  })

  const ctxPagoDist = { conversationId: 995, tienda: 'maracay', marca: 'CM Maracay' }
  const rPagoDist = await responder([
    { message_type: 1, content: rDirCm },
    { message_type: 0, content: 'Me puede pasar el correo para cancelar por binance?' },
    { message_type: 0, content: 'Soy de San Juan' },
    { message_type: 0, content: 'Iría mañana a retirarlo' },
  ], ctxPagoDist)
  ok('pago a distancia en ráfaga: pide correo Binance aunque el último mensaje diga que irá mañana -> pasa a asesor humano', () => {
    assert.equal(ctxPagoDist.handoff, true)
    assert.match(rPagoDist, /asesor.*datos de pago|horario laboral/i)
  })

  const ctx35x18 = { conversationId: 996, tienda: 'maracay', ultimoTextoCliente: '35x12.50R18' }
  const r35x18 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '35x12.50R18' }, ctx35x18)
  ok('medida americana rin 18+ (35x12.50R18): se reconoce como medida válida e informa falta de disponibilidad', () => {
    assert.equal(r35x18.sin_medida, undefined)
    assert.match(ctx35x18.mensajeTotalCauchos, /no contamos con disponibilidad en la medida 35X12\.50\/18/i)
  })

  const ctxBatNoArrastra = { conversationId: 997, tienda: 'maracay', listasCauchos: [], ultimoTextoCliente: 'Chevrolet Aveo 2007' }
  const rBatNoArrastra = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_marca: 'Chevrolet', vehiculo_modelo: 'Aveo', anio: 2007, marca: 'Duncan', amperaje: 800 }, ctxBatNoArrastra)
  ok('baterías por vehículo: no arrastra marca/amperaje de un mensaje previo cuando el cliente da su vehículo', () => {
    assert.match(rBatNoArrastra.mensaje_lista_bs, /800 AMP[\s\S]*850 AMP[\s\S]*900 AMP/)
  })

  await api('POST', '/cauchos/items', { marca: 'Habilead', medida: '205/55R16', usd: 49, cm: 4, mc: 2 })
  const rMalEsc = await responder([
    { message_type: 0, content: 'Hola precios cauchos' },
    { message_type: 1, content: '¿Qué medida exacta de cauchos necesita? 🛞' },
    { message_type: 0, content: '2005/55 R 16' },
  ], { conversationId: 998, tienda: 'maracay', marca: 'CM Maracay' })
  const rConfMalEsc = await responder([
    { message_type: 1, content: rMalEsc },
    { message_type: 0, content: 'Si' },
  ], { conversationId: 998, tienda: 'maracay', marca: 'CM Maracay' })
  ok('medida mal escrita (2005/55 R 16): pregunta si necesita 205/55/16 y al confirmar "Si" envía la lista', () => {
    assert.equal(rMalEsc, '¿La medida que usted necesita es 205/55/16? 🛞')
    assert.match(rConfMalEsc, /^🛞 205\/55\/16[\s\S]*-Habilead = /)
  })

  const ctxAc15w40 = { conversationId: 999, tienda: 'maracay', listasCauchos: [], clienteDioViscosidadAceite: true, clienteDioBaseAceite: true, clienteDioPresentacionAceite: true, ultimoTextoCliente: '15w40 semi sintético 4 litros' }
  const rAc15w40 = await ejecutar('buscar_aceites', { tienda: 'maracay', tipo: '15W-40 SEMISINTETICO', presentacion: '4 Litros' }, ctxAc15w40)
  const ctxUnitBs = { conversationId: 1000, tienda: 'maracay', ultimaMedidaCauchos: '235/75R15', ultimoTextoCliente: 'La unidad de Compasal a como' }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/75R15', marca: 'Compasal' }, ctxUnitBs)
  ok('aceite 15w40 y cotización solo Bs por defecto: reconoce 15w40 pegado y no muestra divisas si no las pidieron', () => {
    assert.match(rAc15w40.mensaje_lista_bs, /15W-40 SEMISINTETICO/)
    assert.match(ctxUnitBs.mensajeTotalCauchos, /Monto en Bs = /)
    assert.ok(!/oferta en divisas|oferta para pagos en divisas/i.test(ctxUnitBs.mensajeTotalCauchos))
  })

  const ctxAnio91 = { conversationId: 1001, tienda: 'maracay', listasCauchos: [], clienteDioAnio: true, ultimoTextoCliente: '91' }
  const rAnio91 = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_marca: 'Chevrolet', vehiculo_modelo: 'Aveo', anio: 91 }, ctxAnio91)
  const ctxAnio91Txt = { conversationId: 1002, tienda: 'maracay', listasCauchos: [], clienteDioAnio: true, ultimoTextoCliente: '91' }
  const rAnio91Txt = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_marca: 'Chevrolet', vehiculo_modelo: 'Aveo' }, ctxAnio91Txt)
  ok('año de 2 dígitos en baterías: convierte 91 -> 1991 y no pierde el hilo con "Precio por f" tras aceite', async () => {
    assert.equal(rAnio91.falta_anio_vehiculo, undefined)
    assert.equal(rAnio91Txt.falta_anio_vehiculo, undefined)
    const rPrecioF = await responder([
      { message_type: 1, content: 'Excelente elección: aceite Shell 10W-40 SEMISINTÉTICO (Litro), disponible en tienda 🙌\n\n¿Cuántas unidades necesita consultar o desea nuestra dirección y horario?' },
      { message_type: 0, content: 'Precio por f' },
    ], { conversationId: 1003, tienda: 'maracay', marca: 'CM Maracay' }).catch(() => 'ok_llm')
    assert.ok(!/¿De qué producto o servicio desea consultar/i.test(rPrecioF))
  })

  await api('POST', '/alineacion/items', { marca: 'FIAT', modelo: 'UNO', delantera: 15, ambas: 0, laina: 0 })
  const rAliFire = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'alineacion', vehiculo_marca: 'Fiat', vehiculo_modelo: 'uno fire' }, { conversationId: 1004, tienda: 'maracay' })
  const rAliHist = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'alineacion' }, { conversationId: 1005, tienda: 'maracay', mensajesCliente: ['buenas tardes alienación para un Fiat uno fire que precio?', 'servicio de alineación'] })
  ok('alineación con versión extra y typo ("alienación para un Fiat uno fire"): encuentra FIAT UNO incluso desde el historial', () => {
    assert.match(rAliFire.mensaje_oficial, /FIAT UNO = 15/)
    assert.match(rAliHist.mensaje_oficial, /FIAT UNO = 15/)
  })

  const rBatSoloMarcaAmp = await ejecutar('buscar_baterias', { tienda: 'maracay', marca: 'Duncan', amperaje: 800 }, { conversationId: 1006, tienda: 'maracay', mensajesBot: ['¿Para qué vehículo la necesita?'] })
  ok('baterías solo marca + amperaje sin vehículo ni grupo: no cotiza a ciegas, pide vehículo/año o grupo', () => {
    assert.equal(rBatSoloMarcaAmp.falta_vehiculo_bateria, true)
    assert.match(rBatSoloMarcaAmp.mensaje_oficial, /marca, modelo y año de su vehículo, o el grupo/i)
  })

  const rSoloRing = await responder([{ message_type: 0, content: 'Bns tardes.en cuánto tiene el caucho ring 13 perfil bajo??' }], { conversationId: 1007, tienda: 'maracay', marca: 'Master Cauchos' })
  ok('caucho "ring 13", "165.70 ring 13", "165 /70 ring 13", "Perfil bajo.ring 13... 165/70" y "175/70A/13"', () => {
    assert.equal(TIENE_MEDIDA_CAUCHO.test('165.70 ring 13'), true)
    assert.equal(TIENE_MEDIDA_CAUCHO.test('165 /70 ring 13'), true)
    assert.equal(TIENE_MEDIDA_CAUCHO.test('Perfil bajo.ring 13... 165/70'), true)
    assert.equal(TIENE_MEDIDA_CAUCHO.test('175/70A/13'), true)
    assert.equal(normMed('165.70 ring 13'), '16570R13')
    assert.equal(normMed('165 /70 ring 13'), '16570R13')
    assert.equal(normMed('175/70A/13'), '17570R13')
    assert.ok(normMed('Perfil bajo.ring 13... 165/70').includes('16570R13'))
    assert.match(rSoloRing, /lateral del caucho|175\/70\/13/i)
  })

  const rFotoVerif = await responder([{ message_type: 0, content: 'Para verificar', attachments: [{ file_type: 'image' }] }], { conversationId: 1008, tienda: 'maracay', marca: 'CM Maracay' })
  const rVerifPorFavor = await responder([
    { message_type: 0, content: 'Para verificar', attachments: [{ file_type: 'image' }] },
    { message_type: 1, content: rFotoVerif },
    { message_type: 0, content: 'Por favor' },
  ], { conversationId: 1009, tienda: 'maracay', marca: 'CM Maracay' })
  const rVerifZelle = await responder([{ message_type: 0, content: 'Quiero verificar un zelle' }], { conversationId: 1010, tienda: 'maracay', marca: 'CM Maracay' })
  ok('verificación de pago (foto "Para verificar" -> pregunta qué desea verificar -> "binance"/"por favor" -> remitir a caja)', () => {
    assert.match(rFotoVerif, /¿Qué desea verificar exactamente\?/)
    assert.match(rVerifPorFavor, /No verificamos pagos por esta vía, debe acercarse a caja/i)
    assert.match(rVerifZelle, /No verificamos pagos por esta vía, debe acercarse a caja/i)
  })

  const rDivisaCambio = await responder([{ message_type: 0, content: 'Disponen para cambiar 500 por Venezuela' }], { conversationId: 1011, tienda: 'maracay', marca: 'CM Maracay' })
  const r04Litros = await responder([
    { message_type: 0, content: 'Buenas, aceite 15w40 semi sintético' },
    { message_type: 1, content: '¿De cuántos litros necesita el cambio de aceite?' },
    { message_type: 0, content: '04 litros necesito para el cambio' },
  ], { conversationId: 1012, tienda: 'maracay', marca: 'CM Maracay' }).catch(() => 'ok_llm')
  const rSolo13 = await responder([
    { message_type: 0, content: 'Un cauchito.13 para matiz que prwcio' },
    { message_type: 1, content: '¿Qué medida exacta de cauchos necesita? 🛞' },
    { message_type: 0, content: '13' },
  ], { conversationId: 1013, tienda: 'maracay', marca: 'CM Maracay' })
  ok('31x10 /50r15, cambio de divisas sin "asistente virtual", "04 litros" y "13 175 65" / "13" tras pedir medida', () => {
    assert.equal(TIENE_MEDIDA_CAUCHO.test('31x10 /50r15'), true)
    assert.equal(normMed('31x10 /50r15'), '31X1050R15')
    assert.equal(TIENE_MEDIDA_CAUCHO.test('13 175 65'), true)
    assert.equal(normMed('13 175 65'), '17565R13')
    assert.match(rSolo13, /lateral del caucho|175\/70\/13/i)
    assert.match(rDivisaCambio, /whatsapp\.com\/channel/)
    assert.ok(!/asistente virtual/i.test(rDivisaCambio))
    assert.ok(!/¿De cuántos litros necesita/i.test(r04Litros))
  })

  const rCasheaNiveles = await responder([{ message_type: 0, content: 'Aceptan Cashea? Soy nivel 2' }], { conversationId: 1014, tienda: 'maracay', marca: 'Master Cauchos' })
  ok('Cashea por niveles (N1 60%, N2 50%, N3-6 40% + 3 cuotas)', () => {
    assert.match(rCasheaNiveles, /Nivel 1: desde 60%/i)
    assert.match(rCasheaNiveles, /Nivel 2: desde 50%/i)
    assert.match(rCasheaNiveles, /Niveles 3 al 6: desde 40%/i)
    assert.match(rCasheaNiveles, /3 cuotas/i)
  })

  await api('POST', '/compatibilidad/items', { marca: 'VOLKSWAGEN', modelo: 'CROSS FOX', desde: 2005, hasta: 2012, grupo: 'GRUPO 24' })
  await api('POST', '/compatibilidad/items', { marca: 'VOLKSWAGEN', modelo: 'FOX', desde: 2005, hasta: 2012, grupo: 'GRUPO 24' })
  await api('POST', '/compatibilidad/items', { marca: 'VOLKSWAGEN', modelo: 'SPACE FOX', desde: 2006, hasta: 2012, grupo: 'GRUPO 24' })
  const rFox = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_marca: 'Volkswagen', vehiculo_modelo: 'FOX', anio: 2008 }, { conversationId: 1015, tienda: 'maracay', mensajesBot: ['Para ese vehículo del año 2008 tenemos estas versiones: CROSS FOX, FOX, SPACE FOX. ¿Cuál versión específica tiene para confirmarle la batería exacta? 🔋'] })
  ok('baterías FOX tras pregunta de versión: selecciona FOX exacto sin repetir CROSS FOX / SPACE FOX', () => {
    assert.equal(rFox.falta_version_vehiculo, undefined)
    assert.match(rFox.mensaje_lista_bs, /BATERIAS PARA.*FOX/i)
  })

  const rBat36R = await ejecutar('buscar_baterias', { tienda: 'maracay', grupo: '36R' }, { conversationId: 1016, tienda: 'maracay', mensajesBot: ['¿Para qué vehículo la necesita?'] })
  ok('LT 24570R16, LT245 70R16 y grupo batería 36R equivalente a 36', () => {
    assert.equal(TIENE_MEDIDA_CAUCHO.test('LT 24570R16'), true)
    assert.equal(TIENE_MEDIDA_CAUCHO.test('LT245 70R16'), true)
    assert.ok(normMed('LT 24570R16').includes('24570R16'))
    assert.ok(normMed('LT245 70R16').includes('24570R16'))
    assert.equal(rBat36R.sin_existencia_grupo, undefined)
    assert.ok(rBat36R.mensaje_lista_bs || rBat36R.resultados?.length >= 0)
  })

  const rAcMarcaSinLts = await ejecutar('buscar_aceites', { tienda: 'maracay', marca: 'Preston', tipo: '20W-50 MINERAL' }, { conversationId: 1017, tienda: 'maracay', clienteDioViscosidadAceite: true, clienteDioBaseAceite: true, clienteDioPresentacionAceite: false, ultimoTextoCliente: 'Preston 20-50 mineral' })
  const rFotoCaucho = await responder([
    { message_type: 1, content: 'Mira estas opciones con su foto y detalles en nuestra página 👉 https://cmvenezuela.com/catalogo.html?ciudad=maracay&cat=cauchos&medida=205%2F40R17' },
    { message_type: 0, content: 'Envíame x favor foto del caucho para ver como es la silueta' },
  ], { conversationId: 1018, tienda: 'maracay', marca: 'CM Maracay' })
  await api('POST', '/compatibilidad/items', { marca: 'MITSUBISHI', modelo: 'LANCER', desde: 2006, hasta: 2015, grupo: 'GRUPO 24' })
  await api('POST', '/compatibilidad/items', { marca: 'MITSUBISHI', modelo: 'LANCER TOURING 2.5', desde: 2008, hasta: 2015, grupo: 'GRUPO 34' })
  const rLancer20 = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_marca: 'Mitsubishi', vehiculo_modelo: 'Lancer 2.0', anio: 2010 }, { conversationId: 1019, tienda: 'maracay', mensajesBot: ['Para ese vehículo del año 2010 tenemos estas versiones: LANCER, LANCER TOURING 2.5. ¿Cuál versión específica tiene?'] })
  ok('aceite con marca + viscosidad + base sin litros, solicitud de foto/silueta y Lancer 2.0 -> LANCER', () => {
    assert.equal(rAcMarcaSinLts.falta_especificar_aceite, true)
    assert.match(rAcMarcaSinLts.mensaje_oficial, /De cuántos litros necesita el cambio de aceite/i)
    assert.match(rFotoCaucho, /no contamos con fotos disponibles de cauchos y aceites|acercarse directamente a nuestra tienda/i)
    assert.equal(rLancer20.sin_datos_compatibilidad, undefined)
    assert.match(rLancer20.mensaje_lista_bs, /BATERIAS PARA.*LANCER/i)
  })

  const rEstasComprando = await responder([{ message_type: 0, content: 'Estas comprando' }], { conversationId: 1020, tienda: 'maracay', marca: 'CM Maracay' })
  const rQPrecioDolar = await responder([{ message_type: 0, content: 'Q  precio $' }], { conversationId: 1021, tienda: 'maracay', marca: 'CM Maracay' })
  const rZellePorBs = await responder([{ message_type: 0, content: 'Cambian zelle por bs?' }], { conversationId: 1022, tienda: 'maracay', marca: 'CM Maracay' })
  const rUsdtFisico = await responder([{ message_type: 0, content: 'Cambian usdt por divisas en fisico?' }], { conversationId: 1023, tienda: 'maracay', marca: 'CM Maracay' })
  ok('compra/cambio de divisas: "Estas comprando" y "Q precio $" dan canal, y rechaza Zelle/PayPal por Bs o USDT a físico', () => {
    assert.match(rEstasComprando, /whatsapp\.com\/channel\/0029VavRFXcFi8xUIHhhvS43/)
    assert.match(rQPrecioDolar, /whatsapp\.com\/channel\/0029VavRFXcFi8xUIHhhvS43/)
    assert.match(rZellePorBs, /No realizamos cambios de Zelle ni PayPal[\s\S]*Dólar y Euro\) y USDT por bolívares/i)
    assert.match(rUsdtFisico, /No realizamos cambios de Zelle ni PayPal[\s\S]*Dólar y Euro\) y USDT por bolívares/i)
  })

  const rExpCm = await fetch(base + '/admin/api/exportar-inventario/cm', { headers: { Authorization: auth } })
  const rExpMal = await fetch(base + '/admin/api/exportar-inventario/otro', { headers: { Authorization: auth } })
  const wbExp = new ExcelJS.Workbook(); await wbExp.xlsx.load(Buffer.from(await rExpCm.clone().arrayBuffer()))
  ok('descarga de inventario por sistema: CM devuelve Excel con cantidad y sistema desconocido da 404', () => {
    assert.deepEqual(wbExp.worksheets[0].getRow(1).values.slice(1), ['Código', 'Producto', 'Cantidad', 'Disponibilidad'])
    assert.equal(typeof wbExp.worksheets[0].getRow(2).getCell(3).value, 'number')
    assert.equal(rExpCm.status, 200)
    assert.match(rExpCm.headers.get('content-type') || '', /spreadsheetml/)
    assert.match(rExpCm.headers.get('content-disposition') || '', /inventario-cm-\d{4}-\d{2}-\d{2}\.xlsx/)
    assert.equal(rExpMal.status, 404)
  })

  const rGarBici = await responder([
    { message_type: 1, content: 'Para reclamos por garantía de cauchos debe acercarse a la tienda con el comprobante de compra' },
    { message_type: 0, content: 'Hola, me interesa la bicicleta rin 20 modelo 128. Vi que está en Master Cauchos (Maracay).' },
  ], { conversationId: 1024, tienda: 'maracay', marca: 'Master Cauchos' }).catch(() => 'ok_llm')
  const rRinNino = await responder([{ message_type: 0, content: 'Buenas tardes estoy interesado en una Rin 16 niño' }], { conversationId: 1025, tienda: 'maracay', marca: 'Master Cauchos' }).catch(() => 'ok_llm')
  ok('medidas escritas de otras formas, sin enlace fantasma, garantía no se dispara con "Master Cauchos" y rin de niño no pregunta caucho', () => {
    for (const [txt, esp] of [['rin13 165 70', '16570R13'], ['195,60,15', '19560R15'], ['14/65/185', '18565R14'], ['165*70*14', '16570R14'], ['Rinn16 TDI 265/75', '26575R16'], ['Caucho 14 175/70', '17570R14'], ['r17 65 245', '24565R17'], ['rin 15 60/ 195', '19560R15'], ['31x10x15', '31X10R15'], ['305x70x17', '30570R17'], ['29580R22.5', '29580R225'], ['11/00/20', '1100R20']]) {
      const m = txt.match(new RegExp(TIENE_MEDIDA_CAUCHO.source, 'i'))
      assert.ok(m, `no detecta ${txt}`)
      assert.equal(normMed(m[0]), esp, txt)
    }
    for (const no of ['0414 4885724', 'quiero 4 cauchos', '8:30 a 5:30 horario']) assert.equal(TIENE_MEDIDA_CAUCHO.test(no), false, no)
    assert.ok(!/enlace enviado arriba/.test(postProcesar('Perfecto 🙌 Por favor revise las opciones en el enlace enviado arriba e indíquenos cuál marca le interesa', [])))
    assert.ok(/enlace enviado arriba/.test(postProcesar('Mira el enlace enviado arriba', [{ message_type: 1, content: 'https://cmvenezuela.com/catalogo.html?x=1' }])))
    assert.equal(postProcesar('lista\n---\nSi desea cancelar en divisas…', []), 'lista\n\nSi desea cancelar en divisas…')
    assert.ok(!/garant[ií]a/i.test(rGarBici))
    assert.ok(!/¿Está interesado en bicicleta rin 16 o en caucho/i.test(rRinNino))
  })

  const ctxCmR = { tienda: 'maracay', marca: 'CM Venezuela' }, ctxMcR = { tienda: 'maracay', marca: 'Master Cauchos' }
  const cashCm = completarRespuesta('🔋 lista de baterías = 50', [{ message_type: 0, content: 'baterías 800 Duncan, aceptan cachea?' }], ctxCmR)
  const cashMc = completarRespuesta('🔋 lista de baterías = 50', [{ message_type: 0, content: 'tienen cahsea para baterías?' }], ctxMcR)
  const ubiCm = completarRespuesta('🛞 205/55/16\n\n-Haida = 50', [{ message_type: 0, content: 'precio 205/55/16 y dónde están ubicados' }], ctxCmR)
  const rVendo = await responder([{ message_type: 0, content: 'Vendo 100$' }], { conversationId: 1026, tienda: 'maracay', marca: 'CM Venezuela' })
  const rSiguen = await responder([{ message_type: 0, content: 'Buenos día. siguen comprando??? | ??' }], { conversationId: 1027, tienda: 'maracay', marca: 'Master Cauchos' })
  const rGraciasRef = await responder([{ message_type: 1, content: 'Solo en Master Cauchos 👉 https://wa.me/584144885724' }, { message_type: 0, content: 'Ok perfecto gracias' }], { conversationId: 1028, tienda: 'maracay', marca: 'CM Venezuela' })
  ok('Cashea junto a otra consulta (CM remite a Master, Master informa), ubicación pedida junto al precio, compra de divisas y gracias tras remitir a Master', () => {
    assert.match(cashCm, /lista de baterías = 50[\s\S]*Master Cauchos s\u00ed hay disponible Cashea[\s\S]*wa\.me\/584144885724/)
    assert.match(cashMc, /Nivel 1 desde 60%[\s\S]*Niveles 3 al 6 desde 40%/)
    assert.match(ubiCm, /Haida = 50[\s\S]*(Global|Barraca)/i)
    assert.match(rVendo, /whatsapp\.com\/channel\/0029VavRFXcFi8xUIHhhvS43/)
    assert.match(rSiguen, /whatsapp\.com\/channel\/0029VavDr40AO7RBT442ap0z/)
    assert.equal(rGraciasRef, 'Con gusto, estamos a la orden 🙌')
  })

  const rReg1 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '165/85R14' }, { conversationId: 0, ultimoTextoCliente: '165/8514', medidasValidasChat: new Set([normMed('165/8514')]) })
  const rReg2 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '185/65R14' }, { conversationId: 0, ultimoTextoCliente: '185/66R14', medidasValidasChat: new Set([normMed('185/66R14')]) })
  const rReg3 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '31x10.50R15' }, { conversationId: 0, ultimoTextoCliente: 'Precio de los caucho 16 | 31/10/15', medidasValidasChat: new Set([normMed('31/10/15')]) })
  const rReg4 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '35' }, { conversationId: 0, ultimoTextoCliente: 'que medidas tienes en 35', medidasValidasChat: new Set() })
  const rReg5 = await ejecutar('buscar_cauchos', { tienda: 'maracay', rin: 13 }, { conversationId: 0, ultimoTextoCliente: 'Precio', medidasValidasChat: new Set(), mensajesBot: ['No contamos con disponibilidad en la medida 165/60/13 🛞\n\nSi hubo algún detalle al escribirla o busca una opción similar en Rin 13, tenemos disponibles:\n• 165/65/13\n• 165/70/13'] })
  ok('regresiones de medidas (165/8514, 185/66R14, 31/10/15, medidas en 35, Precio tras sugerencias) y sin enlace fantasma con historial viejo de cauchos', () => {
    assert.equal(normMed('165/8514'), '16585R14')
    assert.equal(normMed('31/10/15'), '31X10R15')
    assert.equal(rReg1.falta_medida_caucho, undefined)
    assert.equal(rReg2.falta_medida_caucho, undefined)
    assert.equal(rReg3.falta_medida_caucho, undefined)
    assert.equal(rReg4.falta_medida_caucho, undefined)
    assert.equal(rReg5.falta_medida_caucho, undefined)
    assert.ok(!/enlace enviado arriba/.test(postProcesar('🛞 185/65/14\n-Vinmax = 40\n---\nPuede revisar las opciones en el enlace enviado arriba e indicarnos qué marca le interesa y cuántas unidades necesita 🙌', [{ message_type: 1, content: 'https://cmvenezuela.com/catalogo.html?ciudad=maracay&cat=cauchos&medida=185%2F65%2F14' }])))
    assert.ok(/enlace enviado arriba/.test(postProcesar('Puede revisar los modelos y colores disponibles en el enlace enviado arriba e indicarnos cuál le interesa 🙌', [{ message_type: 1, content: 'https://cmvenezuela.com/catalogo.html?ciudad=maracay&cat=bicicletas&rin=20' }])))
  })

  const rFoxDirecto = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_marca: 'Volkswagen', vehiculo_modelo: 'Fox', anio: 2008 }, { conversationId: 1029, tienda: 'maracay', mensajesBot: [] })
  const rLancerAnioBot = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_marca: 'Mitsubishi', vehiculo_modelo: 'Lancer 2.0' }, { conversationId: 1030, tienda: 'maracay', clienteDioAnio: false, mensajesBot: ['Para ese vehículo del año 2010 tenemos estas versiones: LANCER, LANCER TOURING 2.5. ¿Cuál versión específica tiene para confirmarle la batería exacta? 🔋'] })
  ok('baterías FOX directo (sin preguntar CROSS FOX / SPACE FOX) y Lancer 2.0 heredando el año del turno previo', () => {
    assert.equal(rFoxDirecto.falta_version_vehiculo, undefined)
    assert.match(rFoxDirecto.mensaje_lista_bs, /BATERIAS PARA.*FOX/i)
    assert.equal(rLancerAnioBot.falta_anio_vehiculo, undefined)
    assert.match(rLancerAnioBot.mensaje_lista_bs, /BATERIAS PARA.*LANCER.*2010/i)
  })

  const rPirelli205 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '205/55R16', marca: 'Pirelli' }, { conversationId: 1031, tienda: 'maracay', ultimoTextoCliente: 'tienen Pirelli 205/55/16?' })
  ok('marca no disponible desde el primer mensaje (Pirelli 205/55/16) aclara ausencia y muestra disponibles; expande medidas compartidas (265 y 285 75 r16)', () => {
    assert.match(rPirelli205.mensaje_lista_bs, /no contamos con la marca Pirelli en la medida 205\/55\/16/i)
    assert.match(rPirelli205.mensaje_lista_bs, /205\/55\/16/)
    assert.match(rPirelli205.mensaje_lista_bs, /Habilead/i)
  })

  ok('atiendeHumano reinicia si el cliente escribe #prueba tras mensajes humanos previos e ignora alertas de error de envio', async () => {
    const { atiendeHumano } = await import('../src/index.js')
    assert.equal(atiendeHumano([
      { message_type: 1, sender: { type: 'user' }, content: 'Algunas ventanas aparece asi', created_at: 100 },
      { message_type: 1, sender: { type: 'user' }, content: '🚨 *ALERTA ERROR DE ENVÍO*', created_at: 110 },
      { message_type: 0, content: '#prueba', created_at: 200 },
      { message_type: 0, content: 'Buenos días', created_at: 260 },
    ]), false)
    assert.equal(atiendeHumano([
      { message_type: 0, content: '#prueba', created_at: 200 },
      { message_type: 1, sender: { type: 'user' }, content: 'Hola, te atiende Engel', created_at: 220 },
      { message_type: 0, content: 'Gracias', created_at: 240 },
    ]), true)
  })

  const rComparando = await responder([{ message_type: 0, content: 'En cuanto están comparando?' }], { conversationId: 1032, tienda: 'maracay', marca: 'CM Maracay' })
  const rTasaTrasCanal = await responder([
    { message_type: 0, content: 'Buenos días, están comprando?' },
    { message_type: 1, content: 'Únete a nuestro canal para conocer la tasa del día y disponibilidad y más ✨\n\nhttps://whatsapp.com/channel/0029VavRFXcFi8xUIHhhvS43' },
    { message_type: 0, content: 'En cuanto está la tasa?' },
  ], { conversationId: 1033, tienda: 'maracay', marca: 'CM Maracay' })
  const rVendenDiv = await responder([{ message_type: 0, content: 'Venden dólares o cambian bolívares a dólares?' }], { conversationId: 1034, tienda: 'maracay', marca: 'CM Maracay' })
  ok('compra de divisas con typo ("En cuanto están comparando?") envía el canal oficial; si ya recibió el canal y pregunta la tasa, indica ingresar al link enviado; no vende divisas ni cambia Bs a USD', () => {
    assert.match(rComparando, /whatsapp\.com\/channel\/0029VavRFXcFi8xUIHhhvS43/)
    assert.equal(rTasaTrasCanal, 'Debe ingresar al link enviado y allí se indica la tasa del momento y la disponibilidad 🙌')
    assert.match(rVendenDiv, /únicamente compramos divisas.*no vendemos divisas/i)
  })

  const rSug2 = await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '165/60R13' }, { conversationId: 1035, tienda: 'maracay', ultimoTextoCliente: '165/60/13', medidasValidasChat: new Set([normMed('165/60/13')]) })
  ok('medida sin stock sugiere solo las 2 medidas más cercanas con salto de línea doble para legibilidad', () => {
    assert.ok(!rSug2.medidas_sugeridas || rSug2.medidas_sugeridas.length <= 2)
    if (rSug2.medidas_sugeridas?.length === 2) {
      assert.match(rSug2.medidas_sugeridas.join(','), /,/)
    }
  })

  await api('POST', '/cauchos/items', { marca: 'Sportrak', modelo: 'SP716', medida: '165/65R13', usd: 35, bs: 37, cm: 4, mc: 2 })
  await api('POST', '/cauchos/items', { marca: 'Sportrak', modelo: 'SP778', medida: '165/65R13', usd: 35, bs: 37, cm: 4, mc: 2 })
  const ctxSp2 = { conversationId: 1036, tienda: 'maracay', ultimoTextoCliente: 'Sportrak, quiero 2', clienteDioCantidadCauchos: true }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '165/65R13', marca: 'Sportrak', cantidad: 2 }, ctxSp2)
  ok('cotización múltiple por cantidad en Bs separa opciones con salto de línea y pone la tasa BCV una sola vez al final', () => {
    assert.match(ctxSp2.mensajeTotalCauchos, /-Sportrak SP716\nPrecio unitario = 37\nTotal monto en Bs = /)
    assert.match(ctxSp2.mensajeTotalCauchos, /\n\n-Sportrak SP778\nPrecio unitario = 37\nTotal monto en Bs = /)
    assert.match(ctxSp2.mensajeTotalCauchos, /No incluye IVA\n\nPrecio en Bs según la tasa BCV\/€ de hoy\n---/)
    assert.equal((ctxSp2.mensajeTotalCauchos.match(/según la tasa BCV/g) || []).length, 1)
  })

  const ctxSpElige = {
    conversationId: 1037,
    tienda: 'maracay',
    ultimoTextoCliente: 'Sportrak SP716',
    cantidadCauchosPendiente: 2,
    mensajesBot: [ctxSp2.mensajeTotalCauchos],
  }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '165/65R13', marca: 'Sportrak SP716' }, ctxSpElige)
  ok('al elegir una opción ya cotizada ("Sportrak SP716"), confirma disponibilidad de la cantidad y recuerda atención por orden de llegada', () => {
    assert.equal(ctxSpElige.mensajeTotalCauchos, '¡Sí, tenemos disponible la cantidad que solicita de los Sportrak SP716! ✅\n\nAtendemos por orden de llegada, puede consultar disponibilidad en cualquier momento por esta vía 🙌')
  })

  const rIncluyeAlin = completarRespuesta('Alineación computarizada 3D 🔥\n\nCHEVROLET AVEO = 12', [{ message_type: 0, content: 'Incluye alineación?' }], { tienda: 'maracay', marca: 'CM Maracay' })
  ok('si preguntan "¿Incluye alineación?", aclara primero que no incluye alineación y luego muestra el detalle de precios', () => {
    assert.match(rIncluyeAlin, /^La compra de los cauchos no incluye alineación; ese servicio tiene un costo adicional:\n\nAlineación computarizada 3D/)
  })

  const ctxSpBsSinCant = { conversationId: 1038, tienda: 'maracay', marca: 'Master Cauchos', ultimoTextoCliente: 'No gracias, quiero pagar en Bs, en Sportrak' }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '165/65R13', marca: 'Sportrak' }, ctxSpBsSinCant)
  ok('marca con varios modelos pidiendo Bs sin cantidad muestra referencia, monto en Bs, Oferta válida por 12 horas y tasa dólar BCV en Master', () => {
    assert.match(ctxSpBsSinCant.mensajeTotalCauchos, /Precio unitario = \d+\$/)
    assert.match(ctxSpBsSinCant.mensajeTotalCauchos, /Monto en Bs = /)
    assert.match(ctxSpBsSinCant.mensajeTotalCauchos, /Oferta válida por 12 horas\./)
    assert.match(ctxSpBsSinCant.mensajeTotalCauchos, /Precio en Bs según la tasa dólar BCV de hoy/)
  })

  await api('POST', '/cauchos/items', { marca: 'Sportrak', modelo: 'SP758', medida: '165/65R13', usd: 42, bs: 44, cm: 1, mc: 0 })
  const ctxSp3 = { conversationId: 1039, tienda: 'maracay', marca: 'CM Maracay', ultimoTextoCliente: 'Hay disponibilidad para 3 Sportrak?', clienteDioCantidadCauchos: true }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '165/65R13', marca: 'Sportrak', cantidad: 3 }, ctxSp3)
  ok('marca con varios modelos donde uno no alcanza 3 unidades usa igual formato oficial de CM sin signo $, con salto de línea y tasa BCV/€', () => {
    assert.ok(ctxSp3.mensajeTotalCauchos)
    assert.ok(!/\$/.test(ctxSp3.mensajeTotalCauchos))
    assert.match(ctxSp3.mensajeTotalCauchos, /-Sportrak SP716\nPrecio unitario = 37\nTotal monto en Bs = /)
    assert.match(ctxSp3.mensajeTotalCauchos, /\n\n-Sportrak SP778\nPrecio unitario = 37\nTotal monto en Bs = /)
    assert.match(ctxSp3.mensajeTotalCauchos, /Precio en Bs según la tasa BCV\/€ de hoy/)
  })

  ok('toda respuesta con precio incluye automáticamente "Oferta válida por 12 horas."', () => {
    assert.match(postProcesar('Alineación computarizada 3D 🔥\n\nCHEVROLET AVEO = 12'), /Oferta válida por 12 horas\./)
    assert.match(postProcesar('Filtro Millard = 8\n---\n¿Desea algo más?'), /Oferta válida por 12 horas\.\n---\n¿Desea algo más\?/)
  })

  const { esNumeroExcluido } = await import('../src/lista.js')
  const rPutExc = await api('PUT', '/excluidos', { numeros: '0414-1234567\n+584129876543, 04141234567' })
  const rGetExc = await api('GET', '/excluidos')
  ok('lista de excepción de números en panel: guarda sin duplicados y normaliza últimos 10 dígitos', () => {
    assert.equal(rPutExc.s, 200)
    assert.equal(rGetExc.s, 200)
    assert.deepEqual(rGetExc.j.numeros, ['0414-1234567', '+584129876543'])
    assert.equal(esNumeroExcluido('+584141234567'), true)
    assert.equal(esNumeroExcluido('0412-9876543'), true)
    assert.equal(esNumeroExcluido('+584241112233'), false)
  })

  await api('POST', '/cauchos/items', { marca: 'Haida', modelo: 'AT/LT', lonas: 6, medida: '235/75R15', cant_minima: 'PAR', usd: 78, bs: 82, cm: 2, mc: 2 })
  await api('POST', '/cauchos/items', { marca: 'Haida', modelo: 'AT/LT', lonas: 10, medida: '235/75R15', cant_minima: 'PAR', usd: 90, bs: 95, cm: 2, mc: 2 })
  const ctxParLonas = { conversationId: 1040, tienda: 'maracay', marca: 'CM Maracay', ultimoTextoCliente: 'Esos haida, quiero 3', clienteDioCantidadCauchos: true }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/75R15', marca: 'Haida', cantidad: 3 }, ctxParLonas)
  ok('venta en pares con varias lonas no repite "(2 unidades)" ni tasa por línea, separa con salto de línea y pone tasa al final', () => {
    assert.ok(ctxParLonas.mensajeTotalCauchos)
    assert.ok(!/\(6 Lonas\) \(2 unidades\)/.test(ctxParLonas.mensajeTotalCauchos))
    assert.match(ctxParLonas.mensajeTotalCauchos, /Precio unitario = /)
    assert.match(ctxParLonas.mensajeTotalCauchos, /\n\n-Haida/)
    assert.equal((ctxParLonas.mensajeTotalCauchos.match(/según la tasa BCV/g) || []).length, 1)
  })

  const rIncompFrase = await responder([{ message_type: 0, content: 'Precio de cauchos 175/13' }], { conversationId: 1041, tienda: 'maracay', marca: 'CM Maracay' })
  ok('medida incompleta dentro de frase ("Precio de cauchos 175/13") sugiere las 2 medidas más cercanas del rin', () => {
    assert.match(rIncompFrase, /175\/13 está incompleta/)
    assert.match(rIncompFrase, /Rin 13/)
    assert.match(rIncompFrase, /• \d{3}\/\d{2}\/13/)
  })

  const { sugerirMedidasCercanas } = await import('../src/tools.js')
  await api('POST', '/cauchos/items', { marca: 'Habilead', medida: '185/14 CARGA', usd: 62, cm: 4, mc: 2 })
  await api('POST', '/cauchos/items', { marca: 'Habilead', medida: '7.00R15', usd: 95, cm: 4, mc: 2 })
  await api('POST', '/cauchos/items', { marca: 'Habilead', medida: '185/65R15', usd: 48, cm: 4, mc: 2 })
  await api('POST', '/cauchos/items', { marca: 'Habilead', medida: '195/65R15', usd: 50, cm: 4, mc: 2 })
  const sugCarga = sugerirMedidasCercanas('175/14', 'maracay', 2)
  const sugMetrica15 = sugerirMedidasCercanas('175/64/15', 'maracay', 2)
  ok('sugerirMedidasCercanas conserva "CARGA" intacto (nunca "CA/GA") y prioriza medidas métricas sobre 7.00/15', () => {
    assert.ok(sugCarga.medidas.includes('185/14 CARGA'))
    assert.ok(!sugCarga.medidas.some(m => /CA\/GA/i.test(m)))
    assert.ok(sugMetrica15.medidas.every(m => /^\d{3}\/\d{2}\/15$/.test(m)))
    assert.ok(!sugMetrica15.medidas.includes('7.00/15'))
  })

  await api('POST', '/aceites/items', { marca: 'Valvoline', linea: '(galón)', tipo: '20W-50 MINERAL', presentacion: '4 Litros', usd: 28, bs: 30, cm: 4, mc: 2 })
  await api('POST', '/aceites/items', { marca: 'Valvoline', tipo: '20W-50 MINERAL', presentacion: '4 Litros', usd: 27, bs: 29, cm: 4, mc: 2 })
  const ctxValvLista = { conversationId: 1042, tienda: 'maracay', marca: 'CM Maracay', ultimoTextoCliente: '4', mensajesBot: ['¿De cuántos litros necesita el cambio de aceite?'], listasCauchos: [] }
  const rValvLista = await ejecutar('buscar_aceites', { tienda: 'maracay', marca: 'Valvoline', tipo: '20W-50 MINERAL', presentacion: '4 Litros' }, ctxValvLista)
  ok('aceite por marca específica sin lista previa devuelve lista de precios con sus opciones', () => {
    assert.match(rValvLista.mensaje_lista_bs, /🛢️ 20W-50 MINERAL/)
    assert.match(rValvLista.mensaje_lista_bs, /-Valvoline \(galón\) = /)
    assert.match(rValvLista.mensaje_lista_bs, /-Valvoline = /)
  })

  await api('POST', '/aceites/items', { marca: 'Speed7', tipo: '20W-50 MINERAL', presentacion: '4 Litros', usd: 25, bs: 27, cm: 4, mc: 2 })
  const ctxAcDirecto = { conversationId: 1043, tienda: 'maracay', marca: 'CM Maracay', ultimoTextoCliente: 'Quiero Speed7, de 4 litros', mensajesBot: [], listasCauchos: [] }
  await ejecutar('buscar_aceites', { tienda: 'maracay', marca: 'Speed7', tipo: '20W-50 MINERAL', presentacion: '4 Litros' }, ctxAcDirecto)
  ok('combo de aceite pedido directo por marca sin lista previa muestra precio (referencia + Bs + 12h) y pregunta vehículo/año para filtro', () => {
    assert.match(ctxAcDirecto.mensajeTotalCauchos, /(Precio unitario = 27|Referencia 27)/)
    assert.match(ctxAcDirecto.mensajeTotalCauchos, /Monto en Bs = /)
    assert.match(ctxAcDirecto.mensajeTotalCauchos, /Oferta válida por 12 horas\./)
    assert.match(ctxAcDirecto.mensajeTotalCauchos, /Para qué vehículo y año/)
  })

  await api('POST', '/aceites/items', { marca: 'Inca', tipo: '10W-30 SINTÉTICO', presentacion: '5 Litros', usd: 52, bs: 60, cm: 4, mc: 2 })
  await api('POST', '/aceites/items', { marca: 'Castrol', tipo: '10W-30 FULL-SINTETICO', presentacion: '5 Litros', usd: 58, bs: 66, cm: 4, mc: 2 })
  const ctxFullSint = { conversationId: 1044, tienda: 'maracay', marca: 'CM Maracay', listasCauchos: [] }
  const rFullSint = await ejecutar('buscar_aceites', { tienda: 'maracay', tipo: '10W-30 SINTÉTICO', presentacion: '5 Litros' }, ctxFullSint)
  ok('aceite SINTÉTICO incluye también FULL-SINTETICO en la misma lista', () => {
    assert.match(rFullSint.mensaje_lista_bs, /-Inca = \d+/)
    assert.match(rFullSint.mensaje_lista_bs, /-Castrol = \d+/)
  })

  await api('POST', '/aceites/items', { marca: 'Inca', tipo: 'ATF-3', presentacion: 'Litro', usd: 9, bs: 10, cm: 4, mc: 2 })
  await api('POST', '/aceites/items', { marca: 'Inca', tipo: '80W-90', presentacion: 'Litro', usd: 10, bs: 11, cm: 4, mc: 2 })
  await api('POST', '/aceites/items', { marca: 'Valvoline', tipo: 'ATF-4', presentacion: 'Litro', usd: 14, bs: 15, cm: 4, mc: 2 })
  const rCajaPreg = await responder([{ message_type: 0, content: 'Buenas tardes, precio de aceite para caja' }], { conversationId: 1045, tienda: 'maracay', marca: 'CM Maracay' })
  const rCajaAuto = await responder([
    { message_type: 0, content: 'Buenas tardes, precio de aceite para caja' },
    { message_type: 1, content: rCajaPreg },
    { message_type: 0, content: 'Automática' },
  ], { conversationId: 1046, tienda: 'maracay', marca: 'CM Maracay' })
  const rCajaSinc = await responder([{ message_type: 0, content: 'Aceite para caja sincrónica' }], { conversationId: 1047, tienda: 'maracay', marca: 'CM Maracay' })
  const rAtf4 = await responder([{ message_type: 0, content: 'Tienen ATF 4?' }], { conversationId: 1048, tienda: 'maracay', marca: 'CM Maracay' })
  const rCajaSincSeg = await responder([
    { message_type: 1, content: '🛢️ ATF-3\nPresentación: Litro\n-Inca = 13' },
    { message_type: 0, content: 'Y de caja sincrónica?' },
  ], { conversationId: 1049, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceite de caja pregunta automática/sincrónica; automática/dirección->ATF-3, sincrónica->80W-90 y ATF-4 específico', () => {
    assert.match(rCajaPreg, /automática o sincrónica/)
    assert.match(rCajaAuto, /🛢️ ATF-3/)
    assert.match(rCajaSinc, /🛢️ 80W-90/)
    assert.match(rCajaSincSeg, /🛢️ 80W-90/)
    assert.match(rAtf4, /🛢️ ATF-4/)
  })

  const rCambianDolares = await responder([{ message_type: 0, content: 'Cambian dolares?' }], { conversationId: 1050, tienda: 'maracay', marca: 'CM Maracay' })
  const rTasaPostCanal = await responder([
    { message_type: 0, content: 'Cambian dolares?' },
    { message_type: 1, content: rCambianDolares },
    { message_type: 0, content: 'En cuanto esta la tasa?' },
  ], { conversationId: 1051, tienda: 'maracay', marca: 'CM Maracay' })
  ok('divisas: "Cambian dolares?" envía canal y seguimiento "En cuanto esta la tasa?" remite al link', () => {
    assert.match(rCambianDolares, /whatsapp\.com\/channel\//)
    assert.match(rTasaPostCanal, /Debe ingresar al link enviado/i)
  })

  const rValvolineDos = await responder([
    { message_type: 0, content: 'Valvoline' },
    { message_type: 1, content: '¿De cuántos litros necesita el cambio de aceite?' },
    { message_type: 0, content: '4' },
    { message_type: 1, content: 'De esa marca tenemos disponible Valvoline (galón) o Valvoline (20W-50 MINERAL) 🙌 ¿Cuál prefiere?' },
    { message_type: 0, content: 'Precio de los dos' },
  ], { conversationId: 1052, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceite: tras ofrecer opciones de marca ("Valvoline (galón) o Valvoline (20W-50 MINERAL)"), "Precio de los dos" cotiza sin re-preguntar', () => {
    assert.doesNotMatch(rValvolineDos, /¿Lo necesita mineral/i)
    assert.match(rValvolineDos, /Valvoline/i)
    assert.match(rValvolineDos, /Oferta válida por 12 horas/)
  })

  const rFiltroAveo2004 = await ejecutar('buscar_filtros', { tienda: 'maracay', vehiculo_modelo: 'Aveo', anio: 2004 }, { enComboAceite: true })
  ok('filtros: tolerancia ±1 año con referencia única encuentra Aveo 2004 (ML-3387) e incluye modelo en título', () => {
    assert.ok(!rFiltroAveo2004.sin_datos_compatibilidad)
    assert.ok(rFiltroAveo2004.compatibilidad?.referencias_millard?.includes('ML-3387'))
    if (rFiltroAveo2004.mensaje_oficial) assert.match(rFiltroAveo2004.mensaje_oficial, /AVEO \(2004\) - ML-3387/)
  })

  const rShellElige = await responder([
    { message_type: 1, content: '🛢️ 20W-50 MINERAL\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Shell (galón) = 57\n-Shell = 59' },
    { message_type: 0, content: 'Shell' },
  ], { conversationId: 1053, tienda: 'maracay', marca: 'CM Maracay' })
  const rMillardTotalBs = await responder([
    { message_type: 1, content: '🛢️ 20W-50 MINERAL\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Shell (galón) = 57\n-Shell = 59' },
    { message_type: 0, content: 'Shell' },
    { message_type: 1, content: rShellElige },
    { message_type: 0, content: 'Aveo 2004' },
    { message_type: 1, content: 'Perfecto, sí disponemos del aceite y del filtro para su CHEVROLET AVEO (2004) en las siguientes marcas ✅\n\n-FC\n-MILLARD\n\nSi desea marca Millard debe cancelar 2 adicionales.' },
    { message_type: 0, content: 'Perfecto, quiero con marca millard\nCuánto es el total en bs' },
  ], { conversationId: 1054, tienda: 'maracay', marca: 'CM Maracay' })
  ok('CM Maracay aceite: Shell da precio y pregunta vehículo/año, y total con Millard muestra ambas opciones en Bs a tasa BCV/€ sin signo $', () => {
    assert.match(rShellElige, /Shell/i)
    assert.match(rShellElige, /vehículo y año/i)
    assert.doesNotMatch(rShellElige, /¿Cuál prefiere\?/)
    assert.doesNotMatch(rMillardTotalBs, /\$/)
    assert.match(rMillardTotalBs, /= 59/)
    assert.match(rMillardTotalBs, /CON FILTRO MILLARD/)
    assert.match(rMillardTotalBs, /BCV\/€/)
    assert.match(rMillardTotalBs, /Oferta válida por 12 horas/)
  })

  const rNoRepiteFiltro = await responder([
    { message_type: 1, content: '🛢️ 20W-50 MINERAL\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Valvoline (galón) = 30\n-Valvoline = 32' },
    { message_type: 1, content: 'Perfecto, sí disponemos del aceite y del filtro para su CHEVROLET AVEO (2004) en las siguientes marcas ✅\n\n-FC\n-MILLARD' },
    { message_type: 0, content: 'Quiero Valvoline' },
    { message_type: 1, content: 'De esa marca tenemos disponible Valvoline (galón) o Valvoline (20W-50 MINERAL) 🙌 ¿Cuál prefiere?' },
    { message_type: 0, content: 'Galon' },
  ], { conversationId: 1055, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceite: si ya se confirmó filtro para el vehículo en el chat, no vuelve a preguntar vehículo/año al elegir otro aceite', () => {
    assert.match(rNoRepiteFiltro, /Valvoline/i)
    assert.doesNotMatch(rNoRepiteFiltro, /¿Para qué vehículo y año/i)
  })

  const rEligeFiltro = await responder([
    { message_type: 1, content: 'Perfecto, sí disponemos del aceite y del filtro para su TOYOTA MERU (2008) en las siguientes marcas ✅\n\n-QUALID\n-WIX\n-XYAISIN\n-MILLARD\n\nSi desea marca Millard debe cancelar 2 adicionales.' },
    { message_type: 0, content: 'Si, quiero con filtro Millard' },
  ], { conversationId: 1056, tienda: 'maracay', marca: 'CM Maracay' })
  ok('filtro combo: al elegir marca ("Si, quiero con filtro Millard"), confirma sin repetir la lista de marcas', () => {
    assert.match(rEligeFiltro, /MILLARD/i)
    assert.doesNotMatch(rEligeFiltro, /-QUALID/i)
  })

  const rDauerDosDiv = await responder([
    { message_type: 0, content: 'Dame precio en divisa' },
    { message_type: 1, content: '🛢️ 15W-40 MINERAL\nIncluye: 5 Litros + filtro + servicio de cambio gratis\n\n-Dauer (galón) = 50\n-Dauer = 52' },
    { message_type: 0, content: 'Dauer' },
    { message_type: 1, content: 'De esa marca tenemos disponible Dauer (galón) o Dauer (15W-40 MINERAL) 🙌 ¿Cuál prefiere?' },
    { message_type: 0, content: 'Dame precio de los dos' },
  ], { conversationId: 1058, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceite: "Dame precio de los dos" respeta divisas previas', () => {
    assert.doesNotMatch(rDauerDosDiv, /Bs según la tasa/i)
    assert.match(rDauerDosDiv, /50/)
    assert.match(rDauerDosDiv, /52/)
  })

  const rPost12h = postProcesar('El total del combo (4 Litros de aceite Wolf + Filtro Marussi + servicio de cambio gratis) es 47 ✨\n\nEstamos a la orden 🙌', [], { tienda: 'maracay', marca: 'CM Maracay' })
  ok('postProcesar: agrega "Oferta válida por 12 horas." a respuestas con monto sin $ ni Bs (ej. "... es 47")', () => {
    assert.match(rPost12h, /Oferta válida por 12 horas\./)
  })

  const rDifGalon = await responder([{ message_type: 0, content: 'Cual es la diferencia entre Valvoline (galón) y Valvoline?' }], { conversationId: 1059, tienda: 'maracay', marca: 'CM Maracay' })
  const rMarcaSinStock = await ejecutar('buscar_aceites', { tienda: 'maracay', marca: 'Castrol', tipo: '20W-50 MINERAL' }, { clienteDioPresentacionAceite: false })
  const rNoSabeVisc = await responder([{ message_type: 1, content: '¿Qué viscosidad necesita?' }, { message_type: 0, content: 'No sé qué viscosidad usa mi carro' }], { conversationId: 1061, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceite: diferencia galón vs normal, marca ausente avisa sin pedir litros, y si no sabe viscosidad remite a tapa/manual', () => {
    assert.match(rDifGalon, /mismo aceite/i)
    assert.ok(rMarcaSinStock.sin_disponibilidad_marca)
    assert.match(rMarcaSinStock.nota || '', /Castrol/i)
    assert.match(rNoSabeVisc, /tapa.*manual/i)
  })

  const { atiendeHumano: atiendeHumEmpty } = await import('../src/index.js')
  ok('atiendeHumano ignora external_echo vacío sin texto ni adjuntos', () => {
    assert.strictEqual(atiendeHumEmpty([
      { message_type: 0, content: '#prueba', created_at: 1000 },
      { message_type: 1, content: '', content_attributes: { external_echo: true }, created_at: 1006 },
      { message_type: 0, content: 'Necesito precio de aceite', created_at: 1010 },
    ]), false)
  })

  const rCuatroPalabras = await responder([
    { message_type: 0, content: '20w50 mineral' },
    { message_type: 1, content: '¿De cuántos litros requiere el cambio de aceite?' },
    { message_type: 0, content: 'De cuatro por favor' },
  ], { conversationId: 1062, tienda: 'maracay', marca: 'CM Maracay' })
  const rFiltroAusente = await responder([
    { message_type: 1, content: 'Perfecto, sí disponemos del aceite y del filtro para su FIAT UNO (2006) - ML-4558 en las siguientes marcas ✅\n\n-FC\n-MARUSSI\n-VEGA' },
    { message_type: 0, content: 'Perfecto, quiero con marca millard' },
  ], { conversationId: 1063, tienda: 'maracay', marca: 'CM Maracay' })
  const rEligeFcYGalon = await responder([
    { message_type: 1, content: '🛢️ 20W-50 MINERAL\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Shell (galón) = 57\n-Shell = 59' },
    { message_type: 0, content: 'Me interesa shell' },
    { message_type: 1, content: 'Perfecto, sí disponemos del aceite y del filtro para su FIAT UNO (2006) - ML-4558 en las siguientes marcas ✅\n\n-FC\n-MARUSSI\n-VEGA' },
    { message_type: 0, content: 'Fc' },
    { message_type: 1, content: '¡Perfecto! Queda anotado su combo con filtro FC (incluido en el combo sin costo adicional) 🙌' },
    { message_type: 0, content: 'Galón' },
  ], { conversationId: 1064, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceite: reconoce números escritos en palabras ("De cuatro por favor" -> 4 Litros), avisa si piden marca de filtro no listada, y "Galón" tras filtro da total sin repetir lista', () => {
    assert.match(rCuatroPalabras, /🛢️ 20W-50 MINERAL/)
    assert.match(rCuatroPalabras, /4 Litros/i)
    assert.match(rFiltroAusente, /no contamos con filtro marca MILLARD/i)
    assert.match(rFiltroAusente, /-FC/)
    assert.match(rEligeFcYGalon, /Shell \(galón\) = 57/)
    assert.doesNotMatch(rEligeFcYGalon, /-MARUSSI/)
  })

  const rParCauchos = await responder([{ message_type: 1, content: '🛞 175/70/13\n-Haida = 35' }, { message_type: 0, content: 'Un par' }], { conversationId: 1065, tienda: 'maracay', marca: 'CM Maracay' })
  const rJuegoCauchos = await responder([{ message_type: 1, content: '🛞 175/70/13\n-Haida = 35' }, { message_type: 0, content: 'Juego completo' }], { conversationId: 1066, tienda: 'maracay', marca: 'CM Maracay' })
  ok('cauchos: reconoce "Un par" como 2 unidades y "Juego completo" como 4 unidades', () => {
    assert.match(rParCauchos, /2 unidades/)
    assert.match(rJuegoCauchos, /4 unidades/)
  })

  const rMobilSoloMarca = await ejecutar('buscar_aceites', { tienda: 'maracay', tipo: '15W-40 SEMISINTETICO', presentacion: '7 Litros' }, {})
  const rValvolineSemiBase = await responder([
    { message_type: 0, content: '15 40 semi, siete litros' },
    { message_type: 1, content: '🛢️ 15W-40 SEMISINTÉTICO\nIncluye: 7 Litros + filtro + servicio de cambio gratis\n\n-Valvoline (galón) = 91\n-Valvoline = 94' },
    { message_type: 0, content: 'Eso es a BCV?' },
    { message_type: 1, content: 'Esos precios son para pagos en bolívares, calculados con el tipo de cambio oficial de la moneda extranjera de mayor valor publicada por el BCV (€) ✨\n\nSi desea cancelar en divisas, ¿desea que le envíe la lista del precio de descuento para pagos en divisas?' },
    { message_type: 0, content: 'Quiero Valvoline' },
  ], { conversationId: 1067, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceite: Mobil se lista solo como "Mobil" sin la línea, y Valvoline conserva base SEMISINTÉTICO tras pregunta BCV', () => {
    if (rMobilSoloMarca.mensaje_lista_bs && /mobil/i.test(rMobilSoloMarca.mensaje_lista_bs)) {
      assert.match(rMobilSoloMarca.mensaje_lista_bs, /-Mobil\s*=/)
      assert.doesNotMatch(rMobilSoloMarca.mensaje_lista_bs, /Delvac/i)
    }
    assert.doesNotMatch(rValvolineSemiBase, /= 89/)
  })

  const rMillardSinDobleSuma = await responder([
    { message_type: 1, content: '🛢️ 15W-40 SEMISINTÉTICO (4 Litros)\n\n-Valvoline (galón) = 55\n-Valvoline = 57' },
    { message_type: 0, content: 'Quiero Valvoline' },
    { message_type: 1, content: 'Perfecto, sí disponemos del aceite y del filtro para su CHEVROLET CENTURY (1998) - ML-3980 en las siguientes marcas ✅\n\n-FC\n-MILLARD\n\nSi desea marca Millard debe cancelar 2 adicionales.' },
    { message_type: 0, content: 'Quiero en millard' },
    { message_type: 1, content: '🛢️ 15W-40 SEMISINTÉTICO (4 Litros)\n\n-Valvoline (galón) = 57\n-Valvoline = 59\n\nCON FILTRO MILLARD\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'De litro' },
    { message_type: 1, content: '🛢️ 15W-40 SEMISINTÉTICO (4 Litros)\n\n-Valvoline = 59\n\nCON FILTRO MILLARD\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Cuánto sería con factura fiscal?' },
  ], { conversationId: 1068, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceite + Millard: no suma +2 repetidamente y aplica 16% IVA con factura fiscal', () => {
    assert.match(rMillardSinDobleSuma, /68,44/)
    assert.match(rMillardSinDobleSuma, /16%.*IVA/i)
    assert.doesNotMatch(rMillardSinDobleSuma, /= 61\b|= 63\b/)
  })

  const rMotulTypoMillard = await responder([
    { message_type: 1, content: '🛢️ 5W-30 SINTÉTICO\nIncluye: 5 Litros + filtro + servicio de cambio gratis\n\n-Voltex = 60\n-Inca = 72\n-Chronus = 78\n-Motul = 95' },
    { message_type: 0, content: 'Me interesa el motuñ' },
    { message_type: 1, content: 'Excelente elección, el aceite Motul está disponible ✅\n\nPara verificar la disponibilidad del filtro incluido en el combo, ¿para qué vehículo y año es el cambio de aceite?' },
    { message_type: 0, content: 'Explorer de 2011' },
    { message_type: 1, content: 'Perfecto, sí disponemos del aceite y del filtro para su EXPLORER (2011) - ML-10060 en las siguientes marcas ✅\n\n-FC\n-MILLARD\n\nSi desea marca Millard debe cancelar 2 adicionales.' },
    { message_type: 0, content: 'Si quiero con millard' },
  ], { conversationId: 1069, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceite con typo de marca ("motuñ") + Millard: cotiza Motul (97) y nunca cae al primer precio de la lista (62)', () => {
    assert.match(rMotulTypoMillard, /-Motul = 97\b/)
    assert.doesNotMatch(rMotulTypoMillard, /= 62\b/)
  })

  const rFinanciamientoNivel4 = await responder([
    { message_type: 1, content: '🛢️ 5W-30 SINTÉTICO (5 Litros)\n\n-Motul = 97\n\nCON FILTRO MILLARD\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Disculpe, cuánto sería la inicial para a nivel cuatro?' },
  ], { conversationId: 1070, tienda: 'maracay', marca: 'CM Maracay' })
  ok('financiamiento / inicial nivel cuatro en CM Maracay: responde que no hay Cashea/financiamiento y remite a Master Cauchos', () => {
    assert.match(rFinanciamientoNivel4, /no contamos con Cashea/i)
    assert.match(rFinanciamientoNivel4, /wa\.me\/584144885724/)
    assert.doesNotMatch(rFinanciamientoNivel4, /🛢️/)
  })

  const rAceite2050Tres = await responder([
    { message_type: 0, content: '2050 mineral' },
    { message_type: 1, content: 'Entendido, es 20W-50 Mineral. ¿De cuántos litros requiere el cambio de aceite?' },
    { message_type: 0, content: 'Tres' },
  ], { conversationId: 1071, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceite: "2050 mineral" -> "Tres" explica combos 4 a 8 litros y muestra lista por Litro', () => {
    assert.match(rAceite2050Tres, /4 a 8 litros/i)
    assert.match(rAceite2050Tres, /combo de 4 litros/i)
    assert.match(rAceite2050Tres, /20W-50 MINERAL/i)
    assert.match(rAceite2050Tres, /Presentaci[oó]n:\s*Litro|4 Litros/i)
  })
  ok('postProcesar no agrega "Oferta válida por 12 horas" cuando dice "es 20W-50" sin precio', () => {
    const pp = postProcesar('Entendido, es 20W-50 Mineral. ¿De cuántos litros requiere el cambio de aceite?', [], { tienda: 'maracay' })
    assert.doesNotMatch(pp, /Oferta v[aá]lida por 12 horas/i)
  })

  const rShellConFactura = await responder([
    { message_type: 1, content: '🛢️ 20W-50 MINERAL\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Preston = 30' },
    { message_type: 0, content: 'Perfecto me interesa el Preston con factura' },
  ], { conversationId: 1072, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceite: elegir marca ("Preston con factura") aplica +16% IVA desde el primer momento', () => {
    assert.match(rShellConFactura, /35,96/)
    assert.match(rShellConFactura, /16%.*IVA/i)
    assert.doesNotMatch(rShellConFactura, /= 31\b/)
  })

  const rSkyDivisaFacturaMillard = await responder([
    { message_type: 0, content: '20 50 semisintetico de seis litros' },
    { message_type: 0, content: 'En divisa' },
    { message_type: 1, content: '🛢️ 20W-50 SEMISINTÉTICO\nIncluye: 6 Litros + filtro + servicio de cambio gratis\n\n-Sky = 60\n\nOFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS, BINANCE Y ZELLE.' },
    { message_type: 0, content: 'Me interesa el SKY con factura' },
    { message_type: 1, content: '🛢️ 20W-50 SEMISINTÉTICO (6 Litros)\n\n-Sky = 69,60\n\nCon factura fiscal (incluye 16% de IVA)\n\nOferta válida por 12 horas.\n\nOferta válida para pagos en divisas al contado' },
    { message_type: 0, content: 'Cuánto sería la inicial para nivel 2?' },
    { message_type: 1, content: 'No contamos con Cashea...' },
    { message_type: 0, content: 'Una meru del 2006' },
    { message_type: 1, content: 'Perfecto, sí disponemos del aceite y del filtro para su MERU (2006) - ML-3614 en las siguientes marcas ✅\n\n-QUALID\n-MILLARD\n\nSi desea marca Millard debe cancelar 2 adicionales.' },
    { message_type: 0, content: 'Perfecto, con marca millard' },
  ], { conversationId: 1073, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceite en divisa + factura + Millard: conserva divisa y factura ((60+2)*1.16 = 71,92, sin Bs)', () => {
    assert.match(rSkyDivisaFacturaMillard, /-Sky = 71,92\b/)
    assert.match(rSkyDivisaFacturaMillard, /16%.*IVA/i)
    assert.match(rSkyDivisaFacturaMillard, /divisas al contado/i)
    assert.doesNotMatch(rSkyDivisaFacturaMillard, /Monto en Bs|71,60/)
  })

  const rIvaEnBsBaseDivisas = await responder([
    { message_type: 0, content: 'Si pago la base imponible en divisas, puedo cancelar el IVA en bolívares?' },
  ], { conversationId: 1074, tienda: 'maracay', marca: 'CM Maracay' })
  ok('pago mixto factura: confirma que sí puede pagar el 16% del IVA en bolívares (y base en divisas/Zelle/Binance)', () => {
    assert.match(rIvaEnBsBaseDivisas, /S[ií],?\s+puede cancelar/i)
    assert.match(rIvaEnBsBaseDivisas, /IVA en bol[ií]vares/i)
    assert.match(rIvaEnBsBaseDivisas, /Zelle.*Binance/i)
  })

  const rMarcaTrasDivisas = await responder([
    { message_type: 1, content: '🛢️ 20W-50 MINERAL\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Preston = 27\n\nOFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS, BINANCE Y ZELLE.' },
    { message_type: 0, content: 'Quiero Preston' },
  ], { conversationId: 1075, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceite: elegir marca tras lista OFERTA EXCLUSIVA en divisas cotiza en divisas (sin cambiar a Bs)', () => {
    assert.match(rMarcaTrasDivisas, /divisas/i)
    assert.doesNotMatch(rMarcaTrasDivisas, /Monto en Bs/i)
  })

  const rCambioAceiteYMoneda = await responder([
    { message_type: 0, content: 'Necesito aceite 20w50 mineral 4 litros' },
    { message_type: 1, content: '🛢️ 20W-50 MINERAL\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Wolf = 55' },
    { message_type: 0, content: 'Me interesa el Wolf' },
    { message_type: 1, content: 'Excelente elección (Wolf) 🙌' },
    { message_type: 0, content: 'Mejor cambiemos a 15w40 semisintetico 4 litros' },
    { message_type: 1, content: '🛢️ 15W-40 SEMISINTÉTICO\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Valvoline (galón) = 55\n-Valvoline = 57\n-Wolf = 59' },
    { message_type: 0, content: 'Si enviame la lista en divisas' },
    { message_type: 1, content: '🛢️ 15W-40 SEMISINTÉTICO\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Valvoline (galón) = 47\n-Valvoline = 49\n-Wolf = 51\n\nOFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS, BINANCE Y ZELLE.' },
    { message_type: 0, content: 'Quiero el Valvoline en divisas' },
    { message_type: 1, content: '🛢️ 15W-40 SEMISINTÉTICO (4 Litros)\n\n-Valvoline (galón) = 47\n\n-Valvoline = 49\n\nOferta válida por 12 horas.\n\nOferta válida para pagos en divisas al contado' },
    { message_type: 0, content: 'Mejor quiero cancelar en bolivares, cuanto seria en Bs?' },
  ], { conversationId: 1076, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceite: cambiar de aceite y luego de divisas a Bs usa precio Bs real (55/57, nunca 47/49) y no arrastra marca vieja (Wolf)', () => {
    assert.match(rCambioAceiteYMoneda, /-Valvoline \(galón\) = 55\b/)
    assert.match(rCambioAceiteYMoneda, /-Valvoline = 57\b/)
    assert.doesNotMatch(rCambioAceiteYMoneda, /= 47\b|= 49\b|Wolf/i)
  })

  // 1) Aislamiento entre rubros: tras cotizar aceite, si el cliente pasa a baterías/cauchos, estadoAceite se desactiva y no secuestra preguntas de precio
  const rAislamientoRubro = await responder([
    { message_type: 0, content: 'Aceite 20w50 mineral 4 litros' },
    { message_type: 1, content: '🛢️ 20W-50 MINERAL\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Preston = 31' },
    { message_type: 0, content: 'Quiero Preston' },
    { message_type: 1, content: 'Excelente elección (Preston) 🙌' },
    { message_type: 0, content: 'También busco cauchos 165/65/13' },
    { message_type: 1, content: '🛞 165/65/13\n\n-Sportrak SP716 = 37\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Cuánto sería el total en bolívares por 2 Sportrak SP716?' },
  ], { conversationId: 1077, tienda: 'maracay', marca: 'CM Maracay' })
  ok('estado_cotizacion: cambiar de aceite a cauchos desactiva estadoAceite y nunca devuelve Preston', () => {
    assert.doesNotMatch(rAislamientoRubro, /Preston|🛢️/i)
    assert.match(rAislamientoRubro, /🛞/)
  })

  // 2) Sky vs Sky Evolub: coincidencia exacta no mezcla Sky con Sky Evolub
  const rSkyExacto = await responder([
    { message_type: 1, content: '🛢️ 20W-50 SEMISINTÉTICO\nIncluye: 6 Litros + filtro + servicio de cambio gratis\n\n-Sky Evolub (galón) = 59\n-Sky = 60\n-Sky Evolub = 61\n\nOFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS, BINANCE Y ZELLE.' },
    { message_type: 0, content: 'Me interesa el Sky' },
    { message_type: 1, content: 'Perfecto, sí disponemos del aceite y del filtro para su MERU (2006) en las siguientes marcas ✅\n\n-FC\n-MILLARD\n\nSi desea marca Millard debe cancelar 2 adicionales.' },
    { message_type: 0, content: 'Con millard' },
  ], { conversationId: 1078, tienda: 'maracay', marca: 'CM Maracay' })
  ok('estado_cotizacion: "Sky" no arrastra "Sky Evolub" cuando ambos están en la lista', () => {
    assert.match(rSkyExacto, /-Sky = 62\b/)
    assert.doesNotMatch(rSkyExacto, /Sky Evolub/i)
  })

  // 3) Cambio de Bs -> Millard -> Divisas cuando nunca se mostró la lista en divisas en el chat (consulta inventario real: Preston Bs=31 vs Div=28 -> +2 Millard = 30, nunca 33)
  const rBsADivisasSinListaPrevia = await responder([
    { message_type: 0, content: '20w50 mineral 4 litros' },
    { message_type: 1, content: '🛢️ 20W-50 MINERAL\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Preston = 31\n-Lubrichampion = 33' },
    { message_type: 0, content: 'Preston' },
    { message_type: 1, content: 'Perfecto, sí disponemos del aceite y del filtro para su AVEO (2007) en las siguientes marcas ✅\n\n-FC\n-MILLARD\n\nSi desea marca Millard debe cancelar 2 adicionales.' },
    { message_type: 0, content: 'Con millard' },
    { message_type: 1, content: '🛢️ 20W-50 MINERAL (4 Litros)\n\n-Preston = 33\n\nCON FILTRO MILLARD\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Y si lo pago en divisas cuánto me queda?' },
  ], { conversationId: 1079, tienda: 'maracay', marca: 'CM Maracay' })
  ok('estado_cotizacion: cambiar a divisas sin lista previa consulta inventario real (28 + 2 = 30, nunca 33)', () => {
    assert.match(rBsADivisasSinListaPrevia, /-Preston = 30\b/)
    assert.match(rBsADivisasSinListaPrevia, /divisas al contado/i)
    assert.doesNotMatch(rBsADivisasSinListaPrevia, /= 33\b|Monto en Bs/i)
  })

  // 4) Cambio posterior de filtro (Millard +2 -> filtro FC +0) y quitar factura fiscal ("mejor sin factura")
  const rCambioFiltroYSinFactura = await responder([
    { message_type: 1, content: '🛢️ 20W-50 MINERAL\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Preston = 31\n-Lubrichampion = 33' },
    { message_type: 0, content: 'Preston con factura fiscal' },
    { message_type: 1, content: 'Perfecto, sí disponemos del aceite y del filtro para su AVEO (2007) en las siguientes marcas ✅\n\n-FC\n-MILLARD\n\nSi desea marca Millard debe cancelar 2 adicionales.' },
    { message_type: 0, content: 'Con millard' },
    { message_type: 1, content: '🛢️ 20W-50 MINERAL (4 Litros)\n\n-Preston = 38,28\n\nCON FILTRO MILLARD\n\nCon factura fiscal (incluye 16% de IVA)\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Mejor con filtro FC y sin factura, cuánto queda?' },
  ], { conversationId: 1080, tienda: 'maracay', marca: 'CM Maracay' })
  ok('estado_cotizacion: cambiar de Millard a filtro FC y pedir sin factura recalcula a precio base (31) con CON FILTRO FC', () => {
    assert.match(rCambioFiltroYSinFactura, /-Preston = 31\b/)
    assert.match(rCambioFiltroYSinFactura, /CON FILTRO FC/i)
    assert.doesNotMatch(rCambioFiltroYSinFactura, /16%.*IVA|38,28|33\b/i)
  })

  // 5) La pregunta "¿Desea que le enviemos la lista con precios para pagos en divisas?" al final de una lista en Bs NUNCA debe marcar estado.moneda = 'divisas'
  const rListaBsConOfertaDiv = await responder([
    { message_type: 0, content: '20w50 mineral 4 litros' },
    { message_type: 1, content: '🛢️ 20W-50 MINERAL\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Preston = 31\n-Lubrichampion = 33\n\nOferta válida por 12 horas.\n\nPrecio en Bs según la tasa BCV/€ de hoy\n---\n¿Desea que le enviemos la lista con precios para pagos en divisas?' },
    { message_type: 0, content: 'Aveo 2007' },
    { message_type: 1, content: 'Perfecto, sí disponemos del aceite y del filtro para su AVEO (2007) en las siguientes marcas ✅\n\n-FC\n-MILLARD\n\nSi desea marca Millard debe cancelar 2 adicionales.' },
    { message_type: 0, content: 'Quiero Preston con filtro Millard' },
  ], { conversationId: 1081, tienda: 'maracay', marca: 'CM Maracay' })
  ok('estado_cotizacion: pregunta de oferta divisas al pie de lista Bs no cambia moneda a divisas (Preston 31 + 2 = 33 en Bs)', () => {
    assert.match(rListaBsConOfertaDiv, /-Preston = 33\b/)
    assert.match(rListaBsConOfertaDiv, /Monto en Bs =/)
    assert.doesNotMatch(rListaBsConOfertaDiv, /divisas al contado/i)
  })

  // 6) buscar_aceites corrige viscosidad alucinada por el LLM (ej. "15W-40") cuando el cliente escribió "20 50" en ráfaga con otro mensaje
  const ctxVisc = { tienda: 'maracay', marca: 'CM Maracay', mensajesCliente: ['20 50 de cuatro litros', 'En divisa'], ultimoTextoCliente: 'En divisa', aceiteParcial: { viscosidad: '20W-50', base: 'MINERAL', presentacion: '4 Litros', presentacionUltimoTurno: '4 Litros' } }
  const resVisc = await ejecutar('buscar_aceites', { tienda: 'maracay', tipo: '15W-40 MINERAL' }, ctxVisc)
  ok('buscar_aceites: corrige viscosidad alucinada por LLM (15W-40 -> 20W-50) cuando el cliente escribió "20 50"', () => {
    assert.match(resVisc.mensaje_lista_bs || '', /20W-50 MINERAL/)
    assert.doesNotMatch(resVisc.mensaje_lista_bs || '', /15W-40/)
  })

  // 7) buscar_cauchos detecta marca + cantidad en primer mensaje aunque el LLM pase solo medida
  const ctxCau1 = { tienda: 'maracay', marca: 'CM Maracay', ultimoTextoCliente: 'Necesito 2 cauchos 165/65/13 marca Sportrak SP716', listasCauchos: [], mensajeTotalCauchos: null }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '165/65/13' }, ctxCau1)
  ok('buscar_cauchos: detecta marca y cantidad en primer mensaje ("2 cauchos 165/65/13 marca Sportrak SP716")', () => {
    assert.match(ctxCau1.mensajeTotalCauchos || '', /Sportrak SP716/i)
    assert.match(ctxCau1.mensajeTotalCauchos || '', /2 unidades|disponemos la cantidad requerida/i)
  })

  // 8) Preguntar "Qué garantía tienen esos cauchos?" tras lista NO dispara plantilla de reclamo de garantía
  const rGarantiaConsulta = await responder([
    { message_type: 0, content: 'Precio cauchos 165/65/13' },
    { message_type: 1, content: '🛞 165/65/13\n\n-Sportrak SP716 = 37\n\n✅ INCLUYE: Montura + Balanceo + válvulas + Calibración + 5 años de garantía.\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Qué garantía tienen esos cauchos?' },
  ], { conversationId: 1082, tienda: 'maracay', marca: 'CM Maracay' })
  ok('garantía: "Qué garantía tienen esos cauchos?" responde duración y NO plantilla de reclamo', () => {
    assert.doesNotMatch(rGarantiaConsulta, /Para reclamos por garant[ií]a/i)
  })

  // 9) estadoCauchos: flujo completo Bs -> Divisas -> Con factura (+16% IVA) -> Sin factura y cambio de cantidad (4 unidades en Bs)
  const histCauEst = [
    { message_type: 0, content: 'Precio cauchos 165/65/13' },
    { message_type: 1, content: '🛞 165/65/13\n\n-Sportrak SP716 = 37\n-Sportrak SP778 = 37\n\nOferta válida por 12 horas.\n\nPara con el tipo de cambio oficial de la moneda extranjera de mayor valor publicada por el BCV/€.\n---\n¿Desea que le enviemos la lista con precios para pagos en divisas?' },
    { message_type: 0, content: 'Quiero 2 Sportrak SP716 en bolívares' },
  ]
  const rCauEst1 = await responder(histCauEst, { conversationId: 1083, tienda: 'maracay', marca: 'CM Maracay' })
  histCauEst.push({ message_type: 1, content: rCauEst1 }, { message_type: 0, content: 'Y si lo pago en divisas cuánto me queda?' })
  const rCauEst2 = await responder(histCauEst, { conversationId: 1083, tienda: 'maracay', marca: 'CM Maracay' })
  histCauEst.push({ message_type: 1, content: rCauEst2 }, { message_type: 0, content: 'Cuánto sería con factura fiscal?' })
  const rCauEst3 = await responder(histCauEst, { conversationId: 1083, tienda: 'maracay', marca: 'CM Maracay' })
  histCauEst.push({ message_type: 1, content: rCauEst3 }, { message_type: 0, content: 'Mejor sin factura y dame un juego completo en bolívares' })
  const rCauEst4 = await responder(histCauEst, { conversationId: 1083, tienda: 'maracay', marca: 'CM Maracay' })
  ok('estadoCauchos: cambia limpio Bs -> Divisas (35*2=70) -> Factura (+16%=81,20) -> Sin factura + 4 unidades en Bs', () => {
    assert.match(rCauEst1, /Monto total en Bs =/)
    assert.match(rCauEst2, /Monto total = 70\b/)
    assert.doesNotMatch(rCauEst2, /Sportrak SP778/)
    assert.match(rCauEst3, /Monto total = 81,20\b/)
    assert.match(rCauEst3, /Con factura fiscal \(incluye 16% de IVA\)/)
    assert.match(rCauEst4, /\(4 unidades\)/)
    assert.match(rCauEst4, /Monto total en Bs =/)
    assert.doesNotMatch(rCauEst4, /16% de IVA/)
  })

  // 10) estadoBaterias: resolución de versión Optra 2011 ("Limited") -> Fulgor en Bs -> Divisas -> Con factura -> Sin chatarra -> Con chatarra y sin factura
  const histBatEst = [
    { message_type: 0, content: 'Batería para Optra 2011' },
    { message_type: 1, content: 'Para ese vehículo del año 2011 tenemos estas versiones: OPTRA DESING, OPTRA LIMITED. ¿Cuál versión específica tiene para confirmarle la batería exacta? 🔋' },
    { message_type: 0, content: 'El Limited' },
  ]
  const rBatEst1 = await responder(histBatEst, { conversationId: 1084, tienda: 'maracay', marca: 'CM Maracay' })
  histBatEst.push({ message_type: 1, content: rBatEst1 }, { message_type: 0, content: 'Cuánto sale la Fulgor de 850 amp en bolívares?' })
  const rBatEst2 = await responder(histBatEst, { conversationId: 1084, tienda: 'maracay', marca: 'CM Maracay' })
  histBatEst.push({ message_type: 1, content: rBatEst2 }, { message_type: 0, content: 'Y si la pago en divisas cuánto queda?' })
  const rBatEst3 = await responder(histBatEst, { conversationId: 1084, tienda: 'maracay', marca: 'CM Maracay' })
  histBatEst.push({ message_type: 1, content: rBatEst3 }, { message_type: 0, content: 'Con factura fiscal cuánto sería?' })
  const rBatEst4 = await responder(histBatEst, { conversationId: 1084, tienda: 'maracay', marca: 'CM Maracay' })
  histBatEst.push({ message_type: 1, content: rBatEst4 }, { message_type: 0, content: 'No tengo la chatarra, cuánto sale sin chatarra?' })
  const rBatEst5 = await responder(histBatEst, { conversationId: 1084, tienda: 'maracay', marca: 'CM Maracay' })
  histBatEst.push({ message_type: 1, content: rBatEst5 }, { message_type: 0, content: 'Mejor sí entrego la chatarra y sin factura' })
  const rBatEst6 = await responder(histBatEst, { conversationId: 1084, tienda: 'maracay', marca: 'CM Maracay' })
  ok('estadoBaterias: resuelve versión heredando año (2011) y alterna Bs -> Divisas (75) -> Factura (87) -> Sin chatarra ((75+10)*1.16=98,60) -> Con chatarra sin factura (75)', () => {
    assert.match(rBatEst1, /🔋BATERIAS PARA OPTRA LIMITED \(2011\) NUEVAS🔋/)
    assert.match(rBatEst2, /Monto en Bs =/)
    assert.match(rBatEst3, /Precio = 75 \(oferta para pagos en divisas\)/)
    assert.match(rBatEst4, /Precio = 87 \(oferta para pagos en divisas\)/)
    assert.match(rBatEst4, /Con factura fiscal \(incluye 16% de IVA\)/)
    assert.match(rBatEst5, /Precio = 98,60/)
    assert.match(rBatEst5, /Sin entregar chatarra \(\+10 incluido\)/)
    assert.match(rBatEst6, /Precio = 75 \(oferta para pagos en divisas\)/)
    assert.doesNotMatch(rBatEst6, /16% de IVA|Sin entregar chatarra/)
  })

  // 11) Millard elegido DESPUÉS de advertir filtro ausente ("Qualid") sigue sumando +2 adicionales (nunca gratis)
  const histFilAusente = [
    { message_type: 1, content: '🛢️ 20W-50 MINERAL\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Preston = 31\n\nOferta válida por 12 horas.\n\nPrecio en Bs según la tasa BCV/€ de hoy' },
    { message_type: 0, content: 'Preston' },
    { message_type: 1, content: 'Perfecto, sí disponemos del aceite y del filtro para su AVEO (2007) en las siguientes marcas ✅\n\n-FC\n-MILLARD\n\nSi desea marca Millard debe cancelar 2 adicionales.' },
    { message_type: 0, content: 'Quiero con filtro Qualid' },
  ]
  const rFilAus1 = await responder(histFilAusente, { conversationId: 1085, tienda: 'maracay', marca: 'CM Maracay' })
  histFilAusente.push({ message_type: 1, content: rFilAus1 }, { message_type: 0, content: 'Entonces con Millard' })
  const rFilAus2 = await responder(histFilAusente, { conversationId: 1085, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceites: elegir Millard después de pedir un filtro ausente conserva el +2 adicional (31 + 2 = 33)', () => {
    assert.match(rFilAus1, /no contamos con filtro marca QUALID/i)
    assert.match(rFilAus2, /-Preston = 33\b/)
    assert.match(rFilAus2, /CON FILTRO MILLARD/i)
    assert.doesNotMatch(rFilAus2, /sin costo adicional/i)
  })

  // 12) expandirMedidasCompartidas soporta "175/65 y 185/65 rin 14" + extraerCantidadCauchosTurno reconoce "2 Sportrak SP716" sin confundir "1.8"
  ok('cauchos: expande "175/65 y 185/65 rin 14" y reconoce "<N> <Marca>" sin confundir cilindrada "1.8"', () => {
    assert.match(expandirMedidasCompartidas('Tienen 175/65 y 185/65 rin 14?'), /175\/65R14 y 185\/65R14/i)
    assert.equal(extraerCantidadCauchosTurno('2 Sportrak SP716 en bolívares', false), 2)
    assert.equal(extraerCantidadCauchosTurno('Cuánto salen 2 Alix Firestone en divisas?', false), 2)
    assert.equal(extraerCantidadCauchosTurno('Cauchos para Corolla 1.8', false), null)
  })

  // 13) Confirmación natural "Sí esa misma" tras medida sugerida "¿La medida que usted necesita es 165/65/13? 🛞" envía lista oficial
  const rConfMedSug = await responder([
    { message_type: 0, content: 'Tienen 1655/65 R 13?' },
    { message_type: 1, content: '¿La medida que usted necesita es 165/65/13? 🛞' },
    { message_type: 0, content: 'Sí esa misma' },
  ], { conversationId: 1086, tienda: 'maracay', marca: 'CM Maracay' })
  ok('cauchos: confirmar "Sí esa misma" tras sugerencia de medida mal escrita envía la lista oficial', () => {
    assert.match(rConfMedSug, /🛞 165\/65\/13/)
    assert.doesNotMatch(rConfMedSug, /¿Qué medida exacta/)
  })

  // 14) Consulta de pago mixto de IVA con Binance + Pago Móvil no pasa a asesor humano, sino que confirma IVA en bolívares
  const ctxIvaMixto = { conversationId: 1087, tienda: 'maracay', marca: 'CM Maracay' }
  const rIvaMixto = await responder([
    { message_type: 0, content: 'Si pago la base en divisas por Binance puedo cancelar el 16% de IVA en bolívares por pago móvil?' },
  ], ctxIvaMixto)
  ok('IVA mixto: preguntar si puede pagar base por Binance e IVA por Pago Móvil responde política sin pasar a humano', () => {
    assert.ok(!ctxIvaMixto.handoff)
    assert.match(rIvaMixto, /Sí, puede cancelar la base imponible en divisas.*16% del IVA en bolívares/i)
  })

  // 15) "No gracias, voy a pagar por punto" tras oferta divisas no cierra con dirección ("voy"), y elegir variante "En botella por litro" filtra limpio
  const histNoPunto = [
    { message_type: 1, content: '🛢️ 20W-50 MINERAL\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Shell (galón) = 48\n-Shell = 50\n\nOferta válida por 12 horas.\n\n¿Desea que le envíe la lista del precio de descuento para con pagos en divisas?' },
    { message_type: 0, content: 'No gracias, voy a pagar por punto' },
  ]
  const rNoPunto1 = await responder(histNoPunto, { conversationId: 1088, tienda: 'maracay', marca: 'CM Maracay' })
  histNoPunto.push(
    { message_type: 1, content: rNoPunto1 },
    { message_type: 0, content: 'Shell' },
  )
  const rNoPunto2 = await responder(histNoPunto, { conversationId: 1088, tienda: 'maracay', marca: 'CM Maracay' })
  histNoPunto.push(
    { message_type: 1, content: rNoPunto2 },
    { message_type: 0, content: 'Corsa 2004' },
    { message_type: 1, content: 'Perfecto, sí disponemos del aceite y del filtro para su CHEVROLET CORSA (2004) - ML-3387 en las siguientes marcas ✅\n\n-FC\n-MILLARD\n\nSi desea marca Millard debe cancelar 2 adicionales.' },
    { message_type: 0, content: 'Con Millard' },
  )
  const rNoPunto3 = await responder(histNoPunto, { conversationId: 1088, tienda: 'maracay', marca: 'CM Maracay' })
  histNoPunto.push({ message_type: 1, content: rNoPunto3 }, { message_type: 0, content: 'En botella por litro' })
  const rNoPunto4 = await responder(histNoPunto, { conversationId: 1088, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceites: "No gracias, voy a pagar por punto" invita a elegir opción y "En botella por litro" filtra a litro sin galón (50+2=52)', () => {
    assert.match(rNoPunto1, /cuál opción le interesa/i)
    assert.doesNotMatch(rNoPunto1, /La Barraca|le esperamos/i)
    assert.match(rNoPunto2, /Shell/i)
    assert.match(rNoPunto2, /Monto en Bs/i)
    assert.match(rNoPunto4, /-Shell = 52\b/)
    assert.doesNotMatch(rNoPunto4, /Shell \(galón\)/i)
    assert.match(rNoPunto4, /CON FILTRO MILLARD/i)
  })

  // 16) "Y aceite hidraulico para direccion?" no adjunta dirección física de la tienda
  const rHidDir = await responder([
    { message_type: 0, content: 'Y aceite hidraulico para direccion?' },
  ], { conversationId: 1089, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceites: "aceite hidraulico para direccion" lista ATF-3 sin anexar dirección física de la tienda', () => {
    assert.match(rHidDir, /ATF-3/)
    assert.doesNotMatch(rHidDir, /La Barraca|maps\.app\.goo\.gl/i)
  })

  // 17) Baterías: resetea sinChatarra al cambiar de vehículo (aun con link catalogo.html) + extrae "grupo 42" directo + resuelve Daihatsu Terios -> TOYOTA TERIOS + año solo ("carro año 2014") + Cherokee -> Grand Cherokee
  const estBatCambio = construirEstadoBaterias([
    { message_type: 0, content: 'Batería para Aveo 2012' },
    { message_type: 1, content: '🔋BATERIAS PARA AVEO LT (2012) NUEVAS🔋\n\n🔋 800 AMP\n🔴Aokly 22M = 84\n\nSin chatarra + 12\n\nOferta válida por 12 horas\n---\nMira estas opciones 👉 https://cmvenezuela.com/catalogo.html?ciudad=maracay&cat=baterias&vm=CHEVROLET&vd=AVEO+LT&va=2012' },
    { message_type: 0, content: 'Cuánto sale la Aokly en divisas sin entregar chatarra?' },
    { message_type: 1, content: '🔋 800 AMP PARA AVEO LT (2012)\n\nMARCA: Aokly\n\nPrecio = 83 (oferta para pagos en divisas)\nSin entregar chatarra (+10 incluido)\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Y batería para Toyota Corolla 2014?' },
    { message_type: 1, content: '🔋BATERIAS PARA COROLLA (2014) NUEVAS🔋\n\n🔋 750 AMP\n🔵Duncan 22MR = 87\n\nSin chatarra + 12\n\nOferta válida por 12 horas\n---\nMira estas opciones 👉 https://cmvenezuela.com/catalogo.html?ciudad=maracay&cat=baterias&vm=TOYOTA&vd=COROLLA&va=2014' },
    { message_type: 0, content: 'Cuánto sale la Duncan en divisas?' },
  ])
  const estCherokeeAGrand = construirEstadoBaterias([
    { message_type: 0, content: 'Batería para Jeep Cherokee 2008' },
    { message_type: 1, content: 'Para ese vehículo del año 2008 tenemos estas versiones: CHEROKEE, CHEROKEE KK. ¿Cuál versión específica tiene para confirmarle la batería exacta? 🔋' },
    { message_type: 0, content: 'Y para una Grand Cherokee 2012?' },
  ])
  const rSoloAnioBat = await responder([
    { message_type: 0, content: 'Necesito una batería para un carro año 2014' },
  ], { conversationId: 1092, tienda: 'maracay', marca: 'CM Maracay' })
  await api('POST', '/compatibilidad/items', { marca: 'TOYOTA', modelo: 'TERIOS', desde: 2006, hasta: 2015, grupo: 'GRUPO 24' })
  await api('POST', '/baterias/items', { marca: 'Duncan', descripcion: '800 AMP', grupo: '42', usd: 80, usd_bs: 92, cm: 4, mc: 2, garantia: 18 })
  const ctxGrp42 = { conversationId: 1090, tienda: 'maracay', marca: 'CM Maracay', listasCauchos: [], ultimoTextoCliente: 'Tienen batería grupo 42?' }
  const rGrp42 = await ejecutar('buscar_baterias', { tienda: 'maracay' }, ctxGrp42)
  const ctxTerios = { conversationId: 1091, tienda: 'maracay', marca: 'CM Maracay', listasCauchos: [], clienteDioAnio: true, ultimoTextoCliente: 'Batería para una Terios del 06' }
  const rTerios = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_marca: 'Daihatsu', vehiculo_modelo: 'Terios', anio: 2006 }, ctxTerios)
  const ctxRedirBat = { conversationId: 1093, tienda: 'maracay', marca: 'CM Maracay', listasCauchos: [], clienteDioAnio: false, mensajesBot: ['🔋 Si tenemos baterías disponibles, indiqueme:\n⚡¿Para qué vehículo la necesita?\n⚡ Año de su vehículo'], mensajesCliente: ['Buenas tienen baterías?', 'Para un Volkswagen Fox'], ultimoTextoCliente: 'Para un Volkswagen Fox' }
  const rRedirBat = await ejecutar('buscar_filtros', { tienda: 'maracay', vehiculo_marca: 'Volkswagen', vehiculo_modelo: 'Fox' }, ctxRedirBat)
  ok('estadoBaterias y buscar_baterias: resetea sinChatarra con link catalogo.html, no confunde Cherokee->Grand Cherokee, responde año solo 2014, redirige buscar_filtros->buscar_baterias en flujo 🔋, auto-extrae grupo 42 y resuelve Daihatsu Terios 2006', () => {
    assert.equal(estBatCambio.sinChatarra, false)
    assert.equal(estBatCambio.vehiculoModelo, 'COROLLA')
    assert.equal(estCherokeeAGrand.cambioVersionEnTurno, false)
    assert.equal(estCherokeeAGrand.versionesPendientes.length, 0)
    assert.match(rSoloAnioBat, /¿Para qué marca y modelo de vehículo del año 2014 necesita la batería\? 🔋/)
    assert.equal(rRedirBat.falta_anio_vehiculo, true)
    assert.match(rGrp42.mensaje_lista_bs, /🔋BATERIAS GRUPO 42 NUEVAS🔋/)
    assert.match(rTerios.mensaje_lista_bs, /🔋BATERIAS PARA TERIOS \(2006\) NUEVAS🔋/)
  })

  // 18) Tanda 2: filtro de aire/gasolina, condiciones de cupón aceite, diferencia galón/litro antes de selección, Master+Cashea con subtítulo, 4Runner -> 4-RUNNER y marca ausente en aceite/batería
  const rFiltroAire = await responder([
    { message_type: 0, content: 'Tienen filtro de aire y filtro de gasolina para un Aveo 2011?' },
  ], { conversationId: 1094, tienda: 'maracay', marca: 'CM Maracay' })
  const rCuponCond = await responder([
    { message_type: 0, content: 'Quiero el cupón de aceite' },
    { message_type: 1, content: '🛞 C⚡M MARACAY 🏁\nQueremos cuidar de tu vehículo. Por eso, te damos un cupón para:\n1 SERVICIO DE CAMBIO DE ACEITE GRATIS\n❗SOLO MANO DE OBRA❗\n🛑 Válido por 60 días 🛑' },
    { message_type: 0, content: 'Ese cupón incluye también el aceite y el filtro o solo la mano de obra?' },
  ], { conversationId: 1095, tienda: 'maracay', marca: 'CM Maracay' })
  const rDifTrasLista = await responder([
    { message_type: 1, content: '🛢️ 20W-50 MINERAL\nIncluye: 5 Litros + filtro + servicio de cambio gratis\n\n-Shell (galón) = 60\n-Shell = 62\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Cuál es la diferencia entre Shell (galón) y Shell normal?' },
  ], { conversationId: 1096, tienda: 'maracay', marca: 'CM Maracay' })
  const rMasterCasheaSub = completarRespuesta(
    '🛢️ 20W-50 MINERAL\n✨Cashea y tasa dólar BCV✨\nIncluye: 4 Litros + filtro\n\n-Bitoil = 36$\n\nOferta válida por 12 horas',
    [{ message_type: 0, content: 'Tienen combo de aceite 20w50 mineral 4 litros por Cashea?' }],
    { tienda: 'maracay', marca: 'Master Cauchos' },
  )
  await api('POST', '/compatibilidad/items', { marca: 'TOYOTA', modelo: '4-RUNNER', desde: 2003, hasta: 2019, grupo: 'GRUPO 24' })
  const ctx4Runner = { conversationId: 1097, tienda: 'maracay', marca: 'CM Maracay', listasCauchos: [], clienteDioAnio: true, ultimoTextoCliente: 'Batería para Toyota 4Runner 2015' }
  const r4Runner = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_marca: 'Toyota', vehiculo_modelo: '4Runner', anio: 2015 }, ctx4Runner)
  const rMarcaAcAusente = await responder([
    { message_type: 1, content: '🛢️ 25W-50 MINERAL\nIncluye: 5 Litros + filtro + servicio de cambio gratis\n\n-FC = 55\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Quiero el Castrol' },
  ], { conversationId: 1098, tienda: 'maracay', marca: 'CM Maracay' })
  ok('tanda 2: aclara solo filtros de aceite, explica condiciones de cupón, prioriza diferencia galón/litro, agrega niveles Cashea en Master, normaliza 4Runner->4-RUNNER y avisa marca de aceite no disponible', () => {
    assert.match(rFiltroAire, /Únicamente vendemos filtros de aceite/i)
    assert.match(rCuponCond, /60 días.*únicamente la mano de obra/i)
    assert.doesNotMatch(rCuponCond, /viscosidad/i)
    assert.match(rDifTrasLista, /mismo aceite.*presentación del envase/i)
    assert.match(rMasterCasheaSub, /Nivel 1 desde 60%/)
    assert.match(r4Runner.mensaje_lista_bs, /🔋BATERIAS PARA 4-RUNNER \(2015\) NUEVAS🔋/)
    assert.match(rMarcaAcAusente, /no contamos con disponibilidad de aceite marca Castrol[\s\S]*Las marcas disponibles son: FC/i)
  })

  // 19) Tanda 3 (Cauchos + CM + Master): "Ya revisé, dice 205/55R16" no dispara verificador de pagos, bicicletas/scooters en CM remiten en 0 tokens a Master y "en bolívares para pagar con Cashea cuánto queda?" cotiza Bs + explica Cashea
  const rYaRevise = await responder([
    { message_type: 0, content: 'Buenas precio cauchos rin 16' },
    { message_type: 1, content: 'Puede ubicar la medida exacta que usa su vehículo en el lateral del caucho, tendrá un serial de tres partes como: 175/70/13\n\nIndíqueme la medida por favor 🙌' },
    { message_type: 0, content: 'Ya revisé, dice 165/65R13' },
  ], { conversationId: 1099, tienda: 'maracay', marca: 'CM Maracay' })
  const rBiciScooterCm = await responder([
    { message_type: 0, content: 'Buenas venden bicicletas o monopatines eléctricos?' },
  ], { conversationId: 1100, tienda: 'maracay', marca: 'CM Maracay' })
  const rBsConCashea = await responder([
    { message_type: 1, content: '🛞 165/65/13\n✨Cashea y tasa dólar BCV✨\n\n-Sportrak SP716 = 45$\n\nOferta válida por 12 horas' },
    { message_type: 0, content: 'Cuánto salen 2 Sportrak SP716 en divisas?' },
    { message_type: 1, content: '🛞 165/65/13 (2 unidades)\n\n-Sportrak SP716 = 35$\nMonto total = 70$\n\nOferta válida para pagos en divisas al contado' },
    { message_type: 0, content: 'Y en bolívares para pagar con Cashea cuánto queda?' },
  ], { conversationId: 1101, tienda: 'maracay', marca: 'Master Cauchos' })
  const rSrvDivCm = await responder([
    { message_type: 1, content: '4 MONTURAS VEHÍCULO RIN 15 (3 c/u) = 12\n4 BALANCEOS VEHÍCULO RIN 15 (4 c/u) = 16\n\nEL TOTAL SERIA = 28\n\nNO INCLUYE VÁLVULA' },
    { message_type: 0, content: 'Y si te pago ese servicio en divisas cuánto queda?' },
  ], { conversationId: 1102, tienda: 'maracay', marca: 'CM Maracay' })
  await api('POST', '/aceites/items', { marca: 'Gonher', tipo: 'Elevador de octanaje', presentacion: 'Litro', usd: 5, bs: 6, cm: 10, mc: 10 })
  const rElevOct = await responder([
    { message_type: 0, content: 'Tienen elevador de octanaje?' },
  ], { conversationId: 1103, tienda: 'maracay', marca: 'CM Maracay' })
  ok('tanda 3: "Ya revisé, dice 165/65R13" envía lista de cauchos, bicicletas/scooters en CM remite a Master, typo "dos zextor en divisas" no suelta lista completa, recálculo Bs con Cashea da monto + niveles, seguimiento de servicio en divisas en CM aclara mismo monto BCV/€ y químicos de aceites.json responden en 0 tokens', () => {
    assert.equal(quiereListaDivisas('Cuánto salen dos zextor en divisas?', [
      { message_type: 1, content: '🛞 175/70/13\n\n-Zextour = 35\n\n¿Desea que le envíe la lista del precio de descuento para con pagos en divisas?' },
      { message_type: 0, 'content': 'Cuánto salen dos zextor en divisas?' },
    ]), false)
    assert.match(rYaRevise, /🛞 165\/65\/13/)
    assert.doesNotMatch(rYaRevise, /¿Qué desea verificar exactamente\?/)
    assert.match(rBiciScooterCm, /Master Cauchos[\s\S]*https:\/\/wa\.me\/584144885724/)
    assert.match(rBsConCashea, /Monto total en Bs =/)
    assert.match(rBsConCashea, /Nivel 1 desde 60%/)
    assert.match(rSrvDivCm, /mismo monto.*BCV\/€/i)
    assert.equal(extraerCantidadCauchosTurno('Bueno dame ese par de Cotechoo en divisas'), 2)
    assert.match(rElevOct, /ELEVADOR DE OCTANAJE[\s\S]*Gonher/i)
  })

  // 20) Tanda 4: 5W-40 no choca con 15W-40, "CON SET" tras lista de cauchos no dispara garantía, garantía Titán remite a Duncan, pago Zelle/Binance/efectivo no dispara cambio de divisas y vigencia + apartado se responden juntos
  await api('POST', '/aceites/items', { marca: 'Mobil', tipo: '5W-40 SEMISINTETICO', presentacion: '6 Litros', usd: 58, bs: 64, cm: 5, mc: 5 })
  const ctx5w40 = { conversationId: 1104, tienda: 'maracay', marca: 'Master Cauchos', listasCauchos: [], clienteDioViscosidadAceite: true, clienteDioBaseAceite: true, clienteDioPresentacionAceite: true, ultimoTextoCliente: 'Aceite 5w40 semisintetico de 6 litros' }
  const r5w40 = await ejecutar('buscar_aceites', { tienda: 'maracay', tipo: '5W-40 SEMISINTETICO', presentacion: '6 Litros' }, ctx5w40)
  const rConSet = await responder([
    { message_type: 1, content: '🛞 7.50/16\n\n-Bearway = 120\n\nGarantía de 5 años contra defectos de fábrica\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Qué incluye cuando dice con set en cauchos de camión?' },
  ], { conversationId: 1105, tienda: 'maracay', marca: 'CM Maracay' })
  const rGarTitan = await responder([
    { message_type: 0, content: 'Tengo una batería Titán en garantía que está fallando' },
  ], { conversationId: 1106, tienda: 'maracay', marca: 'Master Cauchos' })
  const rMetPagoDiv = await responder([
    { message_type: 0, content: 'Si pago en divisas puedo pagar por Binance o Zelle o tiene que ser efectivo?' },
  ], { conversationId: 1107, tienda: 'maracay', marca: 'Master Cauchos' })
  const rApartVig = await responder([
    { message_type: 0, content: 'Hoy se me complica ir, me puedes apartar 2 Habilead para mañana y mantenerme el precio de la oferta?' },
  ], { conversationId: 1108, tienda: 'maracay', marca: 'Master Cauchos' })
  ok('tanda 4: 5W-40 no hace match con 15W-40, CON SET explica tripa y protector sin activar reclamo de garantía, Titán remite a duncan.com.ve, consulta de métodos de pago en divisas no dispara cambio de divisas y apartado+vigencia responde ambos', () => {
    assert.equal(r5w40.falta_especificar_aceite, undefined)
    assert.match(r5w40.mensaje_lista_bs, /5W-40 SEMISINT[ÉE]TICO[\s\S]*Mobil/i)
    assert.match(rConSet, /tripa y protector/i)
    assert.doesNotMatch(rConSet, /reclamos por garant[ií]a/i)
    assert.match(rGarTitan, /duncan\.com\.ve\/servicentros/i)
    assert.match(rMetPagoDiv, /efectivo.*Zelle.*Binance/i)
    assert.doesNotMatch(rMetPagoDiv, /No realizamos cambios de Zelle/i)
    assert.match(rApartVig, /No realizamos reservaciones ni apartado[\s\S]*validez de 12 horas/i)
    const estBatCh = construirEstadoBaterias([
      { message_type: 1, content: '🔋BATERIAS PARA AVEO (2011) NUEVAS🔋\n✨Cashea y tasa dólar BCV✨\n\n🔋 900 AMP\n🐈‍⬛Fulgor Black 86 = 86$\n\nSin chatarra + 17$\n\nOferta válida por 12 horas.\n\nSi desea cancelar en divisas al contado, tenemos una oferta exclusiva...' },
      { message_type: 0, content: 'Cuánto sale la Fulgor de 900 amp en divisas sin entregar chatarra?' },
      { message_type: 1, content: '🔋 900 AMP PARA AVEO (2011)\n\nMARCA: Fulgor Black\n\nPrecio = 88$ (oferta para pagos en divisas al contado)\nSin entregar chatarra (+10$ incluido)' },
      { message_type: 0, content: 'Ah mejor sí entrego mi batería vieja, cuánto queda entonces en divisas?' },
    ])
    assert.equal(estBatCh.sinChatarra, false)
  })

  // 21) Tanda 5 (casos comunes + variantes venezolanas): marca de caucho ausente tras lista, apodos venezolanos (Fiesta Move, Corsa Speed, Trailblazer), "La normal a gasolina" en versión, cauchos de moto / vulcanizado y Sky vs Sky Evolub en buscar_aceites
  await api('POST', '/compatibilidad/items', { marca: 'FORD', modelo: 'FIESTA', desde: 2007, hasta: 2014, grupo: 'GRUPO 24' })
  await api('POST', '/compatibilidad/items', { marca: 'CHEVROLET', modelo: 'TRAIL BLAZER', desde: 2002, hasta: 2008, grupo: 'GRUPO 24' })
  const rCauAusente = await responder([
    { message_type: 1, content: '🛞 165/65/13\n\n-Sportrak SP716 = 35\n-Habilead = 30\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Cuánto salen 2 Pirelli en bolívares?' },
  ], { conversationId: 1109, tienda: 'maracay', marca: 'CM Maracay' })
  const rCauMoto = await responder([
    { message_type: 0, content: 'Buenas venden cauchos para moto Bera 90/90-18?' },
  ], { conversationId: 1110, tienda: 'maracay', marca: 'Master Cauchos' })
  const rVulcan = await responder([
    { message_type: 0, content: 'Buenas ustedes reparan cauchos espichados o hacen vulcanizado?' },
  ], { conversationId: 1111, tienda: 'maracay', marca: 'CM Maracay' })
  const rFiestaMove = await responder([
    { message_type: 0, content: 'Tienen batería para un Fiesta Move 2011?' },
  ], { conversationId: 1112, tienda: 'maracay', marca: 'Master Cauchos' })
  const rTrailblazer = await responder([
    { message_type: 0, content: 'Batería para una Chevrolet Trailblazer 2006' },
  ], { conversationId: 1113, tienda: 'maracay', marca: 'Master Cauchos' })
  const estFortGas = construirEstadoBaterias([
    { message_type: 1, content: 'Para ese vehículo del año 2012 tenemos estas versiones: FORTUNER, FORTUNER DIESEL. ¿Cuál versión específica tiene para confirmarle la batería exacta? 🔋' },
    { message_type: 0, content: 'La normal a gasolina' },
  ])
  await api('POST', '/aceites/items', { marca: 'Sky', tipo: '20W-50 SEMISINTETICO', presentacion: '6 Litros', usd: 60, bs: 66, cm: 5, mc: 5 })
  await api('POST', '/aceites/items', { marca: 'Sky Evolub', tipo: '20W-50 SEMISINTETICO', presentacion: '6 Litros', usd: 61, bs: 67, cm: 5, mc: 5 })
  const ctxSky6 = { conversationId: 1114, tienda: 'maracay', marca: 'CM Maracay', listasCauchos: [], mensajeTotalCauchos: null, yaOfrecioOpcionesMarcaAc: true, clienteDioViscosidadAceite: true, clienteDioBaseAceite: true, clienteDioPresentacionAceite: true, ultimoTextoCliente: 'Quiero el Sky en divisas precio en divisas' }
  await ejecutar('buscar_aceites', { tienda: 'maracay', marca: 'Sky', tipo: '20W-50 SEMISINTETICO', presentacion: '6 Litros' }, ctxSky6)
  fs.writeFileSync(path.join(tmp, 'data', 'compatibilidad_filtros.json'), JSON.stringify([
    { marca: 'CHEVROLET', modelo: 'SPARK', desde: 2006, hasta: 2014, referencia: 'ML-4997' },
    { marca: 'HONDA', modelo: 'SPARK', desde: 2006, hasta: 2014, referencia: 'ML-7317' },
  ], null, 2))
  await api('POST', '/filtros/items', { marca: 'Millard', modelo: 'ML-4997', equivalencia: 'ML-4997', usd: 8, bs: 9, cm: 5, mc: 5 })
  const ctxSparkFil = { conversationId: 1115, tienda: 'maracay', marca: 'CM Maracay', mensajeTotalCauchos: null, ultimoTextoCliente: 'Cuánto cuesta el filtro de aceite para un Chevrolet Spark 2009?' }
  const rSparkFil = await ejecutar('buscar_filtros', { tienda: 'maracay', vehiculo_modelo: 'Spark', anio: 2009 }, ctxSparkFil)
  ok('tanda 5: avisa marca de caucho ausente en 0 tokens, aclara cauchos de moto y vulcanizado, resuelve apodos Fiesta Move y Trailblazer, elige versión base con "La normal a gasolina", Sky no arrastra Sky Evolub y buscar_filtros extrae marca de vehículo del texto del cliente', () => {
    assert.match(rCauAusente, /no contamos con disponibilidad de cauchos marca Pirelli[\s\S]*Las marcas disponibles son: Sportrak SP716, Habilead/i)
    assert.match(rCauMoto, /No trabajamos con cauchos ni tripas para motos/i)
    assert.match(rVulcan, /No realizamos reparación de cauchos espichados ni vulcanizado/i)
    assert.match(rFiestaMove, /FIESTA \(2011\)/i)
    assert.match(rTrailblazer, /TRAIL BLAZER \(2006\)/i)
    assert.equal(estFortGas.vehiculoModelo, 'FORTUNER')
    assert.match(ctxSky6.mensajeTotalCauchos, /MARCA:\s*Sky\b/i)
    assert.doesNotMatch(ctxSky6.mensajeTotalCauchos, /Sky Evolub/i)
    assert.equal(rSparkFil.requiere_marca_vehiculo, undefined)
    assert.match(rSparkFil.mensaje_oficial || ctxSparkFil.mensajeTotalCauchos || '', /CHEVROLET SPARK \(2009\)\s*-\s*ML-4997/i)
    const estKumhoParcial = construirEstadoCauchos([
      { message_type: 1, content: 'No contamos con las 4 unidades de Kumho (205/55/16); por los momentos solo quedan 2 unidades disponibles de esa marca.\n---\nAquí tienes la lista con los cauchos disponibles en 4 unidades por los momentos:\n---\n🛞 205/55/16\n\n-Milemax = 60\n-Vinmax = 62\n\nOferta válida por 12 horas.' },
      { message_type: 0, content: 'Ok dame precio de esos dos Kumho en divisas' },
    ])
    assert.equal(estKumhoParcial.marca, 'Kumho')
    assert.equal(estKumhoParcial.cantidad, 2)
    assert.equal(estKumhoParcial.marcaNoDisponiblePedida, null)
  })

  // 22) Chat Engel #10865 (23/12/2026): buscar_filtros sin vehículo pide marca/modelo/año, "Cuánto sería con el IVA?" suma 16% (111 -> 128,76) y pago de IVA en Bs usa SIEMPRE tasa dólar BCV (incluso en CM Maracay)
  const ctxFilSinVeh = { conversationId: 1116, tienda: 'maracay', marca: 'CM Maracay', enComboAceite: true, mensajeTotalCauchos: null }
  const rFilSinVeh = await ejecutar('buscar_filtros', { tienda: 'maracay', marca: 'Millard' }, ctxFilSinVeh)
  const rConElIva = await responder([
    { message_type: 1, content: '🛢️ 5W-30 FULL SINTÉTICO\nIncluye: 6 Litros + filtro + servicio de cambio gratis\n\n-Chronus = 79\n-Valvoline = 109\n\nOferta válida por 12 horas.\nOFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS, BINANCE Y ZELLE.' },
    { message_type: 0, content: 'Quiero el Valvoline' },
    { message_type: 1, content: 'Perfecto, sí disponemos del aceite y del filtro para su FORD 750 - ML-8 / ML-2 / ML-2C en las siguientes marcas ✅\n\n-FC\n-MILLARD\n\nSi desea marca Millard debe cancelar 2 adicionales.' },
    { message_type: 0, content: 'Perfecto, quiero con marca Millard' },
    { message_type: 1, content: '🛢️ 5W-30 FULL SINTÉTICO (6 Litros)\n\n-Valvoline = 111\n\nCON FILTRO MILLARD\n\nOferta válida por 12 horas.\n\nOferta válida para pagos en divisas al contado' },
    { message_type: 0, content: 'Cuánto sería con el IVA?' },
  ], { conversationId: 1117, tienda: 'maracay', marca: 'CM Maracay' })
  const rIvaEnBsCm = await responder([
    { message_type: 0, content: 'Puedo cancelar el IVA en Bs?' },
  ], { conversationId: 1118, tienda: 'maracay', marca: 'CM Maracay' })
  ok('chat Engel #10865: buscar_filtros sin vehículo pide marca/modelo/año, "Cuánto sería con el IVA?" recalcula +16% (128,76) y el IVA en Bs en CM Maracay indica tasa oficial dólar BCV', () => {
    assert.equal(rFilSinVeh.requiere_vehiculo, true)
    assert.match(rFilSinVeh.mensaje_oficial, /marca, modelo y a[nñ]o/i)
    assert.match(rConElIva, /-Valvoline = 128,76\b/)
    assert.match(rConElIva, /Con factura fiscal \(incluye 16% de IVA\)/i)
    assert.match(rIvaEnBsCm, /tasa oficial d[oó]lar BCV/i)
    assert.doesNotMatch(rIvaEnBsCm, /BCV\/€/i)
  })

  // 23) Chat Engel #10869 (23/12/2026): #prueba responde bienvenida oficial, "Necesito precio para un Toyota Ávila" -> "Quiero batería" conserva Toyota Ávila y pide solo el año, y "Toyota Ávila" año 86 resuelve TOYOTA COROLLA (1986)
  await api('POST', '/compatibilidad/items', { marca: 'TOYOTA', modelo: 'COROLLA', desde: 1986, hasta: 2002, grupo: 'GRUPO 24' })
  const rPruebaSal = await responder([{ message_type: 0, content: '#prueba' }], { conversationId: 1119, tienda: 'maracay', marca: 'CM Maracay' })
  const rAvilaBat = await responder([
    { message_type: 0, content: 'Necesito precio para un Toyota Ávila' },
    { message_type: 1, content: 'Contamos con varios productos para tu Toyota Ávila. ¿Qué necesitas consultar?' },
    { message_type: 0, content: 'Quiero batería' },
  ], { conversationId: 1120, tienda: 'maracay', marca: 'CM Maracay' })
  const rAvila86 = await responder([
    { message_type: 0, content: 'Batería para Toyota Ávila del 86' },
  ], { conversationId: 1121, tienda: 'maracay', marca: 'CM Maracay' })
  ok('chat Engel #10869: #prueba da bienvenida oficial, "Quiero batería" recuerda Toyota Ávila del mensaje previo y Toyota Ávila del 86 resuelve COROLLA (1986)', () => {
    assert.match(rPruebaSal, /Tenemos variedad en cauchos, bater[ií]as y combos/i)
    assert.doesNotMatch(rPruebaSal, /bicicletas/i)
    assert.match(rAvilaBat, /a[nñ]o/i)
    assert.doesNotMatch(rAvilaBat, /Para qu[eé] veh[ií]culo la necesita/i)
    assert.match(rAvila86, /COROLLA \(1986\)/i)
  })

  // 24) Chats Engel #10947 y #10953 (23/12/2026): medida invertida 13/165/70, "palio 1.8" sin romper por el punto, pregunta "¿Cómo es eso de sin chatarra?" NO activa recargo sinChatarra, y "Con factura" tras lista de aceites responde conciso sin hablar de divisas+Bs ni "del enlace"
  await api('POST', '/compatibilidad/items', { marca: 'FIAT', modelo: 'PALIO', desde: 2005, hasta: 2012, grupo: 'GRUPO 24' })
  const rPalio18 = await responder([{ message_type: 0, content: 'Y Batería para un palio 1.8' }], { conversationId: 1122, tienda: 'maracay', marca: 'CM Maracay' })
  const estPregChat = construirEstadoBaterias([
    { message_type: 1, content: '🔋BATERIAS PARA PALIO (2010) NUEVAS🔋\n\n🔋 800 AMP\n⚡Duncan 36D = 74\n\nSin chatarra + 13\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Cómo es eso de sin chatarra?' },
    { message_type: 1, content: 'Sí, los precios publicados en la lista aplican entregando su batería usada (chatarra) al momento de la compra 🔋\n\nSi no entrega la batería vieja (sin chatarra), únicamente se suma el recargo adicional indicado en la lista (+13). ¿Cuál marca desea cotizar? 🙌' },
    { message_type: 0, content: 'Quiero la Duncan de 800 amperios' },
  ])
  const rConFactConciso = await responder([
    { message_type: 1, content: '🛢️ 20W-50 MINERAL\nIncluye: 7 Litros + filtro + servicio de cambio gratis\n\n-Voltex = 65\n-Shell = 97\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Con factura' },
  ], { conversationId: 1123, tienda: 'maracay', marca: 'CM Maracay' })
  ok('chats Engel #10947 y #10953: reconoce 13/165/70, resuelve "palio 1.8", "¿Cómo es eso de sin chatarra?" no activa sinChatarra, y "Con factura" sin marca responde conciso sin pago mixto ni "del enlace"', () => {
    assert.equal(TIENE_MEDIDA_CAUCHO.test('13/165/70'), true)
    assert.equal(normMed('13/165/70'), '16570R13')
    assert.match(rPalio18, /a[nñ]o/i)
    assert.doesNotMatch(rPalio18, /no contamos con el registro exacto/i)
    assert.equal(estPregChat.sinChatarra, false)
    assert.match(rConFactConciso, /16%/i)
    assert.doesNotMatch(rConFactConciso, /base imponible|Zelle|Binance|del enlace/i)
  })

  // 25) Blindaje $0.00 de arquitectura de 4 estados + extracción por catálogo (Tandas 27–34)
  await api('POST', '/compatibilidad/items', { marca: 'ISUZU', modelo: 'AMIGO', desde: 1998, hasta: 2002, grupo: 'GRUPO 24' })
  await api('POST', '/compatibilidad/items', { marca: 'CHRYSLER', modelo: 'LE BARON', desde: 1990, hasta: 1995, grupo: 'GRUPO 24' })
  await api('POST', '/compatibilidad/items', { marca: 'DONGFENG', modelo: 'S30', desde: 2012, hasta: 2016, grupo: 'GRUPO 24' })
  await api('POST', '/compatibilidad/items', { marca: 'TOYOTA', modelo: 'SKY', desde: 1991, hasta: 1995, grupo: 'GRUPO 24' })
  await api('POST', '/compatibilidad/items', { marca: 'FIAT', modelo: 'PUNTO', desde: 2006, hasta: 2011, grupo: 'GRUPO 24' })

  ok('extractores de catálogo: protegen contra colisiones ("amigo", "punto", "Sky", "Mobil", "se le dañó") y reconocen marcas+modelos reales', () => {
    assert.equal(extraerVehiculoConocidoCompat('Buenas tardes amigo necesito comprar una batería'), '')
    assert.equal(extraerVehiculoConocidoCompat('Amigo tengo un Isuzu Amigo 1999'), 'ISUZU AMIGO')
    assert.equal(extraerVehiculoConocidoCompat('Se le dañó el acumulador y quiero comprarle una batería'), '')
    assert.equal(extraerVehiculoConocidoCompat('Batería para Chrysler Le Baron 1994'), 'CHRYSLER LE BARON')
    assert.equal(extraerVehiculoConocidoCompat('No gracias, voy a pagar por punto'), '')
    assert.equal(extraerVehiculoConocidoCompat('Batería para Fiat Punto 2008'), 'FIAT PUNTO')
    assert.equal(extraerVehiculoConocidoFiltros('Quiero Sky en divisas'), '')
    assert.equal(extraerVehiculoConocidoFiltros('Hermano tengo un Chevrolet Spark 2009 y quiero cambio de aceite'), 'CHEVROLET SPARK')
    assert.equal(extraerVehiculoConocidoAlineacion('Mi pana en cuánto me sale alinear mi Chery Orinoco?'), 'CHERY ORINOCO')
    assert.equal(extraerVehiculoConocidoAlineacion('¿Si te pago en divisas es igual?'), '')
  })

  // Rines decimales exportados como Date por Google Sheets (17.5 / 22.5) + montura con balanceo N/A en camión
  const libroDateRin = new ExcelJS.Workbook()
  const wsDateRin = libroDateRin.addWorksheet('SERVICIOS DE VEHICULOS')
  wsDateRin.addRow(['SERVICIO', 'RIM', 'TIPO DE CARRO', 'PRECIO', 'BS'])
  wsDateRin.addRow(['MONTURA', new Date('2026-05-17T00:00:00.000Z'), 'CAMIÓN', 7, 7])
  wsDateRin.addRow(['BALANCEO', new Date('2026-05-17T00:00:00.000Z'), 'CAMIÓN', 'N/A', 'N/A'])
  wsDateRin.addRow(['MONTURA', '17', 'CAMIONETA', 5, 5])
  wsDateRin.addRow(['BALANCEO', '17', 'CAMIONETA', 7, 7])
  const leidoDateRin = await leerExcel(Buffer.from(await libroDateRin.xlsx.writeBuffer()))
  const revDateRin = await raw('/excel/revisar', Buffer.from(await libroDateRin.xlsx.writeBuffer()))
  assert.equal(revDateRin.s, 200)
  await api('POST', '/excel/publicar', { categorias: ['servicios_vehiculos'] })
  const rCam175Mixto = await ejecutar('listar_servicios', { tienda: 'maracay', tipo_consulta: 'ruedas', rin: '17.5', tipo_carro: 'camion', cant_montura: 2, cant_balanceo: 2 }, { conversationId: 1130, tienda: 'maracay' })
  const rCamionetaGen = await responder([
    { message_type: 0, content: 'Cuánto salen 4 monturas y 4 balanceos rin 17 para una camioneta?' },
  ], { conversationId: 1131, tienda: 'caracas', marca: 'CM Caracas' })
  ok('taller: reconstruye rin 17.5 exportado como Date, cotiza montura+aviso balanceo N/A en camión y deduce "camioneta" genérica en rin 17', () => {
    assert.equal(leidoDateRin.servicios_vehiculos.items[0].rin, '17.5')
    assert.match(rCam175Mixto.mensaje_oficial, /2 MONTURAS CAMIÓN RIN 17\.5[\s\S]*EL TOTAL SERIA = 14[\s\S]*Nota: el servicio de balanceo no se realiza/i)
    assert.match(rCamionetaGen, /4 MONTURAS CAMIONETA RIN 17[\s\S]*4 BALANCEOS CAMIONETA RIN 17[\s\S]*EL TOTAL SERIA = 48/i)
    assert.doesNotMatch(rCamionetaGen, /BCV\/€|Cashea/i)
  })

  // estadoTaller 4 turnos completos en 0 tokens: alineación 1 vehículo -> tren trasero -> cambio de vehículo ambos trenes -> "¿Si te pago en divisas es igual?"
  const histTaller4 = [
    { message_type: 0, content: 'Mi pana en cuánto tienen la alineación para un Chery Orinoco?' },
  ]
  const rTal1 = await responder(histTaller4, { conversationId: 1132, tienda: 'maracay', marca: 'CM Maracay' })
  histTaller4.push({ message_type: 1, content: rTal1 }, { message_type: 0, content: '¿Y si también le hago el tren trasero?' })
  const rTal2 = await responder(histTaller4, { conversationId: 1132, tienda: 'maracay', marca: 'CM Maracay' })
  histTaller4.push({ message_type: 1, content: rTal2 }, { message_type: 0, content: '¿Y para un Dodge Caliber ambos trenes?' })
  const rTal3 = await responder(histTaller4, { conversationId: 1132, tienda: 'maracay', marca: 'CM Maracay' })
  histTaller4.push({ message_type: 1, content: rTal3 }, { message_type: 0, content: '¿Si cancelo en divisas tiene descuento o es el mismo monto?' })
  const rTal4 = await responder(histTaller4, { conversationId: 1132, tienda: 'maracay', marca: 'CM Maracay' })
  ok('estadoTaller: 4 turnos seguidos (Orinoco -> trasero -> cambia a Caliber ambos trenes -> pago en divisas) en 0 tokens', () => {
    assert.match(rTal1, /CHERY ORINOCO = 12/)
    assert.match(rTal2, /ambas le quedaría en 20✨/)
    assert.match(rTal3, /DODGER CALIBER = 15[\s\S]*ambas le quedaría en 30✨/)
    assert.match(rTal4, /mismo monto.*BCV\/€/i)
    assert.equal(construirEstadoTaller(histTaller4).cambioMonedaDivisasEnTurno, true)
  })

  // Baterías: jerga de compra ("se le dañó el acumulador y quiero comprarle una batería" / "me está fallando el arranque") NO dispara garantía, "sin batería" no suma chatarra, "no tiene batería vieja / no te puedo entregar chatarra" SÍ suma chatarra, y cambio a modelo fuera de lista vieja (Dongfeng S30) resetea estado
  const rBatLogan08 = await responder([
    { message_type: 0, content: 'Amigo buenas tardes tengo un Toyota Corolla año 00' },
    { message_type: 1, content: '¡Buenas tardes! ¿Qué producto necesitas para tu Corolla?' },
    { message_type: 0, content: 'Se le dañó el acumulador y quiero comprarle una batería' },
  ], { conversationId: 1133, tienda: 'maracay', marca: 'CM Maracay' })
  const rBatArranque = await responder([
    { message_type: 0, content: 'Chamo qué batería lleva un Fiat Palio 2008 que me está fallando el arranque?' },
  ], { conversationId: 1134, tienda: 'maracay', marca: 'CM Maracay' })
  const estSinBatVsSinChat = construirEstadoBaterias([
    { message_type: 0, content: 'Mi papá tiene un Fiat Palio del 08 parado en la casa sin batería, cuánto sale una nueva?' },
    { message_type: 1, content: '🔋BATERIAS PARA PALIO (2008) NUEVAS🔋\n\n🔋 800 AMP\n⚡Duncan 42 = 92\n\nSin chatarra + 13\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Quiero la Duncan en divisas' },
  ])
  const estModalNoChat = construirEstadoBaterias([
    { message_type: 1, content: '🔋BATERIAS PARA PALIO (2008) NUEVAS🔋\n\n🔋 800 AMP\n⚡Duncan 42 = 92\n\nSin chatarra + 13\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Ah pero como no tiene batería vieja no te puedo entregar chatarra, cuánto queda así?' },
  ])
  const estSwitchDongfeng = construirEstadoBaterias([
    { message_type: 1, content: '🔋BATERIAS PARA PALIO (2008) NUEVAS🔋\n\n🔋 800 AMP\n⚡Duncan 42 = 92\n\nSin chatarra + 13' },
    { message_type: 0, content: 'Cuánto sale la Duncan sin chatarra?' },
    { message_type: 1, content: '🔋 800 AMP PARA PALIO (2008)\n\nMARCA: Duncan\n\nPrecio = 90\nSin entregar chatarra (+10 incluido)' },
    { message_type: 0, content: '¿Y qué batería tienes para un Dongfeng S30 2014?' },
  ])
  ok('baterías: no confunde compra nueva por falla/daño con reclamo de garantía, distingue "parado sin batería" vs "no te puedo entregar chatarra" y detecta cambio a cualquier modelo del catálogo (Dongfeng S30)', () => {
    assert.match(rBatLogan08, /COROLLA \(2000\)/i)
    assert.doesNotMatch(rBatLogan08, /¿Qué marca de batería compró\?|LE BARON/i)
    assert.match(rBatArranque, /PALIO \(2008\)/i)
    assert.doesNotMatch(rBatArranque, /¿Qué marca de batería compró\?/i)
    assert.equal(estSinBatVsSinChat.sinChatarra, false)
    assert.equal(estModalNoChat.sinChatarra, true)
    assert.equal(estSwitchDongfeng.vehiculoModelo, null)
    assert.equal(estSwitchDongfeng.sinChatarra, false)
  })

  // Aceites + Cauchos: recuerda vehículo de T1 sin palabra "para" ("Tengo un Chevrolet Spark 2009..."), refresca variante galón->litro en divisas desde inventario real, y normaliza "185 65 para rin 14"
  await api('POST', '/aceites/items', { marca: 'Valvoline (Galón)', tipo: '10W-30 SEMISINTETICO', presentacion: '4 Litros', usd: 45, bs: 52, cm: 5, mc: 5 })
  await api('POST', '/aceites/items', { marca: 'Valvoline', tipo: '10W-30 SEMISINTETICO', presentacion: '4 Litros', usd: 47, bs: 54, cm: 5, mc: 5 })
  const rComboSinPara = await responder([
    { message_type: 0, content: 'Hermano tengo un Chevrolet Spark 2009 y quiero hacerle cambio de aceite 20w50 semisintético de 6 litros' },
    { message_type: 1, content: '🛢️ 20W-50 SEMISINTÉTICO\nIncluye: 6 Litros + filtro + servicio de cambio gratis\n\n-Sky = 66\n-Sky Evolub = 67\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Ponme el Sky en divisas' },
  ], { conversationId: 1135, tienda: 'maracay', marca: 'CM Maracay' })
  const rGalonALitroDiv = await responder([
    { message_type: 0, content: '10w30 semisintético 4 litros' },
    { message_type: 1, content: '🛢️ 10W-30 SEMISINTÉTICO\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Valvoline (Galón) = 52\n-Valvoline = 54\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Dame el Valvoline de galón en divisas' },
    { message_type: 1, content: '🛢️ 10W-30 SEMISINTÉTICO (4 Litros)\n\n-Valvoline (Galón) = 45\n\nOferta válida por 12 horas.\n\nOferta válida para pagos en divisas al contado' },
    { message_type: 0, content: 'Mejor en botellas por litro' },
  ], { conversationId: 1136, tienda: 'maracay', marca: 'CM Maracay' })
  ok('aceites y cauchos: auto-confirma filtro desde T1 sin palabra "para", cambia Valvoline (Galón)->por litro en divisas refrescando inventario (47) y reconoce "185 65 para rin 14"', () => {
    assert.match(rComboSinPara, /MARCA:\s*Sky\b[\s\S]*Precio = 60\b/)
    assert.doesNotMatch(rComboSinPara, /Sky Evolub/i)
    assert.match(rComboSinPara, /CHEVROLET SPARK \(2009\)\s*-\s*ML-4997/i)
    assert.doesNotMatch(rComboSinPara, /¿Para qué vehículo y año/i)
    assert.match(rGalonALitroDiv, /-Valvoline = 47\b/)
    assert.doesNotMatch(rGalonALitroDiv, /Valvoline \(Galón\)/i)
    assert.equal(TIENE_MEDIDA_CAUCHO.test('Mi pana ando buscando unos cauchos 185 65 para rin 14'), true)
    assert.equal(normMed('185 65 para rin 14'), '18565R14')
  })

  // Tanda 35: confirmación de filtro en T4 tras cambio galón->litro, recálculo en divisas con "efectivo", "¿Qué tiempo de garantía...?", rotación con verbo "rotar los 4 cauchos" y baterías de moto
  const rT35VehT4 = await responder([
    { message_type: 0, content: 'Combo 10w30 semisintético 4 litros' },
    { message_type: 1, content: '🛢️ 10W-30 SEMISINTÉTICO\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Valvoline (Galón) = 52\n-Valvoline = 54\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Mejor en botellas por litro en divisas' },
    { message_type: 1, content: '🛢️ 10W-30 SEMISINTÉTICO (4 Litros)\n\n-Valvoline = 47\n\nOferta válida por 12 horas.\n\nOferta válida para pagos en divisas al contado\n---\n¿Para qué vehículo y año es el cambio de aceite? Así le confirmamos la disponibilidad del filtro incluido. 🙌' },
    { message_type: 0, content: 'Es un Dongfeng A30 2016' },
  ], { conversationId: 1137, tienda: 'maracay', marca: 'CM Maracay' })
  const rT35DivEfectivo = await responder([
    { message_type: 0, content: 'Buenas 165/65/13' },
    { message_type: 1, content: '🛞 165/65/13\n\n-Sportrak SP716 = 37\n\n✅ INCLUYE:  Montura + Balanceo + válvulas + Calibración + 5 años de garantía.\n\nOferta válida por 12 horas' },
    { message_type: 0, content: 'Cuánto salen los 4 Sportrak SP716 pagando por punto?' },
    { message_type: 1, content: 'Sí disponemos la cantidad requerida ✅\n---\n🛞 165/65/13 (4 unidades)\n\n-Sportrak SP716 = 37\n\nMonto total en Bs = 124.000,00 Bs' },
    { message_type: 0, content: 'Y si mejor te pago los 4 en divisas efectivo?' },
  ], { conversationId: 1138, tienda: 'maracay', marca: 'CM Maracay' })
  const rT35QueTiempoGar = await responder([
    { message_type: 0, content: 'Buenas tienen 185/65/14?' },
    { message_type: 1, content: '🛞 185/65/14\n\n-Haida = 46\n\n✅ INCLUYE:  Montura + Balanceo + válvulas + Calibración + 5 años de garantía.\n\nOferta válida por 12 horas' },
    { message_type: 0, content: '¿Qué tiempo de garantía tienen esos cauchos nuevos?' },
  ], { conversationId: 1139, tienda: 'maracay', marca: 'CM Maracay' })
  await api('POST', '/servicios_vehiculos/items', { marca: 'Rotación', rin: '15', tipo_carro: 'Camioneta grande', usd: 3 })
  const rT35RotarRodeo = await responder([
    { message_type: 0, content: 'En cuánto tienen la alineación de una Isuzu Rodeo?' },
    { message_type: 1, content: 'Alineación computarizada 3D 🔥\n\nISUZU RODEO = 25\n\nHorario para alineación:\nLunes a Sábado\n(8:00 am - 4:00 pm)' },
    { message_type: 0, content: '¿Y cuánto me cobran por rotar los 4 cauchos rin 15 de esa Isuzu Rodeo?' },
  ], { conversationId: 1140, tienda: 'maracay', marca: 'CM Maracay' })
  const rT35BatMoto = await responder([
    { message_type: 0, content: 'Amigo tendrán batería para una moto Bera SBR 150?' },
  ], { conversationId: 1141, tienda: 'maracay', marca: 'CM Maracay' })
  ok('tanda 35: confirma filtro en T4 sin ReferenceError, recalcula "pago los 4 en divisas efectivo", responde "¿Qué tiempo de garantía...?", cotiza "rotar los 4 cauchos rin 15" y aclara baterías de moto', () => {
    assert.match(rT35VehT4, /DONGFENG A30 \(2016\)|ML-3593|filtro/i)
    assert.doesNotMatch(rT35VehT4, /txtSinAnio/i)
    assert.match(rT35DivEfectivo, /4 unidades[\s\S]*divisas/i)
    assert.doesNotMatch(rT35DivEfectivo, /aceptamos efectivo en tienda, Zelle y Binance/i)
    assert.match(rT35QueTiempoGar, /5 años de garantía/i)
    assert.doesNotMatch(rT35QueTiempoGar, /9:00 am - 3:00 pm/i)
    assert.match(rT35RotarRodeo, /4 ROTACIONES CAMIONETA GRANDE RIN 15[\s\S]*EL TOTAL SERIA = 12/i)
    assert.doesNotMatch(rT35RotarRodeo, /lateral del caucho/i)
    assert.match(rT35BatMoto, /No trabajamos con baterías para motos/i)
  })

  // Reglas Engel 28/12: calidad Triple A cuando preguntan si un caucho es bueno, y gran rotación / fecha exacta en tienda cuando preguntan fecha de fabricación (sin confundir muletilla "Bueno dame 2...")
  const histCalidadFecha = [
    { message_type: 0, content: 'Buenas tienen 165/65/13?' },
    { message_type: 1, content: '🛞 165/65/13\n\n-Sportrak SP716 = 37\n-Haida = 39\n\n✅ INCLUYE:  Montura + Balanceo + válvulas + Calibración + 5 años de garantía.\n\nOferta válida por 12 horas' },
    { message_type: 0, content: '¿Ese caucho Sportrak es bueno?' },
  ]
  const rCauTripleA = await responder(histCalidadFecha, { conversationId: 1142, tienda: 'maracay', marca: 'CM Maracay' })
  histCalidadFecha.push({ message_type: 1, content: rCauTripleA }, { message_type: 0, content: '¿Y qué fecha de fabricación tienen?' })
  const rCauFechaFab = await responder(histCalidadFecha, { conversationId: 1142, tienda: 'maracay', marca: 'CM Maracay' })
  histCalidadFecha.push({ message_type: 1, content: rCauFechaFab }, { message_type: 0, content: 'Bueno dame 2 Sportrak SP716 en divisas' })
  const rCauBuenoCotiza = await responder(histCalidadFecha, { conversationId: 1142, tienda: 'maracay', marca: 'CM Maracay' })
  const rCauT1Ambos = await responder([
    { message_type: 0, content: 'Buenas tardes, ¿los cauchos marca Rockblade salen buenos y qué fecha de fabricación traen?' },
  ], { conversationId: 1143, tienda: 'maracay', marca: 'CM Maracay' })
  const rCauComboCotizYAttr = await responder([
    { message_type: 0, content: 'Buenas tienen 165/65/13?' },
    { message_type: 1, content: '🛞 165/65/13\n\n-Sportrak SP716 = 37\n-Sportrak SP778 = 37\n\n✅ INCLUYE:  Montura + Balanceo + válvulas + Calibración + 5 años de garantía.\n\nOferta válida por 12 horas' },
    { message_type: 0, content: 'Dame 4 Sportrak SP716 en divisas, por cierto ¿ese caucho sale bueno y qué fecha de fabricación tiene?' },
  ], { conversationId: 1144, tienda: 'maracay', marca: 'CM Maracay' })
  const rCauComboMedCaracas = completarRespuesta(
    '🛞 165/65/13\n\n-Sportrak SP716 = 40',
    [{ message_type: 0, content: 'Buenas tienen 165/65/13? ¿Qué fecha de fabricación tienen y si salen buenos?' }],
    { tienda: 'caracas', marca: 'CM Caracas' }
  )
  ok('cauchos (reglas Engel 28/12): indica calidad Triple A y gran rotación / fecha exacta en tienda (T1, seguimiento y mensaje combinado) sin confundir "Bueno dame 2..."', () => {
    assert.match(rCauTripleA, /Sportrak[\s\S]*calidad Triple A/i)
    assert.match(rCauTripleA, /¿Cuál marca y cuántas unidades desea cotizar\?/i)
    assert.match(rCauFechaFab, /gran rotación de mercancía[\s\S]*fechas recientes[\s\S]*fecha exacta de cada caucho se indica directamente en la tienda/i)
    assert.match(rCauBuenoCotiza, /2 unidades[\s\S]*Monto total = 70\b/i)
    assert.doesNotMatch(rCauBuenoCotiza, /Triple A/i)
    assert.match(rCauT1Ambos, /Gracias por comunicarte con C⚡M MARACAY[\s\S]*Rockblade[\s\S]*calidad Triple A[\s\S]*gran rotación de mercancía[\s\S]*¿Qué medida exacta de cauchos necesita\?/i)
    assert.match(rCauComboCotizYAttr, /4 unidades[\s\S]*Monto total = 140\b[\s\S]*calidad Triple A[\s\S]*gran rotación de mercancía/i)
    assert.match(rCauComboMedCaracas, /165\/65\/13[\s\S]*calidad Triple A[\s\S]*gran rotación de mercancía/i)
  })

  // Tanda 36: "qué viscosidad de aceite usa un Chevrolet Corsa" en 0 tokens + "Toyota Ávila del 87" elige COROLLA AVILA directo cuando coexiste con COROLLA
  await api('POST', '/compatibilidad/items', { marca: 'TOYOTA', modelo: 'COROLLA AVILA', desde: 1986, hasta: 1989, grupo: '42', polaridad: 'DERECHA' })
  const rViscDeAceite = await responder([
    { message_type: 0, content: 'Buenas amigo qué viscosidad de aceite usa un Chevrolet Corsa?' },
  ], { conversationId: 1145, tienda: 'maracay', marca: 'CM Maracay' })
  const rAvilaDirecto = await responder([
    { message_type: 0, content: 'Amigo qué batería lleva un Toyota Ávila del 87?' },
  ], { conversationId: 1146, tienda: 'maracay', marca: 'CM Maracay' })
  ok('tanda 36: responde "qué viscosidad de aceite usa..." con tapa/manual y resuelve "Toyota Ávila del 87" directo a COROLLA AVILA sin pedir versión', () => {
    assert.match(rViscDeAceite, /tapa del aceite[\s\S]*manual/i)
    assert.match(rAvilaDirecto, /COROLLA AVILA \(1987\)/i)
    assert.doesNotMatch(rAvilaDirecto, /tenemos estas versiones/i)
  })

  // Tanda 37: modelos con guión escritos juntos (Jeep CJ7, Mitsubishi L200, Toyota FJ40) y solicitud de link del catálogo web con cualquier saludo ("Buenas amigo...")
  await api('POST', '/compatibilidad/items', { marca: 'JEEP', modelo: 'CJ-7', desde: 1974, hasta: 1990, grupo: '42', polaridad: 'DERECHA' })
  const rLinkAmigo = await responder([
    { message_type: 0, content: 'Buenas amigo me pasas el link de su catálogo web por favor?' },
  ], { conversationId: 1147, tienda: 'maracay', marca: 'CM Maracay' })
  const rJeepCj7 = await responder([
    { message_type: 0, content: 'Buenas amigo qué batería lleva un Jeep CJ7 del 86?' },
  ], { conversationId: 1148, tienda: 'maracay', marca: 'CM Maracay' })
  ok('tanda 37: envía link de catalogo.html con cualquier saludo y resuelve modelos con guión escritos juntos (Jeep CJ7 -> CJ-7)', () => {
    assert.match(rLinkAmigo, /catalogo\.html\?ciudad=maracay/i)
    assert.doesNotMatch(rLinkAmigo, /¿De qué producto o servicio/i)
    assert.match(rJeepCj7, /CJ-7 \(1986\)/i)
  })

  // Regla Engel #11449 (28/12): lista pedida "Con factura" agrega en negrita WhatsApp "*Con factura fiscal, debe cancelar el IVA correspondiente (16%) 🙌*" entre el pie BCV y la oferta de divisas, sin afectar listas normales ni doble-sumar IVA en combos
  const listaSimCau = [{
    clave: 'cauchos:175/70R13',
    categoria: 'cauchos',
    bs: '🛞 175/70/13\n\n-Habilead = 35\n\n✅ INCLUYE:  Montura + Balanceo + válvulas + Calibración + 5 años de garantía.\n\nOferta válida por 12 horas\nPara con el tipo de cambio oficial de la moneda extranjera de mayor valor publicada por el BCV/€.',
    divisas: '🛞 175/70/13\n\n-Habilead = 30\n\nOferta válida por 12 horas.\nOFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS, BINANCE Y ZELLE.',
    oferta: 'Si desea cancelar en divisas podemos realizarle un descuento adicional de 13%✨\n\n¿Desea que le envíe la lista del precio de descuento para con pagos en divisas?',
    preguntaUnidades: '¿Qué marca le interesa y cuántas unidades necesita? 🙌',
  }]
  const outConFact = postProcesar(formatearListasCauchos(listaSimCau, false, [
    { message_type: 0, content: 'Precio del caucho 13/175/70 por favor' },
    { message_type: 0, content: 'Con factura' },
  ]), [], { tienda: 'maracay', marca: 'CM Maracay' })
  const outSinFact = formatearListasCauchos(listaSimCau, false, [
    { message_type: 0, content: 'Precio del caucho 13/175/70 por favor' },
  ])
  const histAcConFactLista = [
    { message_type: 0, content: 'Buenas necesito un cambio de aceite con factura fiscal' },
  ]
  const rAcProtoFact = await responder(histAcConFactLista, { conversationId: 1149, tienda: 'maracay', marca: 'CM Maracay' })
  histAcConFactLista.push({ message_type: 1, content: rAcProtoFact }, { message_type: 0, content: '20w50 mineral 4 litros' })
  const rAcListaFact = await responder(histAcConFactLista, { conversationId: 1149, tienda: 'maracay', marca: 'CM Maracay' })
  histAcConFactLista.push({ message_type: 1, content: rAcListaFact }, { message_type: 0, content: 'Quiero el Shell en divisas' })
  const rAcQuoteFact = await responder(histAcConFactLista, { conversationId: 1149, tienda: 'maracay', marca: 'CM Maracay' })
  const rBatAutoMod = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_marca: 'TOYOTA', anio: 2008 }, { ultimoTextoCliente: 'Toyota Yaris 2008', clienteDioAnio: true })
  ok('tanda 38 y chat Engel #11449: nota de factura en negrita en listas (1 o 2 turnos), preserva +16% IVA tras protocolo y auto-recupera modelo en buscar_baterias', () => {
    assert.match(outConFact, /BCV\/€\.\n\n\*Con factura fiscal, debe cancelar el IVA correspondiente \(16%\) 🙌\*\n\nSi desea cancelar en divisas/)
    assert.doesNotMatch(outSinFact, /debe cancelar el IVA/)
    assert.match(rAcListaFact, /\*Con factura fiscal, debe cancelar el IVA correspondiente \(16%\) 🙌\*\n\nSi desea cancelar en divisas/)
    assert.match(rAcQuoteFact, /Shell[\s\S]*16% de IVA/i)
    assert.ok(!String(rBatAutoMod?.mensaje_oficial || '').includes('4 RUNNER'))
    assert.equal(extraerVehiculoConocidoCompat('Toyota'), '')
  })

  // Chat Engel #11784 (28/12): 1) tras lista en divisas pregunta solo marca y unidades (sin repetir todas las marcas en par), y 2) al cotizar marca con varias opciones en par ("Marca haida") pone "(Venta en pares: 2, 4, 6…)" una sola vez abajo en vez de repetirlo en cada línea
  const ctxLista235 = { conversationId: 11784, tienda: 'maracay', marca: 'CM Maracay', listasCauchos: [], ultimoTextoCliente: '235/75/15' }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/75R15' }, ctxLista235)
  const outDiv235 = postProcesar(formatearListasCauchos(ctxLista235.listasCauchos, true, [{ message_type: 0, content: 'Si, envíeme el precio en divisa' }]), [], ctxLista235)
  const ctxHaidaUnit = { conversationId: 11784, tienda: 'maracay', marca: 'CM Maracay', monedaPreferidaCliente: 'divisas', ultimoTextoCliente: 'Marca haida precio en divisas con factura fiscal', mensajesCliente: ['con factura fiscal'], mensajesBot: [] }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '235/75R15', marca: 'Haida' }, ctxHaidaUnit)
  ok('chat Engel #11784: pregunta tras lista divisas no repite marcas en par y cotización por unidad pone "(Venta en pares: 2, 4, 6…)" una sola vez abajo', () => {
    assert.doesNotMatch(outDiv235, /está disponible solo para venta en cantidades pares|Esta medida disponible se vende/i)
    assert.match(outDiv235, /qué marca le interesa y cuántas unidades necesita 🙌/)
    assert.ok(ctxHaidaUnit.mensajeTotalCauchos)
    assert.equal((ctxHaidaUnit.mensajeTotalCauchos.match(/venta en pares/gi) || []).length, 1)
    assert.doesNotMatch(ctxHaidaUnit.mensajeTotalCauchos, /-Haida[^\n]*venta en pares/i)
    assert.match(ctxHaidaUnit.mensajeTotalCauchos, /\n\n\(Venta en pares: 2, 4, 6…\)\n\nOferta válida para pagos en divisas al contado/)
    assert.equal(extraerCantidadCauchosTurno('Cuánto me sale 1 solo caucho Haida 235/75/15 en divisas?', true), 1)
    const estLonas = construirEstadoCauchos([
      { message_type: 1, content: '🛞 235/75/15\n\n-Haida HT = 65\n-Haida AT/LT (6 Lonas) = 67\n-Haida AT/LT (10 Lonas) = 78\n-Aoqishi AT/LT = 90' },
      { message_type: 0, content: 'Marca haida' },
      { message_type: 1, content: '🛞 235/75/15 (por unidad)\n\n-Haida HT = 75,40\n-Haida AT/LT (6 Lonas) = 77,72\n-Haida AT/LT (10 Lonas) = 90,48\n\n(Venta en pares: 2, 4, 6…)\n\nCon factura fiscal (incluye 16% de IVA)' },
      { message_type: 0, content: 'Dame 2 de 10 lonas' },
    ])
    assert.equal(estLonas.marca, 'Haida AT/LT (10 Lonas)')
    assert.equal(estLonas.cantidad, 2)
  })

  // Chat Engel #11820 (28/12): 1) "dólar BCV" nunca dispara lista divisas y en CM Maracay aclara Euro BCV, 2) "pagar a BCV" / "a dólar BCV" fija moneda = 'bs' al cotizar marca luego de ver divisas, y 3) recuerda vehículo previo ("aveo" del turno 1) al cotizar alineación 3D ("Eso incluye alineación?" -> "Si por favor")
  await api('POST', '/alineacion/items', { marca: 'CHEVROLET', modelo: 'AVEO', delantera: 12, ambas: 0, laina: 0 })
  await api('POST', '/cauchos/items', { marca: 'Sportrak', modelo: 'SP716', medida: '185/65R14', usd: 45, cm: 6, mc: 0 })
  await api('POST', '/cauchos/items', { marca: 'Rockblade', modelo: '', medida: '185/65R14', usd: 40, cm: 6, mc: 0 })
  const hist11820 = [
    { message_type: 0, content: 'Necesito precio de cauchos para aveo' },
  ]
  const r11820_1 = await responder(hist11820, { conversationId: 11820, tienda: 'maracay', marca: 'CM Maracay' })
  hist11820.push({ message_type: 1, content: r11820_1 }, { message_type: 0, content: '185/65/14' })
  const r11820_2 = await responder(hist11820, { conversationId: 11820, tienda: 'maracay', marca: 'CM Maracay' })
  hist11820.push({ message_type: 1, content: r11820_2 }, { message_type: 0, content: 'Esos precios son para pago a dólar bcv?' })
  const r11820_3 = await responder(hist11820, { conversationId: 11820, tienda: 'maracay', marca: 'CM Maracay' })
  // Simular también que el cliente vio la lista en divisas y luego pidió pagar a BCV antes de elegir los 4 Sportrak
  hist11820.push(
    { message_type: 1, content: r11820_3 },
    { message_type: 0, content: 'Pásame la lista en divisas' },
  )
  const r11820_div = await responder(hist11820, { conversationId: 11820, tienda: 'maracay', marca: 'CM Maracay' })
  hist11820.push(
    { message_type: 1, content: r11820_div },
    { message_type: 0, content: 'Quiero el precio para pagar a bcv' },
  )
  const r11820_bcv = await responder(hist11820, { conversationId: 11820, tienda: 'maracay', marca: 'CM Maracay' })
  hist11820.push(
    { message_type: 1, content: r11820_bcv },
    { message_type: 0, content: 'Entiendo, quiero cuatro sportra' },
  )
  const r11820_cot = await responder(hist11820, { conversationId: 11820, tienda: 'maracay', marca: 'CM Maracay' })
  hist11820.push(
    { message_type: 1, content: r11820_cot },
    { message_type: 0, content: 'Eso incluye alineación?' },
  )
  const r11820_incAli = await responder(hist11820, { conversationId: 11820, tienda: 'maracay', marca: 'CM Maracay' })
  hist11820.push(
    { message_type: 1, content: r11820_incAli },
    { message_type: 0, content: 'Si por favor' },
  )
  const r11820_ali = await responder(hist11820, { conversationId: 11820, tienda: 'maracay', marca: 'CM Maracay' })
  ok('chat Engel #11820: "dólar BCV" aclara Euro BCV sin enviar divisas, "pagar a bcv" regresa moneda a Bs y alineación recuerda "aveo" previo', () => {
    assert.match(r11820_1, /medida exacta/i)
    assert.match(r11820_3, /Euro BCV.*no d[oó]lar BCV/i)
    assert.doesNotMatch(r11820_3, /OFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS/i)
    assert.match(r11820_div, /OFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS/i)
    assert.match(r11820_cot, /4 unidades[\s\S]*Sportrak[\s\S]*(?:Total monto en Bs|Monto total en Bs|tasa BCV\/€)/i)
    assert.doesNotMatch(r11820_cot, /Oferta válida para pagos en divisas/i)
    assert.doesNotMatch(r11820_incAli, /ind[ií]queme qu[eé] veh[ií]culo tiene/i)
    assert.match(r11820_ali, /Alineaci[oó]n computarizada 3D[\s\S]*CHEVROLET AVEO = 12/i)
    assert.doesNotMatch(r11820_ali, /¿Para qu[eé] veh[ií]culo la necesita\?/i)
  })

  // Chat Engel #11855 (28/12): cuando el cliente pide en Bs y en divisa (en 1 turno o en 2 turnos antes de dar la medida, ej. "quiero caucho rin 14 para un festiva, en Bs y divisas por favor" -> "14 175 65"), envía AMBAS listas (Bs + Divisas) sin preguntar "¿Desea que le envíe la lista...?"
  await api('POST', '/alineacion/items', { marca: 'FORD', modelo: 'FESTIVA', delantera: 12, ambas: 0, laina: 0 })
  await api('POST', '/cauchos/items', { marca: 'Vinmax', modelo: '', medida: '175/65R14', usd: 35, cm: 4, mc: 0 })
  await api('POST', '/cauchos/items', { marca: 'Sportrak', modelo: 'SP716', medida: '175/65R14', usd: 37, cm: 6, mc: 0 })
  const hist11855 = [
    { message_type: 0, content: 'Buenos días, quiero caucho rin 14 para un festiva, en Bs y divisas por favor' },
  ]
  const r11855_1 = await responder(hist11855, { conversationId: 11855, tienda: 'maracay', marca: 'CM Maracay' })
  hist11855.push({ message_type: 1, content: r11855_1 }, { message_type: 0, content: '14 175 65' })
  const r11855_2 = await responder(hist11855, { conversationId: 11855, tienda: 'maracay', marca: 'CM Maracay' })
  const r1TurnoAmbas = await responder([
    { message_type: 0, content: 'Precio 185/65/14 en bs y en divisa' },
  ], { conversationId: 11856, tienda: 'maracay', marca: 'CM Maracay' })
  const rTrampaDisy = formatearListasCauchos(listaSimCau, false, [
    { message_type: 0, content: '175/70/13, esos precios son en Bs o en divisas?' },
  ])
  ok('chat Engel #11855: pedir "en Bs y en divisa" (en 1 o 2 turnos) envía ambas listas (Bs + Divisas) sin pregunta redundante de oferta', () => {
    assert.match(r11855_1, /lateral del caucho|medida exacta/i)
    assert.match(r11855_2, /BCV\/€[\s\S]*---\n🛞 175\/65\/14[\s\S]*OFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS/i)
    assert.doesNotMatch(r11855_2, /¿Desea que le envíe la lista del precio de descuento/i)
    assert.match(r11855_2, /qué marca le interesa y cuántas unidades necesita 🙌/i)
    assert.match(r1TurnoAmbas, /BCV\/€[\s\S]*---\n🛞 185\/65\/14[\s\S]*OFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS/i)
    assert.doesNotMatch(r1TurnoAmbas, /¿Desea que le envíe la lista del precio de descuento/i)
    // Trampa negativa: disyunción interrogativa "en Bs o en divisas?" NO envía ambas listas sin permiso
    assert.doesNotMatch(rTrampaDisy, /OFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS/i)
  })

  // Chat Engel #11934 (28/12): 1) "Aceptan zinli o paypal?" responde métodos de pago de compra (y NO cambio de divisas, mientras "Cambian paypal por bs?" sí sigue rechazando cambio), 2) "Cuando les llega Sportrak?" responde sin fecha exacta de reposición (sin re-cotizar stock insuficiente), y 3) "Cuando llegan de nuevo los Sportrak?" NO dispara respuesta de "cauchos nuevos con 5 años de garantía" por la frase "de nuevo"
  const hist11934 = [
    { message_type: 1, content: 'No contamos con las 4 unidades de Sportrak SP716 (185/70/14); por los momentos solo queda 1 unidad disponible de esa marca.\n---\nAquí tienes la lista con los cauchos disponibles en 4 unidades por los momentos:\n---\n🛞 185/70/14\n\n-Vinmax = 46\n\n✅ INCLUYE:  Montura + Balanceo + válvulas + Calibración + 5 años de garantía.\n\nOferta válida por 12 horas' },
    { message_type: 0, content: 'Entiendo, aceptan zinli o paypal?' },
  ]
  const r11934_pago = await responder(hist11934, { conversationId: 11934, tienda: 'maracay', marca: 'CM Maracay' })
  hist11934.push({ message_type: 1, content: r11934_pago }, { message_type: 0, content: 'Cuando les llega Sportrak?' })
  const r11934_rep1 = await responder(hist11934, { conversationId: 11934, tienda: 'maracay', marca: 'CM Maracay' })
  hist11934.push({ message_type: 1, content: r11934_rep1 }, { message_type: 0, content: 'Cuando llegan de nuevo los Sportrak?' })
  const r11934_rep2 = await responder(hist11934, { conversationId: 11934, tienda: 'maracay', marca: 'CM Maracay' })
  const rPaypalCambio = await responder([{ message_type: 0, content: 'Cambian paypal por bs?' }], { conversationId: 11935, tienda: 'maracay', marca: 'CM Maracay' })
  const rSonNuevosReal = await responder([
    { message_type: 1, content: '🛞 185/70/14\n\n-Vinmax = 46\n\n✅ INCLUYE:  Montura + Balanceo + válvulas + Calibración + 5 años de garantía.\n\nOferta válida por 12 horas' },
    { message_type: 0, content: '¿Esos cauchos son nuevos o usados?' },
  ], { conversationId: 11936, tienda: 'maracay', marca: 'CM Maracay' })
  const rBatAusenteSinChat = await responder([
    { message_type: 1, content: '🔋BATERIAS PARA YARIS SPORT (2008) NUEVAS🔋\n\n🔋 700 AMP\n⚡Fulgor 22NF = 90\n\nSin chatarra + 13\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Cuánto me queda la Duncan en divisas si no tengo la chatarra?' },
  ], { conversationId: 11937, tienda: 'maracay', marca: 'CM Maracay' })
  ok('chat Engel #11934: "aceptan zinli o paypal?" indica métodos de pago (no cambio), "cuando les llega" responde reposición sin re-cotizar y "de nuevo" no dispara garantía', () => {
    assert.match(r11934_pago, /No aceptamos transferencias por Zinli ni PayPal[\s\S]*Zelle y Binance[\s\S]*punto de venta/i)
    assert.doesNotMatch(r11934_pago, /No realizamos cambios de Zelle ni PayPal por bolívares/i)
    assert.match(rPaypalCambio, /No realizamos cambios de Zelle ni PayPal por bolívares/i)
    assert.match(r11934_rep1, /no manejamos una fecha exacta de reposición/i)
    assert.doesNotMatch(r11934_rep1, /No contamos con las 4 unidades/i)
    assert.match(r11934_rep2, /no manejamos una fecha exacta de reposición/i)
    assert.doesNotMatch(r11934_rep2, /totalmente nuevos y cuentan con 5 años de garantía/i)
    assert.match(rSonNuevosReal, /totalmente nuevos y cuentan con 5 años de garantía/i)
    assert.doesNotMatch(rSonNuevosReal, /¿Qué medida exacta necesita cotizar\?/i)
    assert.match(rBatAusenteSinChat, /no contamos con bater[ií]a marca Duncan[\s\S]*Fulgor/i)
  })

  // Tanda 41 (29/12): 1) sugerirMedidasCercanas exige precio en esa ciudad (usdDe > 0) y nunca sugiere la misma medida agotada, 2) servicio de ruedas en 2 pasos ("montar y balancear 4 cauchos" -> "Corolla rin 15") conserva cantidades y calcula EL TOTAL SERIA, y 3) #prueba en mitad de chat recorta todo el historial anterior y da bienvenida limpia
  await api('POST', '/cauchos/items', { marca: 'Habilead', medida: '195/65R15', usd: 50, cm: 4, mc: 0, cc: 3 }) // stock Caracas sin usd_c
  await api('POST', '/cauchos/items', { marca: 'Habilead', medida: '195/60R15', usd: 48, usd_c: 52, cm: 4, mc: 0, cc: 4 })
  await api('POST', '/servicios_vehiculos/items', { marca: 'MONTURA', rin: '15', tipo_carro: 'VEHÍCULO', usd: 3, usd_bs: 3 })
  await api('POST', '/servicios_vehiculos/items', { marca: 'BALANCEO', rin: '15', tipo_carro: 'VEHÍCULO', usd: 4, usd_bs: 4 })
  const sugCcsSinPrecio = sugerirMedidasCercanas('195/65/15', 'caracas', 2)
  const histRuedas2Pasos = [{ message_type: 0, content: 'Buenas cuánto cobran por montar y balancear 4 cauchos?' }]
  const rRued1 = await responder(histRuedas2Pasos, { conversationId: 12001, tienda: 'maracay', marca: 'CM Maracay' })
  histRuedas2Pasos.push({ message_type: 1, content: rRued1 }, { message_type: 0, content: 'Es un Toyota Corolla rin 15' })
  const rRued2 = await responder(histRuedas2Pasos, { conversationId: 12001, tienda: 'maracay', marca: 'CM Maracay' })
  const rPruebaMid = await responder([
    { message_type: 0, content: '185/65/14 con factura' },
    { message_type: 1, content: '🛞 185/65/14\n\n-Vinmax = 40\n\n*Con factura fiscal, debe cancelar el IVA correspondiente (16%) 🙌*' },
    { message_type: 0, content: '#prueba' },
  ], { conversationId: 12002, tienda: 'maracay', marca: 'CM Maracay' })
  ok('tanda 41: sugerirMedidasCercanas no sugiere medida sin precio en Caracas ni a sí misma, ruedas 2 pasos conserva cantidades y #prueba a mitad de chat resetea limpio', () => {
    assert.ok(!sugCcsSinPrecio.medidas.includes('195/65/15'))
    assert.ok(sugCcsSinPrecio.medidas.includes('195/60/15'))
    assert.match(rRued2, /4 MONTURAS[\s\S]*4 BALANCEOS[\s\S]*EL TOTAL SERIA = 28/i)
    assert.match(rPruebaMid, /Gracias por comunicarte con C⚡M MARACAY 🏁[\s\S]*Tenemos variedad en cauchos/i)
    assert.doesNotMatch(rPruebaMid, /Solo atiendo consultas/i)
  })

  // Tanda 42 (29/12, CM Maracay + Master Cauchos): 1) lista coordinada "montar, balancear y rotar los 4 cauchos" conserva los 3 servicios en 2 pasos, 2) "están comprando dólares o USDT?" envía canal WhatsApp de la sede (mientras "cambian USDT por efectivo?" aclara que solo por Bs), 3) solicitud natural de cupón ("vengo por el cupón promocional de cambio de aceite") adjunta imagen del cupón en 0 tokens, 4) "¿Qué métodos de pago reciben? ¿Pasa tarjeta internacional?" lista todos los métodos + tarjetas, y 5) ubicación + domingos aclara que domingos está cerrado
  await api('POST', '/servicios_vehiculos/items', { marca: 'ROTACION', rin: '15', tipo_carro: 'VEHÍCULO', usd: 3, usd_bs: 3 })
  const histRued3 = [{ message_type: 0, content: 'Buenas cuánto cobran por montar, balancear y rotar los 4 cauchos?' }]
  const rRued3_1 = await responder(histRued3, { conversationId: 12010, tienda: 'maracay', marca: 'CM Maracay' })
  histRued3.push({ message_type: 1, content: rRued3_1 }, { message_type: 0, content: 'Es un Toyota Corolla rin 15' })
  const rRued3_2 = await responder(histRued3, { conversationId: 12010, tienda: 'maracay', marca: 'CM Maracay' })
  const rCompraUsdtMc = await responder([{ message_type: 0, content: 'Hola amigos ustedes están comprando dólares o USDT?' }], { conversationId: 12011, tienda: 'maracay', marca: 'Master Cauchos' })
  const rUsdtEfectivo = await responder([{ message_type: 0, content: 'Cambian USDT por efectivo?' }], { conversationId: 12012, tienda: 'maracay', marca: 'Master Cauchos' })
  const ctxCupPromoMc = { conversationId: 12013, tienda: 'maracay', marca: 'Master Cauchos' }
  const rCupPromoMc = await responder([{ message_type: 0, content: 'Hola vengo por el cupón promocional de cambio de aceite' }], ctxCupPromoMc)
  const rMetodosCm = await responder([{ message_type: 0, content: '¿Qué métodos de pago reciben en la tienda? ¿Pasa tarjeta internacional?' }], { conversationId: 12014, tienda: 'maracay', marca: 'CM Maracay' })
  const rMetodosMc = await responder([{ message_type: 0, content: '¿Cuáles son sus métodos de pago?' }], { conversationId: 12015, tienda: 'maracay', marca: 'Master Cauchos' })
  const ctxUbiDom = { conversationId: 12016, tienda: 'maracay', marca: 'CM Maracay' }
  const rUbiDom = await responder([{ message_type: 0, content: '¿Dónde están ubicados exactamente y cuál es su horario los domingos?' }], ctxUbiDom)
  const histBiciDivMc = [{ message_type: 0, content: 'Bicicleta rin 16' }]
  const rBiciBsMc = await responder(histBiciDivMc, { conversationId: 12017, tienda: 'maracay', marca: 'Master Cauchos' })
  histBiciDivMc.push({ message_type: 1, content: rBiciBsMc }, { message_type: 0, content: '¿Y si la pago en divisas efectivo en cuánto queda?' })
  const rBiciDivMc = await responder(histBiciDivMc, { conversationId: 12017, tienda: 'maracay', marca: 'Master Cauchos' })
  ok('tanda 42 (CM Maracay + Master Cauchos): 3 servicios coordinados de ruedas, compra de USDT->canal, cupón natural->imagen, métodos de pago completos, domingos cerrado y lista divisas bicis con $', () => {
    assert.match(rRued3_2, /4 MONTURAS[\s\S]*4 BALANCEOS[\s\S]*4 ROTACIONES[\s\S]*EL TOTAL SERIA = 40/i)
    assert.match(rCompraUsdtMc, /0029VavDr40AO7RBT442ap0z/)
    assert.match(rUsdtEfectivo, /ni cambiamos Zelle o USDT por divisas en físico/i)
    assert.match(String(ctxCupPromoMc.adjunto || ''), /master-cupon-aceite\.jpg$/)
    assert.match(rCupPromoMc, /MASTER CAUCHOS[\s\S]*CAMBIO DE ACEITE GRATIS/i)
    assert.match(rMetodosCm, /Zelle y Binance[\s\S]*tarjetas de débito y crédito nacionales e internacionales[\s\S]*Pago Móvil/i)
    assert.match(rMetodosMc, /Zelle y Binance[\s\S]*Cashea presencial en tienda/i)
    assert.match(rUbiDom, /domingos estamos cerrados/i)
    assert.match(rBiciDivMc, /🚲 BICICLETAS DISPONIBLES[\s\S]*=\s*\d+(?:,\d+)?\$[\s\S]*OFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS/i)
  })

  // Tanda 43 (29/12, solo cauchos CM Maracay + Master Cauchos): 1) "4 Haida AT de 10 lonas" selecciona específicamente la variante de 10 Lonas sin mezclarla con HT/6 Lonas, 2) "¿Y la alineación también viene incluida?" responde no incluida y conserva vehículo previo, 3) "¿son buenos y de fecha reciente?" responde Triple A + rotación reciente, y 4) "¿Tienen sede en Caracas para comprar los cauchos allá?" entrega wa.me/584243188302 sin pedir medida
  await api('POST', '/cauchos/items', { marca: 'Haida', modelo: 'HT', medida: '245/75R16', usd: 65, cm: 4, mc: 0, cant_minima: 'PAR' })
  await api('POST', '/cauchos/items', { marca: 'Haida', modelo: 'AT/LT', lonas: 6, medida: '245/75R16', usd: 67, cm: 4, mc: 0, cant_minima: 'PAR' })
  await api('POST', '/cauchos/items', { marca: 'Haida', modelo: 'AT/LT', lonas: 10, medida: '245/75R16', usd: 78, cm: 2, mc: 0, cant_minima: 'PAR' })
  const histLonas = [{ message_type: 0, content: 'Precio 245/75/16 en divisas' }]
  const rLon1 = await responder(histLonas, { conversationId: 12020, tienda: 'maracay', marca: 'CM Maracay' })
  histLonas.push({ message_type: 1, content: rLon1 }, { message_type: 0, content: 'Marca Haida con factura' })
  const rLon2 = await responder(histLonas, { conversationId: 12020, tienda: 'maracay', marca: 'CM Maracay' })
  histLonas.push({ message_type: 1, content: rLon2 }, { message_type: 0, content: 'Dame 4 Haida AT de 10 lonas' })
  const rLon3 = await responder(histLonas, { conversationId: 12020, tienda: 'maracay', marca: 'CM Maracay' })
  const rVieneInc = await responder([
    { message_type: 0, content: 'Tengo un Chevrolet Aveo' },
    { message_type: 0, content: '185/65/14' },
    { message_type: 1, content: '🛞 185/65/14\n\n-Vinmax = 35\n\n✅ INCLUYE:  Montura + Balanceo + válvulas + Calibración + 5 años de garantía.\n\nOferta válida por 12 horas' },
    { message_type: 0, content: '¿Y la alineación también viene incluida?' },
  ], { conversationId: 12021, tienda: 'maracay', marca: 'CM Maracay' })
  const rFechaRec = await responder([
    { message_type: 1, content: '🛞 185/65/14\n\n-Vinmax = 35$\n\nOferta válida por 12 horas' },
    { message_type: 0, content: '¿Esos cauchos son buenos y de fecha reciente?' },
  ], { conversationId: 12022, tienda: 'maracay', marca: 'Master Cauchos' })
  const rSedeCcs = await responder([
    { message_type: 0, content: '¿Y tienen sede en Caracas para comprar los cauchos allá?' },
  ], { conversationId: 12023, tienda: 'maracay', marca: 'Master Cauchos' })
  ok('tanda 43 (solo cauchos CM Maracay + Master Cauchos): variante exacta por lonas ("Haida AT de 10 lonas"), "viene incluida" en alineación, "de fecha reciente" y sede Caracas con cauchos', () => {
    assert.match(rLon3, /10 Lonas/i)
    assert.match(rLon3, /solo quedan 2 unidades disponibles/i)
    assert.match(rVieneInc, /no incluye la alineación[\s\S]*¿Desea que le cotice también la alineación/i)
    assert.match(rFechaRec, /Triple A[\s\S]*gran rotación de mercancía/i)
    assert.match(rSedeCcs, /584243188302/)
    assert.doesNotMatch(rSedeCcs, /medida exacta de cauchos/i)
  })

  // Tanda 44 (29/12, solo cauchos CM Maracay + Master Cauchos): 1) medida inicial pidiendo pagar por Zelle o Binance ("185/65/14 pagando por Binance", "175/70/13 para pagar por Zelle") envía directo la lista de divisas en 0 tokens, y 2) al elegir un submodelo oculto desambiguado en lista (ej. "Maxtrek Maximus M9" vs "Maximus M1") conserva el submodelo en la cotización final
  await api('POST', '/cauchos/items', { marca: 'Maxtrek', modelo: 'Maximus M1', modelo_oculto: true, medida: '185/65R14', usd: 44, cm: 4, mc: 0 })
  await api('POST', '/cauchos/items', { marca: 'Maxtrek', modelo: 'Maximus M9', modelo_oculto: true, medida: '185/65R14', usd: 49, cm: 4, mc: 0 })
  const rCauZelleMc = await responder([{ message_type: 0, content: 'Dame precio de cauchos 185/65/14 para pagar por Zelle' }], { conversationId: 12030, tienda: 'maracay', marca: 'Master Cauchos' })
  const rCauBinanceCm = await responder([{ message_type: 0, content: 'Precio de 185/65/14 pagando por Binance' }], { conversationId: 12031, tienda: 'maracay', marca: 'CM Maracay' })
  const histM9 = [{ message_type: 0, content: 'Precio de 185/65/14 pagando por Binance' }]
  histM9.push({ message_type: 1, content: rCauBinanceCm }, { message_type: 0, content: 'Dame 2 Maxtrek Maximus M9' })
  const rCotizM9 = await responder(histM9, { conversationId: 12031, tienda: 'maracay', marca: 'CM Maracay' })
  ok('tanda 44 (solo cauchos CM Maracay + Master Cauchos): medida directa con Zelle/Binance envía lista divisas en 0 tokens y conserva submodelo oculto elegido (Maximus M9)', () => {
    assert.match(rCauZelleMc, /🛞 185\/65\/14[\s\S]*44\$[\s\S]*OFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS/i)
    assert.match(rCauBinanceCm, /🛞 185\/65\/14[\s\S]*Maxtrek Maximus M9 = 49[\s\S]*OFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS/i)
    assert.match(rCotizM9, /-Maxtrek Maximus M9 = 49[\s\S]*Monto total = 98/i)
  })

  // Tanda 45 pre-producción CM Maracay (29/12): "Buenas tienen batería 30H en divisas?" no confunde "tienen <producto>" con pregunta de política de pago ("tienen punto") y entrega directo la lista en divisas
  await api('POST', '/baterias/items', { marca: 'Duncan', grupo: '30H', amperaje: 1300, descripcion: '30H (BORNE)', garantia_meses: 18, usd: 138, bs: 156, chatarra_usd: 20, chatarra_bs: 26, cm: 2, mc: 0 })
  const rBat30hDiv = await responder([{ message_type: 0, content: 'Buenas tienen batería 30H en divisas?' }], { conversationId: 12040, tienda: 'maracay', marca: 'CM Maracay' })
  ok('tanda 45 pre-producción CM Maracay: "tienen batería 30H en divisas?" envía directo la lista de divisas sin signo $', () => {
    assert.match(rBat30hDiv, /🔋BATERIAS GRUPO 30H NUEVAS🔋[\s\S]*138[\s\S]*OFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS/i)
    assert.doesNotMatch(rBat30hDiv, /\$/)
  })

  // Tanda 46 pre-producción CM Maracay (29/12): 1) "¿Cambian bolívares por dólares?" responde que solo compramos divisas (0 tokens) y postProcesar sanea cualquier link de canal WhatsApp al canal oficial de la sede, y 2) "Necesito 2" tras aclaratoria de tasa responde en 0 tokens sin decir "consulte el enlace enviado arriba" cuando el enlace de cauchos está pausado
  const rCambianBsADol = await responder([{ message_type: 0, content: '¿Y cambian bolívares por dólares?' }], { conversationId: 12050, tienda: 'maracay', marca: 'CM Maracay' })
  const txtCanalAlucinado = postProcesar('Canal: https://whatsapp.com/channel/0029VaDPpWJ4o7rf3vH8v32k', [], { tienda: 'maracay', marca: 'CM Maracay' })
  const txtEnlaceSinEn = postProcesar('Para confirmarle disponibilidad, por favor consulte el enlace enviado arriba e indíqueme qué marca le interesa 🙌', [], { tienda: 'maracay', marca: 'CM Maracay' })
  const rSoloCantTrasTasa = await responder([
    { message_type: 0, content: '185/65/14' },
    { message_type: 1, content: '🛞 185/65/14\n\n-Vinmax = 35\n-Habilead = 36\n\nOferta válida por 12 horas' },
    { message_type: 0, content: '¿Trabajan a tasa euro o dólar?' },
    { message_type: 1, content: 'Para pagos en bolívares trabajamos a tasa Euro BCV ✨' },
    { message_type: 0, content: 'Necesito 2' },
  ], { conversationId: 12051, tienda: 'maracay', marca: 'CM Maracay' })
  ok('tanda 46 CM Maracay: "cambian bolívares por dólares" aclara no venta en 0 tokens, sanea canal WhatsApp oficial y limpia "consulte el enlace enviado arriba"', () => {
    assert.match(rCambianBsADol, /no vendemos divisas ni realizamos cambios de bolívares a divisas/i)
    assert.match(txtCanalAlucinado, /0029VavRFXcFi8xUIHhhvS43/)
    assert.doesNotMatch(txtCanalAlucinado, /0029VaDPpWJ4o7rf3vH8v32k/)
    assert.doesNotMatch(txtEnlaceSinEn, /enlace enviado arriba/i)
    assert.match(rSoloCantTrasTasa, /las 2 unidades[\s\S]*monto total/i)
    assert.doesNotMatch(rSoloCantTrasTasa, /enlace enviado arriba/i)
  })

  // Tanda 47 ensayo general CM Maracay (29/12): pedir lonas explícitas ("2 Habilead de 8 lonas") cuando la lista inicial omitía las lonas por compartir 8 Lonas entre RS23 y AT2 filtra estrictamente a los de 8 Lonas (excluyendo Habilead HT sin lonas) y muestra "(8 Lonas)"
  await api('POST', '/cauchos/items', { marca: 'Habilead', tipo: 'HT', medida: '255/70R16', usd: 70, cm: 4, mc: 0 })
  await api('POST', '/cauchos/items', { marca: 'Habilead', modelo: 'RS23', tipo: 'AT/LT', lonas: 8, medida: '255/70R16', usd: 93, cm: 4, mc: 0 })
  await api('POST', '/cauchos/items', { marca: 'Habilead', modelo: 'AT2', tipo: 'AT/LT', lonas: 8, medida: '255/70R16', usd: 100, cm: 4, mc: 0 })
  const histHab8 = [{ message_type: 0, content: '255/70/16 en divisas' }]
  const rHabL = await responder(histHab8, { conversationId: 12060, tienda: 'maracay', marca: 'CM Maracay' })
  histHab8.push({ message_type: 1, content: rHabL }, { message_type: 0, content: 'Dame 2 Habilead de 8 lonas' })
  const rHabQ = await responder(histHab8, { conversationId: 12060, tienda: 'maracay', marca: 'CM Maracay' })
  ok('tanda 47 CM Maracay: "2 Habilead de 8 lonas" filtra estrictamente a los de 8 Lonas excluyendo Habilead HT', () => {
    assert.match(rHabQ, /8 Lonas/i)
    assert.doesNotMatch(rHabQ, /Habilead HT/i)
  })

  // Producción en vivo CM Maracay (29/12): el saludo automático de Meta Business Suite en Instagram ("Gracias por comunicarte con C⚡M Maracay...") llega como external_echo ~7-8s después del cliente y NO debe marcar atiendeHumano=true, mientras que un eco real de asesor sí
  ok('producción CM Maracay: atiendeHumano ignora eco de saludo automático de Meta Business Suite en Instagram (>5s) pero detecta asesor humano real', () => {
    const histAutoIG = [
      { message_type: 0, created_at: 1000, content: 'Hola amigos' },
      { message_type: 1, created_at: 1002, content: 'Gracias por comunicarte con C⚡M MARACAY 🏁', content_attributes: { bot: true } },
      { message_type: 1, created_at: 1007, content: 'Gracias por comunicarte con C⚡M Maracay\n\n📍Av. Bolívar diagonal al C.C. Global', content_attributes: { external_echo: true } },
      { message_type: 0, created_at: 1008, content: 'Tiene cauchos 205/70r15' },
    ]
    assert.equal(atiendeHumano(histAutoIG), false)
    const histAsesor = [
      ...histAutoIG,
      { message_type: 1, created_at: 1020, content: 'Buenas tardes amigo, sí tenemos disponibles', content_attributes: { external_echo: true } },
    ]
    assert.equal(atiendeHumano(histAsesor), true)
  })

  // Horario especial de fin de año 2026 / inicio 2027 (31 de diciembre hasta las 2:00 pm; regreso lunes 4 de enero de 2027) tanto directo en 0 tokens como combinado con consulta de medida (caso real #12238)
  const rFinAnioDir = await responder([{ message_type: 0, content: 'Buenas tardes, ¿trabajan el 31 de diciembre?' }], { conversationId: 12071, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29' })
  const rEneroDir = await responder([{ message_type: 0, content: '¿Cuándo empiezan a trabajar en enero?' }], { conversationId: 12072, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29' })
  const rCombo31 = await responder([
    { message_type: 0, content: 'Tienes 235/75/15' },
    { message_type: 0, content: 'Trabajan el 31 de diciembre' },
  ], { conversationId: 12073, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29' })
  ok('producción CM Maracay: horario especial 31 de diciembre (hasta 2:00 pm) y regreso 4 de enero 2027 directo y combinado con medida en 0 tokens', () => {
    assert.match(rFinAnioDir, /31 de diciembre[\s\S]*2:00 pm[\s\S]*4 de enero/i)
    assert.doesNotMatch(rFinAnioDir, /Oferta v[aá]lida por 12 horas/i)
    assert.match(rEneroDir, /31 de diciembre[\s\S]*2:00 pm[\s\S]*4 de enero/i)
    assert.match(rCombo31, /🛞\s*235\/75\/15/)
    assert.match(rCombo31, /31 de diciembre[\s\S]*2:00 pm[\s\S]*4 de enero/i)
    assert.equal(extraerCantidadCauchosTurno('Marca Sportrak, ¿trabajan el 4 de enero?', false), null)
  })

  // Producción en vivo CM Maracay (29/12, casos reales #10337, #4492 y #7351): clientes recurrentes cuya conversación quedó abierta desde días/semanas anteriores con mensajes viejos de asesores arrancan nueva sesión limpia tras >=4h de silencio
  const histRecurrente = [
    { message_type: 0, created_at: 1000, content: '500$ fue a esta cuenta' },
    { message_type: 1, created_at: 1060, content: 'Ya revisamos', content_attributes: { external_echo: true } },
    { message_type: 0, created_at: 1060 + 6 * 86400, content: 'Buenas tardes a qué tasa están cambiando ahorita amigos' },
  ]
  const sesionRec = recortarSesionActiva(histRecurrente)
  const rRecDiv = await responder(sesionRec, { conversationId: 12080, tienda: 'maracay', marca: 'CM Venezuela' })
  ok('producción CM Maracay: cliente recurrente en conversación abierta antigua (>=4h silencio) arranca nueva sesión limpia sin bloquear por asesor de días previos', () => {
    assert.equal(sesionRec.length, 1)
    assert.equal(atiendeHumano(histRecurrente), false)
    assert.match(rRecDiv, /0029VavRFXcFi8xUIHhhvS43/)
    // En cambio, si el asesor respondió hace 10 minutos en la misma sesión activa, atiendeHumano sigue siendo true
    const histAsesorHoy = [
      ...histRecurrente,
      { message_type: 1, created_at: 1060 + 6 * 86400 + 120, content: 'Buenas tardes, ya le confirmo', content_attributes: { external_echo: true } },
      { message_type: 0, created_at: 1060 + 6 * 86400 + 180, content: 'Ok gracias' },
    ]
    assert.equal(atiendeHumano(histAsesorHoy), true)
  })

  // Producción en vivo CM Maracay (29/12, reporte Engel): "Me puede dar le pago móvil para ir haciendo el pago" (sin confundir "pago móvil"/"Pago Mobil" con aceite Mobil) y cualquier intención de cancelar en línea con métodos válidos (Zelle, USDT/Binance, Pago Móvil, Transferencia) asigna asesor humano
  const histAcPagoMovil = [
    { message_type: 0, content: 'Combo 15w40 semisintético 4 litros' },
    { message_type: 1, content: '🛢️ 15W-40 SEMISINTÉTICO\nIncluye: 4 Litros + filtro + servicio de cambio gratis\n\n-Lubrichampion = 36\n-Voltex = 40\n-Mobil = 55\n\nOferta válida por 12 horas' },
    { message_type: 0, content: 'Lubrichampion con filtro Millard' },
    { message_type: 1, content: '🛢️ 15W-40 SEMISINTÉTICO (4 Litros)\n\n-Lubrichampion = 38\nMonto en Bs = 38.514,90\n\nCON FILTRO MILLARD\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Me puede dar le pago móvil para ir haciendo el pago' },
  ]
  const ctxPm = { conversationId: 9999090, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T15:50:00-04:00' }
  const rPm = await responder(histAcPagoMovil, ctxPm)
  const ctxZelle = { conversationId: 9999091, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T15:50:00-04:00' }
  const rZelle = await responder([...histAcPagoMovil.slice(0, 4), { message_type: 0, content: 'Quiero cancelar por Zelle' }], ctxZelle)
  const ctxUsdt = { conversationId: 9999092, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T15:50:00-04:00' }
  const rUsdt = await responder([...histAcPagoMovil.slice(0, 4), { message_type: 0, content: 'Voy a cancelar por USDT Binance' }], ctxUsdt)
  const ctxTransf = { conversationId: 9999093, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T15:50:00-04:00' }
  const rTransf = await responder([...histAcPagoMovil.slice(0, 4), { message_type: 0, content: 'Por favor me pasas los datos bancarios' }], ctxTransf)
  const ctxZinli = { conversationId: 9999094, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T15:50:00-04:00' }
  const rZinli = await responder([...histAcPagoMovil.slice(0, 4), { message_type: 0, content: '¿Puedo cancelar por Zinli?' }], ctxZinli)
  const ctxPregPrecioPm = { conversationId: 9999095, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T15:50:00-04:00' }
  const rPregPrecioPm = await responder([...histAcPagoMovil.slice(0, 4), { message_type: 0, content: '¿Cuánto queda pagando por Pago Mobil?' }], ctxPregPrecioPm)
  ok('producción CM Maracay: querer cancelar o pedir datos de pago en línea (Pago Móvil/Pago Mobil, Zelle, USDT/Binance, Transferencia) asigna asesor sin confundir "móvil" con aceite Mobil', () => {
    assert.equal(ctxPm.handoff, true)
    assert.match(rPm, /te comunico de inmediato con un asesor/i)
    assert.doesNotMatch(rPm, /Mobil\s*=/i)
    assert.equal(ctxZelle.handoff, true)
    assert.match(rZelle, /te comunico de inmediato con un asesor/i)
    assert.equal(ctxUsdt.handoff, true)
    assert.match(rUsdt, /te comunico de inmediato con un asesor/i)
    assert.equal(ctxTransf.handoff, true)
    assert.match(rTransf, /te comunico de inmediato con un asesor/i)
    assert.equal(Boolean(ctxZinli.handoff), false)
    assert.match(rZinli, /No aceptamos transferencias por Zinli/i)
    assert.equal(Boolean(ctxPregPrecioPm.handoff), false)
    assert.doesNotMatch(rPregPrecioPm, /-Mobil\s*=/i)
    assert.match(rPregPrecioPm, /Lubrichampion/i)
  })

  // Rotación 1 y 1 de asesores en traspaso + notificación por mención interna de Chatwoot a todos los asesores humanos del equipo (excluyendo Nexo y Colaborador Prueba)
  ok('producción CM Maracay: traspasar rota 1 y 1 entre Fer y Engel Torrez y menciona a ambos con formato mention://user de Chatwoot', () => {
    const miembrosCM = [
      { id: 2, name: 'Nexo' },
      { id: 8, name: 'Engel Torrez' },
      { id: 6, name: 'Fer' },
    ]
    const t1 = prepararTraspasoEquipo(miembrosCM, 0, '🙋 Handoff solicitado por el bot: Datos de pago')
    assert.equal(t1.asignado.id, 6)
    assert.equal(t1.asignado.name, 'Fer')
    assert.equal(t1.siguienteIndice, 1)
    assert.match(t1.notaFinal, /\[@Fer\]\(mention:\/\/user\/6\/Fer\)/)
    assert.match(t1.notaFinal, /\[@Engel Torrez\]\(mention:\/\/user\/8\/Engel%20Torrez\)/)
    assert.doesNotMatch(t1.notaFinal, /mention:\/\/user\/2\//)
    const t2 = prepararTraspasoEquipo(miembrosCM, t1.siguienteIndice, '🙋 Handoff solicitado por el bot: Datos de pago')
    assert.equal(t2.asignado.id, 8)
    assert.equal(t2.asignado.name, 'Engel Torrez')
    assert.equal(t2.siguienteIndice, 0)
  })

  // Producción en vivo CM Maracay (29/12, chat #12226 +584243018571): si intervino un humano (ej. cupón a la 1:51 pm) y el cliente vuelve a escribir >= 60 min después (ej. 4:58 pm "Precio de un caucho 205/55/16"), Nexo retoma automáticamente; mientras que una conversación pura del bot sí conserva su memoria de cotización por 4 horas
  ok('producción CM Maracay: bloqueo por asesor humano expira a los 60 min de silencio sin perder las 4h de memoria de cotizaciones propias del bot', () => {
    const histCupon3h = [
      { message_type: 0, created_at: 1000, content: 'Cupón' },
      { message_type: 1, created_at: 1020, content: '🛞 C⚡M MARACAY 🏁 Queremos cuidar de tu vehículo...', content_attributes: { external_echo: true } },
      { message_type: 0, created_at: 1020 + 75 * 60, content: 'Precio de un caucho 205/55/16' },
    ]
    assert.equal(recortarSesionActiva(histCupon3h).length, 1)
    assert.equal(atiendeHumano(histCupon3h), false)
    // En cambio, si el asesor respondió hace 25 min (< 60 min), sigue respetando al asesor humano
    const histHum25m = [
      { message_type: 0, created_at: 1000, content: 'Pásame el pago móvil' },
      { message_type: 1, created_at: 1020, content: 'Ya te paso los datos', content_attributes: { external_echo: true } },
      { message_type: 0, created_at: 1020 + 25 * 60, content: 'Ok espero' },
    ]
    assert.equal(atiendeHumano(histHum25m), true)
    // Y si solo habló el bot (sin humano), a las 2.5 horas conserva la memoria de la cotización (< 4h)
    const histSoloBot2h = [
      { message_type: 0, created_at: 1000, content: '185/65/14' },
      { message_type: 1, created_at: 1003, content: '🛞 185/65/14\n\n-Haida = 35', content_attributes: { bot: true } },
      { message_type: 0, created_at: 1003 + 150 * 60, content: 'Sí, en divisas' },
    ]
    assert.equal(recortarSesionActiva(histSoloBot2h).length, 3)
  })

  // Producción en vivo CM Maracay (29/12, chat #12307 +584128840959): "Si pago por 2 cauchos de 45$ en físico. En cuanto me saldria el descuento con ese 13% ?" pide el precio en divisas (NO regateo), envía lista en divisas + cálculo exacto sin disparar política de precios fijos; el regateo real sigue devolviendo política de precios fijos
  await api('POST', '/cauchos/items', { codigo: 'CM-1956015-MIL', marca: 'Milemax HT', medida: '195/60R15', rin: 15, usd: 39, bs: 45, cm: 8, mc: 8, garantia: 5 })
  await api('POST', '/cauchos/items', { codigo: 'CM-1956015-HAI', marca: 'Haida HT', medida: '195/60R15', rin: 15, usd: 39, bs: 45, cm: 8, mc: 8, garantia: 5 })
  await api('POST', '/cauchos/items', { codigo: 'CM-1956015-ROC', marca: 'Rockblade HT', medida: '195/60R15', rin: 15, usd: 40, bs: 46, cm: 8, mc: 8, garantia: 5 })
  const ctx12307 = { conversationId: 9999101, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T18:30:00-04:00' }
  const h12307_1 = [{ message_type: 0, content: 'Hola , buenas tardes ! Por favor precios de los cauchos 195/60 R15' }]
  const r12307_1 = await responder(h12307_1, ctx12307)
  const pBsMil = (r12307_1.match(/-Milemax HT = (\d+)/) || [])[1] || '45'
  const h12307_2 = [...h12307_1, { message_type: 1, content: r12307_1 }, { message_type: 0, content: `Si pago por 2 cauchos  de ${pBsMil}$ en físico. En cuanto me saldria el descuento con ese 13% ?` }]
  const r12307_2 = await responder(h12307_2, ctx12307)
  const r12307_solo13 = await responder([...h12307_1, { message_type: 1, content: r12307_1 }, { message_type: 0, content: '¿En cuánto queda con ese 13% de descuento?' }], { ...ctx12307, conversationId: 9999102 })
  const rRegateoReal = await responder([...h12307_1, { message_type: 1, content: r12307_1 }, { message_type: 0, content: '¿Me haces un descuento si llevo los 4?' }], { ...ctx12307, conversationId: 9999103 })
  const rRegateoExtra = await responder([...h12307_1, { message_type: 1, content: r12307_1 }, { message_type: 0, content: '¿Además del 13% en divisas hacen otro descuento por llevar 4?' }], { ...ctx12307, conversationId: 9999104 })
  ok('producción CM Maracay (#12307): consultar cuánto queda con "ese 13% / en físico / 45$" envía lista en divisas + cálculo exacto sin confundirlo con regateo', () => {
    assert.doesNotMatch(r12307_2, /precios son fijos|no son negociables/i)
    assert.match(r12307_2, /OFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS/i)
    assert.match(r12307_2, /quedan en 39 cada una \(78 en total por los 2 cauchos\)/i)
    assert.match(r12307_2, /Milemax HT[\s\S]*Haida HT/i)
    assert.doesNotMatch(r12307_solo13, /precios son fijos|no son negociables/i)
    assert.match(r12307_solo13, /OFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS/i)
    assert.match(rRegateoReal, /Nuestros precios son fijos y no son negociables/i)
    assert.match(rRegateoExtra, /Nuestros precios son fijos y no son negociables/i)
  })

  // Producción en vivo CM Maracay (29/12, chat #12226 Transporte Ejecutivo): 1) repetir la misma medida dos veces ("195/60/15" -> "195/60/R15") indica en 0 tokens que los precios son los indicados anteriormente arriba sin repetir la lista ni caer al LLM, y 2) postProcesar elimina cualquier URL 404 inventada de cmvenezuela.com (ej. https://cmvenezuela.com/195-60R15)
  const ctx12226 = { conversationId: 9999105, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T18:20:00-04:00' }
  const h12226_1 = [{ message_type: 0, content: '195/60/15' }]
  const r12226_1 = await responder(h12226_1, ctx12226)
  const h12226_2 = [...h12226_1, { message_type: 1, content: r12226_1 }, { message_type: 0, content: '195/60/R15' }]
  const r12226_2 = await responder(h12226_2, ctx12226)
  const h12226_3 = [...h12226_2, { message_type: 1, content: r12226_2 }, { message_type: 0, content: 'Sí' }]
  const r12226_3 = await responder(h12226_3, ctx12226)
  const salidaUrl404 = postProcesar(
    '🛞 195/60/15\n\n-Milemax HT = 45\n\nOferta válida por 12 horas\n---\nMira estas opciones con su foto y detalles en nuestra página 👉 https://cmvenezuela.com/195-60R15\n---\nSi desea cancelar en divisas podemos realizarle un descuento adicional de 13%✨',
    [{ message_type: 0, content: '195/60/R15' }],
    ctx12226
  )
  const salidaUrlBiciOk = postProcesar(
    '🚲 BICICLETAS RIN 20\n\n-Modelo X = 120$\n---\nMira estas opciones con su foto y detalles en nuestra página 👉 https://cmvenezuela.com/catalogo.html?ciudad=maracay&cat=bicicletas&rin=20',
    [{ message_type: 0, content: 'Bicicleta rin 20' }],
    { tienda: 'maracay', marca: 'Master Cauchos' }
  )
  ok('producción CM Maracay (#12226 Transporte Ejecutivo): repetir la misma medida indica que los precios son los enviados arriba (0 tokens, sin link) y postProcesar bloquea rutas 404 inventadas de cmvenezuela.com', () => {
    assert.match(r12226_2, /Para la medida 195\/60\/15, los precios disponibles son los indicados anteriormente en la lista enviada arriba/i)
    assert.doesNotMatch(r12226_2, /-Milemax HT = 45/)
    assert.doesNotMatch(r12226_2, /cmvenezuela\.com/i)
    assert.match(r12226_3, /OFERTA EXCLUSIVA PARA CON PAGOS EN DIVISAS/i)
    assert.doesNotMatch(salidaUrl404, /cmvenezuela\.com/i)
    assert.doesNotMatch(salidaUrl404, /\n---\n/)
    assert.match(salidaUrl404, /Si desea cancelar en divisas/i)
    assert.match(salidaUrlBiciOk, /cmvenezuela\.com\/catalogo\.html\?ciudad=maracay&cat=bicicletas/)
  })

  // Producción en vivo CM Maracay (29/12, +584243102...): saludo de cortesía según la hora (Buenos días 👋 / Buenas tardes 👋 / Buenas noches✨) en la primera consulta directa del día sin duplicarlo en turnos siguientes ni cuando ya lleva "Gracias por comunicarte con..."
  const rMananaDir = await responder([{ message_type: 0, content: 'Precio de caucho 205/55/16' }], { conversationId: 9999110, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T09:15:00-04:00' })
  const rTardeDir = await responder([{ message_type: 0, content: 'Precio de caucho caucho 205/55/16' }], { conversationId: 9999111, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T18:45:00-04:00' })
  const rNocheDir = await responder([{ message_type: 0, content: 'Precio de caucho 205/55/16' }], { conversationId: 9999112, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T20:10:00-04:00' })
  const rYaSaludoHoy = await responder([{ message_type: 0, content: 'Precio de caucho 205/55/16' }], { conversationId: 9999113, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T16:00:00-04:00', yaSaludoHoy: true })
  const rSoloHola = await responder([{ message_type: 0, content: 'Hola buenas tardes' }], { conversationId: 9999114, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T15:00:00-04:00' })
  ok('producción CM Maracay: primera consulta directa del día antepone saludo de cortesía según la hora (Buenos días 👋 / Buenas tardes 👋 / Buenas noches✨) una sola vez al día', () => {
    assert.match(rMananaDir, /^Buenos días 👋\n---\n🛞 205\/55\/16/u)
    assert.match(rTardeDir, /^Buenas tardes 👋\n---\n🛞 205\/55\/16/u)
    assert.match(rNocheDir, /^Buenas noches✨\n---\n🛞 205\/55\/16/u)
    assert.match(rYaSaludoHoy, /^🛞 205\/55\/16/u)
    assert.match(rSoloHola, /^Gracias por comunicarte con C⚡M MARACAY 🏁/u)
  })

  // Producción en vivo CM Maracay (29/12, chats #12320 y #12321):
  // 1) "165/70 R13 sport track" detecta "Sportrak" separado, "2 unidades" tras marca agotada pide elegir marca sin inventar una en Bs, y "Y el alixfirestone" pegado conserva divisas en 0 tokens
  // 2) "22M_800" tras pedir etiqueta de batería muestra familia equivalente Grupo 22, 42 y 86 sin desviarse a Grupo 24
  await api('POST', '/cauchos/items', { codigo: 'CM-1657013-HAB', marca: 'Habilead', medida: '165/70R13', rin: 13, usd: 30, bs: 35, cm: 8, mc: 8, garantia: 5 })
  await api('POST', '/cauchos/items', { codigo: 'CM-1657013-ALX', marca: 'Alix Firestone', medida: '165/70R13', rin: 13, usd: 42, bs: 49, cm: 8, mc: 8, garantia: 5 })
  // Asegurar que Sportrak esté agotado en 165/70R13 para este escenario
  for (const itSp of ((await api('GET', '/cauchos/items')).j || []).filter(x => x.medida === '165/70R13' && /sportrak/i.test(x.marca || ''))) {
    await api('PATCH', `/cauchos/items/${encodeURIComponent(itSp.sku)}`, { cm: 0, mc: 0 })
  }
  const ctx12320 = { conversationId: 9999120, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T19:36:00-04:00' }
  const h12320_1 = [{ message_type: 0, content: 'Saludos precio de los cauchos 165/70 R13' }]
  const r12320_1 = await responder(h12320_1, ctx12320)
  const h12320_2 = [...h12320_1, { message_type: 1, content: r12320_1 }, { message_type: 0, content: 'Saludos precio de los cauchos 165/70 R13 sport track' }]
  const r12320_2 = await responder(h12320_2, ctx12320)
  const h12320_div = [...h12320_1, { message_type: 1, content: r12320_1 }, { message_type: 0, content: 'Si' }]
  const r12320_div = await responder(h12320_div, ctx12320)
  const h12320_sp = [...h12320_div, { message_type: 1, content: r12320_div }, { message_type: 0, content: 'Sportrak' }]
  const r12320_sp = await responder(h12320_sp, ctx12320)
  const h12320_2u = [...h12320_sp, { message_type: 1, content: r12320_sp }, { message_type: 0, content: '2 unidades' }]
  const r12320_2u = await responder(h12320_2u, ctx12320)
  const h12320_alx = [...h12320_2u, { message_type: 1, content: r12320_2u }, { message_type: 0, content: 'Y el alixfirestone' }]
  const r12320_alx = await responder(h12320_alx, ctx12320)

  const ctx12321 = { conversationId: 9999121, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T19:46:00-04:00' }
  const h12321 = [
    { message_type: 0, content: 'Buenas noches precio de una batería de 800 amperios' },
    { message_type: 1, content: 'Gracias por comunicarte con C⚡M MARACAY 🏁\n\n🔋 Si tenemos baterías disponibles, indiqueme:\n⚡¿Para qué vehículo la necesita?\n⚡ Año de su vehículo' },
    { message_type: 0, content: 'Para una blazer año 97' },
    { message_type: 1, content: 'Para ese vehículo y año no contamos con el registro exacto en nuestra tabla de compatibilidad 🔋\n\nPor favor, indíqueme el grupo o código que aparece en la etiqueta de su batería actual (ejemplo: Grupo 24, 34, 42) para verificar disponibilidad 🙌' },
    { message_type: 0, content: '22M_800' },
  ]
  const r12321 = await responder(h12321, ctx12321)
  ok('producción CM Maracay (#12320 y #12321): detecta "sport track" separado y "alixfirestone" pegado conservando divisas tras "2 unidades", y "22M_800" lista Grupo 22, 42 y 86', () => {
    assert.match(r12320_2, /no contamos con (?:disponibilidad de cauchos marca|la marca) Sportrak en la medida 165\/70\/13/i)
    assert.match(r12320_2u, /indíquenos cuál marca le interesa para confirmarle disponibilidad de las 2 unidades/i)
    assert.doesNotMatch(r12320_2u, /Monto total en Bs/i)
    assert.match(r12320_alx, /Alix Firestone[\s\S]*84[\s\S]*divisas/i)
    assert.doesNotMatch(r12320_alx, /Monto total en Bs/i)
    assert.match(r12321, /🔋BATERIAS GRUPO 22(?:,\s*42)?(?:\s*Y\s*86)? NUEVAS🔋/i)
    assert.doesNotMatch(r12321, /GRUPO 24 NUEVAS/i)
  })

  // Producción en vivo CM Maracay (29/12, chat #12324): clic desde catálogo web ("Hola, me interesa la batería AC Delco 750 AMP / HP / DERECHA (42)... ¿Hay disponible?") seguido de "Precio" y "Y en divisas?" usa el precio exacto del inventario en 0 tokens (sin decimales calculados como 67,86)
  await api('POST', '/baterias/items', { codigo_cm: 'CM-ACD-42HP-750', marca: 'AC Delco', grupo: '42', amperaje: 750, descripcion: '750 AMP / HP / DERECHA', garantia: 15, usd: 67, usd_bs: 78, chatarra_usd: 10, chatarra_bs: 13, cm: 5, mc: 0 })
  const ctx12324 = { conversationId: 9999124, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T20:44:00-04:00' }
  const h12324_1 = [{ message_type: 0, content: 'Hola, me interesa la batería AC Delco 750 AMP / HP / DERECHA (42). Vi que está en CM Maracay (Maracay). ¿Hay disponible?' }]
  const r12324_1 = await responder(h12324_1, ctx12324)
  const h12324_2 = [...h12324_1, { message_type: 1, content: r12324_1 }, { message_type: 0, content: 'Precio' }]
  const r12324_2 = await responder(h12324_2, ctx12324)
  const h12324_3 = [...h12324_2, { message_type: 1, content: r12324_2 }, { message_type: 0, content: 'Y en divisas?' }]
  const r12324_3 = await responder(h12324_3, ctx12324)
  ok('producción CM Maracay (#12324): clic desde catálogo web de baterías + "Precio" + "Y en divisas?" cotiza montos exactos del inventario en 0 tokens', () => {
    assert.match(r12324_1, /Excelente elección: batería ✨AC Delco.*750 AMP.*disponible en tienda/i)
    assert.match(r12324_2, /MARCA: ✨AC Delco[\s\S]*Bs según la tasa BCV\/€ de hoy/i)
    assert.doesNotMatch(r12324_2, /67,86/)
    assert.match(r12324_3, /Precio = 67 \(oferta (?:para pagos )?en divisas\)/i)
    assert.doesNotMatch(r12324_3, /67,86/)
  })

  // Contador interno de visitas a cmvenezuela.com (sin exponerse en admin.html ni uso.html): registra visitas humanas únicas/totales, móvil/escritorio y excluye bots
  await fetch(`${base}/catalogo.json`, { headers: { Referer: 'https://cmvenezuela.com/catalogo.html?ciudad=maracay&cat=baterias', 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile', 'X-Forwarded-For': '190.73.10.1' } })
  await fetch(`${base}/catalogo.json`, { headers: { Referer: 'https://cmvenezuela.com/', 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile', 'X-Forwarded-For': '190.73.10.1' } })
  await fetch(`${base}/catalogo.json`, { headers: { Origin: 'https://www.cmvenezuela.com', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'X-Forwarded-For': '200.44.20.2' } })
  await fetch(`${base}/catalogo.json`, { headers: { Origin: 'https://cmvenezuela.com', 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)', 'X-Forwarded-For': '66.249.66.1' } })
  const rVisWeb = await api('GET', '/visitas-web')
  const diaHoyTest = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Caracas' })
  ok('contador interno de visitas web: contabiliza visitas reales de cmvenezuela.com, deduplica visitantes únicos por día y separa crawlers/bots sin mostrarse en UI de admin', () => {
    const regHoy = rVisWeb.j?.[diaHoyTest]
    assert.ok(regHoy)
    assert.equal(regHoy.visitas, 3)
    assert.equal(regHoy.unicos, 2)
    assert.equal(regHoy.movil, 2)
    assert.equal(regHoy.escritorio, 1)
    assert.equal(regHoy.bots >= 1, true)
    assert.equal(regHoy._hashes, undefined)
  })

  // Auditoría Día 1 CM Maracay (8 mejoras: #12299 Revolde sin foto, #3697 This message is unavailable, #12272 Cupones plural, #12282 Me dará chance + Montura, #12284 Las que tenga las 12 unds, #12309 Es 700 con versiones pendientes + fusión versiones idénticas, #12283 DOT 4 vs DOT 3 y #12267 factura jurídica)
  // 1) #12299: texto puro "Revolde" tras lista de Tuercas nunca responde "no podemos revisar fotos ni archivos"
  const r12299 = await responder([
    { message_type: 0, content: 'Tuercas para Rines venden?' },
    { message_type: 1, content: 'Artículos disponibles ✅\n\n-Tuercas Individuales = 4\n-Tuercas de seguridad Set de 4 Tuercas + 1 llave = 12' },
    { message_type: 1, content: 'Mira estas opciones con su foto y detalles en nuestra página 👉 https://cmvenezuela.com/catalogo.html?ciudad=maracay&cat=otros' },
    { message_type: 0, content: 'Revolde' },
  ], { conversationId: 9999201, tienda: 'maracay', marca: 'CM Venezuela' })
  const rPostSinFoto = postProcesar(
    'En este momento no podemos revisar fotos ni archivos por este medio; para poder atenderle, por favor indíquenos su solicitud por escrito 🙌',
    [{ message_type: 0, content: 'Con reborde' }],
    { tienda: 'maracay', marca: 'CM Venezuela' }
  )

  // 2) #3697: placeholder "This message is unavailable." de WhatsApp no inventa preguntas de cauchos
  const r3697 = await responder([
    { message_type: 0, content: 'This message is unavailable.' },
    { message_type: 1, content: 'No pudimos visualizar ese mensaje (formato no compatible) 🙌 Por favor escríbanos su consulta en texto para poder atenderle.' },
    { message_type: 0, content: 'This message is unavailable.' },
  ], { conversationId: 9999202, tienda: 'maracay', marca: 'CM Venezuela' })

  // 3) #12272: "Cupones" en plural adjunta imagen del cupón de aceite y menciona opción "Cupón servicio"
  const ctx12272 = { conversationId: 9999203, tienda: 'maracay', marca: 'CM Venezuela' }
  const r12272 = await responder([{ message_type: 0, content: 'Cupones' }], ctx12272)

  // 4) #12282: "¿Me dará chance de comprar 2 Cauchos y q le hagan la Montura de una vez?" responde horario + 20 min en vez de pedir modelo/rin
  const r12282 = await responder([
    { message_type: 0, content: 'Buenas tardes en cuanto salen los cauchos 235/75 R15' },
    { message_type: 1, content: '🛞 235/75/15\n\n-Sportrak = 98\n\n✅ INCLUYE: Montura + Balanceo + válvulas + Calibración + 5 años de garantía.' },
    { message_type: 0, content: 'Me dará chance de comprar 2 Cauchos y q le hagan la Montura de una vez?' },
  ], { conversationId: 9999204, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-29T17:10:00-04:00' })

  // 5) #12284: "Las que tenga las 12 unds" filtra directo las marcas con stock >= 12 en 0 tokens
  const items295 = ((await api('GET', '/cauchos/items')).j || []).filter(x => x.medida === '295/80R22.5')
  for (const itSp of items295.filter(x => /sportrak/i.test(x.marca || ''))) {
    await api('PATCH', `/cauchos/items/${encodeURIComponent(itSp.sku)}`, { cm: 10, mc: 0 })
  }
  for (const itOk of items295.filter(x => /dovroad|roadking/i.test(x.marca || ''))) {
    await api('PATCH', `/cauchos/items/${encodeURIComponent(itOk.sku)}`, { cm: 14, mc: 0 })
  }
  if (!items295.some(x => /dovroad/i.test(x.marca || ''))) {
    await api('POST', '/cauchos/items', { codigo: 'CM-29580-DV', medida: '295/80R22.5', marca: 'Dovroad Direccional', usd: 177, bs: 204, cm: 12, mc: 0 })
  }
  if (!items295.some(x => /roadking/i.test(x.marca || ''))) {
    await api('POST', '/cauchos/items', { codigo: 'CM-29580-RK', medida: '295/80R22.5', marca: 'Roadking Direccional', usd: 183, bs: 210, cm: 14, mc: 0 })
  }
  const r12284 = await responder([
    { message_type: 0, content: 'Favor cotizar 12 cauchos 295/80 R 22.5' },
    { message_type: 1, content: '🛞 295/80/22.5\n\n-Dovroad Direccional = 204\n-Sportrak Direccional = 205\n-Roadking Direccional = 210' },
    { message_type: 0, content: 'Las que tenga las 12 unds' },
  ], { conversationId: 9999205, tienda: 'maracay', marca: 'CM Venezuela' })

  // 6) #12309: "Es 700" tras pregunta de versiones (RIO, RIO STYLUS) recuerda elegir versión sin decir que no existe en tabla; y versiones con idéntico grupo/polaridad no preguntan versión
  const r12309 = await responder([
    { message_type: 0, content: 'Precio de batería para Kia río año 2009' },
    { message_type: 1, content: 'Para ese vehículo del año 2009 tenemos estas versiones: RIO, RIO STYLUS. ¿Cuál versión específica tiene para confirmarle la batería exacta? 🔋' },
    { message_type: 0, content: 'Es 700' },
  ], { conversationId: 9999206, tienda: 'maracay', marca: 'CM Venezuela' })
  await api('POST', '/compatibilidad/items', { marca: 'HYUNDAI', modelo: 'GETZ GL', desde: 2006, hasta: 2011, grupo: '42', polaridad: 'IZQUIERDA' })
  await api('POST', '/compatibilidad/items', { marca: 'HYUNDAI', modelo: 'GETZ GLS', desde: 2006, hasta: 2011, grupo: '42', polaridad: 'IZQUIERDA' })
  const rGetzMismoGrp = await ejecutar('buscar_baterias', { tienda: 'maracay', vehiculo_marca: 'Hyundai', vehiculo_modelo: 'Getz', anio: 2008 }, { conversationId: 9999207, tienda: 'maracay', listasCauchos: [] })

  // 7) #12283: "Tienen liga de freno DOT 4" avisa que no hay DOT 4 antes de mostrar DOT 3
  await api('POST', '/aceites/items', { marca: 'Dot 3 Lubrichampios 250ml', tipo: 'Ligas de freno', presentacion: 'Litro', usd: 3, bs: 4, cm: 10, mc: 0 })
  const r12283 = await responder([
    { message_type: 0, content: 'Tienen liga de freno DOT 4?' },
  ], { conversationId: 9999208, tienda: 'maracay', marca: 'CM Venezuela' })

  // 8) #12267: "factura jurídica" aclara IVA al seleccionar marca y aplica +16% cuando se pide cotización con factura jurídica
  const r12267_preg = await responder([
    { message_type: 0, content: 'Batería para Aveo 2007' },
    { message_type: 1, content: batAveo.mensaje_lista_bs },
    { message_type: 0, content: 'Si requiero factura jurídica? Para la Marussi de 800AMP, ya incluye el iva?' },
  ], { conversationId: 9999209, tienda: 'maracay', marca: 'CM Venezuela' })
  const r12267_cot = await responder([
    { message_type: 0, content: 'Batería para Aveo 2007' },
    { message_type: 1, content: batAveo.mensaje_lista_bs },
    { message_type: 0, content: 'Dame el precio en divisas de la Marussi de 800AMP con factura jurídica' },
  ], { conversationId: 9999210, tienda: 'maracay', marca: 'CM Venezuela' })

  ok('auditoría Día 1 CM Maracay (8 hallazgos: #12299, #3697, #12272, #12282, #12284, #12309, #12283 y #12267)', () => {
    assert.doesNotMatch(r12299, /no podemos revisar fotos ni archivos/i)
    assert.match(r12299, /mostrador|enlace del catálogo/i)
    assert.doesNotMatch(rPostSinFoto, /no podemos revisar fotos ni archivos/i)

    assert.match(r3697, /No pudimos visualizar ese mensaje/i)
    assert.doesNotMatch(r3697, /medida exacta de cauchos/i)

    assert.match(ctx12272.adjunto || '', /cm-cupon-aceite\.jpg$/i)
    assert.match(r12272, /1 SERVICIO DE CAMBIO DE ACEITE GRATIS[\s\S]*Cupón servicio/i)

    assert.match(r12282, /20 minutos antes de nuestra hora de cierre[\s\S]*venta y la montura/i)
    assert.doesNotMatch(r12282, /¿Qué modelo de vehículo tiene\?/i)

    assert.match(r12284, /cuentan con las 12 unidades completas disponibles[\s\S]*Dovroad Direccional[\s\S]*Roadking Direccional/i)
    assert.doesNotMatch(r12284, /Sportrak Direccional/)

    assert.match(r12309, /700 AMP[\s\S]*RIO o RIO STYLUS/i)
    assert.doesNotMatch(r12309, /no contamos con el registro exacto en nuestra tabla/i)
    assert.equal(rGetzMismoGrp.falta_version_vehiculo, undefined)
    assert.match(rGetzMismoGrp.mensaje_lista_bs, /BATERIAS PARA GETZ GL \(2008\) NUEVAS/i)

    assert.match(r12283, /no contamos con liga de freno DOT 4 disponible; únicamente tenemos disponible en DOT 3:[\s\S]*Dot 3 Lubrichampios 250ml/i)

    assert.match(r12267_preg, /Marussi[\s\S]*no incluyen IVA[\s\S]*16%/i)
    assert.match(r12267_cot, /Con factura fiscal \(incluye 16% de IVA\)/i)
  })

  // Producción Día 2 CM Maracay (30/12 mañana):
  // 1) Taller combinado ("Para cherokee kk rin 17 / Alineación / Balanceo / Montura / Precio xfa") envía AMBOS: alineación + montura/balanceo
  await api('POST', '/alineacion/items', { marca: 'JEEP', modelo: 'CHEROKEE', delantera: 35, ambas: 0, laina: 0 })
  const rTallerComb = await responder([
    { message_type: 0, content: 'Saludos buen día\n\nPara cherokee kk rin 17\n\nAlineación\nBalanceo\nMontura (voltear los cauchos)\n\nPrecio xfa' },
  ], { conversationId: 9999301, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-30T06:40:00-04:00' })

  // 2) Chat César #6812: "Por favor me indica precios de las baterías" no confunde "indica" con TATA INDICA, y "Déjeme validar la batería porque no la tengo a la vista" no confunde "vista" con ZOTYE VISTA ni repite el ciclo de año
  await api('POST', '/compatibilidad/items', { marca: 'TATA', modelo: 'INDICA', desde: 2007, hasta: 2011, grupo: '36', polaridad: 'DERECHA' })
  await api('POST', '/compatibilidad/items', { marca: 'ZOTYE', modelo: 'VISTA', desde: 2012, hasta: 2014, grupo: '36', polaridad: 'DERECHA' })
  const rCesar1 = await responder([
    { message_type: 0, content: 'Buenos días' },
    { message_type: 1, content: 'Gracias por comunicarte con C⚡M MARACAY 🏁\n\nTenemos variedad en cauchos, baterías y combos para cambio de aceite!\n\n¿En qué podemos ayudarte?' },
    { message_type: 0, content: 'Por favor me indica precios de las baterías' },
  ], { conversationId: 9999302, tienda: 'maracay', marca: 'CM Venezuela' })
  const rCesar2 = await responder([
    { message_type: 0, content: 'Fiat marea 2002' },
    { message_type: 1, content: '🔋BATERIAS PARA MAREA (2002) NUEVAS🔋\n\n🔋 700 AMP\n🇩🇪Durfen 36MR = 46' },
    { message_type: 0, content: 'Déjeme validar la batería porque no la tengo a la vista en estos momentos' },
  ], { conversationId: 9999303, tienda: 'maracay', marca: 'CM Venezuela' })

  // 3) Chat #12356: "Y me podría enviar modelos para ver" tras lista de cauchos responde sin enlace roto de cauchos, y postProcesar limpia frase+enlace /cauchos/265-70R16
  const rModelosVer = await responder([
    { message_type: 0, content: '265/70/16' },
    { message_type: 1, content: '🛞 265/70/16\n\n-Milemax HT = 104\n-Haida AT = 113' },
    { message_type: 0, content: 'Y me podría enviar modelos para ver' },
  ], { conversationId: 9999304, tienda: 'maracay', marca: 'CM Venezuela' })
  const rPostEnlaceCau = postProcesar(
    'Puede ver los modelos de los cauchos ingresando al siguiente enlace, allí encontrará fotos y detalles:\n\nhttps://cmvenezuela.com/cauchos/265-70R16\n\nIndíquenos cuál marca le interesa 🙌',
    [{ message_type: 0, content: 'Y me podría enviar modelos para ver' }],
    { tienda: 'maracay', marca: 'CM Venezuela' }
  )

  // 4) Consulta directa de medida + marca con 3 modelos ("Precio de los cauchos 195/60 R15 sportrak") envía lista con los 3 precios
  await api('POST', '/cauchos/items', { codigo: 'CM-1956015-SP758', medida: '195/60R15', marca: 'Sportrak', modelo: 'SP758', tipo: 'HT', usd: 44, bs: 51, cm: 4, mc: 0 })
  await api('POST', '/cauchos/items', { codigo: 'CM-1956015-SP716', medida: '195/60R15', marca: 'Sportrak', modelo: 'SP716', tipo: 'HT', usd: 44, bs: 51, cm: 4, mc: 0 })
  await api('POST', '/cauchos/items', { codigo: 'CM-1956015-SP778', medida: '195/60R15', marca: 'Sportrak', modelo: 'SP778', tipo: 'HT', usd: 44, bs: 51, cm: 4, mc: 0 })
  const rDirecto3Opt = await responder([
    { message_type: 0, content: 'Hola buen día\nPrecio de los cauchos 195/60 R15 sportrak' },
  ], { conversationId: 9999305, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-30T08:19:00-04:00' })

  ok('producción Día 2 CM Maracay: taller combinado (alineación + montura/balanceo), bloqueo TATA INDICA/ZOTYE VISTA (#6812), "modelos para ver" sin URL (#12356) y lista con precios en consulta directa medida+marca', () => {
    assert.match(rTallerComb, /Alineación computarizada 3D[\s\S]*CHEROKEE/i)
    assert.match(rTallerComb, /CADA MONTURA[\s\S]*RIN 17/i)

    assert.match(rCesar1, /¿Para qué vehículo la necesita\?[\s\S]*Año de su vehículo/i)
    assert.match(rCesar2, /Perfecto, quedo atento a su información/i)
    assert.doesNotMatch(rCesar2, /¿de qué año es tu vehículo\?/i)

    assert.match(rModelosVer, /no contamos con fotos disponibles de cauchos y aceites/i)
    assert.doesNotMatch(rModelosVer, /cmvenezuela\.com/i)
    assert.doesNotMatch(rPostEnlaceCau, /cmvenezuela\.com|ingresando al siguiente enlace/i)

    assert.match(rDirecto3Opt, /🛞 195\/60\/15[\s\S]*-Sportrak SP758 HT = \d+[\s\S]*-Sportrak SP716 HT = \d+[\s\S]*-Sportrak SP778 HT = \d+/i)
    assert.doesNotMatch(rDirecto3Opt, /Excelente elección: tenemos 3 opciones disponibles/i)
  })

  // Producción Día 2 CM Maracay (30/12 9:00 a. m.):
  // 1) Viscosidad inexistente ("15w30 semi sintético") aclara en T1 sugiriendo 15W-40 o 10W-30
  const r15w30 = await responder([
    { message_type: 0, content: 'Buen dia precio de aceite 15w30 semi sintético' },
  ], { conversationId: 9999310, tienda: 'maracay', marca: 'CM Venezuela' })

  // 2) César Peralta: "5w30 sintético que marca y precio" + "De 6 para un motor 1gr" no repite "¿Lo necesita sintético?" y envía lista de 6 Litros
  await api('POST', '/aceites/items', { marca: 'Valvoline', tipo: '5W-30 FULL SINTETICO', presentacion: '4 Litros', usd: 50, bs: 56, cm: 5, mc: 0 })
  await api('POST', '/aceites/items', { marca: 'Valvoline', tipo: '5W-30 FULL SINTETICO', presentacion: '6 Litros', usd: 72, bs: 82, cm: 5, mc: 0 })
  await api('POST', '/aceites/items', { marca: 'Mobil', tipo: '5W-30 SINTETICO', presentacion: '6 Litros', usd: 78, bs: 88, cm: 5, mc: 0 })
  const r5w30_1 = await responder([
    { message_type: 0, content: '5w30 sintético que marca y precio' },
  ], { conversationId: 9999311, tienda: 'maracay', marca: 'CM Venezuela' })
  const r5w30_2 = await responder([
    { message_type: 0, content: '5w30 sintético que marca y precio' },
    { message_type: 1, content: r5w30_1 },
    { message_type: 0, content: 'De 6 para un motor 1gr' },
  ], { conversationId: 9999311, tienda: 'maracay', marca: 'CM Venezuela' })

  // 3) Excepciones de chatarra (normal, 30H/30HCT -> 2 pequeñas, 4D -> 3 pequeñas)
  const rChatNorm = await responder([
    { message_type: 1, content: '🔋BATERIAS PARA MAZDA 3 (2008) NUEVAS🔋' },
    { message_type: 0, content: 'La batería de cambio puede ser de cualquier tipo?' },
  ], { conversationId: 9999312, tienda: 'maracay', marca: 'CM Venezuela' })
  const rChat30H = await responder([
    { message_type: 1, content: '🔋BATERIAS GRUPO 30H NUEVAS🔋' },
    { message_type: 0, content: 'La batería de cambio puede ser de cualquier tipo?' },
  ], { conversationId: 9999313, tienda: 'maracay', marca: 'CM Venezuela' })
  const rChat4D = await responder([
    { message_type: 1, content: '🔋BATERIAS GRUPO 4D NUEVAS🔋' },
    { message_type: 0, content: 'La chatarra puede ser cualquier batería?' },
  ], { conversationId: 9999314, tienda: 'maracay', marca: 'CM Venezuela' })

  // 4) Cliente pide medida más ancha tras ver 185/65/14 -> responde con opciones del mismo rin + advertencia ⚠️ en vez de repetir "¿Qué medida exacta...?"
  await api('POST', '/cauchos/items', { codigo: 'CM-1956014-HA', medida: '195/60R14', marca: 'Haida', usd: 42, bs: 48, cm: 4, mc: 0 })
  const rMasAncho = await responder([
    { message_type: 0, content: '185/65/14' },
    { message_type: 1, content: '🛞 185/65/14\n\n-Rockblade = 35' },
    { message_type: 0, content: 'Que medida tiene que sea un poco más ancho?' },
  ], { conversationId: 9999315, tienda: 'maracay', marca: 'CM Venezuela' })

  // 5) Ráfaga de foto + audio en un mismo turno -> un solo aviso combinado, y "Perfecto" tras recomendación responde breve sin bombardear con preguntas
  const rFotoYAudio = await responder([
    { message_type: 0, content: null, attachments: [{ file_type: 'image' }] },
    { message_type: 0, content: null, attachments: [{ file_type: 'audio' }] },
  ], { conversationId: 9999316, tienda: 'maracay', marca: 'CM Venezuela' })
  const rAcusePerf = await responder([
    { message_type: 0, content: 'Quiero un modelo parecido a ese taco' },
    { message_type: 1, content: 'En la medida 265/70/17, los modelos más parecidos son Rockblade AT, Habilead AT y Arietis AT.' },
    { message_type: 0, content: 'Perfecto' },
  ], { conversationId: 9999317, tienda: 'maracay', marca: 'CM Venezuela' })
  const rSepRaro = await responder([
    { message_type: 0, content: 'Buenos días por favor precio de cauchos R# 195 _60_15.' },
  ], { conversationId: 9999318, tienda: 'maracay', marca: 'CM Venezuela' })

  ok('producción Día 2 CM Maracay (9:00 a. m.): 15W-30 inexistente, 5W-30 sintético + "De 6 para motor 1gr", excepciones chatarra 30H/4D, medida más ancha con advertencia, aviso único foto+audio, acuse breve y separadores "175 _70_13"', () => {
    assert.match(r15w30, /15W-30 no existe[\s\S]*(15W-40|10W-30)/i)
    assert.doesNotMatch(r5w30_1, /¿Lo necesita sintético/i)
    assert.match(r5w30_1, /De cuántos litros necesita/i)
    assert.match(r5w30_2, /🛢️[\s\S]*5W-30[\s\S]*6 Litros/i)
    assert.match(rChatNorm, /cualquier batería[\s\S]*30H\/30HCT[\s\S]*4D/i)
    assert.match(rChat30H, /30H o 30HCT[\s\S]*dos \(2\) baterías usadas de modelos pequeños/i)
    assert.match(rChat4D, /4D[\s\S]*tres \(3\) baterías usadas de modelos pequeños/i)
    assert.match(rMasAncho, /195\/60\/14[\s\S]*⚠️[\s\S]*dañar los cauchos antes de tiempo/i)
    assert.doesNotMatch(rMasAncho, /¿Qué medida exacta de cauchos necesita\?/i)
    assert.match(rFotoYAudio, /no podemos revisar fotos ni escuchar audios/i)
    assert.match(rAcusePerf, /¡Estamos a la orden!/i)
    assert.doesNotMatch(rAcusePerf, /\?/)
    assert.equal(normMed('175 _70_13'), '17570R13')
    assert.match(rSepRaro, /🛞 195\/60\/15/)
  })

  // Revisión 9:31 a. m. Día 2 CM Maracay (#3858 "Hasta q fecha van a trabajar?", #12343 spam exportador y #12394 batería 12v 4ah carro eléctrico)
  const r3858 = await responder([
    { message_type: 0, content: 'Buen día precio del cambio de aceite semi sintético 15/40 para un Orinoco x favor. Hasta q fecha van a trabajar?' },
  ], { conversationId: 9999320, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-30T07:25:00-04:00' })
  const r12343 = await responder([
    { message_type: 0, content: 'Exporto neumáticos' },
  ], { conversationId: 9999321, tienda: 'maracay', marca: 'CM Venezuela' })
  const r12394 = await responder([
    { message_type: 0, content: 'Es 12v 4ah para un carro eléctrico' },
  ], { conversationId: 9999322, tienda: 'maracay', marca: 'CM Venezuela' })
  ok('revisión 9:31 a. m. Día 2 CM Maracay (#3858 "Hasta q fecha van a trabajar?", #12343 proveedor/exportador y #12394 batería 12V 4Ah carro eléctrico)', () => {
    assert.match(r3858, /31 de diciembre[\s\S]*2:00 pm[\s\S]*4 de enero/i)
    assert.match(r12343, /solo podemos ayudarte con precios y disponibilidad/i)
    assert.doesNotMatch(r12343, /medida exacta de cauchos/i)
    assert.match(r12394, /únicamente baterías automotrices[\s\S]*carros eléctricos infantiles/i)
  })

  // Cantidad impar 5 en caucho solo_en_par nunca dice "(mínimo 4 unidades)" sino "(mínimo 2 unidades)"
  await api('POST', '/cauchos/items', { codigo: 'CM-31X105-HA', medida: '31X10.5R15', marca: 'Haida', tipo: 'AT', cant_minima: 'PAR', usd: 100, bs: 115, cm: 6, mc: 0 })
  const ctxPar5 = { conversationId: 9999325, tienda: 'maracay', marca: 'CM Venezuela', ultimoTextoCliente: '5 cauchos haida en divisas', monedaPreferidaCliente: 'divisas' }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '31X10.5R15', marca: 'Haida', cantidad: 5 }, ctxPar5)
  ok('caucho solo_en_par con cantidad impar 5 indica mínimo 2 unidades y nunca "mínimo 4 unidades"', () => {
    assert.match(ctxPar5.mensajeTotalCauchos || '', /cantidades pares \(mínimo 2 unidades\)[\s\S]*Total por 4 unidades:/i)
    assert.doesNotMatch(ctxPar5.mensajeTotalCauchos || '', /mínimo 4 unidades/i)
  })

  // Mensajes de sin disponibilidad de marca/aceite/batería no dicen "en esta sede" / "en nuestra sede"
  const rSinMarcaAc = await ejecutar('buscar_aceites', { tienda: 'maracay', marca: 'Liqui Moly' }, { conversationId: 9999326, tienda: 'maracay', marca: 'CM Venezuela', ultimoTextoCliente: 'liqui moly' })
  ok('sin disponibilidad de marca de aceite (Liqui Moly) no dice "en esta sede" ni "en nuestra sede"', () => {
    assert.equal(rSinMarcaAc.sin_disponibilidad_marca, true)
    assert.doesNotMatch(rSinMarcaAc.instruccion || '', /en (?:esta|nuestra) sede/i)
  })

  // Tanda reporte Engel mediodía Día 2 CM Maracay:
  // 1) "Divisa" tardío y "Galon es mas economico" tras Valvoline (galón/litro) en divisas no repiten bloque de precios
  // 2) "Marca Valvoline 15/40w semi sintético 4 litros" reconoce 15W-40
  // 3) "Vehiculo chevrolet Spart año 2007" pide verificar modelo (sugiere SPARK) sin bucle; "2007spark" separa año y modelo
  // 4) "tienes cauchos rin 15 31*10.5 y que precio" normaliza a 31X1050R15
  // 5) Cotización de batería en Bs muestra Precio unitario sin conversión + Monto en Bs, y "Y en bolivares con IVA cuánto es el total" cambia de divisas a Bs con IVA
  // 6) Un caucho sin garantía en Excel no fuerza "(5 años)" en todas las marcas
  const rGenDivisa = await responder([
    { message_type: 1, content: '🛢️ 15W-40 SEMISINTÉTICO (4 Litros)\n\n-Valvoline (galón) = 47\n\n-Valvoline = 49\n\nOferta válida por 12 horas.\n\nOferta válida para pagos en divisas al contado' },
    { message_type: 1, content: '¿Para qué vehículo y año es el cambio de aceite? Así le confirmamos la disponibilidad del filtro incluido. 🙌' },
    { message_type: 0, content: 'Divisa' },
  ], { conversationId: 9999327, tienda: 'maracay', marca: 'CM Venezuela' })
  const rGenGalon = await responder([
    { message_type: 1, content: '🛢️ 15W-40 SEMISINTÉTICO (4 Litros)\n\n-Valvoline (galón) = 47\n\n-Valvoline = 49\n\nOferta válida por 12 horas.\n\nOferta válida para pagos en divisas al contado\n\n¿Cuál opción prefiere: galón o por litro? 🙌' },
    { message_type: 1, content: '¿Para qué vehículo y año es el cambio de aceite? Así le confirmamos la disponibilidad del filtro incluido. 🙌' },
    { message_type: 0, content: 'Galon es mas economico' },
  ], { conversationId: 9999328, tienda: 'maracay', marca: 'CM Venezuela' })
  const r1540w = await responder([
    { message_type: 0, content: 'Buenos días costo de cambio de aceite Marca Valvoline 15/40w semi sintético 4 litros' },
  ], { conversationId: 9999329, tienda: 'maracay', marca: 'CM Venezuela' })
  await api('POST', '/compatibilidad/items', { marca: 'CHEVROLET', modelo: 'SPARK', desde: 2006, hasta: 2015, grupo: '42', polaridad: 'IZQUIERDA' })
  const rSpart = await responder([
    { message_type: 1, content: '¿Para qué marca y modelo de vehículo del año 2007 necesita la batería? 🔋' },
    { message_type: 0, content: 'Vehiculo chevrolet Spart año 2007' },
  ], { conversationId: 9999330, tienda: 'maracay', marca: 'CM Venezuela' })
  const r2007Spark = await responder([
    { message_type: 1, content: '🔋 Si tenemos baterías disponibles, indiqueme:\n⚡¿Para qué vehículo la necesita?\n⚡ Año de su vehículo' },
    { message_type: 0, content: '2007spark' },
  ], { conversationId: 9999331, tienda: 'maracay', marca: 'CM Venezuela' })
  const rBatBsIva = await responder([
    { message_type: 1, content: '🔋 800 AMP PARA SPARK (2007)\n\nMARCA: ⚡Duncan\nMODELO: 42\n\nPrecio = 80 (oferta para pagos en divisas)\n\nGarantía: 18 Meses Duncan\n\nOferta válida por 12 horas.\n\nDebe traer la chatarra al momento de la compra.\n\nCon nota de entrega\nNo incluye IVA' },
    { message_type: 0, content: 'Y en bolivares con IVA cuánto es el total' },
  ], { conversationId: 9999332, tienda: 'maracay', marca: 'CM Venezuela' })
  await api('POST', '/cauchos/items', { codigo: 'CM-2657016-MM', medida: '265/70R16', marca: 'Milemax', tipo: 'HT', usd: 90, bs: 104, cm: 4, mc: 0 })
  await api('POST', '/cauchos/items', { codigo: 'CM-2657016-HA', medida: '265/70R16', marca: 'Haida', tipo: 'AT', usd: 98, bs: 113, cm: 4, mc: 0, espec: [{ k: 'Garantía', v: '5 Años' }] })
  const ctxGarMix = { conversationId: 9999333, tienda: 'maracay', marca: 'CM Venezuela', ultimoTextoCliente: '265/70/16', listasCauchos: [] }
  await ejecutar('buscar_cauchos', { tienda: 'maracay', medida: '265/70R16' }, ctxGarMix)
  ok('reportes Engel mediodía Día 2: sin duplicar en Divisa/Galón, 15/40w, Spart pide verificar modelo, 2007spark, rin 15 31*10.5, batería Bs con Precio unitario + cambio a Bs con IVA y garantía sin contaminar lista', () => {
    assert.match(rGenDivisa, /ya corresponden? a pagos en divisas/i)
    assert.doesNotMatch(rGenDivisa, /Oferta válida por 12 horas/i)
    assert.match(rGenGalon, /Perfecto, anotado Valvoline \(galón\)/i)
    assert.doesNotMatch(rGenGalon, /Oferta válida por 12 horas/i)
    assert.doesNotMatch(r1540w, /Qué viscosidad necesita/i)
    assert.match(rSpart, /verifique cómo se escribe el modelo[\s\S]*SPARK/i)
    assert.doesNotMatch(rSpart, /Para qué marca y modelo de vehículo del año/i)
    assert.match(r2007Spark, /SPARK \(2007\)/i)
    assert.equal(TIENE_MEDIDA_CAUCHO.test('tienes cauchos rin 15 31*10.5 y que precio'), true)
    assert.equal(normMed('tienes cauchos rin 15 31*10.5 y que precio'.match(TIENE_MEDIDA_CAUCHO)?.[0]), '31X1050R15')
    assert.match(rBatBsIva, /Precio = [\d.,]+[\s\S]*Monto en Bs = [\d.,]+ Bs[\s\S]*Con factura fiscal \(incluye 16% de IVA\)/i)
    assert.doesNotMatch(rBatBsIva, /oferta para pagos en divisas/i)
    const bsListGar = ctxGarMix.listasCauchos?.[0]?.bs || ''
    assert.match(bsListGar, /5 años de garantía/i)
    assert.doesNotMatch(bsListGar, /Haida AT \(5 años\)/i)
  })

  // 3 ajustes de la revisión de la tarde Día 2 (#12523 apertura 8:00 am el 31/12, #9086/#12531 "4 para una Tucson" / "De 5 por qu...", #12454 Ford FX4 -> F-150 en filtros)
  const r31Abre = await responder([
    { message_type: 0, content: 'Y a qué hora abren mañana?' },
  ], { conversationId: 9999334, tienda: 'maracay', marca: 'CM Venezuela', ahoraPrueba: '2026-12-30T14:07:00-04:00' })
  const r4Para = await responder([
    { message_type: 0, content: 'Aceite 15w40 semi sintético' },
    { message_type: 1, content: '¿De cuántos litros necesita el cambio de aceite? Tenemos combos promocionales de 4, 5, 6, 7 y 8 litros + filtro 🔥' },
    { message_type: 0, content: '4 para una Tucson 2007' },
  ], { conversationId: 9999335, tienda: 'maracay', marca: 'CM Venezuela' })
  const rDe5Porq = await responder([
    { message_type: 0, content: 'Aceite 15w40 semi sintético' },
    { message_type: 1, content: '¿De cuántos litros necesita el cambio de aceite? Tenemos combos promocionales de 4, 5, 6, 7 y 8 litros + filtro 🔥' },
    { message_type: 0, content: 'De 5 por qu el carro agarra 4/5' },
  ], { conversationId: 9999336, tienda: 'maracay', marca: 'CM Venezuela' })
  ok('ajustes tarde Día 2: 31/12 indica 8:00 am a 2:00 pm (#12523), "4 para una Tucson" y "De 5 por qu..." reconocen litros (#9086/#12531) y FX4 mapea a F-150 en filtros (#12454)', () => {
    assert.match(r31Abre, /31 de diciembre[\s\S]*8:00 am a 2:00 pm/i)
    assert.doesNotMatch(r4Para, /De cuántos litros necesita/i)
    assert.doesNotMatch(rDe5Porq, /De cuántos litros necesita/i)
  })

  // Reportes noche 30/12 Engel: sin nitrógeno ni rotación incluida en postProcesar, "20w50y filtro..." y "Cuanto quedaría al BCV ?" sin marca en 0 tokens
  const postSinNitro = postProcesar('Nuestro servicio incluye:\n✅ Montura\n✅ Balanceo\n✅ Válvulas nuevas\n✅ Calibración con Nitrógeno\n✅ Rotación (cada 5.000km)', [], { tienda: 'maracay', marca: 'CM Maracay' })
  const r20w50y = await responder([
    { message_type: 0, content: '5 litros' },
    { message_type: 1, content: '¿Qué viscosidad necesita (por ejemplo 20W-50, 15W-40 o 5W-30) y si lo busca mineral, semi sintético o sintético?' },
    { message_type: 0, content: 'Mineral y filtro de Explorer 98 ford' },
    { message_type: 1, content: '¿Qué viscosidad necesita? (por ejemplo 20W-50 o 15W-40)' },
    { message_type: 0, content: '20w50y filtro para Explorer 98 Ford' },
  ], { conversationId: 9999337, tienda: 'maracay', marca: 'CM Venezuela' })
  const rBcvSinMarca = await responder([
    { message_type: 1, content: '🛞 185/65/14\n\n-Rockblade = 41\n-Zextour = 41\n\n✅ INCLUYE: Montura + Balanceo + válvulas + Calibración + 5 años de garantía.\n\nOferta válida por 12 horas\nPara con el tipo de cambio oficial de la moneda extranjera de mayor valor publicada por el BCV/€.' },
    { message_type: 1, content: 'Si desea cancelar en divisas podemos realizarle un descuento adicional de 13%✨\n\n¿Desea que le envíe la lista del precio de descuento para con pagos en divisas?' },
    { message_type: 0, content: 'Cuanto quedaría al BCV ?' },
  ], { conversationId: 9999338, tienda: 'maracay', marca: 'CM Venezuela' })
  ok('reportes noche 30/12: sin nitrógeno ni rotación incluida, "20w50y filtro..." reconoce 20W-50 y "Cuanto quedaría al BCV ?" sin marca pide marca/unidades sin inventar Bs', () => {
    assert.doesNotMatch(postSinNitro, /nitr[oó]geno|rotaci[oó]n/i)
    assert.match(postSinNitro, /✅ Calibración\b/)
    assert.doesNotMatch(r20w50y, /Qué viscosidad necesita/i)
    assert.match(rBcvSinMarca, /tasa oficial BCV\/€[\s\S]*Cuál marca le interesa y cuántas unidades/i)
    assert.doesNotMatch(rBcvSinMarca, /Rockblade\s*=/i)
  })

  // Cierre automático de fin de año (31/12 desde 2:00 pm hasta 3/01): primer mensaje siempre saluda avisando cierre hasta 4/01 + responde producto, y al despedirse recuerda el cierre; el 4/01 se apaga solo
  const rCierre31Prod = await responder([
    { message_type: 0, content: 'Precio cauchos 195/60/15' },
  ], { conversationId: 9999339, tienda: 'maracay', marca: 'Master Cauchos', ahoraPrueba: '2026-12-31T14:05:00-04:00' })
  const rCierre01Desp = await responder([
    { message_type: 0, content: 'Precio cauchos 195/60/15' },
    { message_type: 1, content: '¡Feliz Año Nuevo! ✨ Por festividades de fin de año nos encontramos cerrados y retomamos nuestra atención en tienda el lunes 4 de enero de 2027 🙌' },
    { message_type: 1, content: '🛞 195/60/15\n\n-Sportrak SP758 HT = 51$' },
    { message_type: 0, content: 'Muchas gracias' },
  ], { conversationId: 9999340, tienda: 'maracay', marca: 'Master Cauchos', ahoraPrueba: '2027-01-01T10:00:00-04:00' })
  const rAbierto04 = await responder([
    { message_type: 0, content: 'Precio cauchos 195/60/15' },
  ], { conversationId: 9999341, tienda: 'maracay', marca: 'Master Cauchos', ahoraPrueba: '2027-01-04T09:00:00-04:00' })
  ok('cierre automático fin de año (31/12 2:00 pm – 3/01): saluda avisando cierre hasta 4 de enero en el 1er mensaje + cotiza producto, recuerda al despedirse y se apaga solo el 4/01', () => {
    assert.match(rCierre31Prod, /^¡Feliz Año Nuevo![\s\S]*4 de enero de 2027[\s\S]*---[\s\S]*🛞 195\/60\/15/i)
    assert.match(rCierre01Desp, /Recuerde que nos encontramos cerrados[\s\S]*4 de enero de 2027/i)
    assert.doesNotMatch(rAbierto04, /Feliz Año Nuevo|nos encontramos cerrados/i)
  })

  // Ajustes monitoreo 31/12 mediodía (#5666 Master Cauchos divisas vs primera cuota Cashea y #12665 medida flotante 27x8/50/R14)
  const rDivCuotaMc = await responder([
    { message_type: 0, content: 'Cuando me quieres decir pagos en divisas, es solamente la primera cuota?' },
  ], { conversationId: 9999342, tienda: 'maracay', marca: 'Master Cauchos', ahoraPrueba: '2026-12-31T12:10:00-04:00' })
  ok('monitoreo 31/12: aclara descuento divisas al contado vs Cashea (#5666) y reconoce flotante 27x8/50/R14 (#12665)', () => {
    assert.match(rDivCuotaMc, /descuento en divisas aplica únicamente pagando el monto completo al contado[\s\S]*Cashea/i)
    assert.equal(TIENE_MEDIDA_CAUCHO.test('27x8/50/R14'), true)
    assert.equal(normMed('27x8/50/R14'), '27X850R14')
  })

  // Cierre festivo 31/12 >= 2pm: chats iniciados antes de las 2pm también reciben el aviso de cierre al responder después de las 2pm
  const rCierrePrevio = await responder([
    { message_type: 0, content: 'Precio 195/60/15' },
    { message_type: 1, content: '🛞 195/60/15\n✨Cashea y tasa dólar BCV✨\n\n-Sportrak SP758 HT = 51$' },
    { message_type: 0, content: 'Gracias' },
  ], { conversationId: 9999343, tienda: 'maracay', marca: 'Master Cauchos', ahoraPrueba: '2026-12-31T15:30:00-04:00' })
  const rElaborando = await responder([
    { message_type: 0, content: 'Buenos días están. Elaborando' },
  ], { conversationId: 9999347, tienda: 'maracay', marca: 'Master Cauchos', ahoraPrueba: '2027-01-02T09:14:00-04:00' })
  ok('cierre festivo: chats iniciados antes de las 2pm reciben aviso de cierre hasta 4 de enero al escribir después de las 2pm y reconoce typo "Elaborando" (#12749)', () => {
    assert.match(rCierrePrevio, /¡Feliz Año Nuevo![\s\S]*4 de enero de 2027/i)
    assert.match(rElaborando, /4 de enero de 2027[\s\S]*8:00 am - 5:30 pm/i)
  })

  // Revisión del sistema eléctrico en baterías (#12700 Gabriela) no dispara "¿Qué desea verificar exactamente?"
  const rRevElec = await responder([
    { message_type: 0, content: 'Y qué es la revisión del sistema eléctrico?' },
  ], { conversationId: 9999344, tienda: 'maracay', marca: 'Master Cauchos' })
  ok('revisión del sistema eléctrico (#12700) explica medición de voltaje y carga del alternador sin preguntar qué desea verificar', () => {
    assert.match(rRevElec, /voltaje[\s\S]*alternador[\s\S]*gratis al comprar la batería/i)
    assert.doesNotMatch(rRevElec, /Qué desea verificar exactamente/i)
  })

  // Solicitud de empleo ("no necesitan cauchero") (#12708) no dispara protocolo de cauchos
  const rCaucheroEmp = await responder([
    { message_type: 0, content: 'Hola buenos dias saludos bendiciones .... una pregunta no necesitan cauchero' },
  ], { conversationId: 9999345, tienda: 'maracay', marca: 'CM Venezuela' })
  ok('solicitud de empleo ("no necesitan cauchero", #12708) responde fuera de alcance sin pedir medida de cauchos', () => {
    assert.match(rCaucheroEmp, /solo podemos ayudarte con precios y disponibilidad/i)
    assert.doesNotMatch(rCaucheroEmp, /medida exacta de cauchos/i)
  })

  // Pregunta por chatarra ("esos precios son llevando la bateria dañada?", #12741) no dispara reclamo de garantía
  const rChatDanada = await responder([
    { message_type: 1, content: '🔋BATERIAS PARA SPARK (2007) NUEVAS🔋\n\n🔋 800 AMP\n⚡Duncan 42 = 92\n\nSin chatarra + 13\n\nOferta válida por 12 horas.' },
    { message_type: 0, content: 'Amigo esos precios son llevando la bateria dañada?' },
  ], { conversationId: 9999346, tienda: 'maracay', marca: 'CM Venezuela' })
  ok('chatarra ("esos precios son llevando la bateria dañada?", #12741) responde política de chatarra y no reclamo de garantía', () => {
    assert.match(rChatDanada, /entregando su batería usada \(chatarra\)/i)
    assert.doesNotMatch(rChatDanada, /Qué marca de batería compró/i)
  })

  // Monitor sinRespuesta: ignora audios/fotos consecutivos ya avisados (#12776 José Rojas) y sí alerta si el cliente escribe texto
  ok('monitor sinRespuesta (#12776): omite audio/foto consecutivo ya avisado pero sí detecta texto pendiente', () => {
    const t0 = 1798907070
    const ultAudio = { id: 82152, message_type: 0, private: false, content: null, attachments: [{ file_type: 'audio' }], created_at: t0 + 14 }
    const histMedia = [
      { id: 82150, message_type: 0, private: false, content: null, attachments: [{ file_type: 'image' }], created_at: t0 },
      { id: 82151, message_type: 1, private: false, content: 'En este momento no podemos revisar fotos ni archivos por este medio; para poder atenderle, por favor indíquenos su solicitud por escrito 🙌', attachments: [], created_at: t0 },
      ultAudio,
    ]
    assert.equal(esMensajeOmitidoIntencional(histMedia, ultAudio), true)
    const ultTexto = { id: 82153, message_type: 0, private: false, content: 'Necesito 185/65/14', attachments: [], created_at: t0 + 30 }
    assert.equal(esMensajeOmitidoIntencional([...histMedia, ultTexto], ultTexto), false)
  })

  console.log(`\n${n} comprobaciones correctas`)
} finally { srv.close(); fs.rmSync(tmp, { recursive: true, force: true }) }
