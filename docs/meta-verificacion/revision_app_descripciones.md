# Revisión de la app de Meta · textos listos para pegar

App: **NexoChatPro Master Cauchos** (1652089316559570) · Estado: «No enviada» (borrador con 13 permisos).
Cada permiso pide dos cosas en Meta: **descripción de uso** (pegar el texto en inglés de abajo) y **screencast** (video corto). Meta lee mejor en inglés.

## Texto general de la app (si pide "cómo usa la app cada permiso" en una sola caja)

NexoChatPro is a customer-service platform for businesses. It connects a business's own WhatsApp number, Facebook Page and Instagram account to a shared inbox (Chatwoot CRM at https://crm.nexochatpro.cloud) where human agents and an AI assistant reply to customers who message the business first. The business owner connects their own accounts with Facebook Login for Business / WhatsApp Embedded Signup. We never message people who did not write to the business first, and we do not use data for advertising. Customers can ask for deletion at https://crm.nexochatpro.cloud/brand/privacidad.html.

## WhatsApp

**whatsapp_business_management**
We use this permission so a business owner can connect their own WhatsApp Business account to NexoChatPro through WhatsApp Embedded Signup: register the phone number, read its status and display name, subscribe our webhook to the account, and manage message templates. It is used once per business at onboarding and when the business edits a template. Screencast: open the inbox settings in NexoChatPro, click "Connect with WhatsApp Business", complete the Meta flow, and show the new WhatsApp inbox created.

**whatsapp_business_messaging**
We use this permission to receive and reply to messages that customers send to the business's WhatsApp number. Replies are written by a human agent or by the business's AI assistant, and are sent inside the 24-hour customer-service window (or with approved templates outside it). Screencast: send a WhatsApp message from a customer phone, show it arriving in the NexoChatPro inbox, then show the reply (agent and assistant) arriving on the customer's phone.

## Facebook Page / Messenger

**pages_show_list**
Used during onboarding to list the Facebook Pages the business owner administers, so they can choose which Page to connect to NexoChatPro. Screencast: connect a Page and show the list of Pages the user can pick from.

**pages_messaging**
Used to receive and reply to Messenger conversations that customers start with the business's Page. Replies are sent by agents or by the business's AI assistant within the allowed messaging window. Screencast: send a Messenger message to the Page, show it in the inbox, and show the reply received in Messenger.

**pages_manage_metadata**
Used to subscribe the connected Page to our webhook (messages and comments) so we receive customer messages and comments in real time. Screencast: connect the Page and show that a new message appears in the inbox without any manual action.

**pages_read_engagement**
Used to read the Page's posts and the comments left on them, so the assistant and the agents have the context of the post a customer is asking about (for example, a product or price). Screencast: comment on a Page post and show the comment with its post context in NexoChatPro.

**pages_read_user_content**
Used to read comments that people leave on the business's Page posts so the business can answer questions from its customers. Content is shown only to the business's agents and is not shared or used for ads. Screencast: same flow as pages_read_engagement.

**pages_manage_engagement**
Used to reply to comments on the business's own Page posts (for example, answering a price question publicly and inviting the customer to continue by private message). Screencast: write a comment on a post, show the reply posted by the business from NexoChatPro.

## Instagram

**instagram_business_basic**
Used to identify the business's Instagram professional account (username and ID) when the owner connects it to NexoChatPro. Screencast: connect an Instagram account and show it appearing as an inbox with its username.

**instagram_manage_messages**
Used to receive and reply to Instagram Direct messages that customers send to the business's professional account. Replies come from agents or the business's AI assistant. Screencast: send a Direct message to the account, show it in the inbox, and show the reply in Instagram.

**instagram_manage_comments**
Used to read and reply to comments on the business's own Instagram posts, and to hide spam comments if the business chooses. Screencast: comment on a post, show the comment in NexoChatPro and the reply published from it.

## Business and login

**business_management**
Used to read the Business Portfolio assets that the owner chooses to share (Pages, Instagram accounts and WhatsApp accounts) so they can be linked to the right NexoChatPro inbox and team. We do not change portfolio settings. Screencast: connect an account and show that only the selected assets appear.

**public_profile**
Used only to show the name of the person who connected the account in the connection screen. Screencast: show the connection screen after login.

## Antes de enviar: revisión de la app (punto 3)

Comprobado en la app y en el sitio (13-nov-2026):

| Requisito | Estado |
|---|---|
| Ícono de la app (1024 px) | ✅ `NexoChatPro_icono_1024.png` |
| URL de política de privacidad | ✅ https://crm.nexochatpro.cloud/brand/privacidad.html (responde 200) |
| URL de eliminación de datos | ✅ la misma página explica cómo pedir el borrado |
| Categoría | ✅ Negocios y páginas |
| Verificación del negocio | ✅ las dos empresas verificadas el 12-nov |
| SDK de JavaScript + dominio del CRM | ✅ activado el 13-nov |
| Correo de contacto de la app | ✅ `rauljosenoguerar@gmail.com` (oficial; la política de privacidad ya lo usa) |
| URL de Condiciones del servicio | ✅ https://crm.nexochatpro.cloud/brand/condiciones.html (13-nov) |
| Messenger en la política | ✅ ya se nombra |
| Dominios de la app | ⚠️ sigue vacío (Meta no lo guardó al intentarlo el 13-nov); no es obligatorio |

Notas:
- Los videos los graba el dueño de la app (Raúl) con su cuenta y con números de prueba; no mostrar contraseñas ni datos de clientes reales.
- Meta pide que la app esté en modo **Publicada** (ya lo está).
- Una sola solicitud a la vez; Meta responde por permiso.

## Dónde se ve cada permiso en el video (Meta_App_Review_completo, 4:56)

Agregar al final de cada descripción de uso, en inglés: `Video: see <inicio> to <fin> (Scene N).`

| Permisos | Escena | Minuto |
|---|---|---|
| public_profile, business_management, pages_show_list, pages_manage_metadata | 2 | 0:22 – 1:05 |
| pages_messaging | 3 | 1:05 – 1:58 |
| pages_read_engagement, pages_read_user_content, pages_manage_engagement | 4 | 1:58 – 3:06 |
| instagram_business_basic, instagram_manage_messages, instagram_manage_comments | 5 | 3:06 – 3:48 |
| whatsapp_business_messaging, whatsapp_business_management | 6 | 3:48 – 4:56 |

Se sube el mismo archivo (versión ligera) en cada permiso. El video no lleva audio; las tarjetas en inglés identifican cada escena.

## Cambio 13-nov-2026: permisos de Instagram

La solicitud usaba `instagram_manage_comments` e `instagram_manage_messages` (inicio de sesión con Facebook), que el bot no usa y tenían 0 llamadas. Se quitaron y se agregaron `instagram_business_manage_comments` (476 llamadas) e `instagram_business_manage_messages` (495 llamadas), que son los del inicio de sesión de Instagram. Quedan 13 permisos: instagram_business_basic, instagram_business_manage_comments, instagram_business_manage_messages, pages_show_list, pages_manage_metadata, pages_messaging, pages_read_engagement, pages_read_user_content, pages_manage_engagement, business_management, public_profile, whatsapp_business_messaging, whatsapp_business_management.

Pendiente al cerrar: las tarjetas nuevas de Instagram (comments y messages) necesitan descripción de uso, video y confirmación; `public_profile`; cuenta de evaluador para `pages_messaging`; instrucciones para revisores; despliegue del cambio del bot (#prueba en mensajes).
