import express from 'express'
import path from 'node:path'
import { responder, esMensajeNoDisponibleWhatsApp, enCierreFinDeAnio } from './agent.js'
import * as cw from './chatwoot.js'
import { inventario, citas, servicios } from './store.js'
import { tasaPara } from './tasa.js'
import { montarLista, esNumeroExcluido } from './lista.js'
import { montarMeta } from './meta.js'
import { equipoDeBandeja, traspasar } from './equipos.js'
import { motivoDeFreno } from './limites.js'

const app = express()
app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf } }))     // el cuerpo exacto sirve para validar la firma de Meta

const procesando = new Set()
const intentado = new Map() // conversación -> id del último mensaje ya intentado (evita bucles si falla)
const HUMANO = 'requiere-humano'

// Chatwoot no permite webhooks a hosts privados; en local consultamos las conversaciones nuevas.
// En producción (dominio público) se puede cambiar a webhook de agent bot.
// El bot solo atiende las bandejas autorizadas (BOT_INBOX_IDS="1,3"). Una bandeja nueva queda en silencio
// hasta que se agregue aquí, para no responder a clientes reales con datos de prueba.
const PERMITIDAS = new Set((process.env.BOT_INBOX_IDS || '').split(',').map(x => x.trim()).filter(Boolean).map(Number))

// Bandejas en prueba: Nexo solo responde ahí si la conversación tiene la etiqueta "prueba" (BOT_PRUEBA_INBOX_IDS="3"), así no toca a clientes reales.
const SOLO_PRUEBA = new Set((process.env.BOT_PRUEBA_INBOX_IDS || '').split(',').map(x => x.trim()).filter(Boolean).map(Number))
// Contactos de prueba (ids de Chatwoot, BOT_PRUEBA_CONTACT_IDS="6"): en las bandejas en prueba Nexo siempre les responde, aunque la conversación sea nueva y no tenga etiqueta.
const CONTACTOS_PRUEBA = new Set((process.env.BOT_PRUEBA_CONTACT_IDS || '').split(',').map(x => x.trim()).filter(Boolean).map(Number))
const CLAVE_PRUEBA_MSG = (process.env.META_CLAVE_PRUEBA || '#prueba').toLowerCase()
const DESDE_UNIX = Number(process.env.BOT_DESDE_UNIX || 0)
const SESION_NUEVA_SEG = Number(process.env.BOT_SESION_HORAS || 4) * 3600
const HUMANO_ACTIVO_SEG = Number(process.env.BOT_HUMANO_MINUTOS || 60) * 60
const etiquetaHumRevisada = new Map()
const reintentadoPorDemora = new Set()
const ALERTAS_TELEFONOS = (process.env.ALERTAS_WHATSAPP_TELEFONOS || '+584141902877').split(',').map(x => x.trim()).filter(Boolean)
const alertasEnviadas = new Map()
const fallos = new Map()
const salud = {
  iniciadoEn: Math.floor(Date.now() / 1000),
  ultimoPollOkEn: 0,
  ultimoPollErrEn: 0,
  ultimoPollErr: null,
  fallosPollSeguidos: 0,
  duracionUltimoPollMs: 0,
  sinRespuesta: [],
}

async function alertarErrorEnvio(c, ult) {
  const err = ult.content_attributes?.external_error || 'Error de envío en WhatsApp'
  const clave = `${c.inbox_id}:${err}`
  const ahora = Date.now()
  if (ahora - (alertasEnviadas.get(clave) || 0) < 30 * 60 * 1000) return
  alertasEnviadas.set(clave, ahora)
  const info = await contextoDeBandeja(c.inbox_id).catch(() => ({ canal: `Inbox ${c.inbox_id}` }))
  const sanas = bandejas.lista.filter(b => b.id !== c.inbox_id && b.channel_type === 'Channel::Whatsapp')
  const preferidas = sanas.filter(b => !SOLO_PRUEBA.has(b.id))
  const idsSanas = new Set((preferidas.length ? preferidas : sanas).map(b => b.id))
  const textoAlerta = `🚨 *ALERTA ERROR DE ENVÍO*\nCanal: ${info.canal || `Inbox ${c.inbox_id}`}\nConversación: #${c.id}\nError: ${err}`
  console.error('🚨 ALERTA ENVÍO:', clave, `conv=${c.id}`)
  for (const tel of ALERTAS_TELEFONOS) {
    try {
      const lista = await cw.buscarContacto(tel.replace(/\D/g, ''))
      const cont = (lista || []).find(x => (x.phone_number || '').includes(tel.replace(/\D/g, '').slice(-10))) || lista?.[0]
      if (!cont) continue
      const convs = await cw.conversacionesContacto(cont.id)
      const dest = (convs || []).filter(x => idsSanas.has(x.inbox_id)).sort((a, b) => (b.last_activity_at || 0) - (a.last_activity_at || 0))[0]
      if (dest) await cw.sendMessage(dest.id, textoAlerta)
    } catch (e) {
      console.error('No se pudo enviar alerta WhatsApp a', tel, e.message)
    }
  }
}

function esMensajeHumanoReal(m, ultCliente = 0) {
  if (!m || m.message_type !== 1 || m.private || m.content_attributes?.bot) return false
  if (!String(m.content || '').trim() && !m.attachments?.length) return false
  if (/^(?:🚨|✅)\s*\*?ALERTA|^Aviso operativo del sistema Nexo para\b/i.test(m.content || '')) return false
  if (m.sender?.type === 'user') return true
  if (m.content_attributes?.external_echo) {
    if (/^Gracias por comunicarte con\s+(?:C\s*⚡?\s*M|Master\s+Cauchos)/i.test(String(m.content || '').trim())) return false
    if ((m.created_at || 0) - ultCliente >= 5) return true
  }
  return false
}

// En Chatwoot las conversaciones quedan abiertas sin marcarse "Resueltas":
// - Si solo habló el bot, mantenemos la memoria de cotización por 4 horas (BOT_SESION_HORAS=4).
// - Si intervino un asesor humano, Nexo respeta al asesor mientras el diálogo está activo y retoma automáticamente
//   cuando el cliente vuelve a escribir tras >= 60 min de silencio (BOT_HUMANO_MINUTOS=60), o >= 15 min si el
//   mensaje humano había sido previo a la salida a producción (BOT_DESDE_UNIX).
export function recortarSesionActiva(payload, ventanaSeg = SESION_NUEVA_SEG, ventanaHumanoSeg = HUMANO_ACTIVO_SEG, desdeUnix = DESDE_UNIX) {
  if (!Array.isArray(payload) || payload.length < 2 || !(ventanaSeg > 0)) return payload
  let inicio = 0
  let ultTs = 0
  let ultClienteTs = 0
  let huboHumano = false
  for (let i = 0; i < payload.length; i++) {
    const m = payload[i]
    if (!m || m.private || (m.message_type !== 0 && m.message_type !== 1)) continue
    if (!String(m.content || '').trim() && !m.attachments?.length) continue
    const ts = Number(m.created_at || 0)
    if (ultTs > 0 && ts > 0 && m.message_type === 0) {
      const gap = ts - ultTs
      const expiroSesionBot = gap >= ventanaSeg
      const expiroHumano = huboHumano && gap >= ventanaHumanoSeg
      const expiroPreGoLive = huboHumano && desdeUnix > 0 && ultTs < desdeUnix && ts >= desdeUnix && gap >= 15 * 60
      if (expiroSesionBot || expiroHumano || expiroPreGoLive) {
        inicio = i
        huboHumano = false
      }
    }
    if (m.message_type === 0 && ts > 0) ultClienteTs = ts
    else if (esMensajeHumanoReal(m, ultClienteTs)) huboHumano = true
    if (ts > 0) ultTs = ts
  }
  return inicio > 0 ? payload.slice(inicio) : payload
}

// Un asesor ya intervino en la sesión activa actual: mensaje saliente escrito en Chatwoot (sender user sin marca bot)
// o desde la app de WhatsApp Business del teléfono (external_echo >= 5 s tras el cliente).
export function atiendeHumano(payload) {
  const sesion = recortarSesionActiva(payload)
  let inicio = 0
  for (let i = sesion.length - 1; i >= 0; i--) {
    const m = sesion[i]
    if (m.message_type === 0 && !m.private && String(m.content || '').toLowerCase().includes(CLAVE_PRUEBA_MSG)) {
      inicio = i
      break
    }
  }
  let ultCliente = 0
  for (const m of sesion.slice(inicio)) {
    if (m.message_type === 0) { ultCliente = m.created_at || 0; continue }
    if (esMensajeHumanoReal(m, ultCliente)) return true
  }
  return false
}
async function revisar() {
  const tInicio = Date.now()
  const pendientes = []
  for (const c of await cw.abiertas()) {
    if (!PERMITIDAS.has(c.inbox_id)) continue
    if (esNumeroExcluido(c.meta?.sender?.phone_number || c.meta?.sender?.identifier)) continue
    const ultMsg = c.last_non_activity_message
    if (ultMsg?.message_type === 1 && ultMsg?.status === 'failed' && Date.now() / 1000 - (ultMsg.created_at || 0) < 3600) {
      alertarErrorEnvio(c, ultMsg).catch(e => console.error('Alerta envio:', e.message))
    }
    if (SOLO_PRUEBA.has(c.inbox_id) && !c.labels?.includes('prueba') && !CONTACTOS_PRUEBA.has(c.meta?.sender?.id)) {
      // Los revisores de Meta y las pruebas pueden activar a Nexo escribiendo la clave (#prueba) en el mensaje: se etiqueta sola.
      const u = c.last_non_activity_message
      if (u && u.message_type === 0 && !u.private && String(u.content || '').toLowerCase().includes(CLAVE_PRUEBA_MSG)) {
        await cw.addLabels(c.id, ['prueba']).catch(e => console.error('No se pudo etiquetar prueba', c.id, e.message))
        c.labels = [...(c.labels || []), 'prueba']
      } else continue
    }
    if (procesando.has(c.id)) continue
    if (c.labels?.includes(HUMANO)) {
      if (
        ultMsg?.message_type === 0 && !ultMsg.private &&
        (!DESDE_UNIX || (ultMsg.created_at || 0) >= DESDE_UNIX || c.labels?.includes('prueba') || CONTACTOS_PRUEBA.has(c.meta?.sender?.id)) &&
        etiquetaHumRevisada.get(c.id) !== ultMsg.id
      ) {
        etiquetaHumRevisada.set(c.id, ultMsg.id)
        const histHum = await cw.history(c.id).catch(() => null)
        if (histHum) {
          const sesionHum = recortarSesionActiva(histHum)
          if (sesionHum.length < histHum.length && !atiendeHumano(sesionHum)) {
            const limpiar = [HUMANO, 'limite-hora', 'limite-dia', 'seguimiento-enviado', 'seguimiento']
            await cw.removeLabels(c.id, limpiar).catch(e => console.error('No se pudo limpiar etiqueta humano', c.id, e.message))
            c.labels = (c.labels || []).filter(l => !limpiar.includes(l))
          }
        }
      }
      if (c.labels?.includes(HUMANO)) {
        if (ultMsg?.message_type === 0 && !ultMsg.private && ultMsg.attachments?.some(a => a?.file_type === 'audio') && intentado.get(c.id) !== ultMsg.id) {
          intentado.set(c.id, ultMsg.id)
          cw.history(c.id).then(hist => {
            const humano = atiendeHumano(hist)
            if (!humano) return cw.sendMessage(c.id, 'En este momento no tenemos disposición de escuchar audios; para poder atenderle, por favor indíquenos su solicitud por escrito 🙌')
          }).catch(() => {})
        }
        continue
      }
    }
    const ult = c.last_non_activity_message
    if (ult && ult.message_type === 1 && !ult.private) { seguimiento(c, ult).catch(e => console.error('Seguimiento', c.id, e.message)); continue }
    if (!ult || ult.message_type !== 0 || ult.private) continue // solo si el último mensaje es del cliente
    if (!String(ult.content || '').trim() && !ult.attachments?.length) {
      if (intentado.get(c.id) === ult.id) continue
      const histVac = await cw.history(c.id).catch(() => null)
      const ultReal = Array.isArray(histVac)
        ? [...histVac].reverse().find(m => m && !m.private && (m.message_type === 0 || m.message_type === 1) && (String(m.content || '').trim() || m.attachments?.length))
        : null
      if (!ultReal || ultReal.message_type !== 0) { intentado.set(c.id, ult.id); continue }
    }
    if (DESDE_UNIX && (ult.created_at || 0) < DESDE_UNIX && !c.labels?.includes('prueba') && !CONTACTOS_PRUEBA.has(c.meta?.sender?.id)) continue
    const esperaSeg = ult.created_at ? Math.round(Date.now() / 1000 - ult.created_at) : 0
    if (!SOLO_PRUEBA.has(c.inbox_id) && esperaSeg >= 150 && !procesando.has(c.id)) {
      const histPend = await cw.history(c.id).catch(() => null)
      const sesionPend = histPend ? recortarSesionActiva(histPend) : null
      if (histPend && !atiendeHumano(histPend) && !esMensajeOmitidoIntencional(sesionPend, ult)) {
        pendientes.push({ id: c.id, inbox_id: c.inbox_id, msg_id: ult.id, espera_seg: esperaSeg })
        if (intentado.get(c.id) === ult.id && !reintentadoPorDemora.has(ult.id)) {
          reintentadoPorDemora.add(ult.id)
          intentado.delete(c.id)
        }
      }
    }
    if (intentado.get(c.id) === ult.id) continue
    intentado.set(c.id, ult.id)
    procesando.add(c.id)
    Promise.race([atender(c), new Promise((_, rej) => setTimeout(() => rej(new Error('tiempo agotado atendiendo')), 120000))])
      .then(() => fallos.delete(ult.id))
      .catch(async err => {
        console.error('Error atendiendo', c.id, err.message)
        const n = (fallos.get(ult.id) || 0) + 1
        fallos.set(ult.id, n)
        if (n < 3) return setTimeout(() => intentado.delete(c.id), 5000)   // reintenta el mismo mensaje
        await cw.sendMessage(c.id, 'Disculpa, tuve un inconveniente técnico para responderte. Un asesor te atenderá en breve. 🙏').catch(() => {})
        await cw.addLabels(c.id, [HUMANO]).catch(() => {})
        await traspasar(c.id, (await contextoDeBandeja(c.inbox_id)).equipo, `⚠️ Nexo traspasó tras 3 intentos fallidos (${err.message})`)
      })
      .finally(() => procesando.delete(c.id))
  }
  salud.ultimoPollOkEn = Math.floor(Date.now() / 1000)
  salud.fallosPollSeguidos = 0
  salud.ultimoPollErr = null
  salud.duracionUltimoPollMs = Date.now() - tInicio
  salud.sinRespuesta = pendientes
}

// La tienda se deduce del nombre de la bandeja ("WhatsApp Caracas", "WhatsApp Maracay"...). Si no dice cuál, el bot pregunta.
let bandejas = { ts: 0, lista: [] }
// "WhatsApp CM Maracay" -> Maracay / CM Venezuela; "WhatsApp Master Cauchos" -> Maracay / Master Cauchos; "WhatsApp CM Caracas" -> Caracas / CM Venezuela
async function contextoDeBandeja(id) {
  if (Date.now() - bandejas.ts > 5 * 60 * 1000) bandejas = { ts: Date.now(), lista: await cw.inboxes().catch(() => bandejas.lista) }
  const nombre = bandejas.lista.find(b => b.id === id)?.name || ''
  const empresa = /master/i.test(nombre) ? { tienda: 'maracay', marca: 'Master Cauchos', canal: nombre }
    : /caracas/i.test(nombre) ? { tienda: 'caracas', marca: 'CM Venezuela', canal: nombre }
    : /maracay/i.test(nombre) ? { tienda: 'maracay', marca: 'CM Venezuela', canal: nombre }
    : { tienda: null, marca: null, canal: nombre }
  return { ...empresa, equipo: await equipoDeBandeja(id, empresa).catch(() => null) }
}

// Seguimiento: si el cliente dejó la conversación a medias (el último mensaje es del bot), a las 2 h le escribimos una vez,
// siempre dentro de la ventana de 24 h de WhatsApp (sin plantillas ni costo) y en horario razonable, y avisamos al asesor.
const SEGUIMIENTO_MIN_H = Number(process.env.SEGUIMIENTO_MINUTOS || 120) / 60, SEGUIMIENTO_MAX_H = 20, ENVIADO = 'seguimiento-enviado', ASESOR = 'seguimiento'
const enSeguimiento = new Set(), descartado = new Map()
const horaCaracas = () => Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/Caracas' })) % 24
async function seguimiento(c, ult) {
  if (enCierreFinDeAnio()) return
  if (DESDE_UNIX && (ult.created_at || 0) < DESDE_UNIX) return
  if (enSeguimiento.has(c.id) || descartado.get(c.id) === ult.id || c.labels?.some(l => [ENVIADO, HUMANO, 'cita-agendada'].includes(l))) return
  const horas = (Date.now() / 1000 - ult.created_at) / 3600
  if (horas < SEGUIMIENTO_MIN_H || horas > SEGUIMIENTO_MAX_H || horaCaracas() < 8 || horaCaracas() >= 20) return
  enSeguimiento.add(c.id)
  try {
    const payload = recortarSesionActiva(await cw.history(c.id))
    const clienteEscribio = payload.filter(m => m.message_type === 0 && m.content).length >= 2     // hubo interés real, no solo un saludo
    const esFueraDeAlcance = payload.some(m => m.message_type === 1 && /Solo atiendo consultas de clientes|solo podemos ayudarte con precios y disponibilidad/i.test(m.content || ''))
    const humano = atiendeHumano(payload)
    if (!clienteEscribio || humano || esFueraDeAlcance) { descartado.set(c.id, ult.id); return }                        // sin interés real, spam o ya lo atiende un humano: se revisa de nuevo si hay mensaje nuevo
    await cw.addLabels(c.id, [ENVIADO]).catch(() => {})                                            // marcamos primero: nunca se envía dos veces
    const ctx = await contextoDeBandeja(c.inbox_id)
    const ficha = (await cw.contacto(c.meta?.sender?.id).catch(() => ({}))).custom_attributes || {}
    const nombre = (c.meta?.sender?.name || '').split(' ')[0]
    const interes = [ficha.cantidad_cauchos && `${ficha.cantidad_cauchos}`, ficha.marca_caucho, ficha.medida_caucho].filter(Boolean).join(' ')
    const nombreTienda = ctx.marca === 'CM Venezuela' && ctx.tienda === 'maracay' ? 'CM Maracay' : ctx.marca === 'CM Venezuela' && ctx.tienda === 'caracas' ? 'CM Caracas' : (ctx.marca || 'la tienda')
    await cw.sendMessage(c.id, `Hola${nombre ? ' ' + nombre : ''}, te escribimos de ${nombreTienda}. 🚗 Vimos que nos quedamos a medias${interes ? ` con tu cotización (${interes})` : ' con tu cotización'}. ¿Seguimos? Si quieres te ayudamos a completarla o te enviamos nuestra ubicación y horario.`)
    await cw.addLabels(c.id, [ASESOR]).catch(() => {})
    const datos = [ficha.vehiculo && `Vehículo: ${ficha.vehiculo}`, ficha.medida_caucho && `Medida: ${ficha.medida_caucho}`, ficha.marca_caucho && `Marca: ${ficha.marca_caucho}`, ficha.cantidad_cauchos && `Cantidad: ${ficha.cantidad_cauchos}`].filter(Boolean).join(' · ')
    await cw.sendMessage(c.id, `🔔 Seguimiento: el cliente dejó la conversación sin terminar hace ${horas < 1 ? Math.round(horas * 60) + ' min' : Math.round(horas) + ' h'}. Nexo ya le escribió. Conviene que un asesor lo llame o le escriba.${datos ? '\n' + datos : ''}`, true).catch(() => {})
  } finally { enSeguimiento.delete(c.id) }
}

// Tope de mensajes del cliente o del gasto semanal: Nexo no llama al modelo, avisa al cliente una sola vez y deja la conversación a un asesor.
const FRENOS = {
  hora: { aviso: 'Recibimos muchos mensajes seguidos tuyos. Un asesor te atenderá por este mismo chat en breve. 🙏', nota: 'el cliente superó el límite de mensajes por hora' },
  dia: { aviso: 'Recibimos muchos mensajes tuyos hoy. Un asesor te atenderá por este mismo chat en breve. 🙏', nota: 'el cliente superó el límite de mensajes por día' },
  semana: { aviso: 'Estamos atendiendo muchas consultas en este momento. Un asesor te responde por este mismo chat en breve. 🙏', nota: 'se alcanzó el tope de gasto semanal del modelo' },
}
async function frenar(c, ctx, motivo) {
  await cw.addLabels(c.id, [HUMANO, `limite-${motivo}`])      // primero la etiqueta: así no se repite el aviso
  await cw.sendMessage(c.id, FRENOS[motivo].aviso)
  await traspasar(c.id, ctx.equipo, `⛔ Nexo dejó de responder: ${FRENOS[motivo].nota}. Conviene que un asesor revise la conversación.`)
}

export function esMensajeOmitidoIntencional(payload, ultCliente) {
  if (!Array.isArray(payload) || !ultCliente) return false
  if (!ultCliente.attachments?.length && esMensajeNoDisponibleWhatsApp(ultCliente.content)) {
    const ultBotPrev = [...payload].reverse().find(m => !m.private && m.message_type === 1 && String(m.content || '').trim())
    if (ultBotPrev && /No pudimos visualizar ese mensaje/i.test(ultBotPrev.content || '')) return true
  }
  if (!String(ultCliente.content || '').trim() && Array.isArray(ultCliente.attachments) && ultCliente.attachments.length) {
    const idxUltB = payload.map(m => (!m.private && m.message_type === 1 && String(m.content || '').trim()) ? 1 : 0).lastIndexOf(1)
    const ultBotMed = idxUltB >= 0 ? payload[idxUltB] : null
    const soloMediaDesdeUltBot = idxUltB >= 0 && payload.slice(idxUltB + 1).every(m => m.private || m.message_type !== 0 || (!String(m.content || '').trim() && m.attachments?.length))
    if (
      ultBotMed &&
      soloMediaDesdeUltBot &&
      /no podemos revisar fotos|no tenemos disposici[oó]n de escuchar audios/i.test(ultBotMed.content || '') &&
      (!ultBotMed.created_at || !ultCliente.created_at || Math.abs(Number(ultCliente.created_at) - Number(ultBotMed.created_at)) <= 300)
    ) return true
  }
  return false
}

async function atender(c) {
  const ctx = { conversationId: c.id, contactId: c.meta?.sender?.id, telefono: c.meta?.channel === 'Channel::Whatsapp' ? c.meta?.sender?.phone_number : undefined, ...(await contextoDeBandeja(c.inbox_id)) }
  const ultAgeMs = c.last_non_activity_message?.created_at ? Date.now() - c.last_non_activity_message.created_at * 1000 : 9999
  if (ultAgeMs >= 0 && ultAgeMs < 1500) await new Promise(r => setTimeout(r, 1500 - ultAgeMs))
  for (let ronda = 0; ronda < 3; ronda++) {
    ctx.ficha = (await cw.contacto(ctx.contactId).catch(() => ({}))).custom_attributes || {}
    const historialCompleto = await cw.history(c.id)
    const idxPrHist = historialCompleto.findLastIndex(m => m && !m.private && m.message_type === 0 && /#prueba\b/i.test(m.content || ''))
    const histDesdePr = idxPrHist >= 0 ? historialCompleto.slice(idxPrHist) : historialCompleto
    const hoyCcs = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Caracas' })
    const yaSaludoHoy = histDesdePr.some(m =>
      m && !m.private && m.message_type === 1 &&
      (String(m.content || '').trim() || m.attachments?.length) &&
      m.created_at &&
      new Date(Number(m.created_at) * 1000).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' }) === hoyCcs
    )
    const payload = recortarSesionActiva(historialCompleto)
    if (atiendeHumano(payload)) return // ya lo atiende un humano (desde Chatwoot o desde el teléfono)
    const ultReal = [...payload].reverse().find(m => !m.private && (m.message_type === 0 || m.message_type === 1) && (String(m.content || '').trim() || m.attachments?.length))
    if (!ultReal || ultReal.message_type !== 0) return
    const ultCliente = [...payload].reverse().find(m => m.message_type === 0 && !m.private && (String(m.content || '').trim() || m.attachments?.length))
    if (!ultCliente) return
    if (esMensajeOmitidoIntencional(payload, ultCliente)) {
      intentado.set(c.id, ultCliente.id)
      return
    }
    intentado.set(c.id, ultCliente.id)
    const freno = motivoDeFreno(payload)
    if (freno) return frenar(c, ctx, freno)
    const ctxTurno = { ...ctx, yaSaludoHoy }
    const texto = await responder(payload, ctxTurno)
    if (!texto) throw new Error('respuesta vacía del modelo')   // se reintenta; nunca dejamos al cliente sin respuesta
    // Si el cliente envió otro mensaje mientras Nexo pensaba, descartamos la respuesta parcial y contestamos todo junto
    const antesDeEnviar = recortarSesionActiva(await cw.history(c.id).catch(() => payload))
    const nuevoClienteAntes = [...antesDeEnviar].reverse().find(m => m.message_type === 0 && !m.private)
    if (nuevoClienteAntes && nuevoClienteAntes.id > ultCliente.id && ronda < 2) continue
    const partes = texto.split(/\n\s*-{3,}\s*\n/).map(x => x.trim()).filter(Boolean)     // «---» separa mensajes distintos (precios en divisa, precios en bolívares, enlace)
    for (const [n, parte] of partes.entries()) { if (n) await new Promise(r => setTimeout(r, 1800)); await cw.sendMessage(c.id, parte, false, n === 0 ? (ctxTurno.adjunto || null) : null) }
    if (ctxTurno.adjuntoDespues) { await new Promise(r => setTimeout(r, 1500)); await cw.sendMessage(c.id, '', false, ctxTurno.adjuntoDespues) }
    // Si el cliente escribió durante la pausa de 1.8 s entre burbujas, su mensaje quedó debajo de la última burbuja: lo atendemos de inmediato
    if (partes.length > 1 && ronda < 2) {
      const despuesDeEnviar = await cw.history(c.id).catch(() => null)
      const nuevoDurante = despuesDeEnviar && [...despuesDeEnviar].reverse().find(m => m.message_type === 0 && !m.private)
      if (nuevoDurante && nuevoDurante.id > ultCliente.id) continue
    }
    return
  }
}

if (process.argv[1]?.endsWith('index.js')) {
  const ciclo = async () => {
    try {
      await revisar()
    } catch (e) {
      salud.fallosPollSeguidos++
      salud.ultimoPollErrEn = Math.floor(Date.now() / 1000)
      salud.ultimoPollErr = e.message
      console.error('Poll:', e.message)
    }
    setTimeout(ciclo, 2500)
  }
  ciclo()

  app.get('/api/salud', (_req, res) => {
    const ahoraSeg = Math.floor(Date.now() / 1000)
    const edadPollSeg = salud.ultimoPollOkEn ? ahoraSeg - salud.ultimoPollOkEn : ahoraSeg - salud.iniciadoEn
    const ok = salud.fallosPollSeguidos < 4 && edadPollSeg < 90
    res.status(ok ? 200 : 503).json({ ok, ahoraSeg, edadPollSeg, procesando: procesando.size, ...salud })
  })

  app.get('/api/estado', async (_req, res) => {
    const t = { usd: await tasaPara('USD'), eur: await tasaPara('EUR') }
    res.json({ tasa: t, inventario: inventario(), servicios: servicios(), citas: citas() })
  })

  montarLista(app)
  montarMeta(app)
  app.use('/brand', express.static(path.resolve('../brand')))
  app.use('/demo', express.static(path.resolve('../demo')))
  app.get('/', (_req, res) => res.redirect('/demo/'))

  app.listen(process.env.PORT, () => console.log(`Bot escuchando en http://localhost:${process.env.PORT}`))
}
