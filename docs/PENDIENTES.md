# Pendientes

## Del cliente (CM Venezuela / Master Cauchos)

| Qué | Para qué |
|---|---|
| Número de WhatsApp de **CM Caracas** | Botón de WhatsApp de la sede y bandeja de Caracas |
| **Inventario y precios de Caracas**, o confirmar que usa los mismos precios y solo cambia la existencia | Hoy Caracas aparece como «próximamente» en la web y Nexo responde «por confirmar» |
| **Tabla de compatibilidad vehículo → batería** (marca, modelo, año, grupo) | Activar el buscador de baterías por vehículo (infraestructura lista; plantilla en `documentos/plantilla-compatibilidad-baterias.xlsx`) |
| **Imágenes PNG** con fondo transparente: cauchos, envases de aceite de las marcas más reconocidas y al menos 3 baterías | Tarjetas de categorías de la portada (ver `WEB.md`) |
| **Mensajes fijos** que mandan a mano (texto + imagen) y en qué momento | Herramienta de envío directo sin gastar tokens (ver abajo) |
| Aclarar si **reservan** existencias al cotizar | Nexo dice «ya guardé la reserva», pero solo guarda datos y cita |
| **Servicios que vienen con la compra de los cauchos**: cuáles son y a qué marcas o modelos aplica cada uno (pueden variar) | Se cargan como reglas en Ajustes de la web (estructura lista) |
| Hojas SERVICIOS, ALINEACION (449 vehículos) y CONSUMIBLES | Importar y mostrar en la web y en Nexo |
| Confirmar el RIF y la dirección completa de cada sede | Documentos y mensajes |
| **Protocolo de respuesta, punto 7:** formato de mensaje de precios para **baterías, aceites (combos de 4 a 8 litros + filtro) y bicicletas**, como el de cauchos | Hoy usan una línea corta por opción |
| Confirmar si el **segundo mensaje de cauchos** debe llevar también el monto en Bs, y si «Oferta válida por 12 horas» se mantiene (Nexo no la puede hacer caducar) | Formato final de precios |
| Aclarar el **punto 9** del protocolo: si preguntan la dirección al inicio, ¿se envía solo «Estamos a la orden 🙌» y la dirección al final? | Hoy Nexo envía el cierre completo si solo preguntan eso |
| Si agregan a la bienvenida que atiende **Nexo, asistente virtual** | Hoy solo lo aclara si le preguntan |
| Textos de cierre de **Master Cauchos y CM Caracas** (hoy usan el mismo formato de CM Maracay) | Despedida con dirección, horario y mapa |
| **Inventario de cauchos (formato nuevo)**: llenar **CODIGO CM / CODIGO MC** (obligatorio, exacto como en el sistema de cada tienda) y las columnas **CM / MC** (TOTAL INV es la suma); mientras estén vacías no se publica | Sin código el producto no existe; con total 0 no se muestra |
| Marcas que **siempre llevan el modelo** en la lista de precios (ej. Sportrak, Maxtrek) | Se guardan en `bot/data/formato_cauchos.json` (hoy vacío) |
| Mismo formato de inventario (códigos, CM, MC, total) para **baterías y aceites**, y el de **Caracas** | Hoy solo cauchos de Maracay |
| Tabla de **compatibilidad por marca de batería** (columnas Duncan, Titan, Fulgor…), con **posición** y **amperaje mínimo**; aclarar `N40` / `N40R` y celdas con dos grupos (`36, 42`) | Baterías: grupo + posición del positivo + amperaje; celda vacía = sin dato |
| ¿Pueden exportar de cada sistema un archivo con código y cantidad para cruzar el inventario? | Llena CM y MC automáticamente |
| Estado de la **API** con Alejandro para el inventario | Pendiente de Raúl |

## Técnicos

- **Instagram:** conectar la app de Instagram con Chatwoot (ver `docs/META.md`), crear la bandeja y probar mensajes; adaptar y probar los comentarios con el inicio de sesión de Instagram.
- **Mensajes fijos con imagen:** sección «Mensajes» en el panel y herramienta `enviar_mensaje(clave)` que envía el texto y la imagen directo a Chatwoot sin pasar por el modelo (una frase de ~15 palabras por mensaje en las instrucciones, que van en caché).
- **Meta en producción (estado 13-nov-2026):** las dos empresas ya están verificadas; la configuración «WhatsApp Nexo» (Embedded Signup) y las credenciales en Chatwoot están listas. **Revisión enviada el 13-nov-2026 (en curso, hasta ~20 días).** Bloqueo actual: error #2655111, la app necesita **acceso avanzado** a `whatsapp_business_messaging` y `whatsapp_business_management` (Revisión de la app, hoy «No enviada»). Pasos que faltan: grabar escenas 5 (Instagram) y 6 (WhatsApp con el número de pruebas), pegar las descripciones de `docs/meta-verificacion/revision_app_descripciones.md`, subir `Meta_App_Review_escenas_*.mp4` y enviar. Luego conectar el número real de CM Maracay (+58 414 4540116) en modo prueba. Pendiente menor: «Dominios de la app» no se guardó en Meta (no es obligatorio).
- **Instagram, comentarios (hecho 13-nov):** el bot ya responde con el token de la cuenta que recibe el comentario (`bot/src/meta.js`, copia de tokens en `data/tokens_instagram.json`). Los tokens se copian a mano con `bot/scripts/exportar-tokens-instagram.sh` (en el servidor: `/opt/nexochatpro/bot/`); **repetirlo cada ~60 días** o al conectar una cuenta (no se pudo programar el cron). Probado con @cmmaracay; **@mastercauchos no recibe avisos de comentarios** de Meta aunque se le suscribió `comments` (causa sin determinar). Pendiente: el mensaje privado dice «asistente virtual de Master Cauchos» también en CM Maracay (la marca es una sola, `META_MARCA`): hacerla por cuenta.
- **Bot de comentarios para varias páginas (Facebook):** hoy `meta.js` usa un solo token y un solo `META_IG_ID` (Master Cauchos). Para Maracay y Caracas hay que: leer el id de la página de cada aviso, usar el token de esa página (están en Chatwoot, `channel_facebook_pages`), filtrar los comentarios de la propia página con su id, y suscribir `feed` solo después. Igual con Instagram.
- **Comentarios visibles en Nexo:** el mensaje privado que el bot envía a quien comenta no crea conversación en Nexo (Chatwoot ignora el eco de un contacto nuevo) hasta que la persona responde. Mejora: que el bot cree la conversación en la bandeja con el comentario y las respuestas.
- **Respuesta automática de la página (Business Suite):** desactivar el saludo automático de Facebook de cada página cuando el asistente esté en vivo, para que el cliente no reciba dos saludos.
- **Messenger:** decidir si Nexo continúa la conversación (hoy en prueba) o se invita a WhatsApp. Messenger e Instagram están conectados para Master Cauchos, CM Maracay y CM Caracas (bandejas 3 a 8), todos en modo prueba (etiqueta `prueba`).
- **Chatwoot, marca:** `BRAND_URL`, `WIDGET_BRAND_URL`, `TERMS_URL` y `PRIVACY_URL` apuntan aún a chatwoot.com; hay páginas propias en `/brand/privacidad.html` y `/brand/condiciones.html`. Sin SMTP por decisión de Raúl: altas y claves las pide el cliente a Raúl (`bot/fijar-clave-agente.sh`).
- **Consumo:** pasar la cuenta de Google a pago; revisar el costo real tras la primera semana con clientes; opciones de ahorro adicionales (respuestas fijas a saludos, acortar resultados) valen ≤15 %.
- **Panel:** hoy el panel y la página de uso están separados; si el cliente lo pide, se puede mostrar el consumo dentro del panel.
- **Recargo de baterías «chatarra»:** hoy Nexo pasa a un asesor; se puede modelar el recargo.
- **Existencias de Caracas en el catálogo:** definir de dónde sale el dato (hoja del Excel o columna nueva) y agregar el campo `c` en `lista.js`.
- **Seguridad:** retirar la llave SSH de trabajo del hPanel de Hostinger al terminar; cambiar la contraseña de administrador de Chatwoot; revocar cualquier token permanente de sistema que haya quedado en capturas.
- **Panel — especificaciones por Excel:** el panel ya permite escribir las especificaciones de cada caucho y las lonas/modelo/tipo se leen del Excel nuevo; falta definir con el cliente qué especificaciones quiere y, si lo desea, agregar columnas al Excel para cargarlas en lote.
- **Equipos por empresa:** cuando se creen las bandejas reales de CM Maracay y CM Caracas, agregar sus ids a `BOT_EQUIPOS` (bandeja:equipo, hoy `2:2,3:2`) o dejar que Nexo las deduzca por el nombre de la bandeja («Maracay», «Caracas», «Master»). Crear los colaboradores reales como agentes en su equipo y sus bandejas, y borrar el colaborador de prueba. Definir si la conversación llega a una persona concreta (reparto automático de la bandeja) o solo a la lista del equipo.
