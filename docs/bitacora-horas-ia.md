# Bitacora de horas de IA

**Proyecto:** Problema 1 - No-show: agenda ambulatoria  
**Plazo de entrega:** `2026-12-22 23:59` hora de Chile

## Registro de sesiones

| Sesión | Fecha | Tramo horario | Minutos efectivos | Fase / Rol | Archivos creados o modificados | Uso de IA y supervisión humana | Validación ejecutada |
|---|---|---|---:|---|---|---|---|
| Sesión 1 | 2026-12-16 | 09:00-10:00 | 60 | Fase 0 / Arquitectura/Backend | Ninguno modificado | Uso de IA para comparar los 6 desafios, analizar el paquete de datos y estructurar roles y plan de batalla; el criterio y alcance fueron supervisados y validados por una persona humana. | Revisión manual de `agenda.csv`, `lista_espera.csv`, `centros.csv`, `historial_asistencia.csv`, `ejemplos_aceptacion.json` y `CODIGOS_N231.md`. |
| Sesión 2 | 2026-12-16 | 10:00-11:30 | 90 | Fase 0 / Documentación | `docs/especificacion-problema-1.md` | Uso de IA para redactar la especificación del problema; el contenido fue revisado, corregido y aprobado mediante supervisión humana. | Revisión manual de requisitos, alcance y consistencia con el paquete de datos. |
| Sesión 3 | 2026-12-16 | 21:19-22:19 | 60 | Fase 0 / Arquitectura/Backend | `docs/adr-001-arquitectura-datos.md` | Uso de IA para definir el ADR de arquitectura y datos; la decisión de stack, modelo, reglas críticas, seguridad y escalabilidad fue revisada y aprobada mediante supervisión humana. | Revisión manual de requisitos del ADR, consistencia del modelo, reglas R1-R7/CA1-CA5 y formato Markdown. |
| Sesión 4 | 2026-12-16 | 21:20-21:50 | 30 | Fase 1 / Arquitectura/Backend | `package.json` | Uso de IA para configurar scripts, dependencias y metadatos del proyecto Node.js/TypeScript; la configuración fue revisada y aprobada mediante supervisión humana. | Validación JSON, revisión de scripts requeridos y comprobación de dependencias y dependencias de desarrollo. |
| Sesión 5 | 2026-12-16 | 21:21-21:51 | 30 | Fase 1 / Arquitectura/Backend | `tsconfig.json` | Uso de IA para configurar las opciones estrictas de TypeScript sin `any`; la configuración fue revisada y aprobada mediante supervisión humana. | Validación JSON y comprobación de opciones, inclusiones y exclusiones requeridas. |
| Sesión 6 | 2026-12-16 | 21:25-21:55 | 30 | Fase 1 / Arquitectura/Backend | `docker-compose.yml` | Uso de IA para configurar PostgreSQL en Docker Compose con valores por defecto locales de desarrollo; la configuración y los límites de credenciales fueron revisados por una persona. | `docker compose config -q`; el chequeo `docker ps` inicial no pudo conectarse porque Docker Desktop no estaba disponible. |
| Sesión 7 | 2026-12-16 | 21:27-21:57 | 30 | Fase 1 / Arquitectura/Backend | `prisma/schema.prisma` | Uso de IA para definir enums, modelos relacionales, relaciones e índices; el esquema fue revisado por una persona y no incluye credenciales en código. | Validación estática de sintaxis y campos requeridos; `npx prisma validate` no se ejecutó porque no hay `node_modules` ni Prisma instalado y no se instalaron dependencias innecesarias. |
| Sesión 8 | 2026-12-16 | 21:29-22:19 | 50 | Fase 1 / Arquitectura/Backend | `prisma/seed.ts` | Uso de IA para implementar una carga idempotente y validada de CSV, con creación de relaciones y códigos de especialidad; el código fue revisado bajo supervisión humana y no contiene `any`. | Verificación estática de TypeScript, parsing CSV, validaciones de campos y estrategia idempotente. No se ejecutó contra una BD viva: faltan dependencias instaladas, contenedor PostgreSQL activo y los CSV del paquete en el workspace. |
| Sesión 9 | 2026-12-16 | 21:32-22:02 | 30 | Fase 2 / Arquitectura/Backend | `src/domain/noshowEngine.ts` | Uso de IA para implementar funciones puras de transiciones, elegibilidad, ofertas inmutables y riesgo de inasistencia; revisión humana de reglas y resultados tipados, sin `any`. | Verificación estructural con Node de funciones exportadas, reglas R1-R7/CA1-CA5, ausencia de `any` y actualización de bitácora; `git diff --check`. |
| Sesión 10 | 2026-12-16 | 21:35-22:05 | 30 | Fase 2 / QA | `tests/noshowEngine.test.ts` (y ajuste CA2 en `src/domain/noshowEngine.ts`, autorizado por el usuario) | Uso de IA para cubrir reglas CA1-CA5 y casos CIT-0068/CIT-0088; se corrigió el avance de candidato después de rechazo, con revisión humana. | `node --test tests/noshowEngine.test.ts`; `git diff --check`. |
| Sesión 11 | 2026-12-16 | 21:37-22:07 | 30 | Fase 3 / Arquitectura/Backend | `src/application/noshowService.ts` | Uso de IA para integrar el motor de dominio con repositorio en memoria tipado y reloj inyectable; revisión humana de transiciones, ofertas append-only y métricas. | `git diff --check` y verificación con Node `stripTypeScriptTypes` de exports y flujo de estados, ofertas/rechazo, riesgo y métricas. |
| Sesión 12 | 2026-12-16 | 21:40-22:10 | 30 | Fase 3 / Arquitectura/Backend | `src/api/server.ts` | Uso de IA para exponer el flujo No-show mediante endpoints HTTP tipados; revisión humana de validación de entradas, errores seguros y dependencias inyectables. | `git diff --check` y verificación Node con `stripTypeScriptTypes` y servidor efímero en puerto `0`, incluyendo `/health`, `/citas`, cambio de estado, `400` por entrada inválida y `/metricas`. |
| Sesión 13 | 2026-12-16 | 21:43-22:13 | 30 | Fase 3 / UX/UI | `src/ui/index.html` | Uso de IA para crear una interfaz accesible de agenda, lista de espera, ofertas y métricas, conectada a la API; revisión humana de textos claros, seguridad del DOM y ausencia de login o mensajería real. | Verificación Node de estructura HTML, rutas de API, etiquetas de estado textuales, códigos N°231, ausencia de `any` y sintaxis del JavaScript inline; `git diff --check`. |
| Sesión 14 | 2026-12-16 | 21:46-22:16 | 30 | Fase 3 / Arquitectura/Backend | `src/api/server.ts` | Uso de IA para servir la interfaz desde el mismo servidor con resolución de ruta confinada a `src/ui`; revisión humana de compatibilidad con las rutas JSON y manejo seguro de errores. | Verificación con Node `stripTypeScriptTypes` en servidor efímero: `GET /` y `/ui` devuelven HTML 200, `/health` mantiene JSON 200; ausencia de `any` y `git diff --check`. |
| Sesión 15 | 2026-12-16 | 21:47-22:17 | 30 | Fase 3 / Arquitectura/Backend | `src/infrastructure/packageLoader.ts` | Uso de IA para implementar parsers CSV tipados y validación del paquete; revisión humana de encabezados, reglas de dominio, resultados explícitos y errores sin rutas sensibles. | `git diff --check` y verificación Node `stripTypeScriptTypes` de parseo CSV válido, rechazo de encabezados/filas inválidas y diagnóstico controlado ante directorio sin archivos. |
| Sesión 16 | 2026-12-16 | 21:51-22:21 | 30 | Fase 4 / Arquitectura/Backend | `src/api/server.ts` | Uso de IA para integrar la carga opcional del paquete CSV al servidor; revisión humana de la hidratación del repositorio, fallback en memoria y ausencia de rutas locales en respuestas. | `git diff --check` y verificación Node `stripTypeScriptTypes` en servidor efímero: `packageLoaded: false` con directorio vacío y `packageLoaded: true` con `/citas` hidratado desde CSV; ausencia de `any`. |
| Sesión 17 | 2026-12-16 | 21:53-22:23 | 30 | Fase 4 / Documentación | `README.md` | Uso de IA para documentar alcance, arquitectura, normativa, ejecución y trazabilidad; contenido y comandos revisados mediante supervisión humana, sin incluir credenciales. | `git diff --check` y verificación Node de secciones, referencias requeridas, ausencia de `any` y secretos, y totales de bitácora. |
| Sesión 18 | 2026-12-16 | 22:01-22:31 | 30 | Fase 4 / Arquitectura/Backend | `.gitignore`, `docs/bitacora-horas-ia.md` | Uso de IA para excluir dependencias, compilados, variables locales y datos del paquete del control de versiones; revisión humana de los patrones para evitar seguimiento de datos locales. | `git diff --check`, comprobación de que `data/` dejó de aparecer sin seguimiento y `node --test tests/noshowEngine.test.ts`. |
| Sesión 19 | 2026-12-16 | 22:02-22:32 | 30 | Fase 4 / QA | `docs/bitacora-horas-ia.md` | Uso de IA para verificar la preparación de los CSV mediante `packageLoader.ts`; supervisión humana de la ruta local y del diagnóstico sin exponer datos del paquete. | `NOSHOW_PACKAGE_DIR` resuelta y heredada por Node; se encontraron los cuatro CSV, pero `loadPackageFromDirectory` devolvió `INVALID_CSV` en `centros.csv` (datos territoriales inválidos). Paquete aún no listo para entrega; `git diff --check`. |
| Sesión 20 | 2026-12-16 | 22:04-22:34 | 30 | Fase 4 / Arquitectura/Backend | `src/infrastructure/packageLoader.ts`, `docs/bitacora-horas-ia.md` | Uso de IA para ajustar validaciones a los encabezados y nombres legítimos del paquete y aceptar normalización por horario de verano; revisión humana de validación estricta sin exponer valores del CSV. | `git diff --check`; `node --test tests/noshowEngine.test.ts` (7 pruebas aprobadas); Node `stripTypeScriptTypes` con `NOSHOW_PACKAGE_DIR`: `result.ok=true`, conteos agregados `centros=2`, `agenda=153`, `lista_espera=40`, `historial_asistencia=396`; sin mostrar valores ni identificadores. |
| Sesión 21 | 2026-12-18 | No especificado | 30 | Fase 4 / Arquitectura/Backend | `docs/bitacora-horas-ia.md` | Uso de IA para verificar el arranque HTTP con `NOSHOW_PACKAGE_DIR` y registrar el resultado; alcance y resultados supervisados por una persona. | `git diff --check`; `node --test tests/noshowEngine.test.ts` (7 pruebas aprobadas); Node `stripTypeScriptTypes` en servidor efímero: `/health` con `packageLoaded: true`, `/` HTML 200 y `/citas` con 153 citas, sin imprimir datos sensibles; intento de `git push -u origin HEAD` tras el commit. |
| Sesión 22 | 2026-12-18 | No especificado | 30 | Fase 4 / UX/UI | `src/ui/index.html` | Uso de IA para aplicar una identidad visual inspirada en UC CHRISTUS, navegación tipo pestañas, filtros en dos pasos y ajustes de contraste y adaptación; revisión humana del alcance y resultado. | `git diff --check`; `node --test tests/noshowEngine.test.ts` (7 pruebas aprobadas); verificación Node de estructura HTML, endpoints, códigos N°231, `stateTag`/`textContent`, paneles y textos requeridos, ausencia de APIs prohibidas, sintaxis del script inline y contraste AA; revisión visual en navegador. |
| Sesión 23 | 2026-12-18 | No especificado | 30 | Fase 4 / QA | `src/domain/noshowEngine.ts`, `tests/noshowEngine.test.ts` | Uso de IA para corregir el avance al siguiente candidato cuando la respuesta es `sin_respuesta` según R5; la solución y el caso de regresión fueron revisados bajo supervisión humana. | `node --test tests/noshowEngine.test.ts` (8 pruebas aprobadas, incluida la conservación append-only del historial); `git diff --check`. |

## Resumen acumulado

### Por fase

| Fase | Minutos efectivos | Horas efectivas |
|---|---:|---:|
| Fase 0 | 210 | 3 h 30 min |
| Fase 1 | 170 | 2 h 50 min |
| Fase 2 | 60 | 1 h |
| Fase 3 | 150 | 2 h 30 min |
| Fase 4 | 240 | 4 h |
| **Total** | **830** | **13 h 50 min** |

### Por rol

| Rol | Minutos efectivos | Horas efectivas |
|---|---:|---:|
| Arquitectura/Backend | 560 | 9 h 20 min |
| Ciberseguridad/Privacidad | 0 | 0 h |
| QA | 90 | 1 h 30 min |
| UX/UI | 60 | 1 h |
| Documentacion | 120 | 2 h |
| **Total** | **830** | **13 h 50 min** |

## Criterios de auditoria de uso de IA

El uso de IA se audita verificando el cumplimiento de las reglas `R1-R7` y `CA1-CA5`, revisando privacidad conforme a la Ley Chile N° 19.628 y OWASP Top 10, y confirmando los resultados mediante pruebas automatizadas pertinentes. Toda salida de IA debe ser contrastada con fuentes del proyecto y supervisada por una persona responsable antes de considerarla validada.
