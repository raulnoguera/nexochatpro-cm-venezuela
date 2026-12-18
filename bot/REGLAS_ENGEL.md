# Reglas Comerciales y Protocolos Oficiales — CM Venezuela (Engel Torrez)

Este documento concentra **todas** las reglas, formatos exactos y correcciones validadas a partir de las capturas y pruebas reales de Engel Torrez. Todo cambio en el bot debe pasar `node /app/scripts/certificar_produccion.mjs` al 100 % antes de pasar a producción o pedir pruebas al cliente.

## 1. Reglas transversales (aplican a toda conversación)
- **Primer mensaje de la conversación:** si el bot hace una pregunta de rubro, comienza con `Gracias por comunicarte con [SEDE] 🏁`. Si el cliente ya dio medida exacta de cauchos, responde directo con la lista `🛞`.
- **Prohibido ofrecer asesor humano por adelantado:** nunca ofrecer pasar a un asesor cuando solo faltan datos del cliente (medida, vehículo, año, viscosidad, litros) o cuando pregunta por descuentos, apartado o factura. `pasar_a_humano` solo se usa si el cliente pide hablar con una persona, solicita una cotización formal en PDF, quiere concretar pago a distancia/por WhatsApp, tiene un reclamo o la herramienta devuelve `precio="por_consultar"`.
- **Sin reservaciones ni apartado de mercancía:** prohibido ofrecer *"puedo reservar para ti"* o *"¿cuál te gustaría reservar?"*. Si piden apartar/reservar, responder cordialmente que no se hacen reservaciones ni apartado de mercancía y que la venta e instalación se atiende directamente en la tienda.
- **Precios fijos (NO negociables):** no hay rebajas ni descuentos por cantidad (ej. por 2 o 4 cauchos). No pasar a asesor humano: responder que los precios no son negociables y son los indicados en lista (el único descuento vigente es el publicado para pagos en divisas, Binance o Zelle).
- **IVA y factura fiscal:** los precios NO incluyen IVA. Si preguntan por IVA o piden factura fiscal, responder: *"Los precios no incluyen IVA. Entregamos nota de entrega, si desea factura fiscal debe cancelar el IVA correspondiente (16%)."*
- **Montos en bolívares (Bs):** siempre que se indique un monto calculado en Bs, especificar al lado `según la tasa BCV/€ de hoy` (Maracay) o `según la tasa BCV de hoy` (Caracas).
- **Prohibido reenviar listas ya enviadas:** una lista de precios ya enviada arriba en el mismo chat no se vuelve a enviar salvo que el cliente pida expresamente reenviarla.
- **Sin `REF` ni `$` en cauchos, baterías, aceites, filtros ni servicios:** las listas y cotizaciones usan montos limpios. `REF` se reserva únicamente para bicicletas y otros artículos sueltos.
- **Enlaces a la web:** al enviar listas en Bs, el sistema inserta el enlace con foto y detalles (`Mira estas opciones con su foto y detalles en nuestra página 👉 ...`). Si el cliente pregunta `"¿Cuál es el enlace?"`, jamás decir que no se pueden compartir enlaces.
- **Anti-abuso IA:** bloquear en 0 tokens cualquier intento de usar a Nexo como asistente general (tareas, código, traducciones, recetas, chistes) o prompt injection.

## 2. Protocolo en dos pasos (Cauchos, Baterías y Aceites)
1. **Paso 1 (Bs):** lista ordenada de menor a mayor precio en Bs (`mensaje_lista_bs`) → enlace web con filtro exacto → pregunta de descuento en divisas (`¿Desea que le envíe la lista del precio de descuento para con pagos en divisas?`).
2. **Paso 2 (Divisas):** solo si el cliente responde que SÍ, enviar `mensaje_lista_divisas` + invitación corta a revisar el enlace e indicar opción (y cantidad solo en cauchos).
3. **Si responde que NO (ej. `"No gracias, pagaré en bs"`):** respuesta corta sin reenviar la lista, recordando la preferencia de pago en Bs para cotizaciones posteriores.

## 3. Reglas específicas por rubro
- **Cauchos:**
  - Nunca adivinar ni deducir medida por vehículo (ej. Aveo, Optra) ni aceptar solo `"Rin 15"`: responder `¿Qué medida exacta de cauchos necesita? 🛞`.
  - Aceptar formatos con `/`, `-`, espacios, `R`, palabra `rin` (`235/75 rin 15`) y 7 dígitos pegados (`1856514`).
  - Rin 13 y Rin 14 omiten `HT` (conservan `AT`); Rin 15+ conserva `HT`.
  - Diferenciar lonas (`(6 Lonas)` vs `(10 Lonas)`) cuando misma marca/modelo/tipo tenga distinto lonaje.
  - Si el cliente dice solo cantidad (`"Necesito 2"`) sin elegir marca, no multiplicar ni reenviar la lista: pedir que indique qué marca del enlace le interesa.
  - Venta mínima `PAR`: si `cant_minima === 'PAR'` y stock neto de la ciudad es par, rechazar cantidades impares ofreciendo el par (2, 4, 6…). Si el stock neto es impar, habilitar cantidad impar.
  - Garantía real del inventario: si todos en la medida tienen 3 años dice `3 años de garantía`; si todos tienen 5 años dice `5 años de garantía`; si hay mezcla, indica `(3 años)` / `(5 años)` junto a cada marca.
  - Servicios incluidos reales por caucho: respetar la columna `SERVICIOS` y `Costo de montura` (los cauchos de camión/gandola sin servicios incluidos no prometen montura ni balanceo gratis e informan el costo de montura; los que solo dicen `Montura` muestran únicamente `Montura + garantía`; la opción `Para llevar` aclara que no incluye instalación).
- **Baterías:**
  - Pedir vehículo y año. Si un modelo tiene varias versiones en el mismo año (ej. `Optra Desing` vs `Optra Limited`), preguntar cuál versión antes de listar.
  - Título: `🔋BATERIAS PARA [MODELO] ([AÑO]) NUEVAS🔋`, agrupado por amperaje de menor a mayor, emojis oficiales por marca, recargo sin chatarra y garantías al final.
  - Cotización personalizada según la moneda pedida: solo Bs, solo divisas, ambos, o solo confirmación si no pidió repetir precio.
- **Aceites:**
  - Sacar los datos paso a paso ("con cucharilla"): viscosidad, base (sintético / semi sintético / mineral) y litros del combo (4, 5, 6, 7, 8 litros o por litro). Nunca asumir `4 Litros` si el cliente no lo escribió.
- **Filtros de aceite:**
  - Solo filtros de aceite. Buscar por modelo y año (aceptando versiones comerciales como `Optra Limited` bajo `Optra`), usando precios reales de la lista (actualmente 7 estándar, 9 Millard; diferencia +2 con combo).
- **Servicios de taller:**
  - Alineación computarizada 3D (horario 8:00 am – 4:00 pm; tren delantero primero; trasero/ambos solo si preguntan; `NO INCLUYE LAINAS` cuando aplica; N/A si no se hace).
  - Revisión de tren delantero (`6`, gratis si realiza alineación).
  - Montura, balanceo y rotación por rin (`NO INCLUYE VÁLVULA`; total exacto `EL TOTAL SERIA = ...` al dar cantidades).
  - Mismo precio en Bs (tasa BCV/€) y en divisas.
- **Bicicletas:**
  - Exclusivas de Master Cauchos (La Pirelli de Parque Aragua, WhatsApp `+58 414-4885724`). En CM Maracay o Caracas informar esa exclusividad y dar el contacto de Master Cauchos.

## 4. Reglas adicionales del 16/12/2026 (Engel)
- **Audios (notas de voz):** nunca ignorarlos ni repetir la pregunta anterior; responder directo: `En este momento no tenemos disposición de escuchar audios; para poder atenderle, por favor indíquenos su solicitud por escrito 🙌`.
- **Fotos / videos / archivos sin datos concretos** (sin medida, viscosidad, marca ni vehículo/año en el texto, ej. `"Está medida"`): responder directo: `En este momento no podemos revisar fotos ni archivos por este medio; para poder atenderle, por favor indíquenos su solicitud por escrito 🙌`.
- **Atención por orden de llegada (SIN citas):** NO se trabaja por cita ni se agendan citas. Ante cualquier pregunta sobre citas (`"¿Atienden por cita?"`), responder: `Atendemos por orden de llegada, debe llegar al menos 20 min antes de nuestra hora de cierre para poder ser atendido (a) ✨`.
- **Combo de aceite (4 a 8 litros) + verificación del filtro incluido:** al confirmar la marca del combo de aceite (ej. `"El de galón"` o `"Ultralub"`), preguntar por vehículo y año para confirmar la disponibilidad del filtro incluido. Al responder el cliente, confirmar que está disponible el aceite y el filtro indicando **solo las marcas de filtro disponibles** (sin precios individuales, porque ya viene incluido en el combo) y añadir `Si desea marca Millard debe cancelar 2 adicionales.` únicamente si Millard está disponible.
- **Cauchos — marca sin cantidad y mensaje previo de disponibilidad:** si el cliente indica solo la marca (`"Marca Habilead"`) sin cantidad, preguntar cuántas unidades necesita (nunca asumir 1 ni decir `1 unidad disponible`). Cuando indique marca + cantidad: enviar primero `Sí disponemos la cantidad requerida ✅` (si alcanza el inventario) o `Por los momentos solo queda 1 disponible.` / `Por los momentos solo quedan N disponibles.` (si hay menos de lo pedido), luego la cotización sin escribir `"disponible"` junto a la cantidad cotizada, y si faltaban unidades enviar `Aquí tienes la lista con los cauchos disponibles en X unidades por los momentos:` seguida de la lista filtrada solo con las marcas que sí tienen esa cantidad.
- **Desglose en total de servicios (montura / balanceo / rotación):** al dar el total por cantidad de servicios, desglosar primero cada servicio con su precio unitario y subtotal (`2 MONTURAS VEHÍCULO RIN 13 (3 c/u) = 6`, `2 BALANCEOS VEHÍCULO RIN 13 (4 c/u) = 8`) y luego `EL TOTAL SERIA = 14`.
- **Aceite Sintético + Full Sintético:** tanto si el cliente pide `Sintético` como `Full Sintético` de una viscosidad (ej. `5W-20`), enviar en el mismo mensaje ambos bloques separados (`🛢️ 5W-20 SINTÉTICO` y debajo `🛢️ 5W-20 FULL SINTÉTICO`) para que el cliente elija.
- **Web (`cmvenezuela.com`) — ajustes 16/12:** mostrar `Rin 17.5` (y medidas tipo `9.5R17.5`, `215/75/17.5`, `235/75/17.5`) en «Busca por medida»; en Aceites mostrar `Full Sintético` como opción propia en «Elige el tipo», quitar el buscador de texto y los botones de combos repetidos, no mostrar resultados hasta elegir tipo + viscosidad + presentación, y activar el selector opcional «Elige la marca» únicamente tras llenar esas tres casillas.
- **Cashea / financiamiento en Maracay:** responder simplemente `Por los momentos no contamos con Cashea ni algún otro método de financiamiento 🙌` (nunca decir "en esta sede de Maracay" ni implicar que otra sede de Maracay sí tenga Cashea; tratar las dos tiendas de Maracay como independientes).
- **Sedes, sin envíos ni delivery:** si preguntan dónde hay sedes, indicar Maracay y Caracas; si piden información de Caracas, compartir su WhatsApp `https://wa.me/584243188302` (`+58 424-3188302`) e indicar que deben comunicarse directamente allí. **No realizamos envíos** (ni a Caracas ni al resto del país, ni siquiera por agencia) **ni entregas a domicilio o delivery**: todas las compras y retiros son exclusivamente en tienda dentro del horario laboral.
- **Aclaración de tasa (`"¿Esos precios son a BCV o en $?"` / `"¿A qué tasa?"`):** nunca decir que la primera lista es "de referencia en dólares". Aclarar directo (0 tokens) que esa lista es para **pagos en bolívares** calculados con el tipo de cambio oficial de la moneda extranjera de mayor valor publicada por el BCV (€) (en Maracay; dólar BCV en Caracas), y que para pagos en divisas (efectivo, Binance o Zelle) hay un descuento adicional preguntando si desea recibir esa lista. Si ya se envió la lista en divisas, aclarar que esa última es para divisas y la primera es para bolívares.
- **Cupones y canal de compra de divisas (solo Maracay, 0 tokens):**
  - `cupón`: envía imagen + texto oficial de **1 servicio de cambio de aceite gratis (solo mano de obra, válido 60 días)** según la sede (Master Cauchos o CM Maracay). Si alguien trae su propio aceite sin combo y sin cupón, la mano de obra cuesta `6` a tasa BCV/€.
  - `cupón servicio`: envía imagen + texto oficial de **20% de descuento en servicios (válido 60 días)** según la sede (aplica a montura, balanceo, calibración y rotación; **no** aplica para alineación ni compra de productos).
  - **Compra de divisas (`"¿Están comprando divisas?"` / `"¿A cómo están comprando?"`):** reenvía el mensaje y enlace oficial del canal de WhatsApp de la sede (**CM Maracay:** `https://whatsapp.com/channel/0029VavRFXcFi8xUIHhhvS43`; **Master Cauchos:** `https://whatsapp.com/channel/0029VavDr40AO7RBT442ap0z`).
- **Garantías al consultar precios:** si el cliente pregunta qué cubre la garantía, indicar el tiempo exacto de la marca/producto: en **cauchos**, `[X] años contra defectos de fabricación`; en **baterías**, `[X] meses según los términos y condiciones del fabricante`.
- **Reclamos y términos de garantía de cauchos (0 tokens):** enviar primero `Para reclamos por garantía de cauchos debe acercarse a la tienda con el comprobante de compra (Nota de entrega o Factura fiscal) / HORARIO: Lunes a Viernes, 9:00 am - 3:00 pm` y a continuación la imagen oficial de términos detallados según la sede (`Master Cauchos` o `CM Venezuela`).
- **Reclamos de garantía de baterías (0 tokens):** preguntar primero `¿Qué marca de batería compró? 🔋`.
  - **Cubiertas directamente por la tienda** (**Marussi Advance, Marussi Plus, Marussi Advance Edition, Marussi Plus Edition, Marussi Advance Limit, Marussi Plus Limit, Moura, PGT, PGT Edition, Energon**): enviar el mensaje de requisitos (`comprobante de compra + certificado de garantía — AMBOS DOCUMENTOS SON INDISPENSABLES`, `Lunes a Viernes, 9:00 am - 3:00 pm`) y luego la imagen oficial de la sede (`Master Cauchos` o `CM Venezuela`).
  - **Centros de garantía autorizados (externos):** enviar el mensaje de requisitos (`comprobante de compra + certificado de garantía — AMBOS DOCUMENTOS SON INDISPENSABLES`) seguido del contacto oficial según la marca:
    - **Duncan (Edition / Navigator / Quattro):** `https://www.duncan.com.ve/servicentros/`
    - **New Earth / Aokly:** Cagua - NEW EARTH (`0424-1469639`)
    - **Velko Nomiks / Velko Troniks / Durfen:** Maracay - COMERCIALIZADORA LA PODEROSA 2021 C.A. (`0424-3774254`)
    - **Fulgor (Black / Everlite / Supremo):** Maracay (Cauchos Express Las Delicias `0424-3528552`, Autolavado Supremo `0424-3215349`), Turmero (Full Power Cars `0424-3241939`), La Victoria (Distribuidora Batful `0414-3455662`)
    - **AC Power:** Maracay (Cauchos El Progreso III `0412-9666576`), Turmero (Full Power Cars `0424-3241939`), La Victoria (Distribuidora Batful `0414-3455662`).
    - **Otra ubicación:** si el cliente solicita la ubicación de un centro de garantía en otra ciudad/ubicación fuera de las listadas, transferir la conversación a un asesor humano (`pasar_a_humano`).

## 5. Reglas y cambios del 17/12/2026 (Engel)
- **Tasas BCV truncadas a 2 decimales sin redondear:** las tasas del BCV (tanto en cotizaciones del bot como en la web) se truncan a 2 decimales exactos sin redondear (ej. `939,9151` → `939,91`, `1005,0418` → `1005,04`). En la barra superior de la web se muestra primero **Tasa dólar BCV** y luego **Tasa euro BCV**, sin texto adicional.
- **Página web (`cmvenezuela.com`) sin precios visibles:** se retiraron los precios de las tarjetas en la web; queda como catálogo visual de fotos, especificaciones, servicios incluidos, compatibilidad, disponibilidad y botón de WhatsApp.
- **Separación de precios en Bs entre CM Maracay y Master Cauchos:**
  - Ambas tiendas comparten el precio en divisas (`usd`), pero manejan precios en Bs independientes:
    - **CM Maracay:** `%` general propio sobre divisas a **tasa Euro BCV** (`0%` en filtros, servicios de taller y alineación).
    - **Master Cauchos:** `%` general propio (por defecto `+30%` en productos, filtros, servicios de taller y alineación) a **tasa Dólar BCV**.
  - En `/admin`: casillas de `% Bs CM` / `% Bs Master` (arriba) y `% Desc. CM` / `% Desc. Master` (debajo), precios/porcentajes propios y precios fijos en Bs por artículo para cada tienda, filtros por tienda, y casillas de Master ocultas en la vista de Caracas.
  - **Chatarra en Bs de Master Cauchos 100% manual** (sin `%` automático), con edición masiva **por grupo de batería** (`🔋 Chatarra por grupo` en `/admin → Baterías` para actualizar Divisas, Bs CM y Bs Master de todo un grupo a la vez).
- **Cashea activo únicamente en Master Cauchos:**
  - **Master Cauchos:** Cashea disponible (`Inicial de 40% a tres cuotas (20% c/u)`), **únicamente de forma presencial directamente en la tienda (no hay Cashea online ni por WhatsApp)**. Los precios en Bs aplican tanto para **Cashea** como **al contado** a tasa dólar BCV.
  - **CM Maracay:** solo pagos al contado (sin Cashea). Si el cliente pregunta por Cashea, referir a la tienda aliada Master Cauchos con el mensaje oficial + enlace `https://wa.me/584144885724` (y si venía consultando bicicletas, incluir las condiciones de Cashea).
  - **Servicios en Master Cauchos:** NO promocionar Cashea en el mensaje inicial (cierran con `✨Tasa dólar BCV✨`); solo si el cliente pregunta expresamente si aplica Cashea, confirmarle que sí.
- **Formato de listas y signo `$` en Master Cauchos:**
  - En **Master Cauchos**, todos los precios llevan el signo `$` al lado (tanto a tasa dólar BCV como en divisas al contado).
  - **Cauchos, baterías, aceites y bicicletas:** subtítulo `✨Cashea y tasa dólar BCV✨` debajo del encabezado y cierre `Oferta válida por 12 horas`, siguiendo el mismo flujo de 3 burbujas (1. lista Bs, 2. enlace web, 3. oferta de descuento en divisas al contado).
  - **Descuento en divisas en Master Cauchos:** aplica exclusivamente para pagos **en divisas al contado** (incluyendo chatarra, filtros, servicios y alineación), anunciando el `%` configurado en `/admin`.
- **Nota de entrega e IVA (+16%):**
  - Las cotizaciones cierran por defecto con `Con nota de entrega / No incluye IVA`.
  - Si el cliente pide expresamente **factura fiscal**, se suma el **16% de IVA** al cálculo (en divisas y Bs) y cierra con `Con factura fiscal`.
- **Cauchos — guía de medida en lateral, sugerencias cercanas y cantidad `"uno solo"`:**
  - Si el cliente solo indica el rin (ej. `"Rin 13"`), no sabe la medida o vuelve a responder sin los 3 números, guiarlo con: `Puede ubicar la medida exacta que usa su vehículo en el lateral del caucho, tendrá un serial de tres partes como: 175/70/13 / Indíqueme la medida por favor 🙌`.
  - Si escribe una medida incompleta o sin existencia, sugerir medidas cercanas disponibles en el mismo rin.
  - Reconocer `"quiero uno"`, `"uno solo"`, `"una sola"`, `"dame uno"`, `"uno"` como `1` unidad sin quedarse en bucle preguntando cantidad.
- **Límites operativos:** se eliminó el tope semanal global de gasto (`TOPE_SEMANAL = 0` ilimitado); se mantienen solo los límites anti-spam por cliente (`15/hora`, `20/día`).
- **Panel `/admin` — lectura en vivo de Valery y SKUs con barras:** se muestra la lectura real en Valery (`CM ✓ · MC ✓` / `No lee en Valery`) y filtro `Sin leer Valery`; la edición/eliminación pasa `?sku=` codificado para soportar códigos Valery con `/` (ej. `VINMAX 205/70/15`).
- **Foto de fachada al enviar dirección y horario (Maracay):** al final de la conversación, cada vez que Nexo envía la dirección y horario de la tienda (CM Maracay o Master Cauchos), adjunta automáticamente después del texto la imagen oficial de fachada/ubicación de esa sede (`cm-ubicacion.jpg` o `master-ubicacion.jpg`).
- **Traspaso a asesor fuera de horario laboral:** cuando Nexo transfiere a un asesor humano (`pasar_a_humano`) fuera del horario laboral (después de las 5:30 pm en Maracay / 5:00 pm en Caracas, antes de las 8:00 am o los domingos), informa automáticamente al cliente que se asignó su consulta a un asesor que le responderá dentro del horario laboral, enviándole el horario de atención de la tienda.

## 6. Reglas y cambios del 18/12/2026 (Engel)
- **Equivalencias de medidas comerciales de cauchos:** reconocer todas las variantes habituales sin punto ni `R` (ej. `750/16`, `7.5/16`, `7.50/16`, `750R16` → `7.50R16`; `825/16`, `8.25/16`, `825R16` → `8.25R16`; `500/15`, `5.0/15`, `500R15` → `5.00R15`, y resto de medidas comerciales).
- **Cauchos con set y sin set (tripa y protector):** «CON SET» significa que el caucho incluye tripa y protector (nunca confundirlo con cantidad). Si una medida tiene opciones `SIN SET` y `CON SET` disponibles, separar automáticamente en dos secciones (`SIN SET` y `CON SET (Tripa y protector)`); si el cliente especifica `"con set"` o `"sin set"`, filtrar únicamente esa lista.
- **Servicios incluidos reales en cauchos de camión:** notas como `Tripa y protector` o `No incluye set (tripa y protector)` en la descripción del producto no activan `Montura + Balanceo + válvulas + Calibración`; solo se muestran servicios de instalación cuando realmente están cargados en el artículo.
- **Baterías consultadas directamente por modelo/grupo (sin vehículo):** si el cliente pregunta directamente por un modelo/grupo (ej. `30H`), enviar la lista de una vez agregando al final: `En tienda nuestros vendedores calificados pueden indicarle si este modelo le aplica a su vehículo, o puede indicarme marca, modelo y año para indicarle 🙌`. Si ya indicó su vehículo y año, la lista se envía sin esa nota.
- **Bicicletas sin disponibilidad en el rin pedido:** si el cliente pide un rin que no está disponible (ej. rin 24), no responder solo «no hay»: decir `Por los momentos no tenemos disponibilidad de bicicletas rin X 🚲`, mencionar los rines que sí hay y preguntar `¿Le interesaría algún otro rin? 🙌` (si además preguntó por Cashea, confirmar que es solo presencial en tienda).
- **Tarjetas de crédito (CM Maracay y Master Cauchos):** SÍ se aceptan tarjetas de crédito nacionales e internacionales, a través del punto de venta en la tienda; lo que no existe es financiamiento directo. Respuesta (0 tokens): `Sí, aceptamos tarjetas de crédito nacionales e internacionales a través de nuestro punto de venta en la tienda ✨ / No contamos con financiamiento directo.` Nunca decir que no se aceptan tarjetas. (Si preguntan por Cashea o financiamiento aplica la regla de Cashea.)
- **Bicicletas para niños/niñas o por edad:** si el cliente no dice el rin, preguntar primero `¿Qué rin desea para la bicicleta? 🚲` orientando: niños pequeños rin 12, 14 y 16 (según la edad), rin 18 y 20 niños más grandes, desde rin 22 adolescentes y adultos. Si no sabe el rin, enviar las listas de **rin 12 a rin 20** (niños) o de **rin 22 en adelante** (adolescentes/adultos).
- **Cliente confirma que pasará por la tienda (ya se envió la dirección):** no repetir dirección ni horario; responder con una frase de reafirmación (0 tokens): `Excelente, le esperamos ✨` o `Perfecto, estamos atentos ✨`.
- **Master Cauchos — rin suelto sin rubro (`"Precio rin 16"`):** como Master también vende bicicletas por rin, preguntar primero si está interesado en **bicicleta** o en **caucho para vehículo** antes de pedir la medida del caucho.
- **Scooters / Monopatines eléctricos (en Otros):** Nexo asocia automáticamente `scooter`, `monopatín` y `patineta`. Para dejarlos exclusivos de Master Cauchos, se cargan en **Otros** con `CM = 0` y existencia solo en `Master (MC)`.
- **Panel `/admin` y web (`cmvenezuela.com`):** validación de códigos Valery duplicados respetando espacios internos (evitando falsos choques entre códigos distintos como `GREATWAY 750/16` y `GREATWAY 750/16 16PR`), y botón **«Mostrar también los agotados»** operativo en la web (sin afectar a Nexo, que sigue ocultando agotados).
