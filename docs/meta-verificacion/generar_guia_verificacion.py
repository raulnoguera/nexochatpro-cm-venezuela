"""Guía para el cliente: verificar el negocio (Master Cauchos) en Meta.
Uso: python3 docs/meta-verificacion/generar_guia_verificacion.py  ->  documentos/Guia_verificacion_negocio_Meta_CM_Venezuela.pdf
"""
from pathlib import Path
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import cm
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, KeepTogether

RAIZ = Path(__file__).resolve().parents[2]
SALIDA = RAIZ / "documentos" / "Guia_verificacion_negocio_Meta_CM_Venezuela.pdf"

NEGRO, GRIS, AMARILLO, LINEA = colors.HexColor("#141414"), colors.HexColor("#5b5b55"), colors.HexColor("#f5d90a"), colors.HexColor("#dcdcd3")
H1 = ParagraphStyle("h1", fontName="Helvetica-Bold", fontSize=20, leading=24, textColor=NEGRO, spaceAfter=4)
SUB = ParagraphStyle("sub", fontName="Helvetica", fontSize=10.5, leading=14, textColor=GRIS, spaceAfter=10)
H2 = ParagraphStyle("h2", fontName="Helvetica-Bold", fontSize=13, leading=17, textColor=NEGRO, spaceBefore=12, spaceAfter=5)
P = ParagraphStyle("p", fontName="Helvetica", fontSize=10.5, leading=15, textColor=NEGRO, spaceAfter=4)
LI = ParagraphStyle("li", parent=P, leftIndent=14, bulletIndent=2, spaceAfter=2)
NOTA = ParagraphStyle("nota", parent=P, fontSize=9.5, leading=13, textColor=GRIS)


def lista(items):
    return [Paragraph(t, LI, bulletText="•") for t in items]


def paso(n, titulo, cuerpo):
    num = Table([[str(n)]], colWidths=[0.9 * cm], rowHeights=[0.9 * cm])
    num.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), AMARILLO), ("ALIGN", (0, 0), (-1, -1), "CENTER"), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                             ("FONTNAME", (0, 0), (-1, -1), "Helvetica-Bold"), ("FONTSIZE", (0, 0), (-1, -1), 12)]))
    interior = [Paragraph(f"<b>{titulo}</b>", P)] + cuerpo
    t = Table([[num, interior]], colWidths=[1.3 * cm, 15.2 * cm])
    t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LINEBELOW", (0, 0), (-1, -1), 0.5, LINEA), ("BOTTOMPADDING", (0, 0), (-1, -1), 8), ("TOPPADDING", (0, 0), (-1, -1), 6)]))
    return KeepTogether([t])


def pie(canvas, doc):
    canvas.saveState()
    canvas.setFont("Helvetica", 8.5)
    canvas.setFillColor(GRIS)
    canvas.drawString(2 * cm, 1.3 * cm, "CM Venezuela C.A. · Master Cauchos · Guía de verificación del negocio en Meta")
    canvas.drawRightString(letter[0] - 2 * cm, 1.3 * cm, f"Página {doc.page}")
    canvas.restoreState()


def main():
    doc = SimpleDocTemplate(str(SALIDA), pagesize=letter, leftMargin=2 * cm, rightMargin=2 * cm, topMargin=1.8 * cm, bottomMargin=2 * cm,
                            title="Guía: verificar el negocio en Meta", author="NexoChatPro")
    e = []
    e += [Paragraph("Verificar el negocio en Meta", H1),
          Paragraph("Guía para el administrador de la cuenta de Master Cauchos. Es un trámite que solo puede hacer el administrador del portafolio comercial "
                    "y que nos permite conectar su número real de WhatsApp al asistente.", SUB)]

    e += [Paragraph("Para qué sirve", H2),
          Paragraph("Meta pide confirmar que el negocio es real antes de dejar usar WhatsApp con herramientas externas. Sin este paso no podemos conectar el "
                    "número de la tienda manteniendo el WhatsApp Business del celular.", P)]

    e += [Paragraph("Antes de empezar: tenga a mano", H2)]
    e += lista([
        "<b>RIF vigente</b> de la empresa.",
        "<b>Registro mercantil</b> (acta constitutiva) donde figure el nombre legal exacto de la empresa.",
        "Un <b>comprobante de dirección o teléfono a nombre de la empresa</b> (factura de servicio, estado de cuenta u otro recibo reciente).",
        "Acceso al <b>correo de la empresa</b> y al <b>teléfono</b> indicado, para recibir un código.",
        "Los documentos como <b>foto o PDF legible</b>, completos y sin recortes.",
    ])
    e += [Paragraph("Importante: el nombre legal, la dirección y el teléfono que escriba en Meta deben coincidir exactamente con los documentos. "
                    "La mayoría de los rechazos son por diferencias pequeñas (siglas, acentos, «C.A.» o dirección incompleta).", NOTA)]

    e += [Paragraph("Pasos", H2)]
    e += [paso(1, "Entrar al portafolio comercial",
               [Paragraph("Con su cuenta de Facebook de administrador, abra <b>business.facebook.com</b> y seleccione el negocio <b>mastercauchos</b>. "
                          "Si no ve la opción de verificar, su cuenta no es administradora: pídale el acceso a quien creó el portafolio.", P)])]
    e += [paso(2, "Abrir el Centro de seguridad",
               [Paragraph("Vaya a <b>Configuración del negocio → Centro de seguridad</b> y busque el bloque <b>Verificación del negocio</b>. Pulse <b>Iniciar verificación</b>.", P)])]
    e += [paso(3, "Escribir los datos de la empresa",
               [Paragraph("Complete el nombre legal, la dirección, el teléfono y el sitio web (<b>cmvenezuela.com</b>). Escríbalos igual que en el RIF y el registro mercantil.", P)])]
    e += [paso(4, "Subir los documentos",
               [Paragraph("Meta pedirá un documento que pruebe el <b>nombre legal</b> (registro mercantil o RIF) y otro que pruebe la <b>dirección o el teléfono</b> "
                          "(factura de servicio o estado de cuenta). Suba los archivos que Meta indique en pantalla.", P)])]
    e += [paso(5, "Confirmar el contacto",
               [Paragraph("Meta pedirá confirmar por un <b>código</b> (llamada, mensaje o correo de la empresa) y, en algunos casos, <b>verificar el dominio</b> cmvenezuela.com. "
                          "Si le pide verificar el dominio, avísenos: nosotros agregamos el registro en la configuración del dominio, usted no tiene que tocarlo.", P)])]
    e += [paso(6, "Enviar y esperar",
               [Paragraph("Envíe la solicitud. Meta suele responder en pocos días, aunque puede tardar más o pedir una corrección. "
                          "El estado se ve en el mismo Centro de seguridad: «En revisión», «Verificado» o «Se necesita más información».", P)])]

    e += [Paragraph("Si Meta pide corregir algo", H2)]
    e += lista([
        "Lea el motivo que muestra Meta: casi siempre es un dato que no coincide con el documento.",
        "Corrija el dato o suba un documento más claro y vuelva a enviar. No hace falta empezar de cero.",
        "Si no queda claro qué falta, envíenos una captura de la pantalla y se lo indicamos.",
    ])

    e += [Paragraph("Qué no debe hacer", H2)]
    e += lista([
        "<b>No comparta su contraseña</b> de Facebook ni los códigos que reciba. Nosotros nunca se los pedimos.",
        "No cree un negocio nuevo en Meta: debe verificarse el portafolio existente (<b>mastercauchos</b>).",
        "No suba documentos de otra persona o de otra empresa.",
    ])

    e += [Paragraph("Cuando Meta confirme", H2),
          Paragraph("Avísenos apenas aparezca «Verificado». A partir de ahí continuamos con el registro de la aplicación y la conexión del número de WhatsApp de la tienda. "
                    "No hace falta que haga nada más en Meta hasta ese momento.", P),
          Spacer(1, 6),
          Paragraph("Los nombres de las pantallas pueden variar ligeramente según la versión de Meta; los pasos y los documentos son los mismos.", NOTA)]
    doc.build(e, onFirstPage=pie, onLaterPages=pie)
    print("PDF:", SALIDA)


if __name__ == "__main__":
    main()
