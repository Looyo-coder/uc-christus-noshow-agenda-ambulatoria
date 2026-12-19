# Problema 1 — No-show: agenda ambulatoria

**Plazo de entrega:** `2026-12-22 23:59` hora de Chile.

## Propósito y alcance

Herramienta para apoyar la gestión de citas ambulatorias: cambiar el estado de una cita, liberar y recuperar cupos y ofrecerlos a pacientes en lista de espera.

- Una cancelación libera el cupo cuando faltan **60 minutos o más** para la cita.
- Los candidatos se ordenan por prioridad (`Alta > Media > Baja`), fecha de ingreso más antigua y `pacienteId` ascendente como desempate determinista.
- Se excluyen candidatos de otro centro, o con una cita solapada o conflicto de box en el horario del cupo.
- Las ofertas se guardan en un historial *append-only*: los eventos previos no se sobrescriben.
- Se marca riesgo de inasistencia ante **2 o más** registros `no_asistio` durante los últimos 90 días.

Las reglas de aceptación se verifican, entre otros casos, con `CA1` (orden de candidatos) y `CA5` (riesgo de inasistencia).

## Arquitectura

El proyecto separa las reglas, los casos de uso, la interfaz y la persistencia:

- [`src/domain/noshowEngine.ts`](src/domain/noshowEngine.ts): motor puro de reglas y transiciones, con tipos estrictos.
- [`src/application/noshowService.ts`](src/application/noshowService.ts): casos de uso, repositorio en memoria inyectable y reloj de referencia.
- [`src/api/server.ts`](src/api/server.ts): API HTTP y servicio de la interfaz desde el mismo origen (`/` y `/ui`); carga opcional del paquete CSV.
- [`src/ui/index.html`](src/ui/index.html): interfaz de secretaria y jefa. Es una demostración, sin login real ni envío de llamadas o mensajes.
- [`src/infrastructure/packageLoader.ts`](src/infrastructure/packageLoader.ts): validación y carga de `centros.csv`, `agenda.csv`, `lista_espera.csv` e `historial_asistencia.csv`.
- [`prisma/schema.prisma`](prisma/schema.prisma): modelo relacional e índices PostgreSQL.
- [`prisma/seed.ts`](prisma/seed.ts): carga idempotente del paquete a la base de datos.
- [`tests/noshowEngine.test.ts`](tests/noshowEngine.test.ts): pruebas automatizadas de las reglas del dominio.

## Construcción y decisiones

AWS es una alternativa opcional de demostración, no un requisito del MVP.

```text
Local
CSV -> packageLoader -> API/UI -> repositorio en memoria
PostgreSQL local <- prisma:seed (el servidor HTTP aún no usa Prisma)

AWS sugerido
Navegador -> EC2 Docker -> API/UI -> repositorio en memoria
                 ^             |
                 |             +-- RDS y Secrets Manager provisionados, aún no conectados
                 ECR
```

Flujo de ingeniería asistida: `R1-R7 / CA1-CA5 -> propuesta IA -> revisión humana de diff, privacidad y alcance -> pruebas/verify -> build -> despliegue y health check`. La persona responsable valida las decisiones y resultados antes de integrarlos.

## Normativa, seguridad y escalabilidad

`especialidad_codigo` es la clave canónica de especialidad y usa los códigos `3`, `12`, `18`, `30`, `48` y `53` de la Norma Técnica N°231.

El diseño considera OWASP Top 10 y la Ley Chile N° 19.628: se validan entradas en las fronteras, se minimizan los datos personales y no se deben incluir datos sensibles ni credenciales en logs o errores. Los valores predeterminados de Docker Compose son solo para desarrollo local.

Para una lista de espera de **5.000 o más** registros, el esquema Prisma define índices compuestos de PostgreSQL para filtrar por centro, especialidad, actividad, prioridad y fecha de ingreso. Las consultas deben filtrar antes de ordenar; la paginación por cursor y una cola priorizada son opciones para un crecimiento posterior.

## Ejecución y pruebas

Requiere Node.js 22.18 o superior para ejecutar directamente la prueba TypeScript con `node --test`. En PowerShell, desde la raíz del proyecto:

```powershell
npm install
node --test tests/noshowEngine.test.ts
npm run typecheck
```

Para PostgreSQL local, cuando Docker esté disponible:

```powershell
docker compose up -d postgres
$env:DATABASE_URL = Read-Host "DATABASE_URL local de PostgreSQL"
npm run prisma:generate
npm run prisma:migrate -- --name init
```

Usa una URL local que corresponda a la configuración de `docker-compose.yml`; no guardes valores privados en el repositorio. Con el paquete CSV preparado en un directorio:

```powershell
$env:NOSHOW_PACKAGE_DIR = "C:\ruta\al\paquete"
npx tsx src/api/server.ts
```

El directorio debe contener los cuatro CSV indicados en la sección de arquitectura. El servidor expone `packageLoaded` en `GET /health` y escucha en `http://127.0.0.1:3000` por defecto. Si no se configura el directorio, o falta el paquete o no es válido, el servicio continúa con el repositorio vacío en memoria. Para cargar datos en PostgreSQL mediante el seed, coloca los CSV en la raíz del proyecto y ejecuta `npm run db:seed`.

## Estado del MVP y próximos hitos

| Alcance del MVP actual | Próximos hitos |
|---|---|
| API HTTP y una interfaz de demostración para agenda, estados, candidatos, ofertas, riesgo y métricas. | Importar/exportar un paquete sintético validado y conectar el servidor HTTP a persistencia transaccional PostgreSQL/Prisma. |
| Reglas de dominio y pruebas para transiciones, elegibilidad, prioridad, riesgo e historial *append-only*. | Controlar concurrencia ante ofertas simultáneas para evitar asignaciones duplicadas o respuestas inconsistentes. |
| Esquema Prisma, índices y seed disponibles como base para PostgreSQL. | Ejecutar pruebas de carga con 5.000+ registros y medir las consultas de candidatos. |
| Pruebas automatizadas del dominio y de integración HTTP ejecutables con Node.js. | Incorporar un pipeline CI que instale dependencias, ejecute las pruebas y valide TypeScript con `tsc --noEmit`. |

## Riesgos y límites operativos conocidos

- El servidor HTTP opera con un repositorio en memoria; el esquema Prisma y el seed existen, pero el servidor todavía no está conectado al repositorio Prisma. Los datos no persisten al reiniciar el proceso.
- El proyecto usa imports `.js` compatibles con `NodeNext`. La ejecución directa de archivos TypeScript requiere un runtime con *type-stripping*; para `typecheck`, instala las dependencias con `npm install` y ejecuta `npm run typecheck`.
- La demo local no incluye autenticación, autorización por roles (RBAC) ni limitación de tasa (rate-limiting). No debe exponerse como servicio multiusuario o de producción sin implementar y validar esos controles.

## Demostración AWS

El 2026-12-19, el stack quedó `UPDATE_COMPLETE` con `ImageTag=v5`, `DeployService=false` y `DeployEc2Fallback=true`. La demo vigente es [http://ec2-44-200-203-212.compute-1.amazonaws.com:3000](http://ec2-44-200-203-212.compute-1.amazonaws.com:3000), IP `44.200.203.212`; `/health` respondió `estado=ok` y `packageLoaded=true`. El allowlist es `186.10.141.193/32`; se recreó solo EC2, conservando ECR, VPC, RDS y Secrets Manager. App Runner no se usa porque la cuenta recibió HTTP 400 por la suscripción del servicio. AWS es opcional; consulta [la guía breve de despliegue](docs/despliegue-aws.md).

En esta entrega, `.\scripts\verify.ps1` pasó 9/9; el typecheck local se omitió porque falta `node_modules/.bin/tsc.cmd` (la build Docker sí compila con `tsc`). No se ejecutaron `cfn-lint`, `cfn-guard` ni `cfn-validate`; la prevalidación AWS por change set pasó sin eventos `VALIDATION_ERROR`.

Elimina el stack antes del **2027-01-21** para detener los cargos:

```powershell
aws cloudformation delete-stack --stack-name noshow-demo-aws --region us-east-1
```

## Bitácora de versiones observables en Git

Los tags de imagen `v1`–`v5` están en ECR, pero el repositorio no tiene tags Git ni commits que identifiquen `v1`–`v3`; no es posible asignarles tiempos de commit verificables. Tiempos abajo son del log en hora `-03:00`, no horas efectivas de trabajo.

| Hito verificable | Commit y timestamp observado |
|---|---|
| v1–v3 | Sin referencia de versión equivalente en Git. |
| Base AWS y fallback | `360f183` — 00:35:19; `af1e174` — 01:34:23; 59 min 04 s transcurridos. |
| v4 | `a0372c7` — 2026-12-19 11:25:06; habilita `ImageTag` en el fallback EC2. |
| v5 | `e987b99` — 2026-12-19 14:06:24; UI. `dd813d4` — 14:21:34; documentación. |
| Intervalos | 2 h 41 min 18 s entre el commit asociado a v4 y el de UI v5; 15 min 10 s entre los dos commits v5. Son tiempo transcurrido entre commits, no duración de trabajo. |

La bitácora detallada de sesiones, incluyendo las estimaciones retrospectivas identificadas como tales, está en [docs/bitacora-horas-ia.md](docs/bitacora-horas-ia.md).

## Estimación IA pago por uso (referencial)

No hay facturas ni medición de tokens por sesión en el repositorio. Bajo el supuesto de uso textual de un asistente para cambios y revisión, una sesión ligera puede costar desde centavos hasta pocos USD; contexto extenso y muchas iteraciones, varios USD o más. Depende de modelo, tokens de entrada/salida, caché y herramientas; no es una tarifa verificada ni una factura. Excluye costos AWS.

## Auditoría de referencias

| Referencia | Resultado |
|---|---|
| Fuentes, tests, ADR y scripts enlazados arriba | Existen en este checkout. |
| `npm run typecheck`, `npm run db:seed`, `docker compose up -d postgres` | Scripts y servicio `postgres` presentes. |
| Demo y allowlist | Coinciden con CloudFormation: IP `44.200.203.212`, CIDR `186.10.141.193/32`. |
| `SPEC.md` | No existe; no hay enlace roto. La especificación funcional no está incluida en este checkout. |
| Retiro de la demo | Antes del `2027-01-21`: `aws cloudformation delete-stack --stack-name noshow-demo-aws --region us-east-1`. |

## Trazabilidad

- [ADR-001 de arquitectura y datos](docs/adr-001-arquitectura-datos.md).
- [Bitácora de horas de IA](docs/bitacora-horas-ia.md).
