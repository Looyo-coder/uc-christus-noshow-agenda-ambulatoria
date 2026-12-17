# ADR-001: Arquitectura de datos y decisiones técnicas

**Proyecto:** Problema 1 - No-show: agenda ambulatoria  
**Estado:** Aprobado para implementación  
**Plazo:** `2026-12-22 23:59` hora de Chile

## Contexto

El problema exige administrar centros, profesionales, boxes, citas, pacientes, lista de espera, ofertas de cupos e históricos de asistencia, preservando trazabilidad y determinismo ante una posible carga de 5.000 personas en lista de espera. El paquete de datos usa archivos CSV/JSON como fuente inicial y una norma técnica con códigos de especialidad.

## Decisión

Se adopta la siguiente arquitectura:

- **Runtime y lenguaje:** Node.js con TypeScript estricto.
- **Modelo relacional:** PostgreSQL con Prisma como ORM y migraciones.
- **Contenedores:** Docker y Docker Compose para PostgreSQL y la aplicación.
- **Calidad:** validación estricta en fronteras, cero uso de `any`, pruebas automatizadas y dominios de datos explícitos.

### Entidades principales

- `Centro`
- `Profesional`
- `Box`
- `Cita`
- `Paciente`
- `ListaEspera`
- `OfertaCupo`
- `HistorialAsistencia`

Las entidades se relacionan de forma explícita: un `Centro` contiene `Box`; un `Profesional` atiende en uno o varios boxes; una `Cita` vincula un paciente, profesional, box, centro y especialidad; `ListaEspera` vincula paciente, centro y especialidad; `OfertaCupo` vincula una cita o cupo liberado con un paciente/registro de espera; y `HistorialAsistencia` registra eventos de asistencia y no asistencia asociados a una cita y paciente.

### Especialidad canónica

`especialidad_codigo` será la clave canónica, no el nombre de especialidad. Se usarán los valores de la Norma Técnica N°231: `3`, `12`, `18`, `30`, `48` y `53`. Cada entidad que dependa de especialidad debe almacenar o referenciar este código y validarlo contra una tabla/catálogo o enumeración estricta. Los nombres descriptivos se derivan del código, no se consideran identificadores.

### Vinculación con `agenda.csv`

Cada registro de `agenda.csv` que use `centro_codigo` o su equivalente se vincula explícitamente al centro `CEN-01`. La carga inicial normaliza el centro, especialidad y profesionales antes de insertar datos; no se permite crear dinámicamente códigos de centro o especialidad no reconocidos.

## Reglas críticas de datos y dominio

### Máquina de estados

La cita debe respetar la máquina de estados definida por `R1`/`CA4`. Las transiciones permitidas deben implementarse en el dominio y protegidas con una clave de concurrencia o bloqueo transaccional. Una transición inválida se rechaza sin efectos parciales.

### Liberación anticipada

Se considera liberación elegible cuando la diferencia entre la hora de liberación y la hora de inicio de la cita es `>= 60` minutos, según `R2`/`CA3`. Una liberación de exactamente 60 minutos también es válida. Los segundos no deben alterar el umbral; todas las operaciones usan una referencia temporal normalizada.

### Orden y elegibilidad

El candidato se selecciona según `R3`, `R4`, `R6`, `CA1`, `CA2`, `CIT-0068` y `CIT-0088`:

1. Mismo centro y especialidad canónica.
2. Elegibilidad activa y cupo compatible.
3. Orden por prioridad y antigüedad, con desempates deterministas.
4. Exclusión de pacientes bloqueados por riesgo o reglas de elegibilidad vigentes.

Estas reglas deben ejecutarse de forma comprobable y mantenerse fuera de consultas ad hoc repartidas sin una política central.

### Historial de ofertas append-only

`R5` exige que `OfertaCupo` sea un historial append-only: se crean eventos nuevos y nunca se sobrescribe ni elimina el historial aceptado. Correcciones se representan como eventos explícitos. Los índices deben facilitar consulta por cita, paciente y fecha, sin permitir que una oferta sea recreada o mutada.

### Riesgo por no asistencia

Si un paciente registra `>= 2` eventos `no_asistio` dentro de una ventana móvil de 90 días, se aplica el riesgo definido por `R7`/`CA5`. El cálculo usa `fechaReferencia` y es determinista; el resultado se deriva del historial cuando sea posible y no se almacena como verdad independiente sin política de actualización.

## Reloj inyectable y determinismo

Toda lógica temporal depende de una interfaz:

```ts
interface Clock {
  now(): Date;
}
```

La implementación por defecto usa la hora del sistema. Las pruebas, seeds y escenarios de aceptación deben usar un reloj fijo con `fechaReferencia = "2026-12-16 12:00"` (zona horaria Chile). Nunca se debe calcular “ahora” directamente desde componentes de dominio o consultas Prisma para garantizar resultados reproducibles.

## Seguridad y privacidad

- Se usa parsing y validación estricta en cada frontera HTTP, CLI, seed y carga de archivos.
- TypeScript se compila en modo estricto y no se permite `any`.
- Los DTOs validan tipos, límites y formatos antes de llegar al dominio o Prisma.
- No se registran secretos, identificadores sensibles ni payloads completos en logs o errores.
- Los errores devueltos exponen un código seguro y mensajes mínimos; el detalle técnico queda en trazas protegidas.
- Las prácticas siguen OWASP Top 10 y la Ley Chile N° 19.628, incluyendo minimización de datos, finalidad, acceso autorizado y retención controlada.
- Pacientes y datos personales se usan solo para las operaciones justificadas por el dominio.

## Escalabilidad y Build Day

Se espera una defensa con 5.000 personas en la lista de espera. PostgreSQL debe incluir índices compuestos acordes a las consultas reales, por ejemplo:

```sql
CREATE INDEX idx_lista_espera_elegibilidad
ON "ListaEspera" ("centro_id", "especialidad_codigo", "prioridad", "fecha_ingreso");
```

La consulta elegible siempre filtra primero por centro, especialidad y estado; luego aplica prioridad y antigüedad. La paginación será por cursor sobre una clave estable, no por offset, y limitará el tamaño de página. Las respuestas usarán proyección mínima y no cargarán relaciones innecesarias.

Si el volumen crece, se evaluará una cola priorizada o tabla de trabajo separada mantenida por eventos transaccionales, manteniendo PostgreSQL como fuente de verdad. El índice de concurrencia debe evitar dos asignaciones simultáneas al mismo cupo.

## Consecuencias

### Positivas

- Modelo relacional trazable y reproducible.
- Reglas críticas centralizadas y auditables.
- Determinismo para pruebas y seed.
- Base preparada para carga moderada sin sacrificar consistencia.

### Riesgos y mitigaciones

- **Complejidad de migraciones:** revisar migraciones Prisma en entorno Docker antes de promoverlas.
- **Cargas masivas:** medir tiempos y plan de ejecución; mantener índices selectivos y paginación por cursor.
- **Datos personales:** aplicar minimización y controles de acceso desde el diseño.
