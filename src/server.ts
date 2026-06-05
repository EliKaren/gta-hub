import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express from 'express';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';

const browserDistFolder = join(import.meta.dirname, '../browser');
const app = express();
const angularApp = new AngularNodeAppEngine();

// --- Security headers ---
app.use(helmet({
  contentSecurityPolicy: false, // Angular SSR gestiona su propio CSP
  crossOriginEmbedderPolicy: false,
}));

// --- Rate limiting ---
const apiLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 100, standardHeaders: true, legacyHeaders: false });
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 15, standardHeaders: true, legacyHeaders: false });
app.use('/api/', apiLimiter);

app.use(express.json({ limit: '5mb' }));

// --- SSRF protection ---
function isValidJiraUrl(url: string): boolean {
  try {
    const u = new URL(url);
    // Bloquear IPs privadas y localhost siempre
    const blocked = /^(localhost|127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.)/i;
    if (blocked.test(u.hostname)) return false;
    // En producción exigir HTTPS y dominio conocido
    if (process.env['NODE_ENV'] === 'production') {
      if (u.protocol !== 'https:') return false;
      return ['.atlassian.net', '.jira.com'].some(d => u.hostname.endsWith(d));
    }
    return true; // En dev permitir cualquier URL no-local
  } catch { return false; }
}

// --- ADF (Atlassian Document Format) to plain text ---
function adfToText(node: any): string {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'mention') return `@${node.attrs?.text || ''}`;
  if (node.type === 'emoji') return node.attrs?.text || '';
  const children: string = (node.content || []).map(adfToText).join('');
  switch (node.type) {
    case 'paragraph': return children.trim() ? children.trim() + '\n\n' : '';
    case 'heading': return '#'.repeat(node.attrs?.level || 1) + ' ' + children.trim() + '\n\n';
    case 'bulletList': case 'orderedList': return children;
    case 'listItem': return '• ' + children.trim() + '\n';
    case 'codeBlock': return '```\n' + children + '\n```\n\n';
    case 'blockquote': return '> ' + children.trim() + '\n\n';
    case 'strong': return '**' + children + '**';
    case 'em': return '_' + children + '_';
    case 'code': return '`' + children + '`';
    default: return children;
  }
}

// --- Valores válidos conocidos ---
const BASE_VALIDA = `"Todas [PAÍS]" (ej: "Todas UY", "Todas AR") = todas las bases de ese país → VÁLIDO, no es dato faltante.
"Versiones afectadas" (campo versions en Jira) = contiene la versión de caja → si está completo, NO marcar "falta versión de caja".`;

// --- Guía dinámica por tipo de reclamo ---
const GUIA_SECCIONES: Record<string, string> = {
  caja: `Caja — siempre requerido: respaldo completo, fecha/hora, mensaje de error, pasos de reproducción, versión de caja.
Según funcionalidad: ticket de caja (+nº ticket, datos artículo, descuentos/recargos, cliente, forma de pago, imagen) | crear/modificar cliente (+datos cliente) | reportes (+nombre reporte, parámetros) | servicios (+nombre servicio, parámetros) | cierre de lotes (+nombre sello, foto) | launcher (+versión launcher) | alta a demanda/precio (+datos artículo) | recargas (+nº ticket, servicio) | venta con tarjeta (+nº ticket, datos tarjeta/sello) | promociones (+nombre/código, tipo, funcionario, mensaje erróneo).`,

  backend: `BackEnd — según módulo:
Colector: empresa/base, credenciales minorista, funcionalidad afectada, fecha/hora, pasos.
Inventario conciliación: depósito, nº conciliación, mensaje, fecha/hora, pasos.
Inventario movimiento: tipo movimiento, funcionario, parámetros, artículos y cantidades, pasos.
Funcionarios: empresa/base, datos ingresados, fecha/hora, mensaje (screenshot), pasos.
Proveedores comprobante: empresa/base, proveedor, fecha, SC, serie/número, depósito, artículos con datos.
Reportes: ubicación del reporte, valores de parámetros; si error en datos adjuntar con valor esperado vs erróneo.
Exportación: nombre, fechas, local o razón social, mensaje, pasos.`,

  bases_datos: `Bases de Datos: empresa + local + base, parámetro a modificar, datos a modificar, justificación del porqué, descripción legible, fecha/hora, mensaje de error, pasos.`,

  super_en_casa: `Super en Casa:
Admin En Casa: empresa/base, credenciales, pasos exactos, fecha/hora, qué se verificó.
Super En Casa errores: empresa/base, pasos exactos, fecha/hora, qué se verificó.
Pedidos: empresa/base, caja, datos del pedido, pasos exactos.
Imágenes: empresa/base, usuario/contraseña, código artículos, imágenes, pasos.`,

  club_promociones: `Club de Promociones: empresa/base, credenciales funcionario, pasos exactos, fecha/hora, número de promoción, datos completos de la promoción, qué se verificó.`,

  sumarizaciones: `Sumarizaciones: verificar que la caja no tenga movimientos trancados, motivo, empresa/base, período de tiempo, reportes vinculados con parámetros y rango de fechas.`,

  cfe: `Emisión CFE: empresa/base, credenciales, fecha/hora, pasos exactos, qué se verificó.`,

  sysadmin: `Pedidos a Sysadmin: motivo de la solicitud, datos de lo que se debe configurar, empresa/base.`,

  factura_electronica: `Factura Electrónica: motivo y error detallado, empresa/base, local y caja, HW y versión, pasos exactos.`,

  ccasa: `CCASA desde caja: fecha/hora/nº ticket, respaldo completo, versión de caja, pasos (reportar como Reclamo de Caja).
CCASA desde backend: empresa/base, pasos exactos, fecha/hora, qué se verificó.`,

  compra_simple: `Compra Simple: empresa/base, pasos exactos, fecha/hora.`,

  ecommerce: `TICKETS PLEXO / eCOMMERCE — FLUJO GRABADO A FUEGO. NO CONFUNDIR ENVÍO CON RESPUESTA.

FLUJO DE ENVÍO (REQUEST) — dirección: izquierda a derecha:
PDV de terceros → Plexo → Scanntech → Autorizador Global → Banco emisor

FLUJO DE RESPUESTA — dirección: derecha a izquierda (inverso al envío):
Banco emisor → Autorizador Global → Scanntech → Plexo → PDV

REGLA CRÍTICA SOBRE LOS DOS SENTIDOS:
- En el ENVÍO: Plexo le envía el ISO a Scanntech. Scanntech recibe de Plexo.
- En la RESPUESTA: Scanntech le envía la respuesta a Plexo. Esto NO significa que Scanntech "envía datos a Plexo" en el sentido de la transacción.
- NUNCA describas el flujo diciendo "Scanntech envía datos de tarjeta a Plexo" — eso es FALSO. Los datos de tarjeta van de Plexo a Scanntech, no al revés.
- NUNCA digas que Scanntech actúa como punto de captura de datos del formulario de pago. Eso es Plexo.

QUÉ CONTIENE EL ISO QUE PLEXO ENVÍA A SCANNTECH:
Número de tarjeta, monto, datos técnicos de la transacción. NO incluye el nombre del titular. Scanntech nunca recibe ni procesa el nombre del comprador.

SOBRE EL NOMBRE DEL COMPRADOR:
El nombre (ej: "Bruno Garcia") es gestionado por Plexo. Cómo Plexo lo gestiona internamente (agenda de clientes, checkout, etc.) es desconocido para GTA. Lo que es seguro: ese dato nunca pasa por Scanntech. Si hay discrepancia entre el nombre y el titular real de la tarjeta, es responsabilidad de Plexo investigarlo.

ACCIÓN PARA RECLAMOS SOBRE NOMBRE/IDENTIDAD:
No corresponde a GTA. Indicar al reportante que:
1. Scanntech no recibe ni procesa el nombre del comprador en transacciones Plexo.
2. Deben averiguar con el cliente cómo Plexo maneja internamente los datos del comprador.
3. Escalar el caso 100% a Plexo.
4. La decisión de entregar o no la mercadería es comercial, no técnica.
Cerrar el ticket.

CUÁNDO SÍ INVESTIGA GTA (solo problema técnico real):
Transacción no procesada, código de error, timeout. Datos: empresa+local, fecha/hora, últimos dígitos tarjeta, autorizador. POS por Comercio+Terminal. Logs: "COMPRA ECommerce". ISO campo 22 = "812".`,

  pricing_keycloak: `Solicitud de credenciales API Pricing (Keycloak) — PROCEDIMIENTO SN3:

Datos mínimos del ticket: nombre del cliente/empresa, nombre para el client en Keycloak, ambiente (Producción o Dev/Testing).

Pasos:
1. Acceder a Keycloak según ambiente:
   - Producción: https://ssso.scanntech.com/auth/admin/analytics/console/
   - Dev/Testing: https://sso-dev.scanntech.com/auth/admin/analytics/console/
   (Requiere usuario admin o permisos en el realm "analytics")
2. Clientes → Create Client
3. ID Cliente: "pricing-api-[nombre representativo]" | Descripción: nombre cliente + empresas asociadas
4. Habilitar: Client authentication = ON, Authorization = ON
5. URIs de Redirección Válidas: * | Orígenes de Web: *
6. Obtener credenciales: Client_ID (Ajustes > ID Cliente) y Client_Secret (Credenciales > Secreto de Cliente)
7. En Passbolt (https://passbolt.scanntech.com): crear registro con Client_ID y Client_Secret, compartir en modo SOLO LECTURA con el reportante (verificar que sea del equipo Pricing)
8. Pegar el link de Passbolt como comentario en el ticket.`,
};

function detectTicketType(ticket: any): string {
  const f = ticket.fields;
  const text = [
    f.summary || '',
    typeof f.description === 'string' ? f.description : adfToText(f.description),
  ].join(' ').toLowerCase();

  if (/plexo|ecommerce|e-commerce|pasarela de pago|api ecommerce/.test(text)) return 'ecommerce';
  if (/pricing|keycloak|client.?id|client.?secret|credencial.*api|api.*pricing/.test(text)) return 'pricing_keycloak';
  if (/ccasa|cr[eé]dito de la casa/.test(text)) return 'ccasa';
  if (/factura electr[oó]nica|cfe|comprobante fiscal electr[oó]nico/.test(text)) return 'factura_electronica';
  if (/sysadmin|copia de base|migraci[oó]n de base|habilitaci[oó]n de be|purgado/.test(text)) return 'sysadmin';
  if (/sumarizaci[oó]n|diferencias.*ventas|ventas.*diferencias/.test(text)) return 'sumarizaciones';
  if (/club de promoci[oó]n|club promoci[oó]n|promoci[oó]n no aplica|no arma promoci[oó]n/.test(text)) return 'club_promociones';
  if (/super en casa|administrador en casa|app en casa/.test(text)) return 'super_en_casa';
  if (/base de datos|modificar dato|servicio rest|par[aá]metro.*bd/.test(text)) return 'bases_datos';
  if (/compra simple/.test(text)) return 'compra_simple';
  if (/backend|back end|colector|inventario|proveedor|conciliaci[oó]n|exportaci[oó]n|partici[oó]n|cuenta corriente|cuentas corrientes/.test(text)) return 'backend';
  if (/caja|ipos|selfcheckout|pinpad|scanner|balanza|launcher|impresora|terminal remota/.test(text)) return 'caja';
  return 'general';
}

function extractCustomField(val: any): string {
  if (!val) return 'N/A';
  if (typeof val === 'string' || typeof val === 'number') return String(val);
  if (val.value) return val.value;
  if (val.name) return val.name;
  if (Array.isArray(val)) return val.map(extractCustomField).join(', ');
  return 'N/A';
}

// --- Build GTA/SN3 analysis prompt ---
function buildItilPrompt(ticket: any, attachmentTexts = '', extraContext = ''): string {
  const f = ticket.fields;
  const desc = typeof f.description === 'string' ? f.description : adfToText(f.description);
  const comments = (f.comment?.comments || []).map((c: any) => {
    const body = typeof c.body === 'string' ? c.body : adfToText(c.body);
    const date = new Date(c.created).toLocaleString('es-AR');
    return `[${c.author?.displayName || 'Desconocido'} — ${date}]\n${body.trim()}`;
  }).join('\n\n---\n\n');

  const ticketType = detectTicketType(ticket);
  const guideSection = GUIA_SECCIONES[ticketType]
    || Object.values(GUIA_SECCIONES).join('\n\n');

  return `Sos analista SN3/GTA de Scanntech. Analizás tickets de clientes sobre productos Scanntech.
Caminos: Resolver (→ Resuelto) | Derivar a dev (→ Derivado a desarrollo Pendiente) | Devolver si faltan datos (→ Devuelto).
Prioridades en Jira (de mayor a menor urgencia):
  "Supone un impedimento" = Bloqueadora (caja sin funcionar, clientes no pueden trabajar)
  "Crítica" = Crítica (funcionalidad crítica sin workaround)
  "Importante" = Mayor (pérdida de funcionalidad)
  "Poco importante" = Menor (workaround disponible)
  "Trivial" = Trivial (mejoras menores)
  "TBD" = Sin determinar (debe asignarse)
Flujo: Pendiente Asignar → Asignado → En Análisis → [Resuelto | Derivado | Devuelto]
GTA atiende: Caja, BackEnd, Bases de Datos, App en Casa, Club de Promociones, Compra Simple, Consultas.
Campos custom del ticket: País (customfield_10601), Base (customfield_10800), Empresa (customfield_11401), Local (customfield_11001), Nº Caja (customfield_11002).
${BASE_VALIDA}

=== TICKET: ${ticket.key} ===
Título: ${f.summary}
Tipo: ${f.issuetype?.name || 'N/A'}
Estado: ${f.status?.name || 'N/A'}
Prioridad: ${f.priority?.name || 'TBD'}
País: ${extractCustomField(f.customfield_10601)}
Base: ${extractCustomField(f.customfield_10800)}
Empresa: ${extractCustomField(f.customfield_11401)}
Local: ${extractCustomField(f.customfield_11001)}
Nº Caja: ${extractCustomField(f.customfield_11002)}
Reportado por: ${f.reporter?.displayName || 'N/A'}
Asignado a: ${f.assignee?.displayName || 'Sin asignar'}
Creado: ${new Date(f.created).toLocaleString('es-AR')}
Actualizado: ${new Date(f.updated).toLocaleString('es-AR')}

--- DESCRIPCIÓN ---
${desc?.trim() || '(Sin descripción)'}

--- COMENTARIOS (${f.comment?.comments?.length || 0}) ---
${comments || '(Sin comentarios)'}

--- ADJUNTOS (${(f.attachment || []).length}) ---
${attachmentTexts || (f.attachment?.length ? f.attachment.map((a: any) => `• ${a.filename} (${a.mimeType}, ${Math.round(a.size / 1024)}KB) — no es texto, no se puede leer`).join('\n') : '(Sin adjuntos)')}

=== FIN DEL TICKET ===

Tipo de reclamo detectado: ${ticketType.toUpperCase()}
Datos mínimos requeridos para este tipo:
${guideSection}

Respondé en Markdown con estas 6 secciones. Sé conciso — párrafos cortos, sin introducción ni relleno. Si algo no aplica, una línea basta.

## 1. ¿Qué entendí?
Qué está fallando, cómo se manifiesta, qué está confirmado y qué es incertidumbre.

## 2. Verificación de datos
¿El ticket tiene los datos mínimos requeridos? Listá solo lo que FALTA. Si está completo, decilo en una línea.

## 3. Evaluación de prioridad
¿La prioridad ${f.priority?.name || 'TBD'} es correcta? Justificá en 1-2 oraciones. Sugerí la correcta si corresponde.

## 4. ¿Resuelve GTA o deriva a desarrollo?
Decisión clara con justificación breve.

## 5. Pasos de acción
Lista numerada. Específico al contexto del ticket.

## 6. Texto para comentar en Jira
Escribí el comentario directamente, sin usar el símbolo ">" de blockquote. Tono profesional y auditable. Diferenciá hechos de hipótesis. El texto debe poder copiarse y pegarse tal cual en Jira.${extraContext ? `\n\nCONTEXTO ADICIONAL DEL ANALISTA (tenerlo en cuenta para el análisis):\n${extraContext}` : ''}`;
}

function jiraFetch(url: string, options: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  return fetch(url, { ...options, signal: controller.signal })
    .finally(() => clearTimeout(timer));
}

// --- API: Jira search (paginación completa) ---
app.post('/api/jira/search', async (req, res) => {
  const { jiraUrl, email, token, project, jql: customJql, nextPageToken: incomingToken } = req.body;
  if (!jiraUrl || !email || !token) {
    res.status(400).json({ error: 'Credenciales de Jira requeridas' });
    return;
  }
  if (!isValidJiraUrl(jiraUrl)) {
    res.status(400).json({ error: 'URL de Jira inválida' });
    return;
  }
  const auth = Buffer.from(`${email}:${token}`).toString('base64');
  const jql = customJql || `project = ${project || 'SN3'} ORDER BY created DESC`;
  const fields = ['summary', 'status', 'priority', 'issuetype', 'assignee', 'reporter', 'created', 'updated'];

  try {
    console.log(`[jira/search] fetching jql="${jql.slice(0, 80)}..."`);
    const response = await jiraFetch(`${jiraUrl}/rest/api/3/search/jql`, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${auth}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify({ jql, maxResults: 200, fields, ...(incomingToken ? { nextPageToken: incomingToken } : {}) }),
    });
    console.log(`[jira/search] Jira responded: ${response.status}`);

    if (!response.ok) {
      const text = await response.text();
      console.log(`[jira/search] Jira error: ${text.slice(0, 300)}`);
      res.status(response.status).json({ error: `Jira ${response.status}: ${text.slice(0, 500)}` });
      return;
    }

    const page = await response.json() as { issues: any[]; nextPageToken?: string };
    console.log(`[jira/search] returned ${page.issues?.length} issues, nextPageToken=${!!page.nextPageToken}`);
    res.json({ issues: page.issues || [], nextPageToken: page.nextPageToken || null });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: msg.includes('abort') ? 'Timeout: Jira no respondió en 30s. Verificá la URL.' : msg });
  }
});

// --- API: Jira issue detail ---
app.post('/api/jira/issue', async (req, res) => {
  const { jiraUrl, email, token, key } = req.body;
  if (!jiraUrl || !email || !token || !key) {
    res.status(400).json({ error: 'Parámetros requeridos' });
    return;
  }
  const auth = Buffer.from(`${email}:${token}`).toString('base64');
  try {
    const issueFields = [
      'summary','status','priority','issuetype','assignee','reporter',
      'created','updated','description','comment','attachment','issuelinks',
      'customfield_10601', // País
      'customfield_10800', // Base
      'customfield_11401', // Nº de Empresa principal
      'customfield_11001', // Local
      'customfield_11002', // Nº Caja
      'customfield_11000', // Origen Reclamo
      'versions',          // Versiones afectadas
    ].join(',');
    const url = `${jiraUrl}/rest/api/3/issue/${encodeURIComponent(key)}?expand=renderedFields&fields=${issueFields}`;
    const response = await jiraFetch(url, {
      headers: { 'Authorization': `Basic ${auth}`, 'Accept': 'application/json' },
    });
    if (!response.ok) {
      const text = await response.text();
      res.status(response.status).json({ error: `Jira ${response.status}: ${text.slice(0, 300)}` });
      return;
    }
    res.json(await response.json());
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: msg.includes('abort') ? 'Timeout: Jira no respondió en 30s.' : msg });
  }
});

const TEXT_MIME_TYPES = ['text/plain', 'text/csv', 'text/xml', 'application/sql', 'application/json', 'application/xml'];
const TEXT_EXTENSIONS = ['.txt', '.sql', '.csv', '.log', '.xml', '.json', '.md', '.ini', '.cfg', '.properties'];
const MAX_ATTACHMENT_SIZE = 50 * 1024; // 50KB por adjunto
const MAX_ATTACHMENTS = 5;

function isTextAttachment(attachment: any): boolean {
  const ext = '.' + (attachment.filename || '').split('.').pop()?.toLowerCase();
  const mime = (attachment.mimeType || '').toLowerCase();
  return TEXT_EXTENSIONS.includes(ext) || TEXT_MIME_TYPES.some(t => mime.startsWith(t));
}

async function fetchAttachmentContent(url: string, auth: string): Promise<string> {
  const response = await jiraFetch(url, { headers: { 'Authorization': `Basic ${auth}` } });
  if (!response.ok) return '';
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > MAX_ATTACHMENT_SIZE) return '[contenido omitido: archivo demasiado grande]';
  return new TextDecoder('utf-8', { fatal: false }).decode(buffer);
}

// --- API: Claude ITIL analysis via CLI ---
app.post('/api/claude/analyze', async (req, res) => {
  const { ticket, jiraUrl, email, token } = req.body;
  if (!ticket) {
    res.status(400).json({ error: 'ticket requerido' });
    return;
  }

  // Descargar contenido de adjuntos de texto
  let attachmentTexts = '';
  const attachments: any[] = ticket.fields?.attachment || [];
  const textAttachments = attachments.filter(isTextAttachment).slice(0, MAX_ATTACHMENTS);

  if (textAttachments.length > 0 && jiraUrl && email && token) {
    const auth = Buffer.from(`${email}:${token}`).toString('base64');
    const contents = await Promise.all(
      textAttachments.map(async (att: any) => {
        const content = await fetchAttachmentContent(att.content, auth).catch(() => '');
        return content ? `--- ADJUNTO: ${att.filename} ---\n${content}` : '';
      })
    );
    attachmentTexts = contents.filter(Boolean).join('\n\n');
  }

  const extraContext = req.body.context?.trim() || '';
  const prompt = buildItilPrompt(ticket, attachmentTexts, extraContext);

  let errorOutput = '';

  // shell: true necesario en Windows para resolver claude.cmd.
  // El contenido del usuario llega por stdin (no por args), por lo que
  // shell: true no introduce riesgo de inyección de comandos aquí.
  const proc = spawn('claude', ['-p'], {
    shell: true,
    timeout: 120000,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  proc.stdin.write(prompt, 'utf8');
  proc.stdin.end();

  // Streaming: enviar headers y volcar stdout en tiempo real
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  proc.stdout.on('data', (data: Buffer) => { res.write(data); });
  proc.stderr.on('data', (data: Buffer) => { errorOutput += data.toString(); });

  proc.on('error', (err: Error) => {
    if (!res.writableEnded) {
      res.write(`\n[ERROR]:${err.message}`);
      res.end();
    }
  });

  proc.on('close', (code: number | null) => {
    if (!res.writableEnded) {
      if (code !== 0) res.write(`\n[ERROR]:${errorOutput.trim() || `Claude salió con código ${code}`}`);
      res.end();
    }
  });
});

// --- Convierte texto inline con marks bold/italic a nodos ADF ---
function parseInline(text: string): object[] {
  const nodes: object[] = [];
  const regex = /\*\*(.+?)\*\*|\*(.+?)\*|([^*]+)/gs;
  let match;
  while ((match = regex.exec(text)) !== null) {
    if (match[1]) nodes.push({ type: 'text', text: match[1], marks: [{ type: 'strong' }] });
    else if (match[2]) nodes.push({ type: 'text', text: match[2], marks: [{ type: 'em' }] });
    else if (match[3] && match[3].length) nodes.push({ type: 'text', text: match[3] });
  }
  return nodes.length ? nodes : [{ type: 'text', text }];
}

// --- Markdown → ADF (Atlassian Document Format) para comentarios Jira ---
function markdownToAdf(md: string): object {
  const content: object[] = [];
  const lines = md.split('\n');
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trimEnd();
    const trimmed = line.trim();

    // Líneas vacías o separadores (—, ---, etc.) — ignorar separadores, usar heading como separador visual
    if (!trimmed || /^—+$/.test(trimmed) || /^-{3,}$/.test(trimmed)) { i++; continue; }

    // Heading ## (secciones del análisis)
    if (/^#{1,3} /.test(line)) {
      const text = line.replace(/^#{1,3} /, '').trim();
      content.push({ type: 'heading', attrs: { level: 3 }, content: parseInline(text) });
      i++; continue;
    }

    // Lista numerada
    if (/^\d+\.\s/.test(trimmed)) {
      const items: object[] = [];
      while (i < lines.length && /^\d+\.\s/.test(lines[i].trim())) {
        const txt = lines[i].replace(/^\d+\.\s/, '').trim();
        items.push({ type: 'listItem', content: [{ type: 'paragraph', content: parseInline(txt) }] });
        i++;
      }
      if (items.length) content.push({ type: 'orderedList', attrs: { order: 1 }, content: items });
      continue;
    }

    // Lista con viñetas
    if (/^[-*•]\s/.test(trimmed)) {
      const items: object[] = [];
      while (i < lines.length && /^[-*•]\s/.test(lines[i].trim())) {
        const txt = lines[i].trim().replace(/^[-*•]\s/, '');
        items.push({ type: 'listItem', content: [{ type: 'paragraph', content: parseInline(txt) }] });
        i++;
      }
      if (items.length) content.push({ type: 'bulletList', content: items });
      continue;
    }

    // Párrafo con inline marks
    if (trimmed) content.push({ type: 'paragraph', content: parseInline(trimmed) });
    i++;
  }

  return { version: 1, type: 'doc', content };
}

// --- Markdown → Jira Wiki Markup (para Service Desk API) ---
function markdownToJiraWiki(md: string): string {
  const lines = md.split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trimEnd();
    const trimmed = line.trim();

    // Ignorar separadores (—, ---)
    if (!trimmed || /^—+$/.test(trimmed) || /^-{3,}$/.test(trimmed)) { i++; continue; }

    // Headings ## → h3.
    if (/^#{1,3} /.test(line)) {
      const text = line.replace(/^#{1,3} /, '').trim();
      out.push(`h3. ${applyInlineWiki(text)}`);
      i++; continue;
    }

    // Lista numerada
    if (/^\d+\.\s/.test(trimmed)) {
      while (i < lines.length && /^\d+\.\s/.test(lines[i].trim())) {
        const txt = lines[i].replace(/^\d+\.\s/, '').trim();
        out.push(`# ${applyInlineWiki(txt)}`);
        i++;
      }
      continue;
    }

    // Lista con viñetas
    if (/^[-*•]\s/.test(trimmed)) {
      while (i < lines.length && /^[-*•]\s/.test(lines[i].trim())) {
        const txt = lines[i].trim().replace(/^[-*•]\s/, '');
        out.push(`* ${applyInlineWiki(txt)}`);
        i++;
      }
      continue;
    }

    // Párrafo normal
    out.push(applyInlineWiki(trimmed));
    i++;
  }

  return out.join('\n');
}

function applyInlineWiki(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, '*$1*')   // **bold** → *bold*
    .replace(/\*(.+?)\*/g, '_$1_');        // *italic* → _italic_
}

// --- Limpia markdown para texto plano legible (Service Desk API) ---
function stripMarkdown(md: string): string {
  return md
    .replace(/^#{1,3} /gm, '')          // ## Heading → Heading
    .replace(/\*\*(.+?)\*\*/g, '$1')    // **bold** → bold
    .replace(/\*(.+?)\*/g, '$1')         // *italic* → italic
    .replace(/^—+$/gm, '')              // Líneas de solo em-dash → vacío
    .replace(/^-{3,}$/gm, '')           // Líneas de solo guiones → vacío
    .replace(/\n{3,}/g, '\n\n')         // Múltiples líneas vacías → máximo 2
    .trim();
}

// --- API: Agregar comentario interno a Jira ---
app.post('/api/jira/comment', async (req, res) => {
  const { jiraUrl, email, token, issueKey, comment } = req.body;
  if (!jiraUrl || !email || !token || !issueKey || !comment) {
    res.status(400).json({ error: 'Parámetros requeridos' }); return;
  }
  if (!isValidJiraUrl(jiraUrl)) {
    res.status(400).json({ error: 'URL de Jira inválida' }); return;
  }
  const auth = Buffer.from(`${email}:${token}`).toString('base64');

  // Service Desk API — requiere texto plano, garantiza nota interna (public: false)
  const sdUrl = `${jiraUrl}/rest/servicedeskapi/request/${encodeURIComponent(issueKey)}/comment`;
  const plainBody = stripMarkdown(`Análisis ITIL — GTA Hub\n\n${comment}`);
  const sdBody = JSON.stringify({
    body: plainBody,
    public: false,
  });

  try {
    const response = await jiraFetch(sdUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${auth}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'X-ExperimentalApi': 'opt-in',
      },
      body: sdBody,
    });
    if (!response.ok) {
      const text = await response.text();
      res.status(response.status).json({ error: `Jira ${response.status}: ${text.slice(0, 300)}` });
      return;
    }
    const data = await response.json() as { id: string; created: any };
    // Service Desk API devuelve created como objeto con iso8601, friendly, etc.
    const created = typeof data.created === 'string' ? data.created : data.created?.iso8601 || data.created?.jira;
    res.json({ id: data.id, created });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// --- Health check (para Kubernetes) ---
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// --- Status page: filtros configurables ---
app.get('/api/status/filters', (_req, res) => {
  try {
    const filtersPath = join(import.meta.dirname, '../../../status-filters.json');
    const filters = JSON.parse(readFileSync(filtersPath, 'utf8'));
    res.json(filters);
  } catch {
    res.json([]);
  }
});

// --- Status page: tickets via credenciales env (AgenteGTA) o request ---
app.post('/api/status/tickets', async (req, res) => {
  const jiraUrl  = process.env['JIRA_URL']   || req.body.jiraUrl;
  const email    = process.env['JIRA_EMAIL'] || req.body.email;
  const token    = process.env['JIRA_TOKEN'] || req.body.token;
  const { jql, nextPageToken: incomingToken } = req.body;

  if (!jiraUrl || !email || !token || !jql) {
    res.status(400).json({ error: 'jql y credenciales requeridos' });
    return;
  }

  const auth = Buffer.from(`${email}:${token}`).toString('base64');
  const fields = ['summary', 'status', 'priority', 'issuetype', 'assignee', 'reporter', 'created', 'updated', 'issuelinks'];
  const body: Record<string, any> = { jql, maxResults: 100, fields };
  if (incomingToken) body['nextPageToken'] = incomingToken;

  try {
    const response = await jiraFetch(`${jiraUrl}/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Authorization': `Basic ${auth}`, 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const text = await response.text();
      res.status(response.status).json({ error: `Jira ${response.status}: ${text.slice(0, 300)}` });
      return;
    }
    const page = await response.json() as { issues: any[]; nextPageToken?: string };
    res.json({ issues: page.issues || [], nextPageToken: page.nextPageToken || null });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: msg.includes('abort') ? 'Timeout: Jira no respondió.' : msg });
  }
});

/**
 * Serve static files from /browser
 */
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

/**
 * Handle all other requests by rendering the Angular application.
 */
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) =>
      response ? writeResponseToNodeResponse(response, res) : next(),
    )
    .catch(next);
});

if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = process.env['PORT'] || 4000;
  app.listen(port, (error) => {
    if (error) {
      throw error;
    }
    console.log(`Node Express server listening on http://localhost:${port}`);
  });
}

export const reqHandler = createNodeRequestHandler(app);
