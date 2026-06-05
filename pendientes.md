# Pendientes — Gestor de Procedimientos e Incidentes

> Actualizado: 2026-06-03
> Usá `/checkpoint` para retomar desde acá.

---

## 🔴 Crítico

- [ ] **Crear cuenta AgenteGTA en Jira** — cuenta de servicio con permisos de lectura sobre SN3 (y otros proyectos a futuro). No usar credenciales personales en producción.
- [ ] **Cuenta de Claude CLI para el servidor** — licencia propia instalada en el servidor de deploy. No usar la cuenta personal de Michael.
- [ ] **Deploy en Kubernetes** — ver sección "Lista para DevOps" más abajo.
- [ ] **Definir dominio interno** — ej: `gta-hub.scanntech.com` o similar. Publicar internamente para colegas de Scanntech.

---

## 🟡 Importante

- [ ] **Migrar integración de documentación de XWiki a SharePoint** — XWiki no puede leer contenido de páginas por permisos en su API REST. SharePoint vía Microsoft Graph API es la alternativa.
  - **Qué solicitar a IT/DevOps:** Azure App Registration con permiso `Sites.Read.All` (admin consent requerido). Pedir: `tenant_id`, `client_id` y `client_secret`.
  - El mapeo de tipos de ticket → secciones ya está en `XWIKI_PATH_MAP` (server.ts) y se reutilizará con SharePoint.
  - Cuando lleguen los datos, implementar en una sesión.

- [ ] **Filtro de fechas en Estadísticas** — campos Fecha inicio / Fecha fin + dropdown (Creación / Actualización / Devolución). Discutido, aprobado, pendiente de implementar.
- [ ] **Status Page pública/interna** — la pestaña 📋 Status ya está construida internamente. Queda pendiente exponerla al dominio interno para que colegas la consulten sin necesidad de credenciales.
- [ ] **`status-filters.json` inicial completo** — agregar más filtros útiles a medida que los clientes los pidan (actualmente tiene 5 filtros base).
- [ ] **Scroll en Estadísticas** — verificar que el scroll funcione correctamente en todos los navegadores luego del ajuste de `overflow`.

---

## 🟢 Backlog

- [ ] **Base de conocimiento editable desde la app** — Panel interno (restringido por permisos) donde GTA pueda agregar, editar y eliminar procedimientos sin tocar código. Los procedimientos se aplicarían automáticamente al analizar tickets según el tipo detectado. Reemplazaría el `GUIA_SECCIONES` hardcodeado en `server.ts`. Ideas de implementación: archivo JSON editable en el servidor, o integración con SharePoint (pendiente credenciales).

- [ ] Mostrar campos custom de Jira en la vista del ticket (País, Base, Empresa, Nº Caja) — requiere mapear IDs custom de la instancia de Scanntech.
- [ ] Exportar análisis ITIL a PDF o Word.
- [ ] Acción directa en Jira (comentar, cambiar estado) con autorización explícita del analista.
- [ ] Segunda herramienta del home: "Replicar configuraciones" en 28 bases Oracle/PostgreSQL.
- [ ] Expandir el Gestor a otros proyectos Jira más allá de SN3.

---

## 📋 Lista para DevOps (deploy en Kubernetes)

Llevar esta lista al equipo de infraestructura:

1. **Cuenta AgenteGTA** — crear en Jira
2. **Cuenta de servicio XWiki** — crear cuenta específica para el GTA Hub en `soportenivel3` con acceso de lectura. La autenticación via Basic Auth funciona sin TOTP (confirmado). Se necesita una cuenta dedicada para no exponer credenciales personales en producción. con permisos de solo lectura sobre los proyectos necesarios. Generar API Token.
2. **Cuenta Claude CLI** — instalar Claude Code CLI en el servidor con licencia propia. Autenticar con cuenta del equipo (no personal).
3. **Variables de entorno (K8s Secrets)**:
   ```
   JIRA_URL=https://scanntechuy.atlassian.net
   JIRA_EMAIL=agente-gta@scanntech.com
   JIRA_TOKEN=<token del AgenteGTA>
   PORT=4000
   NODE_ENV=production
   ```
4. **Dockerfile** — ya existe en el repo (`/Dockerfile`). Imagen base: `node:20-alpine`. Build en dos stages.
5. **Health check** — endpoint `/health` ya implementado. Responde `{ status: 'ok' }`.
6. **K8s resources** — Deployment + Service + Ingress con el dominio interno definido.
7. **`status-filters.json`** — montar como ConfigMap o incluir en la imagen. Define los filtros del Kanban disponibles.
