$ErrorActionPreference = "Stop"

Set-Location -LiteralPath $PSScriptRoot

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Host "Git nao encontrado. Instale em https://git-scm.com/download/win e rode novamente."
  exit 1
}

git init
git branch -M main
git add .

try {
  git commit -m "primeiro commit"
} catch {
  Write-Host "Nenhuma alteracao nova para commit (ou commit ja criado). Seguindo..."
}

$remoteUrl = "https://github.com/jeffersonadware/disparadador.git"
$hasOrigin = git remote | Select-String -SimpleMatch "origin"
if ($hasOrigin) {
  git remote set-url origin $remoteUrl
} else {
  git remote add origin $remoteUrl
}

git push -u origin main

Write-Host "Projeto enviado para $remoteUrl"
