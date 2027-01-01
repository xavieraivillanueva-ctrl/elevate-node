# ==============================================================
# deploy.ps1 - Script de despliegue unificado Elevate Node (B2C + B2B)
# Uso: .\deploy.ps1 "mensaje del commit"
# ==============================================================
param(
  [string]$mensaje = 'chore: actualizacion elevate node'
)

Write-Host '============================================' -ForegroundColor Cyan
Write-Host '  ELEVATE NODE - DEPLOY UNIFICADO B2C + B2B ' -ForegroundColor Cyan
Write-Host '============================================' -ForegroundColor Cyan

# 1. Compilar B2C y B2B (tsc && vite build)
Write-Host ''
Write-Host '[1/5] Compilando elevate-b2c...' -ForegroundColor Yellow
Push-Location apps\elevate-b2c
npm run build
if ($LASTEXITCODE -ne 0) { Write-Host 'ERROR en build b2c' -ForegroundColor Red; Pop-Location; exit 1 }
Pop-Location
Write-Host '  OK - b2c compilado' -ForegroundColor Green

Write-Host ''
Write-Host '[2/5] Compilando elevate-b2b...' -ForegroundColor Yellow
Push-Location apps\elevate-b2b
npm run build
if ($LASTEXITCODE -ne 0) { Write-Host 'ERROR en build b2b' -ForegroundColor Red; Pop-Location; exit 1 }
Pop-Location
Write-Host '  OK - b2b compilado' -ForegroundColor Green

# 2. Git commit + push (si hay cambios)
Write-Host ''
Write-Host '[3/5] Subiendo cambios a GitHub...' -ForegroundColor Yellow
git add -A
$status = git status --porcelain
if ($status) {
  git commit -m $mensaje
  git push origin main
  Write-Host '  OK - GitHub actualizado' -ForegroundColor Green
} else {
  Write-Host '  OK - Sin cambios pendientes en Git' -ForegroundColor DarkGray
}

# Helper para preparar Build Output API v3 (cabeceras de seguridad, assets primero, fallback SPA)
function Prepare-VercelOutput($appDir) {
  $outDir    = "$appDir\.vercel\output"
  $staticDir = "$outDir\static"
  Remove-Item -Recurse -Force $outDir -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force -Path $staticDir | Out-Null
  $csp = "upgrade-insecure-requests; default-src 'self' https: 'unsafe-inline' 'unsafe-eval' data: blob:; connect-src 'self' https: wss:; font-src 'self' https: data: https://fonts.gstatic.com; img-src 'self' https: data: blob:; media-src 'self' https: blob:; frame-src 'self' https://js.stripe.com https://hooks.stripe.com https://*.supabase.co;"
  $configObj = [ordered]@{
    version = 3
    routes  = @(
      [ordered]@{
        src      = '/(.*)'
        headers  = [ordered]@{
          'Strict-Transport-Security' = 'max-age=63072000; includeSubDomains; preload'
          'X-Content-Type-Options'    = 'nosniff'
          'X-Frame-Options'           = 'DENY'
          'Referrer-Policy'           = 'strict-origin-when-cross-origin'
          'Content-Security-Policy'   = $csp
        }
        continue = $true
      },
      [ordered]@{
        src      = '^/(index\.html|sw\.js)?$'
        headers  = [ordered]@{ 'cache-control' = 'no-cache, no-store, must-revalidate' }
        continue = $true
      },
      [ordered]@{
        src      = '/assets/(.*)'
        headers  = [ordered]@{ 'cache-control' = 'public, max-age=31536000, immutable' }
        continue = $true
      },
      [ordered]@{ handle = 'filesystem' },
      [ordered]@{ src = '/(.*)'; dest = '/index.html' }
    )
  }
  $configJson = $configObj | ConvertTo-Json -Depth 10 -Compress
  $configJson | Set-Content -Path "$outDir\config.json" -Encoding utf8
  Copy-Item -Path "$appDir\dist\*" -Destination $staticDir -Recurse -Force
}

# 3. Deploy B2C
Write-Host ''
Write-Host '[4/5] Desplegando elevate-b2c a Vercel...' -ForegroundColor Yellow
Prepare-VercelOutput 'apps\elevate-b2c'
Push-Location apps\elevate-b2c
vercel deploy --prebuilt --prod
if ($LASTEXITCODE -ne 0) { Write-Host 'ERROR en deploy b2c' -ForegroundColor Red; Pop-Location; exit 1 }
Pop-Location
Write-Host '  OK - elevate-b2c desplegado' -ForegroundColor Green

# 4. Deploy B2B
Write-Host ''
Write-Host '[5/5] Desplegando elevate-b2b a Vercel...' -ForegroundColor Yellow
Prepare-VercelOutput 'apps\elevate-b2b'
Push-Location apps\elevate-b2b
vercel deploy --prebuilt --prod
if ($LASTEXITCODE -ne 0) { Write-Host 'ERROR en deploy b2b' -ForegroundColor Red; Pop-Location; exit 1 }
Pop-Location
Write-Host '  OK - elevate-b2b desplegado' -ForegroundColor Green

Write-Host ''
Write-Host '============================================' -ForegroundColor Green
Write-Host '  DEPLOY COMPLETADO B2C + B2B!' -ForegroundColor Green
Write-Host '  B2C: https://elevate-b2c.vercel.app' -ForegroundColor Green
Write-Host '  B2B: https://elevate-b2b-nine.vercel.app' -ForegroundColor Green
Write-Host '============================================' -ForegroundColor Green
