$env:PYTHONIOENCODING='utf-8'; $env:HF_HUB_DISABLE_SYMLINKS_WARNING='1'
Set-Location $PSScriptRoot\..
foreach($m in 'small','medium','large-v3-turbo','large-v3'){ .\.venv\Scripts\python.exe eval/bench.py $m 2>eval/err_$m.txt | Out-File -Encoding utf8 "eval/result_$m.json" }
'done' | Out-File eval/bench.done
