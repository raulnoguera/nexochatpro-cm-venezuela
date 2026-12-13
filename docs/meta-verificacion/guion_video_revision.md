# Guion del video para la Revisión de la app de Meta

App: NexoChatPro Master Cauchos (1652089316559570). El video lo ven los revisores de Meta: tiene que **demostrar** cada permiso funcionando.

## Antes de grabar

**Grabación**
- Mac: `Shift + Cmd + 5` → «Grabar pantalla completa» (o una ventana). Calidad: la pantalla en 1080p o más.
- Una sola toma de 4 a 6 minutos que cubra todas las escenas. Si algo falla, repite la escena y corta después.
- Sin voz está bien. Pon **un texto corto en inglés** al empezar cada escena (puede ser un bloc de notas visible o subtítulos en la edición): «Scene 2: customer sends a WhatsApp message».
- Pantalla limpia: cierra otras pestañas, notificaciones y chats personales.

**Qué cuentas usar**
- **Cliente de prueba:** tu cuenta personal de Facebook/Instagram (tienes rol en la app) y un segundo número de WhatsApp tuyo. Nunca clientes reales.
- **Cuentas del negocio:** páginas de CM Maracay (bandejas 5 y 6) o Master Cauchos (3 y 4). Elige las que ya conectamos.
- **Privacidad:** en Nexo, abre directamente la conversación de prueba; no muestres la lista de conversaciones con clientes reales. Si aparecen, hazlo desde un filtro por la etiqueta `prueba` o recorta la ventana.
- Pon la etiqueta `prueba` en cada conversación nueva para que el bot responda (el bot está en modo prueba).

**Preparación (10 min antes)**
1. Una publicación de prueba en la página de Facebook y otra en Instagram, para comentar.
2. Sesión iniciada en Nexo con tu usuario, y en Meta con tu cuenta.
3. El celular o un segundo navegador para actuar como cliente.

## Escenas

### Escena 1 · Presentación (15 s)
Muestra la pantalla de Nexo (crm.nexochatpro.cloud) y escribe: «NexoChatPro: shared inbox for a business's WhatsApp, Messenger and Instagram».
- Permiso: introducción (ninguno en concreto).

### Escena 2 · Conectar la página de Facebook (45 s)
1. Meta for Developers → muestra la app NexoChatPro Master Cauchos.
2. Muestra la lista de páginas que Meta ofrece al usuario (Explorador de la API de Graph o flujo de login) y la página elegida.
3. Muestra en Nexo la bandeja Messenger ya conectada (Ajustes → Entradas).
- Permisos: `pages_show_list`, `pages_manage_metadata`, `public_profile`, `business_management`.

### Escena 3 · Messenger: recibir y responder (60 s)
1. Desde tu cuenta personal, escribe a la página: «Hola, ¿tienen cauchos rin 15?».
2. Muestra el mensaje apareciendo en la bandeja de Nexo.
3. Pon la etiqueta `prueba` si hace falta y deja que responda el asistente; luego responde tú como agente.
4. Muestra las respuestas llegando a Messenger.
- Permiso: `pages_messaging`.

### Escena 4 · Comentarios de Facebook (45 s)
1. Comenta en la publicación de prueba de la página.
2. Muestra el comentario con el contexto de la publicación en Nexo (o en el panel de comentarios del bot).
3. Muestra la respuesta pública publicada desde el negocio.
- Permisos: `pages_read_engagement`, `pages_read_user_content`, `pages_manage_engagement`.

### Escena 5 · Instagram (90 s)
1. Muestra la cuenta de Instagram conectada (Meta → API de Instagram → cuentas, o la bandeja de Instagram en Nexo con el usuario @).
2. Desde tu cuenta personal, envía un mensaje directo a la cuenta del negocio. Muéstralo en Nexo y la respuesta recibida en Instagram.
3. Comenta en una publicación de la cuenta; muestra el comentario y la respuesta publicada desde el negocio.
- Permisos: `instagram_business_basic`, `instagram_manage_messages`, `instagram_manage_comments`.

### Escena 6 · WhatsApp (90 s)
1. Desde tu segundo número, escribe al **número de pruebas de Meta** (+1 555 194 7768, bandeja 2).
2. Muestra el mensaje en Nexo y la respuesta (asistente y agente) en el celular.
3. En Meta → WhatsApp → Configuración de la API, muestra el número, su estado y las plantillas de mensajes.
- Permisos: `whatsapp_business_messaging`, `whatsapp_business_management`.
- Importante: el flujo de Embedded Signup con el número real **no se puede mostrar** porque justamente falla sin estos permisos. Explícalo en la descripción de uso: el número de pruebas demuestra mensajería y gestión; el flujo de registro se activará con la aprobación.

### Escena 7 · Cierre (15 s)
Vuelve a la bandeja de Nexo y muestra que todo está en un solo lugar. Termina con: «End of demonstration».

## Después de grabar

1. Revisa el video completo: no debe verse ninguna contraseña, token ni cliente real.
2. Comprime si pesa más de lo permitido (Meta suele aceptar hasta unos cientos de MB; si no, exporta en 1080p).
3. Sube **el mismo archivo** a cada permiso en la Revisión de la app, junto con la descripción de uso de [revision_app_descripciones.md](revision_app_descripciones.md).
4. Antes de enviar: confirma el correo de contacto y las URLs de privacidad y condiciones (ya están).

## Mapa permiso → escena

| Permiso | Escena |
|---|---|
| public_profile, business_management | 2 |
| pages_show_list, pages_manage_metadata | 2 |
| pages_messaging | 3 |
| pages_read_engagement, pages_read_user_content, pages_manage_engagement | 4 |
| instagram_business_basic, instagram_manage_messages, instagram_manage_comments | 5 |
| whatsapp_business_messaging, whatsapp_business_management | 6 |
