# Despliegue de demostración en AWS

Esta guía crea una demostración desechable en **us-east-1** con App Runner o EC2 Docker, ECR privado, PostgreSQL privado y datos sintéticos. Ante el error HTTP 400 de suscripción de App Runner en la cuenta `104531737848`, se elige EC2 Docker como fallback. No requiere datos reales; el stack se elimina al terminar.

## Estado de despliegue

El 2026-12-19, el stack quedó en `UPDATE_COMPLETE` con `ImageTag=v5`, `DeployService=false`, `DeployEc2Fallback=true` y `AllowedClientCidr=186.10.141.193/32`. La URL vigente es `http://ec2-44-200-203-212.compute-1.amazonaws.com:3000` (IP `44.200.203.212`); `/health` respondió `estado=ok` y `packageLoaded=true`. El ciclo retiró y recreó los recursos del fallback EC2; ECR, VPC y RDS conservaron sus identidades. App Runner sigue desactivado tras el HTTP 400 de suscripción de la cuenta. La versión anterior `v4` usaba la IP `44.222.162.90`.

> **Solo para demostración:** la agenda y la lista de espera usan datos sintéticos. La API sigue usando un repositorio en memoria; aunque se provisiona RDS y se inyecta `DATABASE_URL`, el servidor actual todavía no conecta Prisma ni persiste cambios en PostgreSQL. La URL HTTP de EC2 queda restringida por defecto a `127.0.0.1/32`; al desplegar, reemplázala por tu IPv4 pública `/32`. La aplicación no tiene autenticación/RBAC. No almacenar información personal, clínica ni credenciales reales.

## Qué se creó y por qué

| Recurso | Para qué sirve y decisión |
|---|---|
| `Dockerfile` multi-etapa | Compila TypeScript en `node:22-alpine`, genera allí el paquete sintético y copia solo el compilado, dependencias de producción, la UI y ese paquete seguro a la imagen final. `appuser` no es root; el proceso se enlaza a `0.0.0.0` dentro del contenedor para que App Runner lo alcance. |
| `.dockerignore` | Excluye `data/`, `.env*`, credenciales, dependencias locales, tests, documentación y `.git`; CSV locales nunca forman parte del contexto Docker. |
| `scripts/seed-synthetic.ts` | Escribe de forma determinista los cuatro CSV aceptados por `packageLoader.ts` y un manifiesto de casos borde. Solo usa IDs ficticios; no genera RUT, nombres de pacientes ni teléfonos. El marcador protege contra sobrescribir un directorio con archivos ajenos. |
| ECR privado | Almacena la imagen; tags inmutables y escaneo al publicar. La política retiene hasta cinco imágenes y `EmptyOnDelete` permite eliminar el repositorio junto con el stack. |
| App Runner | Encaja con este backend Node.js empaquetado como contenedor y obtiene la imagen desde ECR. Se eligió frente a Amplify porque esto no es solo un frontend estático: API y UI se sirven desde el mismo proceso. App Runner proporciona HTTPS y health check administrados. |
| EC2 Docker fallback | Solo se crea con `DeployEc2Fallback=true`: instancia `t3.micro`, AMI Amazon Linux 2023, Docker, perfil IAM acotado y salida HTTP en el puerto 3000 limitada a `AllowedClientCidr` (`/32`). Descarga el tag de imagen `ImageTag`; no hay SSH ingress. |
| VPC, subredes y security groups | RDS permanece privado. La base permite TCP/5432 solo desde el security group del runtime activado. La subnet pública, IGW y ruta se crean únicamente para EC2 fallback; no se crea NAT Gateway. |
| RDS PostgreSQL `db.t4g.micro` | Base pequeña de demostración en subredes privadas, cifrada en reposo, sin Multi-AZ ni backups automáticos. No está conectada al repositorio de la API actual. |
| Secrets Manager | Genera la contraseña de RDS, conserva una URL `DATABASE_URL` con `sslmode=require` y genera 32 bytes para una futura clave AES-256-GCM. Secrets Manager usa la clave KMS administrada por AWS si no se configura otra. La aplicación actual todavía no consume la URL ni la clave. |
| IAM | Roles condicionados por runtime: permiten descargar solo la imagen ECR de este stack y leer solo los dos secretos de runtime. No se colocan claves o contraseñas en el template ni en los comandos. |

El cifrado en reposo de RDS usa KMS administrado por AWS (`StorageEncrypted: true`); Secrets Manager cifra con su clave KMS administrada por AWS. La URL exige TLS para PostgreSQL y App Runner publica el endpoint por HTTPS. Esto evita el costo y la gestión de una CMK dedicada en esta demo, pero no sustituye autenticación, rotación, monitoreo ni una revisión de producción.

La eliminación de RDS es deliberada (`DeletionPolicy: Delete`, sin retención ni snapshots): el stack es solo sintético y desechable. El presupuesto genera avisos, **no limita ni detiene el gasto**. RDS, la instancia mínima de App Runner o la instancia EC2 y su IPv4 pública generan cargos mientras existan; eliminar el stack al terminar.

## Requisitos

- AWS CLI v2 autenticado con permisos para CloudFormation, ECR, App Runner, EC2, RDS, Secrets Manager, IAM y VPC; Docker Desktop o Docker Engine.
- PowerShell desde la raíz del repositorio. Confirma la cuenta antes de continuar:

```powershell
$Region = "us-east-1"
$AccountId = aws sts get-caller-identity --query Account --output text --region $Region
if ($LASTEXITCODE -ne 0) { throw "No hay una sesión AWS válida." }
if ($AccountId -ne "104531737848") { throw "Confirma la cuenta AWS 104531737848 antes de desplegar esta imagen." }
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

Primero crea ECR, la red privada, RDS y los secretos, dejando ambos runtimes desactivados. `ShouldDeployService` omite todos los recursos exclusivos de App Runner; `ShouldDeployEc2Fallback` omite la instancia, subnet pública, IGW, ruta, roles y security groups de EC2. El grupo de RDS queda sin ingress. Una regla impide activar ambos runtimes en el mismo despliegue.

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

### Fallback elegido: EC2 Docker

En la cuenta `104531737848`, la activación de App Runner devolvió HTTP 400 por la suscripción del servicio. Se elige EC2 Docker para evitar depender de esa suscripción. Si ya intentaste `DeployService=true`, deja el stack en `DeployService=false`; no habilites ambos runtimes. En el despliegue base, ECR, VPC, RDS cifrado y Secrets Manager permanecen, pero no se crean recursos de App Runner y RDS no tiene ingress.

La instancia descarga desde ECR el tag inmutable indicado por `ImageTag`. Para esta actualización, publica `v5` antes de activarla:

```text
104531737848.dkr.ecr.us-east-1.amazonaws.com/noshow-demo-aws-app:v5
```

La política del repositorio hace inmutables los tags; cada tag, incluido `v5`, solo se puede publicar una vez. Tras autenticar Docker en ECR como en el paso anterior:

```powershell
$Image = "104531737848.dkr.ecr.us-east-1.amazonaws.com/noshow-demo-aws-app:v5"
docker build --platform linux/amd64 -t $Image .
if ($LASTEXITCODE -ne 0) { throw "Falló la construcción de la imagen v5." }
docker push $Image
if ($LASTEXITCODE -ne 0) { throw "Falló la publicación de la imagen v5." }
```

La regla HTTP se restringe a una IPv4 pública `/32`. El parámetro tiene como valor seguro por defecto `127.0.0.1/32`, así que establece tu IP antes de activar la instancia. El security group no abre SSH y RDS solo admite TCP/5432 desde el security group de EC2:

```powershell
$ClientIpv4 = (Invoke-RestMethod -Uri "https://checkip.amazonaws.com").Trim()
$AllowedClientCidr = "$ClientIpv4/32"
aws cloudformation deploy `
    --template-file infra/template.yaml `
    --stack-name noshow-demo-aws `
    --region us-east-1 `
    --capabilities CAPABILITY_IAM `
    --parameter-overrides DeployService=false DeployEc2Fallback=false ImageTag=v5 AllowedClientCidr=$AllowedClientCidr
if ($LASTEXITCODE -ne 0) { throw "Falló la desactivación del fallback EC2." }
aws cloudformation deploy `
    --template-file infra/template.yaml `
    --stack-name noshow-demo-aws `
    --region us-east-1 `
    --capabilities CAPABILITY_IAM `
    --parameter-overrides DeployService=false DeployEc2Fallback=true ImageTag=v5 AllowedClientCidr=$AllowedClientCidr
if ($LASTEXITCODE -ne 0) { throw "Falló la activación del fallback EC2." }

aws cloudformation describe-stacks `
    --stack-name noshow-demo-aws `
    --region us-east-1 `
    --query "Stacks[0].Outputs" `
    --output table
if ($LASTEXITCODE -ne 0) { throw "No se pudieron obtener los outputs del stack." }
$DemoIp = aws cloudformation describe-stacks `
    --stack-name noshow-demo-aws `
    --region us-east-1 `
    --query "Stacks[0].Outputs[?OutputKey=='Ec2FallbackPublicIp'].OutputValue | [0]" `
    --output text
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($DemoIp)) {
    throw "No se pudo obtener la IP pública de EC2."
}
Start-Sleep -Seconds 75
Invoke-RestMethod "http://${DemoIp}:3000/health"
```

La AMI Amazon Linux 2023 instala Docker, obtiene ECR y ambos secretos mediante un rol de instancia mínimo, y ejecuta el contenedor en el puerto 3000 con `HOST=0.0.0.0`. El archivo temporal de secretos usa permisos de root y se elimina después de crear el contenedor; Docker conserva los valores como configuración de entorno. El servidor de la demo sigue siendo en memoria y no usa Prisma/RDS todavía. Esta alternativa publica HTTP, no HTTPS; mantén el CIDR `/32` y úsala solo con el paquete sintético.

ECS Fargate permanece como alternativa futura, no se aprovisiona con esta plantilla. Requeriría cluster/task/service y ALB, además de NAT o endpoints VPC para ECR API, ECR Docker, S3, Secrets Manager y CloudWatch Logs cuando las tasks usen subnets privadas.

## (d) Bajar el stack

La demo genera cargos mientras el stack exista. Elimina toda la infraestructura a más tardar el **2027-01-20**:

```powershell
aws cloudformation delete-stack --stack-name noshow-demo-aws --region us-east-1
```

La orden es asíncrona; se puede consultar el resultado con `aws cloudformation wait stack-delete-complete --stack-name noshow-demo-aws --region us-east-1`. Secrets Manager puede aplicar su ventana de recuperación a los secretos borrados; por tanto, la eliminación del stack no garantiza purga criptográfica inmediata de los valores. El presupuesto tampoco pertenece al stack y permanece activo. Eliminarlo por separado desde AWS Budgets cuando ya no se necesite.

## Límites antes de producción

- La demo no tiene login, autorización por rol, rate limiting, WAF ni protección de abuso. EC2 usa HTTP y depende del allowlist IPv4 `/32`; no abras el puerto 3000 a `0.0.0.0/0`.
- El servicio HTTP aún no usa Prisma/RDS: se pierde el estado al reiniciar o escalar, por lo que tampoco existe persistencia transaccional ni control de concurrencia en la nube.
- No se ejecutaron pruebas de carga con 5.000 registros. App Runner se limita a una instancia y EC2 usa `t3.micro`; ninguno es una configuración de alta disponibilidad.
- `scripts/seed-synthetic.ts` genera datos ficticios. El manifiesto `casos-borde.json` documenta fixtures; R5/CA2 se valida con las pruebas existentes, pues el formato CSV del paquete no contiene eventos de ofertas.
- Para esta entrega, `.\scripts\verify.ps1` pasó 9/9; omitió el typecheck local porque `node_modules/.bin/tsc.cmd` no está instalado. La build Docker compila TypeScript con `tsc`.
- `cfn-lint`, `cfn-guard` y `cfn-validate` no se ejecutaron; la prevalidación de CloudFormation en AWS mediante change sets sí pasó sin eventos `VALIDATION_ERROR`.
