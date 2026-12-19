# Demo opcional en AWS

AWS es una alternativa de demostración, no un requisito del MVP. Usa datos sintéticos; no introducir datos personales, clínicos ni credenciales reales. App Runner devolvió HTTP `400` por un error de suscripción en la cuenta; por eso se usa EC2 Docker.

## Estado verificado

| Stack | Imagen | Demo y acceso | Salud |
|---|---|---|---|
| `UPDATE_COMPLETE` | `v5`, `DeployService=false`, `DeployEc2Fallback=true` | [http://ec2-44-200-203-212.compute-1.amazonaws.com:3000](http://ec2-44-200-203-212.compute-1.amazonaws.com:3000), IP `44.200.203.212`; CIDR `186.10.141.193/32` | `/health`: `estado=ok`, `packageLoaded=true` |

El ciclo de `v5` recreó solo el fallback EC2; ECR, VPC, RDS y Secrets Manager se conservaron. RDS permanece privado, pero el servidor usa un repositorio en memoria y aún no conecta Prisma ni persiste en PostgreSQL.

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

La EC2 `t3.micro` expone HTTP/3000 solo al CIDR `/32` configurado; no abre SSH. ECR es privado y los tags son inmutables. La demo no tiene autenticación/RBAC y no es una configuración de producción.

## Reconstrucción y publicación

Requiere PowerShell, AWS CLI autenticado en la cuenta `104531737848`, Docker Desktop/Engine y un tag ECR nuevo. No sobrescribas un tag inmutable existente.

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

`npm run build` apunta a un `tsconfig.build.json` que no está en el repositorio. La imagen compila con `tsc --project tsconfig.json`; en la entrega se omitió el typecheck local porque falta `node_modules/.bin/tsc.cmd`.

## Bitácora y trazabilidad

ECR contiene los tags `v1`–`v5`; Git no tiene tags de versión ni referencias de commit que identifiquen `v1`–`v3`, por lo que no se les atribuyen duraciones. Horarios del log en `-03:00`; los intervalos son tiempo transcurrido, no tiempo efectivo de trabajo.

| Hito | Evidencia y tiempo observado |
|---|---|
| v1–v3 | Sin mapeo verificable a commits Git. |
| Base AWS y fallback | `360f183`, 00:35:19; `af1e174`, 01:34:23; 59 min 04 s transcurridos. |
| v4 | `a0372c7`, 2026-12-19 11:25:06: habilita `ImageTag` en el fallback. |
| v5 | `e987b99`, 2026-12-19 14:06:24: UI; `dd813d4`, 14:21:34: documentación. |
| Intervalos Git | 2 h 41 min 18 s entre el commit asociado a v4 y el de UI v5; 15 min 10 s entre los dos commits v5. No son horas facturables. |

**Auditoría de referencias:** existen `infra/template.yaml`, `Dockerfile`, `.dockerignore`, `scripts/seed-synthetic.ts`, `scripts/verify.ps1`, `src/api/server.ts` y `src/infrastructure/packageLoader.ts`. `npm run db:seed` está definido; `docker compose up -d postgres` coincide con el servicio Compose. `SPEC.md` no existe y no se enlaza. CloudFormation confirma el endpoint y CIDR de la tabla de estado.

La verificación de entrega fue `.\scripts\verify.ps1` (**9/9, `VERIFY OK`**) y `git diff --check`. No se ejecutaron `cfn-lint`, `cfn-guard` ni `cfn-validate`; los change sets de AWS no mostraron `VALIDATION_ERROR`.

## Estimación IA pago por uso (referencial)

No hay registro de factura ni consumo de tokens por sesión en Git. Para uso textual de asistencia de código, una sesión ligera puede costar desde centavos hasta pocos USD; sesiones con contexto extenso y muchas iteraciones, varios USD o más. Depende de modelo, entrada/salida, caché y herramientas; no es una tarifa verificada ni una factura. Excluye AWS.

**Mejora post-entrega:** importar y exportar un paquete sintético validado, con manifiesto y casos borde; mantener excluidos los datos locales de Git y del contexto Docker.

## Retiro y plazo

Elimina el stack a más tardar el **2027-01-21** para detener los cargos:

```powershell
aws cloudformation delete-stack --stack-name noshow-demo-aws --region us-east-1
```

La orden es asíncrona. El presupuesto, si se creó, no pertenece al stack y debe eliminarse aparte.
