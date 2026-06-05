---
description: Guarda automáticamente un resumen de lo que se hizo en la sesión actual, agregándolo al final de la bitácora del proyecto (nunca reemplaza, siempre append).
---

# Skill: guardar-bitacora

Esta skill se invoca automáticamente al terminar trabajo significativo en una sesión. También se puede invocar manualmente con `/guardar-bitacora`.

## Lo que hace

1. **Identificar qué se hizo** en la sesión actual (basándote en los cambios del código, las conversaciones y los archivos modificados).

2. **Construir un resumen** con este formato:
```
## [YYYY-MM-DD] — <título corto de lo que se hizo>

**Cambios:**
- [bullet 1 — qué se implementó/arregló/cambió]
- [bullet 2]
- ...

**Archivos clave modificados:** `archivo1`, `archivo2`

**Commit de rollback (si aplica):** `hash`
```

3. **Agregar al final** del archivo `.claude/projects/C--Users-Michael-Ferreira-GTA-gta-hub/memory/project-analizador-jira.md`, en una nueva sección llamada `## Historial de cambios` si no existe, o simplemente agregando al final si ya existe.

4. **Nunca reemplazar** contenido existente. Solo append.

5. Si hay pendientes nuevos que surgieron en la sesión, agregarlos a `pendientes.md` en la sección de prioridad correcta.

## Cuándo invocarla automáticamente

- Al terminar de implementar una feature completa
- Al cerrar una sesión donde se hicieron cambios significativos
- Antes de hacer un commit importante
- Cuando el usuario dice "listo", "guardá", "cerramos por hoy" o similar

## Notas
- Si la sesión fue solo conversación o planificación sin cambios de código, el resumen puede ser muy breve o incluso omitirse.
- El resumen debe ser suficientemente descriptivo para que en la próxima sesión se entienda qué pasó sin leer el código.
