# Despliegue de demostración en AWS

Esta guía crea una demostración desechable en **us-east-1** con App Runner, ECR privado, PostgreSQL privado y datos sintéticos. No despliega ni requiere datos reales. El stack y los recursos de base de datos se eliminan al terminar.

> **Solo para demostración:** la agenda y la lista de espera usan datos sintéticos. La API sigue usando un repositorio en memoria; aunque se provisiona RDS y se inyecta `DATABASE_URL`, el servidor actual todavía no conecta Prisma ni persiste cambios en PostgreSQL. La URL del servicio App Runner es pública y la aplicación no tiene autenticación/RBAC. No almacenar información personal, clínica ni credenciales reales.

## Qué se creó y por qué

| Recurso | Para qué sirve y decisión |
|---|---|
| `Dockerfile` multi-etapa | Compila TypeScript en `node:22-alpine`, genera allí el paquete sintético y copia solo el compilado, dependencias de producción, la UI y ese paquete seguro a la imagen final. `appuser` no es root; el proceso se enlaza a `0.0.0.0` dentro del contenedor para que App Runner lo alcance. |
| `.dockerignore` | Excluye `data/`, `.env*`, credenciales, dependencias locales, tests, documentación y `.git`; CSV locales nunca forman parte del contexto Docker. |
| `scripts/seed-synthetic.ts` | Escribe de forma determinista los cuatro CSV aceptados por `packageLoader.ts` y un manifiesto de casos borde. Solo usa IDs ficticios; no genera RUT, nombres de pacientes ni teléfonos. El marcador protege contra sobrescribir un directorio con archivos ajenos. |
| ECR privado | Almacena la imagen; tags inmutables y escaneo al publicar. La política retiene hasta cinco imágenes y `EmptyOnDelete` permite eliminar el repositorio junto con el stack. |
| App Runner | Encaja con este backend Node.js empaquetado como contenedor y obtiene la imagen desde ECR. Se eligió frente a Amplify porque esto no es solo un frontend estático: API y UI se sirven desde el mismo proceso. App Runner proporciona HTTPS y health check administrados. |
| VPC, subredes privadas y security groups | Mantienen RDS sin acceso público. El conector de App Runner puede salir por PostgreSQL; el grupo de RDS solo acepta TCP/5432 desde ese conector. No se crea NAT Gateway. |
| RDS PostgreSQL `db.t4g.micro` | Base pequeña de demostración en subredes privadas, cifrada en reposo, sin Multi-AZ ni backups automáticos. No está conectada al repositorio de la API actual. |
| Secrets Manager | Genera la contraseña de RDS, conserva una URL `DATABASE_URL` con `sslmode=require` y genera 32 bytes para una futura clave AES-256-GCM. Secrets Manager usa la clave KMS administrada por AWS si no se configura otra. La aplicación actual todavía no consume la URL ni la clave. |
| IAM | Un rol permite a App Runner descargar exclusivamente esta imagen ECR; otro permite leer exclusivamente los dos secretos de runtime. No se colocan claves o contraseñas en el template ni en los comandos. |

El cifrado en reposo de RDS usa KMS administrado por AWS (`StorageEncrypted: true`); Secrets Manager cifra con su clave KMS administrada por AWS. La URL exige TLS para PostgreSQL y App Runner publica el endpoint por HTTPS. Esto evita el costo y la gestión de una CMK dedicada en esta demo, pero no sustituye autenticación, rotación, monitoreo ni una revisión de producción.

La eliminación de RDS es deliberada (`DeletionPolicy: Delete`, sin retención ni snapshots): el stack es solo sintético y desechable. El presupuesto genera avisos, **no limita ni detiene el gasto**. RDS y la instancia mínima de App Runner generan cargos mientras existan; eliminar el stack al terminar.

## Requisitos

- AWS CLI v2 autenticado con permisos para CloudFormation, ECR, App Runner, RDS, Secrets Manager, IAM y VPC; Docker Desktop o Docker Engine.
- PowerShell desde la raíz del repositorio. Confirma la cuenta antes de continuar:

```powershell
$Region = "us-east-1"
aws sts get-caller-identity --region $Region
if ($LASTEXITCODE -ne 0) { throw "No hay una sesión AWS válida." }
```

La región no es una propiedad global del template CloudFormation: todos los comandos de esta guía la fijan en `us-east-1`.

## (a) Crear alertas de presupuesto de $20 y $50

El presupuesto mensual se fija en USD 50; las notificaciones de gasto real al 40 % y 100 % equivalen a avisos de USD 20 y USD 50. Sustituye el correo por un buzón que controles. AWS puede tardar en emitir alertas y el presupuesto no es un límite duro.

```powershell
$Region = "us-east-1"
$Email = Read-Host "Correo para alertas de presupuesto"
$AccountId = aws sts get-caller-identity --query Account --output text --region $Region
if ($LASTEXITCODE -ne 0) { throw "No se pudo identificar la cuenta AWS." }

$Budget = @{
    BudgetName = "noshow-demo-monthly"
    BudgetLimit = @{ Amount = "50"; Unit = "USD" }
    TimeUnit = "MONTHLY"
    BudgetType = "COST"
}
$Notifications = @(
    @{
        Notification = @{
            NotificationType = "ACTUAL"
            ComparisonOperator = "GREATER_THAN"
            Threshold = 40
        }
        Subscribers = @(@{ SubscriptionType = "EMAIL"; Address = $Email })
    },
    @{
        Notification = @{
            NotificationType = "ACTUAL"
            ComparisonOperator = "GREATER_THAN"
            Threshold = 100
        }
        Subscribers = @(@{ SubscriptionType = "EMAIL"; Address = $Email })
    }
)
$BudgetJson = ConvertTo-Json -InputObject $Budget -Compress -Depth 8
$NotificationsJson = ConvertTo-Json -InputObject $Notifications -Compress -Depth 8
aws budgets create-budget --account-id $AccountId --budget $BudgetJson --notifications-with-subscribers $NotificationsJson --region $Region
if ($LASTEXITCODE -ne 0) { throw "No se pudo crear el presupuesto." }
```

El presupuesto no pertenece al stack CloudFormation y no se elimina al bajar el stack. Si ya existe con ese nombre, usa otro `BudgetName` o revisa el presupuesto existente antes de repetir el comando.

## (b) Crear la infraestructura base

Primero crea ECR, la red privada, RDS y los secretos, dejando App Runner desactivado. La condición `ShouldDeployService` omite todos los recursos exclusivos de App Runner (incluidos scaling, VPC connector, roles y regla de ingress a PostgreSQL); el grupo de RDS queda sin ingress. Esto evita intentar crear App Runner antes de que exista la imagen en ECR.

```powershell
$Region = "us-east-1"
$StackName = "noshow-demo-aws"
aws cloudformation deploy `
    --template-file infra/template.yaml `
    --stack-name $StackName `
    --region $Region `
    --capabilities CAPABILITY_IAM `
    --parameter-overrides DeployService=false
if ($LASTEXITCODE -ne 0) { throw "Falló el despliegue de la infraestructura base." }

$EcrUri = aws cloudformation describe-stacks `
    --stack-name $StackName `
    --region $Region `
    --query "Stacks[0].Outputs[?OutputKey=='EcrRepositoryUri'].OutputValue | [0]" `
    --output text
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($EcrUri)) {
    throw "No se pudo obtener el URI del repositorio ECR."
}
```

RDS no es público: el endpoint de salida solo se entrega para diagnóstico de red, no como una URL con credenciales. La contraseña de administración se genera en Secrets Manager durante el despliegue.

## (c) Construir y subir la imagen

El tag incluye el commit actual y es inmutable en ECR. El build genera el paquete sintético dentro de la etapa builder; el `.dockerignore` impide que el paquete local `data/` entre al build.

```powershell
$Region = "us-east-1"
$Registry = ($EcrUri -split "/")[0]
$Tag = "build-" + (git rev-parse --short HEAD)
if ($LASTEXITCODE -ne 0) { throw "No se pudo leer el commit para etiquetar la imagen." }
$Image = "${EcrUri}:$Tag"

aws ecr get-login-password --region $Region |
    docker login --username AWS --password-stdin $Registry
if ($LASTEXITCODE -ne 0) { throw "Falló el inicio de sesión en ECR." }

docker build --platform linux/amd64 -t $Image .
if ($LASTEXITCODE -ne 0) { throw "Falló la construcción de la imagen." }
docker push $Image
if ($LASTEXITCODE -ne 0) { throw "Falló la publicación de la imagen." }
```

El build usa `npm ci`. Como el repositorio no contiene `package-lock.json`, el builder genera un lock temporal a partir de los rangos de `package.json` y luego instala con `npm ci`; por ello, las resoluciones pueden cambiar entre builds. Además, `npm run build` referencia un `tsconfig.build.json` que no existe; la imagen compila explícitamente con `tsc --project tsconfig.json`, que conserva `NodeNext` y las opciones estrictas del proyecto. Conviene agregar y revisar un lockfile y corregir el script de build antes de tratar la imagen como un artefacto reproducible de producción.

## Activar App Runner después del push a ECR

Actualiza el stack con el tag que acabas de publicar:

```powershell
aws cloudformation deploy `
    --template-file infra/template.yaml `
    --stack-name $StackName `
    --region $Region `
    --capabilities CAPABILITY_IAM `
    --parameter-overrides DeployService=true ImageTag=$Tag
if ($LASTEXITCODE -ne 0) { throw "Falló la creación de App Runner." }

aws cloudformation describe-stacks `
    --stack-name $StackName `
    --region $Region `
    --query "Stacks[0].Outputs[?OutputKey=='AppRunnerUrl'].OutputValue | [0]" `
    --output text
```

App Runner carga automáticamente el paquete sintético de la imagen y `/health` informa `packageLoaded: true`. Sin embargo, cambios de estado y ofertas se guardan solo en memoria: RDS y `DATABASE_URL` son infraestructura preparada para una siguiente integración, no persistencia efectiva del MVP desplegado.

### Fallback si App Runner no está habilitado en la cuenta

Si en la cuenta `104531737848` la actualización con `DeployService=true` devuelve HTTP 400 relacionado con la suscripción de App Runner, no repitas el despliegue a ciegas. Mantén `DeployService=false`: ECR, VPC, RDS y Secrets Manager pueden permanecer como infraestructura base, y no se crean recursos de App Runner ni se abre el ingress PostgreSQL.

La plantilla no aprovisiona los siguientes fallbacks; requieren una decisión e infraestructura aparte:

- **EC2 Docker:** ejecutar la imagen ECR en una instancia EC2 con un rol de instancia mínimo para descargar ECR y leer los secretos necesarios. Para acceder a ECR/Secrets Manager desde una subnet privada se necesitan NAT o endpoints VPC; una subnet pública requiere IGW, IP pública y reglas de entrada restringidas (idealmente detrás de un ALB). Añade ingress TCP/5432 a `DatabaseSecurityGroup` únicamente desde el security group de la instancia o del ALB/servicio correspondiente.
- **ECS Fargate:** crear cluster, task definition, execution role, service y, normalmente, un ALB. En subnets privadas, configura NAT o endpoints VPC para ECR API, ECR Docker, S3, Secrets Manager y CloudWatch Logs; alternativamente, usa subnets públicas con asignación de IP pública y controles de ingress adecuados. Permite PostgreSQL solo desde el security group de las tasks.

En ambos casos conserva RDS privado, TLS, secretos IAM de mínimo privilegio y el paquete sintético. No abras el puerto 5432 a Internet. Antes de elegir cualquiera de los dos, revisa sus costos de red/ALB y actualiza la regla de acceso de base de datos de forma deliberada.

## (d) Bajar el stack

Este comando solicita la eliminación de toda la infraestructura administrada por el stack, incluido RDS sin snapshot, ECR (con su contenido) y App Runner:

```powershell
aws cloudformation delete-stack --stack-name noshow-demo-aws --region us-east-1
```

La orden es asíncrona; se puede consultar el resultado con `aws cloudformation wait stack-delete-complete --stack-name noshow-demo-aws --region us-east-1`. Secrets Manager puede aplicar su ventana de recuperación a los secretos borrados; por tanto, la eliminación del stack no garantiza purga criptográfica inmediata de los valores. El presupuesto tampoco pertenece al stack y permanece activo. Eliminarlo por separado desde AWS Budgets cuando ya no se necesite.

## Límites antes de producción

- La demo no tiene login, autorización por rol, rate limiting, WAF ni protección de abuso; App Runner entrega una URL pública.
- El servicio HTTP aún no usa Prisma/RDS: se pierde el estado al reiniciar o escalar, por lo que tampoco existe persistencia transaccional ni control de concurrencia en la nube.
- No se ejecutaron pruebas de carga con 5.000 registros. El escalado de App Runner se limita a una instancia para controlar costos, no para disponibilidad.
- `scripts/seed-synthetic.ts` genera datos ficticios. El manifiesto `casos-borde.json` documenta fixtures; R5/CA2 se valida con las pruebas existentes, pues el formato CSV del paquete no contiene eventos de ofertas.
- Ejecutar `.\scripts\verify.ps1` valida la aplicación, no el esquema de CloudFormation. Antes de desplegar, ejecutar un validador CloudFormation local (por ejemplo, cfn-lint) y revisar permisos/cuotas de la cuenta en un change set. El stack no se ha desplegado desde esta guía.
