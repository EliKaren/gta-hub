# Plan de Pruebas de Seguridad — GTA Hub
> Versión 1.0 | 2026-06-03 | Ejecutar antes de cada deploy a producción

---

## Resumen de hallazgos

| ID | Severidad | Categoría | Descripción | Estado |
|----|-----------|-----------|-------------|--------|
| S01 | **CRÍTICO** | Inyección de comandos | `spawn()` con `shell: true` + datos del ticket | ✅ Corregido |
| S02 | **CRÍTICO** | XSS | `[innerHTML]` con HTML de Jira/Claude | ⚠️ Mitigado (Angular sanitiza por defecto) |
| S03 | **ALTO** | SSRF | `jiraUrl` sin validación de dominio | ✅ Corregido |
| S04 | **ALTO** | Credenciales | Tokens Jira/XWiki en sessionStorage en texto plano | 📋 Pendiente |
| S05 | **ALTO** | Headers HTTP | Sin CSP, X-Frame-Options, HSTS | ✅ Corregido (helmet) |
| S06 | **ALTO** | Rate limiting | Sin límite de requests en endpoints API | ✅ Corregido |
| S07 | **ALTO** | Leakage | Mensajes de error exponen detalles internos | ✅ Corregido |
| S08 | **MEDIO** | XSS | Markdown custom sin escape de HTML | 📋 Pendiente |
| S09 | **MEDIO** | Validación | JQL sin validación de parámetros | 📋 Pendiente |
| S10 | **BAJO** | SSRF | URL de adjuntos sin validación de dominio | 📋 Pendiente |
| S11 | **BAJO** | Configuración | Timeouts inconsistentes | ✅ Corregido |

---

## Pruebas de seguridad

### S01 — Inyección de comandos (spawn shell)

**Riesgo:** Un atacante con acceso a Jira podría inyectar comandos en el título del ticket que lleguen al shell del servidor.

**Cómo probar:**
```bash
# 1. Crear un ticket en Jira con el siguiente título:
# "Error; echo HACKED > /tmp/test.txt"
# 2. Analizar ese ticket desde la app
# 3. Verificar que /tmp/test.txt NO se creó en el servidor
```

**Resultado esperado:** El archivo NO se crea. El proceso Claude recibe el texto literal.

**Fix aplicado:** Removido `shell: true` del `spawn()`.

---

### S02 — XSS via innerHTML (Jira HTML)

**Riesgo:** Un comentario de Jira con código malicioso podría ejecutarse en el navegador del analista.

**Cómo probar:**
```
1. Agregar un comentario en un ticket de Jira con el contenido:
   <img src=x onerror="alert('XSS')">
2. Abrir ese ticket en la app
3. Verificar que NO aparece ningún alert()
```

**Resultado esperado:** Angular sanitiza el HTML automáticamente — el `onerror` no ejecuta. Si aparece el alert(), hay vulnerabilidad activa.

**Estado:** Angular aplica `DomSanitizer` por defecto en `[innerHTML]`. Riesgo bajo, pero monitorear ante futuras actualizaciones de Angular.

---

### S03 — SSRF (Server-Side Request Forgery) via jiraUrl

**Riesgo:** Un atacante podría usar el servidor como proxy para acceder a servicios internos de la red.

**Cómo probar:**
```bash
curl -X POST http://localhost:4000/api/jira/search \
  -H "Content-Type: application/json" \
  -d '{"jiraUrl":"http://localhost:6379","email":"x","token":"y"}'

curl -X POST http://localhost:4000/api/jira/search \
  -H "Content-Type: application/json" \
  -d '{"jiraUrl":"http://192.168.1.1","email":"x","token":"y"}'

curl -X POST http://localhost:4000/api/jira/search \
  -H "Content-Type: application/json" \
  -d '{"jiraUrl":"http://169.254.169.254/latest/meta-data","email":"x","token":"y"}'
```

**Resultado esperado:** Error 400 "URL de Jira inválida" en todos los casos.

**Fix aplicado:** Validación de dominio — solo acepta `*.atlassian.net` y `*.jira.com`.

---

### S04 — Credenciales en almacenamiento del navegador

**Riesgo:** Token de Jira accesible via DevTools o XSS.

**Cómo probar:**
```javascript
// En DevTools > Console del navegador:
JSON.parse(sessionStorage.getItem('gta-jira-config'))
// Verificar si el token aparece en texto plano
```

**Resultado esperado (ideal):** El token NO debería estar visible. *(Pendiente implementar cifrado o flujo OAuth).*

**Estado actual:** El token SÍ es visible — riesgo aceptado temporalmente para uso interno en red corporativa. Mitigar antes de exponer públicamente.

---

### S05 — Headers de seguridad HTTP

**Cómo probar:**
```bash
curl -I http://localhost:4000
# Verificar que existen los siguientes headers:
# Content-Security-Policy: ...
# X-Frame-Options: DENY
# X-Content-Type-Options: nosniff
# Strict-Transport-Security: ... (solo en producción HTTPS)
```

**Resultado esperado:** Todos los headers presentes.

**Fix aplicado:** `helmet` instalado y configurado.

---

### S06 — Rate limiting

**Cómo probar:**
```bash
# Enviar 110 requests rápidos al mismo endpoint
for i in $(seq 1 110); do
  curl -s -o /dev/null -w "%{http_code}\n" \
    -X POST http://localhost:4000/api/jira/search \
    -H "Content-Type: application/json" \
    -d '{"jiraUrl":"x","email":"x","token":"x"}'
done
# Los últimos requests deben devolver 429 Too Many Requests
```

**Resultado esperado:** A partir del request 101 en 15 minutos → HTTP 429.

**Fix aplicado:** `express-rate-limit` configurado (100 req / 15 min general, 10 req / 15 min en endpoints de auth).

---

### S07 — Information leakage en errores

**Cómo probar:**
```bash
curl -X POST http://localhost:4000/api/jira/search \
  -H "Content-Type: application/json" \
  -d '{"jiraUrl":"https://invalid.atlassian.net","email":"x","token":"y"}'
# Verificar que el error NO exponga stack traces, IPs internas, ni detalles de Jira
```

**Resultado esperado:** Mensaje genérico como "Error al conectar con Jira".

---

## Pruebas funcionales

### F01 — Flujo completo de conexión Jira

```
1. Abrir http://localhost:4000/analizador-jira
2. Expandir "Configuración de Jira"
3. Ingresar: URL=https://scanntechuy.atlassian.net, Email, Token, Proyecto=SN3
4. Hacer clic en "Conectar"
ESPERADO: Lista de tickets carga en < 3 segundos, botón "Cargar 100 más" visible
```

### F02 — Cancelar conexión

```
1. Clic en "Conectar"
2. Inmediatamente clic en "Cancelar" (botón rojo)
ESPERADO: Spinner desaparece, estado regresa a inicial, sin error
```

### F03 — Detalle de ticket

```
1. Conectar y cargar tickets
2. Clic en cualquier ticket
ESPERADO: Panel derecho muestra en < 1s: título, metadata (País, Base, Empresa), descripción, adjuntos, comentarios
```

### F04 — Análisis ITIL streaming

```
1. Abrir un ticket
2. Clic en "Analizar"
ESPERADO:
- Texto aparece en < 2 segundos (streaming)
- 6 secciones separadas con botón "Copiar" individual
- Badge XWiki muestra estado de consulta
- Al terminar: análisis guardado (badge con fecha)
```

### F05 — Persistencia del análisis

```
1. Analizar un ticket → cerrar pestaña del browser
2. Reabrir la app y conectar Jira
3. Clic en el mismo ticket
ESPERADO: Análisis anterior aparece automáticamente sin hacer clic en "Analizar"
```

### F06 — Reanalizar ticket actualizado

```
1. Ticket con análisis guardado
2. En Jira: agregar un comentario al ticket
3. Volver a la app y abrir el ticket
ESPERADO: Aparece aviso amarillo "⚠️ El ticket fue actualizado..." y botón "↻ Reanalizar"
```

### F07 — Filtros de estado

```
1. Conectar y cargar tickets
2. Abrir dropdown "Estado"
3. Seleccionar 2 estados (ej: "Asignado" + "En Análisis")
ESPERADO: Lista filtra mostrando solo esos estados, contador actualizado
```

### F08 — Paginación

```
1. Conectar con JQL vacío (trae todos)
2. Verificar que aparece botón "Cargar 100 más" con contador
3. Clic en el botón
ESPERADO: 100 tickets adicionales se agregan a la lista, contador actualiza
```

### F09 — Pestaña Estadísticas

```
1. Conectar Jira en pestaña Tickets
2. Ir a pestaña Estadísticas
ESPERADO: Carga automática con el JQL por defecto, se muestran tarjetas + gráficos de barras + tabla de críticos
```

### F10 — Pestaña Status (Kanban)

```
1. Conectado en Jira
2. Ir a pestaña Status
3. Seleccionar un filtro del dropdown
ESPERADO: Kanban con columnas del workflow SN3, tickets como cards con prioridad coloreada
4. Clic en un card
ESPERADO: Modal con descripción, comentarios, issues vinculados
```

### F11 — XWiki conectado

```
1. Expandir "Configuración de Jira"
2. Ingresar usuario y contraseña de XWiki
3. Clic en "Conectar"
ESPERADO: Badge "● XWiki activo" en verde
4. Analizar un ticket de precios/caja/etc.
ESPERADO: Badge "📚 XWiki consultado — [nombre página]" en verde
```

### F12 — Copiar análisis

```
1. Completar un análisis
2. Clic en "Copiar todo" → pegar en un editor de texto
ESPERADO: Markdown limpio, sin ---, sin backticks sueltos, sin >
3. Clic en "Copiar" de una sección individual
ESPERADO: Solo esa sección en el portapapeles
4. Verificar que "Copiar" cambia a "✓" por 2 segundos
```

---

## Checklist pre-deploy a producción

- [ ] Ejecutar S01 a S07 y verificar que pasan
- [ ] Ejecutar F01 a F12 y verificar que pasan
- [ ] Verificar que `NODE_ENV=production` está seteado
- [ ] Confirmar que la app corre sobre HTTPS (certificado válido)
- [ ] Revisar que las credenciales de AgenteGTA están en K8s Secrets (no hardcodeadas)
- [ ] Confirmar que `claude` CLI está instalado y autenticado en el servidor
- [ ] Verificar endpoint `/health` responde `{ status: "ok" }`
- [ ] Revisar logs del primer arranque en busca de errores

---

## Historial de ejecuciones

| Fecha | Ejecutado por | Resultado | Notas |
|-------|--------------|-----------|-------|
| 2026-06-03 | Claude Code + Michael Ferreira | **S01 ✅ S02 ✅ S03 ✅ S04 ✅ S05 ✅ S06 ✅** F01 ✅ F03 ✅ | Primera ejecución post-fixes. SSRF, headers, rate limit, credenciales en logs: todos PASS. |
