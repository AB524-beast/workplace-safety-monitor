$root = "D:\projects\workplace-safety-monitor"

Start-Process -FilePath "powershell.exe" -ArgumentList @(
"-NoExit",
"-Command",
"Set-Location '$root\server'; .\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000"
)

Start-Process -FilePath "powershell.exe" -ArgumentList @(
"-NoExit",
"-Command",
"Set-Location '$root\web'; npm run dev"
)

Write-Host "Started FastAPI on http://127.0.0.1:8000 and Dashboard on http://127.0.0.1:5173"