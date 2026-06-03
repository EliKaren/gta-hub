import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express from 'express';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const browserDistFolder = join(import.meta.dirname, '../browser');
const app = express();
const angularApp = new AngularNodeAppEngine();

app.use(express.json({ limit: '5mb' }));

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
const BASE_VALIDA = `"Todas [PAÍS]" (ej: "Todas UY", "Todas AR") = todas las bases de ese país → VÁLIDO, no es dato faltante.`;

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
};

function detectTicketType(ticket: any): string {
  const f = ticket.fields;
  const text = [
    f.summary || '',
    typeof f.description === 'string' ? f.description : adfToText(f.description),
  ].join(' ').toLowerCase();

  if (/ccasa|cr[eé]dito de la casa/.test(text)) return 'ccasa';
  if (/factura electr[oó]nica|cfe|comprobante fiscal electr[oó]nico/.test(text)) return 'factura_electronica';
  if (/sysadmin|copia de base|migraci[oó]n de base|habilitaci[oó]n de be|purgado/.test(text)) return 'sysadmin';
  if (/sumarizaci[oó]n|diferencias.*ventas|ventas.*diferencias/.test(text)) return 'sumarizaciones';
  if (/club de promoci[oó]n|club promoci[oó]n|promoci[oó]n no aplica|no arma promoci[oó]n/.test(text)) return 'club_promociones';
  if (/super en casa|administrador en casa|app en casa/.test(text)) return 'super_en_casa';
  if (/base de datos|modificar dato|servicio rest|par[aá]metro.*bd/.test(text)) return 'bases_datos';
  if (/compra simple/.test(text)) return 'compra_simple';
  if (/backend|back end|colector|inventario|proveedor|conciliaci[oó]n|exportaci[oó]n|partici[oó]n/.test(text)) return 'backend';
  if (/caja|ipos|selfcheckout|pinpad|scanner|balanza|launcher|impresora|terminal remota/.test(text)) return 'caja';
  return 'general';
}

// --- Build GTA/SN3 analysis prompt ---
function buildItilPrompt(ticket: any, attachmentTexts = ''): string {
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
Prioridades: Bloqueadora (caja sin funcionar) > Crítica (func. crítica sin workaround) > Mayor (pérdida func.) > Menor (workaround disponible) > Trivial > TBD.
Flujo: Pendiente Asignar → Asignado → En Análisis → [Resuelto | Derivado | Devuelto]
GTA atiende: Caja, BackEnd, Bases de Datos, App en Casa, Club de Promociones, Compra Simple, Consultas.
${BASE_VALIDA}

=== TICKET: ${ticket.key} ===
Título: ${f.summary}
Tipo: ${f.issuetype?.name || 'N/A'}
Estado: ${f.status?.name || 'N/A'}
Prioridad: ${f.priority?.name || 'TBD'}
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
Comentario listo para copiar. Profesional y auditable. Diferenciá hechos de hipótesis.`;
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
  console.log(`[jira/search] jiraUrl=${jiraUrl} nextPageToken=${!!incomingToken}`);
  if (!jiraUrl || !email || !token) {
    res.status(400).json({ error: 'Credenciales de Jira requeridas' });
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
    const issueFields = 'summary,status,priority,issuetype,assignee,reporter,created,updated,description,comment,attachment';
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

  const prompt = buildItilPrompt(ticket, attachmentTexts);

  let errorOutput = '';

  const proc = spawn('claude', ['-p'], {
    shell: true,
    timeout: 120000,
    stdio: ['pipe', 'pipe', 'pipe']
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
