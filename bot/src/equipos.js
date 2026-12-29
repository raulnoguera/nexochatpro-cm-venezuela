import fs from 'node:fs'
import path from 'node:path'
import * as cw from './chatwoot.js'

// Equipo de Chatwoot al que va una conversación cuando pasa a un humano. Primero por id de bandeja (BOT_EQUIPOS="2:2,3:2" = bandeja:equipo);
// si la bandeja no está en la lista, por la empresa que se deduce de su nombre (equipos "master cauchos", "cm caracas", "cm maracay").
// Una bandeja sin empresa (la web de prueba) no se asigna a ningún equipo.
const FIJOS = new Map((process.env.BOT_EQUIPOS || '').split(',').map(x => x.trim().split(':').map(Number)).filter(([b, e]) => b && e))
const nombreEquipo = ctx => (ctx.marca === 'Master Cauchos' ? 'master cauchos' : ctx.tienda === 'caracas' ? 'cm caracas' : ctx.tienda === 'maracay' ? 'cm maracay' : null)

let equipos = { ts: 0, lista: [] }
export async function equipoDeBandeja(id, ctx) {
  if (FIJOS.has(id)) return FIJOS.get(id)
  const nombre = nombreEquipo(ctx)
  if (!nombre) return null
  if (Date.now() - equipos.ts > 5 * 60 * 1000) equipos = { ts: Date.now(), lista: await cw.teams().catch(() => equipos.lista) }
  return equipos.lista.find(t => t.name.toLowerCase() === nombre)?.id ?? null
}

const ES_CUENTA_BOT_O_PRUEBA = /^(?:nexo|colaborador\s+prueba)\b/i
export function prepararTraspasoEquipo(miembros = [], indicePrevio = 0, notaBase = '') {
  const asesores = (Array.isArray(miembros) ? miembros : [])
    .filter(m => m?.id && m?.name && !ES_CUENTA_BOT_O_PRUEBA.test(String(m.name).trim()))
    .sort((a, b) => Number(a.id) - Number(b.id))
  if (!asesores.length) {
    return { asignado: null, siguienteIndice: 0, menciones: '', notaFinal: notaBase || '' }
  }
  const idx = ((Number(indicePrevio) || 0) % asesores.length + asesores.length) % asesores.length
  const asignado = asesores[idx]
  const siguienteIndice = (idx + 1) % asesores.length
  const menciones = asesores.map(a => `[@${a.name}](mention://user/${a.id}/${encodeURIComponent(a.name)})`).join(' ')
  const notaFinal = notaBase
    ? `${notaBase}\n👤 Asignado (1 y 1): ${asignado.name} · 🔔 ${menciones}`
    : `👤 Asignado (1 y 1): ${asignado.name} · 🔔 ${menciones}`
  return { asignado, siguienteIndice, menciones, notaFinal }
}

const cacheMiembros = new Map() // equipoId -> { ts, lista }
async function obtenerMiembrosEquipo(equipo) {
  const prev = cacheMiembros.get(equipo)
  if (prev && Date.now() - prev.ts < 5 * 60 * 1000) return prev.lista
  const lista = await cw.miembrosEquipo(equipo).catch(() => prev?.lista || [])
  cacheMiembros.set(equipo, { ts: Date.now(), lista: Array.isArray(lista) ? lista : [] })
  return cacheMiembros.get(equipo).lista
}

const archivoRotacion = () => path.resolve('data', 'rotacion_equipos.json')
const rotacionMem = new Map()
function leerIndiceRotacion(equipo) {
  const k = String(equipo)
  try {
    const j = JSON.parse(fs.readFileSync(archivoRotacion(), 'utf8'))
    if (Number.isInteger(j?.[k])) return j[k]
  } catch {}
  return rotacionMem.get(k) || 0
}
function guardarIndiceRotacion(equipo, siguiente) {
  const k = String(equipo)
  rotacionMem.set(k, siguiente)
  try {
    let j = {}
    try { j = JSON.parse(fs.readFileSync(archivoRotacion(), 'utf8')) || {} } catch {}
    j[k] = siguiente
    const p = archivoRotacion()
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p + '.tmp', JSON.stringify(j))
    fs.renameSync(p + '.tmp', p)
  } catch {}
}

export async function traspasar(conv, equipo, notaBase = '') {
  if (!equipo) {
    if (notaBase) await cw.sendMessage(conv, notaBase, true).catch(() => {})
    return null
  }
  await cw.asignarEquipo(conv, equipo).catch(e => console.error('Equipo', conv, e.message))
  const miembros = await obtenerMiembrosEquipo(equipo)
  const idxActual = leerIndiceRotacion(equipo)
  const plan = prepararTraspasoEquipo(miembros, idxActual, notaBase)
  if (plan.asignado) {
    guardarIndiceRotacion(equipo, plan.siguienteIndice)
    await cw.asignarAgente(conv, plan.asignado.id).catch(e => console.error('Agente', conv, e.message))
  }
  if (plan.notaFinal) {
    await cw.sendMessage(conv, plan.notaFinal, true).catch(() => {})
  }
  return plan.asignado
}
