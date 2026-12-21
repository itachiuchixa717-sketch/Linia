param(
  [Parameter(Mandatory)][string]$Cases,
  [Parameter(Mandatory)][string]$Out,
  [ValidateSet('baseline','structured','model')][string]$Planner='baseline',
  [string]$CaseId='net-01',
  [ValidateSet('windows','piper')][string]$Caller='windows',
  [string]$Extra,
  [int]$TimeoutMs=70000,
  [switch]$Fast,
  [string]$Lab=(Join-Path $env:LOCALAPPDATA 'LiniaLab'),
  [string]$Installed=(Join-Path $env:LOCALAPPDATA 'Programs\Linia')
)
$ErrorActionPreference='Stop'
$casePath=(Resolve-Path -LiteralPath $Cases).ProviderPath
$outPath=[IO.Path]::GetFullPath($Out)
if(Test-Path -LiteralPath $outPath){throw 'Use a new output directory'}
$outParent=(Resolve-Path -LiteralPath (Split-Path -LiteralPath $outPath)).ProviderPath
$scratchName='_linia-case-'+[guid]::NewGuid().ToString('N')
$scratch=Join-Path $outParent $scratchName
$app=Join-Path $scratch 'app'
$rt=Join-Path $scratch 'isolated-localappdata'
$modules=Join-Path $rt 'LiniaLab'
$envTarget=Join-Path $modules 'env'
$site=Join-Path $envTarget 'Lib\site-packages'
$nodeEnv=[Environment]::GetEnvironmentVariables('Process')
New-Item -ItemType Directory -Path $site | Out-Null
try{
  $source=Split-Path -LiteralPath $PSScriptRoot
  Copy-Item -LiteralPath $source -Destination $app -Recurse
  Copy-Item -LiteralPath (Join-Path $Installed 'Speak.exe') -Destination $app
  Copy-Item -LiteralPath (Join-Path $Lab 'vosk-model-small-ru-0.22') -Destination $modules -Recurse
  if($Fast){Copy-Item -LiteralPath (Join-Path $Lab 'vosk-linia-short-turns') -Destination $modules -Recurse}
  New-Item -ItemType Directory -Path (Join-Path $envTarget 'Scripts') | Out-Null
  Copy-Item -LiteralPath (Join-Path $Lab 'env\pyvenv.cfg') -Destination $envTarget
  Copy-Item -LiteralPath (Join-Path $Lab 'env\Scripts\python.exe') -Destination (Join-Path $envTarget 'Scripts')
  Get-ChildItem -LiteralPath (Join-Path $Lab 'env\Lib\site-packages') |
    Where-Object Name -Match '^(vosk|srt|requests|urllib3|cffi|_cffi|tqdm|certifi|charset_normalizer|idna|colorama)([._-]|$)' |
    ForEach-Object {Copy-Item -LiteralPath $_.FullName -Destination $site -Recurse}
  if($Caller -eq 'piper'){
    Copy-Item -LiteralPath (Join-Path $Lab 'piper-vits') -Destination $modules -Recurse
    New-Item -ItemType Directory -Path (Join-Path $modules 'piper-files') | Out-Null
    Copy-Item -LiteralPath (Join-Path $Lab 'piper-files\vits-piper-ru_RU-dmitri-medium') -Destination (Join-Path $modules 'piper-files') -Recurse
    Get-ChildItem -LiteralPath (Join-Path $Lab 'env\Lib\site-packages') | Where-Object Name -Match '^numpy([._-]|$)' |
      ForEach-Object {Copy-Item -LiteralPath $_.FullName -Destination $site -Recurse}
  }
  foreach($name in $nodeEnv.Keys){
    if($name -like 'LINIA_*' -and $name -notlike 'LINIA_NETWORK_*'){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
  }
  $env:LOCALAPPDATA=$rt
  $env:LINIA_CASE_ISOLATED='1'
  $cmdArgs=@((Join-Path $app 'checks\case-audio-runner.mjs'),'--cases',$casePath,'--out',$outPath,
    '--planner',$Planner,'--timeout',"$TimeoutMs",'--id',$CaseId,'--caller',$Caller,'--fast',$Fast.ToString().ToLowerInvariant())
  if($Extra){$cmdArgs+=@('--extra',$Extra)}
  & node @cmdArgs
  if($LASTEXITCODE){throw "Audio case runner exited with status $LASTEXITCODE. Check the report for the exact result."}
}finally{
  [Environment]::SetEnvironmentVariable('LOCALAPPDATA',$nodeEnv['LOCALAPPDATA'],'Process')
  foreach($name in (@($nodeEnv.Keys)+@('LINIA_CASE_ISOLATED') | Select-Object -Unique)){
    if($name -like 'LINIA_*'){[Environment]::SetEnvironmentVariable($name,$nodeEnv[$name],'Process')}
  }
  $resolved=(Resolve-Path -LiteralPath $scratch).ProviderPath
  if(($resolved -eq $scratch) -and $resolved.StartsWith($outParent+'\_linia-case-',[StringComparison]::OrdinalIgnoreCase) -and
     $scratchName -match '^_linia-case-[a-f0-9]{32}$' -and
     -not((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)){
    Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction Continue
  }
}
