---
description: Retoma el trabajo desde donde quedó — muestra el último resumen de la bitácora + los pendientes actuales, y te orienta sobre qué hacer a continuación.
---

# Skill: checkpoint

Cuando esta skill se invoca, hacé lo siguiente en orden:

## 1. Leer el estado actual

Leé ambos archivos:
- `pendientes.md` — lista de tareas pendientes con prioridades
- La sección de bitácora en `.claude/projects/C--Users-Michael-Ferreira-GTA-gta-hub/memory/project-analizador-jira.md` — solo las últimas entradas del historial de cambios

## 2. Presentar el resumen al usuario

Mostrá un resumen estructurado con este formato:

```
## ¿Dónde quedamos?

**Último trabajo registrado:**
[últimas 2-3 entradas del historial de la bitácora]

---

## 🔴 Pendientes Críticos
[lista de ítems críticos sin tachar de pendientes.md]

## 🟡 Pendientes Importantes  
[lista de ítems importantes sin tachar]

## 🟢 Backlog
[primeros 3 ítems del backlog, con "... y N más" si hay muchos]
```

## 3. Preguntar cómo seguir

Al final del resumen, preguntá:
> ¿Por dónde arrancamos hoy? ¿Continuamos con algún pendiente o hay algo nuevo?

## 4. Si el usuario marca algo como hecho

Actualizá `pendientes.md` cambiando `- [ ]` por `- [x]` en el ítem correspondiente y agregá la fecha: `- [x] **Nombre** ✓ YYYY-MM-DD`.

## Notas
- No borres ítems completados, solo márcalos con [x].
- Si el usuario agrega un nuevo pendiente, agregalo a la sección correcta según prioridad.
- Podés sugerir mover ítems entre prioridades si el contexto cambió.
