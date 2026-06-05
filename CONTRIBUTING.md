# Guía para desarrolladores — GTA Hub

Este documento explica cómo crear nuevas herramientas compatibles con el hub para que el equipo GTA pueda contribuir sin romper la arquitectura existente.

---

## Stack tecnológico

Todas las herramientas nuevas deben usar el mismo stack. No introducir otros frameworks.

| Capa | Tecnología | Versión |
|------|-----------|---------|
| Frontend | **Angular** (Standalone Components + Signals) | 21.2 |
| Backend | **Express.js** (integrado en el SSR de Angular) | 5.x |
| Lenguaje | **TypeScript** en toda la base de código | 5.9 |
| Estilos | **SCSS** (un archivo por componente) | — |
| HTTP reactivo | **RxJS** (Observables en servicios) | 7.8 |
| Runtime | **Node.js** | 20 LTS |

> No usar React, Vue, jQuery ni ningún otro framework. El hub tiene una arquitectura uniforme: cambiarla en una herramienta rompería el build.

---

## Prerrequisitos para el entorno local

```bash
# 1. Node.js 20 LTS
node -v   # debe decir v20.x.x

# 2. Angular CLI global
npm install -g @angular/cli@21

# 3. Clonar el repo e instalar dependencias
git clone <url-del-repo>
cd gta-hub
npm install

# 4. Levantar en modo desarrollo (frontend + backend en paralelo)
npm run dev
# → Frontend: http://localhost:4200
# → API:      http://localhost:4000/api
```

---

## Estructura del proyecto (lo relevante)

```
gta-hub/
├── src/
│   ├── server.ts                      ← Express: acá van las rutas /api/
│   └── app/
│       ├── pages/
│       │   ├── home/                  ← Grid del inicio (acá se registra tu herramienta)
│       │   ├── analizador-jira/       ← Herramienta existente (usala de referencia)
│       │   └── [tu-herramienta]/      ← Acá creás tu componente
│       ├── services/
│       │   ├── jira.service.ts        ← Servicio de Jira (reutilizable)
│       │   └── [tu-servicio].service.ts
│       └── components/
│           ├── modal/                 ← Modal genérico reutilizable
│           ├── header/                ← Header global (no tocar)
│           └── tool-card/             ← Tarjeta del home (no tocar)
├── status-filters.json                ← Config Kanban (editable sin código)
└── Dockerfile                         ← Multi-stage build (no tocar)
```

---

## Cómo crear una nueva herramienta: paso a paso

### Paso 1 — Crear el componente Angular

```bash
cd gta-hub
ng generate component pages/mi-herramienta --standalone
```

Esto genera 4 archivos en `src/app/pages/mi-herramienta/`:
- `mi-herramienta.ts` — lógica del componente
- `mi-herramienta.html` — template HTML
- `mi-herramienta.scss` — estilos (solo afecta este componente)
- `mi-herramienta.spec.ts` — tests (opcional pero bienvenido)

### Paso 2 — Registrar la herramienta en el Home

Abrí `src/app/pages/home/home.ts` y agregá tu herramienta al array `tools`:

```typescript
tools = [
  // ... herramientas existentes ...
  {
    id: 'mi-herramienta',          // identificador único, en kebab-case
    icon: '🔧',                    // emoji representativo
    title: 'Nombre de la herramienta',
    description: 'Qué hace en una oración corta.',
    badge: 'Nuevo',                // 'Activo' | 'Nuevo' | 'Próximamente'
    badgeType: 'new',              // 'active' | 'new' | 'soon'
    enabled: true                  // false = muestra "Próximamente" y no navega
  }
];
```

También importá tu componente en el mismo archivo:

```typescript
import { MiHerramientaComponent } from '../mi-herramienta/mi-herramienta';

// En el array imports del decorador @Component:
imports: [FormsModule, Header, ToolCardComponent, Modal, MiHerramientaComponent]
```

Y en `home.html`, renderizalo cuando esté activo:

```html
@if (activeTool === 'mi-herramienta') {
  <app-mi-herramienta />
}
```

### Paso 3 — Escribir el componente

Estructura mínima de un componente standalone:

```typescript
// mi-herramienta.ts
import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'app-mi-herramienta',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './mi-herramienta.html',
  styleUrl: './mi-herramienta.scss'
})
export class MiHerramientaComponent {
  loading = false;
  resultado: any = null;
  error = '';

  async ejecutar() {
    this.loading = true;
    try {
      const res = await fetch('/api/mi-herramienta/accion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ param: 'valor' })
      });
      this.resultado = await res.json();
    } catch (e) {
      this.error = 'Error al ejecutar la acción.';
    } finally {
      this.loading = false;
    }
  }
}
```

### Paso 4 — Agregar rutas en el backend

Abrí `src/server.ts` y agregá tus rutas **antes** del bloque de Angular SSR (buscá el comentario `// Serve static files`):

```typescript
// ── Mi Herramienta ──────────────────────────────────────────────
app.post('/api/mi-herramienta/accion', async (req, res) => {
  const { param } = req.body;

  if (!param) {
    return res.status(400).json({ error: 'Falta el parámetro.' });
  }

  try {
    // Tu lógica acá (llamadas a APIs externas, BD, etc.)
    const resultado = { ok: true, dato: param };
    res.json(resultado);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
```

---

## Patrones importantes que debés seguir

### HTTP desde el frontend

Usá `fetch` nativo o el `HttpClient` de Angular via un servicio. **Nunca** pongas URLs absolutas hardcodeadas: el backend y el frontend corren en el mismo origen.

```typescript
// Correcto
const res = await fetch('/api/mi-herramienta/accion', { ... });

// Incorrecto
const res = await fetch('http://localhost:4000/api/mi-herramienta/accion', { ... });
```

### Credenciales y secretos

- **Nunca** guardes tokens, contraseñas ni API keys en el código fuente.
- Los secretos van en variables de entorno (`process.env.MI_TOKEN`), configuradas en K8s Secrets.
- Si la herramienta necesita credenciales del usuario, pedílas en la UI y pasálas en el body del request. No las guardes en `localStorage`.

### Manejo de errores

Siempre devolvé errores con status HTTP apropiado y un objeto `{ error: string }`:

```typescript
// Backend
res.status(400).json({ error: 'Descripción del problema.' });

// Frontend — mostrálo al usuario, no lo silencies
this.error = data.error || 'Error desconocido.';
```

### Estilos

- Cada componente tiene su propio `.scss`. No escribas en el del vecino.
- Para variables globales de color, tipografía o espaciado, usá lo que ya está en `src/styles.scss`.
- Seguí el esquema visual existente: fondo oscuro (`#0f1117`), acentos en azul/violeta, tarjetas con bordes sutiles.

### Servicios Angular (si hacés muchas llamadas a la misma API)

Si tu herramienta tiene más de 2-3 tipos de llamadas, extraé la lógica a un servicio:

```typescript
// src/app/services/mi-herramienta.service.ts
import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class MiHerramientaService {
  constructor(private http: HttpClient) {}

  ejecutarAccion(param: string): Observable<any> {
    return this.http.post('/api/mi-herramienta/accion', { param });
  }
}
```

### Almacenamiento local

| Storage | Cuándo usarlo |
|---------|--------------|
| `sessionStorage` | Configuraciones que deben borrarse al cerrar el tab (ej: credenciales de sesión) |
| `localStorage` | Datos que el usuario quiere que persistan entre sesiones (ej: análisis guardados) |

Namespaceá siempre tus claves para no pisarte con otras herramientas:
```typescript
localStorage.setItem('gta-mi-herramienta-config', JSON.stringify(config));
```

---

## Reutilizar lo que ya existe

Antes de construir algo desde cero, revisá si ya está implementado:

| Qué necesitás | Dónde está |
|--------------|-----------|
| Conectarse a Jira (buscar, detalle, comentarios) | `src/app/services/jira.service.ts` |
| Streaming de análisis con Claude | `src/app/services/claude.service.ts` |
| Modal genérico | `src/app/components/modal/` |
| Header global | `src/app/components/header/` |
| Tarjeta del home | `src/app/components/tool-card/` |
| Convertir ADF de Jira a texto | función `adfToText()` en `src/server.ts` |
| Protección SSRF para URLs externas | función `isValidJiraUrl()` en `src/server.ts` |

---

## Checklist antes de hacer PR

- [ ] El componente es **standalone** (sin NgModule)
- [ ] Está registrado en el array `tools` de `home.ts`
- [ ] Las rutas de backend empiezan con `/api/mi-herramienta/`
- [ ] No hay credenciales ni tokens en el código
- [ ] Los errores del backend devuelven `{ error: string }` con status HTTP correcto
- [ ] El componente muestra estado de carga (`loading`) y estado de error (`error`)
- [ ] Los estilos están en el `.scss` del componente, no en `styles.scss`
- [ ] `npm run build` termina sin errores antes del PR

---

## Comandos útiles

```bash
npm run dev          # Levanta todo en modo desarrollo (hot reload)
npm run build        # Build de producción (verifica que compila)
npm test             # Corre los tests (Vitest)

# Generar archivos nuevos con Angular CLI:
ng generate component pages/nombre --standalone
ng generate service services/nombre
```

---

## Preguntas frecuentes

**¿Puedo usar librerías externas?**
Sí, con criterio. Agregálas con `npm install` y asegurate de que sean compatibles con Angular 21. Evitá librerías grandes si Angular ya tiene la funcionalidad built-in (ejemplo: usá `DatePipe` en lugar de moment.js).

**¿Puedo conectarme a Jira desde mi herramienta?**
Sí. El `JiraService` ya existe y tiene los métodos de búsqueda, detalle y comentarios. Inyectálo en tu componente directamente.

**¿Puedo usar Claude (IA) en mi herramienta?**
Sí. El backend ya ejecuta el CLI de Claude (`claude -p`). Podés agregar una ruta en `server.ts` que construya un prompt y lo ejecute, o reutilizar el `ClaudeService` del frontend si el streaming ya te sirve.

**¿Cómo agrego una variable de entorno?**
Declarala en `server.ts` con `process.env.MI_VAR` y documentala en la sección de K8s Secrets de `pendientes.md`. En local podés setearla en un archivo `.env` (que está en `.gitignore`).

---

## Referencia canónica

Para ver una herramienta completa implementada, estudiá:
- **Frontend:** `src/app/pages/analizador-jira/`
- **Backend:** rutas `/api/jira/*` y `/api/claude/analyze` en `src/server.ts`

Es el ejemplo más completo de cómo se construye una herramienta en este hub.
