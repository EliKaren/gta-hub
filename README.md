# GTA Hub — Scanntech

Panel interno de herramientas para el equipo de Gestión Técnica de Aplicativos (GTA).
Generado con [Angular CLI](https://github.com/angular/angular-cli) version 21.2.6.

---

## ¿Qué es esto?

Una aplicación web Angular que centraliza herramientas internas del equipo GTA, permitiendo automatizar procedimientos operativos repetitivos sin intervención manual.

Cada herramienta vive como un módulo independiente dentro del hub. Agregar una nueva herramienta no requiere modificar el núcleo de la aplicación.

---

## Stack tecnológico

| Tecnología | Versión | Uso |
|---|---|---|
| Angular | 21.2.6 | Framework principal |
| TypeScript | Latest | Lenguaje base |
| SCSS | — | Estilos |
| Node.js | 24.14.1 | Entorno de ejecución |
| npm | 11.11.0 | Gestor de paquetes |
| Claude API | claude-sonnet-4-20250514 | Motor de IA para el chatbot |

---

## Requisitos previos

- Node.js 18+
- Angular CLI 21+

```bash
npm install -g @angular/cli
```

---

## Levantar el proyecto en desarrollo

```bash
# 1. Acceder a la carpeta
cd C:\Users\Michael Ferreira\GTA\gta-hub

# 2. Instalar dependencias
npm install

# 3. Levantar servidor de desarrollo
ng serve

# 4. Abrir en el browser
http://localhost:4200
```

La aplicación recarga automáticamente ante cualquier cambio en el código fuente.

---

## Build para producción

```bash
ng build
```

Los artefactos compilados se guardan en el directorio `dist/`. El build de producción optimiza la aplicación para performance.

---

## Tests

```bash
# Unit tests con Vitest
ng test

# End-to-end tests
ng e2e
```

---

## Scaffolding de componentes

```bash
# Generar un nuevo componente
ng generate component nombre-componente

# Ver todos los esquemas disponibles
ng generate --help
```

---

## Estructura del proyecto

```
src/app/
├── components/
│   ├── header/          → Header global del hub
│   ├── tool-card/       → Tarjeta de cada herramienta
│   └── modal/           → Modal reutilizable para todas las herramientas
├── pages/
│   └── home/            → Página principal con el grid de herramientas
└── tools/
    └── chatbot-pdv/     → Módulo: Asistente PDV
```

---

## Herramientas disponibles

### ✅ Asistente PDV
Chatbot que responde consultas sobre configuraciones de puntos de venta y cajas.
- Basado en Claude API (claude-sonnet-4-20250514)
- Base de conocimiento: TXT de configuraciones interno
- Audiencia: equipo de recepción de reclamos
- Estado: UI completa — pendiente API Key empresarial

### ⏳ Replicar configuraciones
Herramienta para replicar parámetros en las 28 bases Oracle y PostgreSQL desde una sola pantalla.
- Sin IA, lógica determinista
- Estado: pendiente de desarrollo

---

## Cómo agregar una nueva herramienta

### Paso 1 — Generar el componente

```bash
npx ng generate component tools/nombre-herramienta --standalone
```

### Paso 2 — Agregar la tarjeta en `home.ts`

```typescript
{
  id: 'nombre-herramienta',
  icon: '🔧',
  title: 'Nombre visible',
  description: 'Descripción breve de qué hace.',
  badge: 'Activo',
  badgeType: 'active' as 'active',
  enabled: true
}
```

### Paso 3 — Importar el componente en `home.ts`

```typescript
import { NombreHerramienta } from '../../tools/nombre-herramienta/nombre-herramienta';

// Agregarlo en imports del decorador
imports: [..., NombreHerramienta]
```

### Paso 4 — Renderizarlo en `home.html`

```html
@if (activeTool === 'nombre-herramienta') {
  <app-nombre-herramienta />
}
```

Listo. La herramienta aparece automáticamente en el hub.

---

## Configuración de la API Key (Chatbot PDV)

La API Key de Anthropic se ingresa directamente desde la interfaz del chatbot.
No se almacena en ningún archivo del proyecto.

Cuando la empresa habilite la API Key oficial, se puede configurar como variable de entorno:

```typescript
// src/environments/environment.ts
export const environment = {
  anthropicApiKey: 'sk-ant-...'
};
```

---

## Pendientes

- [ ] Gestionar API Key empresarial de Anthropic
- [ ] Construir TXT de configuraciones de PDV
- [ ] Integrar TXT en el system prompt del chatbot
- [ ] Desarrollar módulo de replicación de bases de datos
- [ ] Publicar en servidor interno para acceso del equipo
- [ ] Agregar autenticación básica

---

## Objetivos por Q

### Q actual
- [x] Chatbot PDV — UI completa
- [ ] Chatbot PDV — Conectado a API con TXT de configuraciones

### Próximo Q
- [ ] Módulo replicación de bases de datos
- [ ] Publicación interna del hub

---

## Decisiones técnicas

**¿Por qué Angular?**
Las aplicaciones internas de Scanntech usan Angular. Se eligió para mantener consistencia visual y técnica con el ecosistema existente.

**¿Por qué un hub en lugar de apps separadas?**
Centralizar las herramientas reduce fricción operativa. El equipo accede desde un solo lugar sin recordar múltiples URLs.

**¿Por qué no usar CrewAI u orquestadores complejos?**
El volumen y la naturaleza de los procedimientos no justifica la complejidad. Se prioriza simplicidad y mantenibilidad sobre sofisticación técnica.

**¿Por qué Claude API y no un modelo local?**
La precisión al responder sobre documentación específica es crítica. Los modelos locales no ofrecen la misma calidad para este caso de uso.

---

## Recursos adicionales

- [Angular CLI Overview](https://angular.dev/tools/cli)
- [Angular Documentation](https://angular.dev)
- [Claude API Documentation](https://docs.anthropic.com)

---

## Contacto y mantenimiento

Mantenedor: Michael Ferreira — Equipo GTA, Scanntech