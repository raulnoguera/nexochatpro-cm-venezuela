"""Recibo de pago N.º 003 (USD 200,00) a partir del recibo N.º 001 (documentos/Recibo_de_pago_CM_Venezuela.pdf).
Concepto: Servicio mensual de uso del CRM NexoChatPro (pago del 16 de diciembre de 2026).
Uso: python3 docs/recibos/generar_recibo_003.py"""
import pathlib
import fitz

raiz = pathlib.Path(__file__).resolve().parents[2]
origen = raiz / 'documentos' / 'Recibo_de_pago_CM_Venezuela.pdf'
destino = raiz / 'documentos' / 'Recibo_de_pago_CM_Venezuela_003.pdf'
NUMERO = '003'
FECHA = '16 de diciembre de 2026'
MONTO = 200
MONTO_TXT = 'Doscientos dólares estadounidenses'
NEGRO = (0.043, 0.071, 0.125)
GRIS_TXT = (0.38, 0.42, 0.48)
GRIS_FONDO = (0.957, 0.965, 0.980)
LINEA = (0.851, 0.871, 0.910)
FUENTES = {'Helvetica': 'helv', 'Helvetica-Bold': 'hebo'}
usd = lambda n: f'USD {n:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')


def color(c):
    return ((c >> 16 & 255) / 255, (c >> 8 & 255) / 255, (c & 255) / 255)


def tramos(pagina):
    return [(l, s) for b in pagina.get_text('dict')['blocks'] for l in b.get('lines', []) for s in l['spans']]


def reescribir(pagina, span, texto, borde_derecho=None, desplazar=0.0):
    x0, y0, x1, y1 = span['bbox']
    f = FUENTES[span['font']]
    pagina.add_redact_annot(fitz.Rect(x0 + 1.0, y0 + 1.5, x1 + 0.5, y1 - 1.5), fill=(1, 1, 1))
    pagina.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)
    ancho = fitz.get_text_length(texto, fontname=f, fontsize=span['size'])
    x = (borde_derecho - ancho) if borde_derecho else span['origin'][0] + desplazar
    pagina.insert_text((x, span['origin'][1]), texto, fontname=f, fontsize=span['size'], color=color(span['color']))
    return span['origin'][0] - x


doc = fitz.open(origen)
p = doc[0]
instantanea = fitz.open('pdf', doc.tobytes())
buscar = lambda inicio: next((l, s) for l, s in tramos(p) if s['text'].strip().startswith(inicio))

# ---- cabecera y pie ----
reescribir(p, buscar('Recibo de pago N.º')[1], 'Recibo de pago N.º ' + NUMERO + '  |  NexoChatPro  |  Raúl Noguera')
reescribir(p, buscar('Documento generado')[1], 'Documento generado el ' + FECHA, borde_derecho=554.4)
reescribir(p, buscar('001')[1], ' ' + NUMERO, borde_derecho=548.4)
l_fecha, s_fecha = buscar('26 de octubre')
nuevo_fecha = ' ' + FECHA
crece = fitz.get_text_length(nuevo_fecha, fontname='helv', fontsize=10) - (s_fecha['bbox'][2] - s_fecha['bbox'][0])
etiqueta = next(s for s in l_fecha['spans'] if s['text'].startswith('Fecha'))
reescribir(p, etiqueta, etiqueta['text'], desplazar=-crece)
reescribir(p, s_fecha, nuevo_fecha, borde_derecho=548.4)

# ---- monto ----
reescribir(p, buscar('USD 490,00')[1], usd(MONTO))
reescribir(p, buscar('Cuatrocientos')[1], MONTO_TXT, borde_derecho=538.4)

# ---- concepto completo ----
l_con, _ = buscar('Pago inicial')
x0 = l_con['bbox'][0]
y_con = l_con['spans'][0]['origin'][1]
# Borrar bloque de concepto y resumen hasta antes de las firmas (y=612 aprox.)
l_res, _ = buscar('RESUMEN DEL PAGO')
y_res_tit = l_res['bbox'][0]
p.add_redact_annot(fitz.Rect(56, l_con['bbox'][1] - 2, 558, l_res['bbox'][1] - 6), fill=(1, 1, 1))
p.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)

p.insert_text((x0, y_con), 'Pago correspondiente al ', fontname='helv', fontsize=10.5, color=NEGRO)
w1 = fitz.get_text_length('Pago correspondiente al ', fontname='helv', fontsize=10.5)
p.insert_text((x0 + w1, y_con), 'servicio mensual de uso del CRM NexoChatPro', fontname='hebo', fontsize=10.5, color=NEGRO)
w2 = fitz.get_text_length('servicio mensual de uso del CRM NexoChatPro', fontname='hebo', fontsize=10.5)
p.insert_text((x0 + w1 + w2, y_con), ', que incluye:', fontname='helv', fontsize=10.5, color=NEGRO)

bullets = [
    '•  Operación y uso mensual de la plataforma CRM NexoChatPro y canales de atención.',
    '•  Asistente virtual Nexo para atención automatizada, cotizaciones y catálogo web.',
    '•  Panel de administración, sincronización en vivo con Valery y soporte técnico continuo.',
]
y_b = y_con + 24
for b in bullets:
    p.insert_text((x0 + 6, y_b), b, fontname='helv', fontsize=10, color=NEGRO)
    y_b += 20

# ---- resumen del pago ----
p.add_redact_annot(fitz.Rect(56, l_res['bbox'][3] + 4, 558, 622), fill=(1, 1, 1))
p.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)
p.draw_rect(fitz.Rect(57.6, 534.8, 554.4, 564.8), color=None, fill=GRIS_FONDO)
for y in (504.8, 534.8, 564.8):
    p.draw_line((57.6, y), (554.4, y), color=LINEA, width=0.5)

filas = [
    (522.8, 'Servicio mensual CRM NexoChatPro (vigencia desde 16/12/2026)', usd(MONTO), 'helv'),
    (552.8, f'Pago recibido · recibo N.º {NUMERO}', usd(MONTO), 'hebo'),
    (582.8, 'Saldo pendiente del período', usd(0), 'helv'),
]
for y, izq, der, f in filas:
    p.insert_text((63.6, y), izq, fontname=f, fontsize=10, color=NEGRO)
    p.insert_text((548.4 - fitz.get_text_length(der, fontname=f, fontsize=10), y), der, fontname=f, fontsize=10, color=NEGRO)

p.insert_text((63.6, 608), 'Este servicio es de carácter mensual recurrente para el uso continuo de la plataforma CRM NexoChatPro.', fontname='helv', fontsize=8.8, color=GRIS_TXT)

doc.save(destino, garbage=3, deflate=True)
print('Guardado:', destino)
