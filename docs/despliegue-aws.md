# Experimento AWS retirado

AWS fue una alternativa opcional de demostración, no un requisito del MVP. App Runner devolvió HTTP `400` por un error de suscripción; se usó EC2 Docker con datos sintéticos. El carril de entrega es local.

## Retiro verificado

| Recurso | Resultado |
|---|---|---|---|
| Stack | El waiter `stack-delete-complete` terminó correctamente; `describe-stacks` confirma que ya no existe. |
| Fallback EC2 | Sin instancias activas con el nombre del stack. |
| ECR `noshow-demo-aws-app` | Repositorio ausente. |
| Secrets Manager | No se encontraron secretos con el prefijo del stack. |
| Presupuesto | `DescribeBudgets` no devolvió nombres; confirmar manualmente en AWS Budgets si se configuró uno fuera del stack. |

Registro histórico previo al retiro: `v5` quedó `UPDATE_COMPLETE`; `/health` respondió `estado=ok`, `packageLoaded=true`. La URL `http://ec2-44-200-203-212.compute-1.amazonaws.com:3000`, IP `44.200.203.212` y CIDR `186.10.141.193/32` ya no son vigentes. Al consultar, la eliminación ya estaba en `DELETE_IN_PROGRESS`; el waiter finalizó correctamente.

## Construcción y decisiones

```text
Local
CSV -> packageLoader -> API/UI -> repositorio en memoria
PostgreSQL local <- prisma:seed (el servidor HTTP no lo usa)

AWS sugerido
Navegador -> EC2 Docker -> API/UI -> repositorio en memoria
                 ^                         RDS/secrets provisionados,
                 |                         todavía sin integración
                 ECR
```

Flujo IA: `R1-R7 / CA1-CA5 -> propuesta -> revisión humana de diff, privacidad y alcance -> pruebas/verify -> build -> despliegue y health check`. La aprobación de decisiones y resultados corresponde a una persona.

Si se reactiva la receta, la plantilla crea una EC2 `t3.micro` con HTTP/3000 limitado a un CIDR `/32`, sin SSH; ECR es privado y usa tags inmutables. La aplicación no tiene autenticación, TLS ni rate limiting. No se abrió `0.0.0.0/0`; la IP y el CIDR anteriores son históricos, no deben reutilizarse.

## Receta opcional de reactivación

[`infra/template.yaml`](../infra/template.yaml) se conserva como receta reproducible, pero el stack y el repositorio ECR ya no existen. Reactivarlos crearía recursos con costo, incluidos RDS y secretos; requiere autorización, una revisión del change set y un tag ECR nuevo. El procedimiento siguiente solo aplica después de recrear la infraestructura base.

```powershell
$Region = "us-east-1"
$AccountId = aws sts get-caller-identity --query Account --output text --region $Region
if ($LASTEXITCODE -ne 0 -or $AccountId -ne "104531737848") { throw "Confirma la cuenta AWS." }
$EcrUri = "104531737848.dkr.ecr.us-east-1.amazonaws.com/noshow-demo-aws-app"
$ImageTag = "build-" + (git rev-parse --short HEAD)
$Image = "${EcrUri}:$ImageTag"
$Registry = ($EcrUri -split "/")[0]
aws ecr get-login-password --region $Region | docker login --username AWS --password-stdin $Registry
if ($LASTEXITCODE -ne 0) { throw "Falló el inicio de sesión ECR." }
docker build --platform linux/amd64 -t $Image .
if ($LASTEXITCODE -ne 0) { throw "Falló el build." }
docker push $Image
if ($LASTEXITCODE -ne 0) { throw "Falló el push." }
$ClientIpv4 = (Invoke-RestMethod -Uri "https://checkip.amazonaws.com").Trim()
$AllowedClientCidr = "$ClientIpv4/32"
```

Actualiza el stack en dos pasos para reemplazar únicamente el fallback EC2. Conserva `DeployService=false`. Crea y revisa cada change set antes de ejecutarlo; detente si propone modificar ECR, VPC, RDS o Secrets Manager.

```powershell
$StackName = "noshow-demo-aws"
$ChangeSetName = "release-$ImageTag-off"
aws cloudformation deploy --template-file infra/template.yaml --stack-name $StackName --region $Region --capabilities CAPABILITY_NAMED_IAM --no-execute-changeset --change-set-name $ChangeSetName --parameter-overrides DeployService=false DeployEc2Fallback=false ImageTag=$ImageTag AllowedClientCidr=$AllowedClientCidr
if ($LASTEXITCODE -ne 0) { throw "Falló la creación del change set de desactivación." }
aws cloudformation describe-change-set --stack-name $StackName --change-set-name $ChangeSetName --region $Region --output table
# Tras revisar el plan:
aws cloudformation execute-change-set --stack-name $StackName --change-set-name $ChangeSetName --region $Region
if ($LASTEXITCODE -ne 0) { throw "Falló la ejecución del change set." }
aws cloudformation wait stack-update-complete --stack-name $StackName --region $Region
if ($LASTEXITCODE -ne 0) { throw "No completó la desactivación del fallback." }

$ChangeSetName = "release-$ImageTag-on"
aws cloudformation deploy --template-file infra/template.yaml --stack-name $StackName --region $Region --capabilities CAPABILITY_NAMED_IAM --no-execute-changeset --change-set-name $ChangeSetName --parameter-overrides DeployService=false DeployEc2Fallback=true ImageTag=$ImageTag AllowedClientCidr=$AllowedClientCidr
if ($LASTEXITCODE -ne 0) { throw "Falló la creación del change set de activación." }
aws cloudformation describe-change-set --stack-name $StackName --change-set-name $ChangeSetName --region $Region --output table
# Tras revisar el plan:
aws cloudformation execute-change-set --stack-name $StackName --change-set-name $ChangeSetName --region $Region
if ($LASTEXITCODE -ne 0) { throw "Falló la ejecución del change set." }
aws cloudformation wait stack-update-complete --stack-name $StackName --region $Region
if ($LASTEXITCODE -ne 0) { throw "No completó la activación del fallback." }

$DemoIp = aws cloudformation describe-stacks --stack-name noshow-demo-aws --region $Region --query "Stacks[0].Outputs[?OutputKey=='Ec2FallbackPublicIp'].OutputValue | [0]" --output text
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($DemoIp)) { throw "No se pudo obtener la IP pública." }
Start-Sleep -Seconds 75
Invoke-RestMethod "http://${DemoIp}:3000/health"
```

`npm run build` apunta a un `tsconfig.build.json` que no está en el repositorio. La imagen de `v5` compiló con `tsc --project tsconfig.json`; durante esa release se omitió el typecheck local porque faltaba `node_modules/.bin/tsc.cmd`.

## Bitácora y trazabilidad

Antes del retiro, ECR contenía los tags `v1`–`v5`; el repositorio se eliminó junto con el stack. Git no tiene tags de versión ni referencias de commit que identifiquen `v1`–`v3`, por lo que no se les atribuyen duraciones. Horarios del log en `-03:00`; los intervalos son tiempo transcurrido, no tiempo efectivo de trabajo.

| Hito | Evidencia y tiempo observado |
|---|---|
| v1–v3 | Sin mapeo verificable a commits Git. |
| Base AWS y fallback | `360f183`, 00:35:19; `af1e174`, 01:34:23; 59 min 04 s transcurridos. |
| v4 | `a0372c7`, 2026-12-19 11:25:06: habilita `ImageTag` en el fallback. |
| v5 | `e987b99`, 2026-12-19 14:06:24: UI; `dd813d4`, 14:21:34: documentación. |
| Intervalos Git | 2 h 41 min 18 s entre el commit asociado a v4 y el de UI v5; 15 min 10 s entre los dos commits v5. No son horas facturables. |

**Auditoría de referencias:** existen [`infra/template.yaml`](../infra/template.yaml), [`Dockerfile`](../Dockerfile), [`.dockerignore`](../.dockerignore), [`scripts/seed-synthetic.ts`](../scripts/seed-synthetic.ts), [`scripts/verify.ps1`](../scripts/verify.ps1), [`src/api/server.ts`](../src/api/server.ts) y [`src/infrastructure/packageLoader.ts`](../src/infrastructure/packageLoader.ts). `npm run db:seed` está definido; `docker compose up -d postgres` coincide con el servicio Compose. `SPEC.md` no existe y no se enlaza. La URL y CIDR de `v5` son solo la instantánea histórica anterior al retiro.

En la release `v5`, `.\scripts\verify.ps1` pasó 9/9 (`VERIFY OK`) y `git diff --check`; no se ejecutaron `cfn-lint`, `cfn-guard` ni `cfn-validate`. Los change sets no mostraron `VALIDATION_ERROR`.

## Estimación IA pago por uso (referencial)

No hay registro de factura ni consumo de tokens por sesión en Git. Para uso textual de asistencia de código, una sesión ligera puede costar desde centavos hasta pocos USD; sesiones con contexto extenso y muchas iteraciones, varios USD o más. Depende de modelo, entrada/salida, caché y herramientas; no es una tarifa verificada ni una factura. Excluye AWS.

**Mejora post-entrega:** importar y exportar un paquete sintético validado, con manifiesto y casos borde; mantener excluidos los datos locales de Git y del contexto Docker.

## Decisión de cierre y plazo

El stack se eliminó anticipadamente el **2026-12-19**, antes del plazo interno **2027-01-21**. CloudFormation confirma que el stack, el fallback activo y el ECR del proyecto ya no existen. No se abrió `0.0.0.0/0` en HTTP/3000: faltan TLS, autenticación y rate limiting.

Entrega local: desde la raíz, `npm install`, `node --test tests/noshowEngine.test.ts` y `npm run typecheck`; para el chequeo integral, `.\scripts\verify.ps1`. `DescribeBudgets` no devolvió nombres; confirmar manualmente en AWS Budgets si se configuró uno fuera del stack.
