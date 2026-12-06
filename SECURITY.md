# Политика безопасности (Security Policy) — Shorts Studio

## 1. Архитектура безопасности (Local-First)
- В публичном репозитории и собранных дистрибутивах (`.exe`) **нет** API-ключей, OAuth-секретов, токенов и пользовательских медиафайлов (директория `storage/` полностью исключена через `.gitignore` и `!storage/**` в `electron-builder`).
- Все пользовательские настройки, ключи (Gemini, OpenAI, YouTube, Instagram, TikTok) и проекты хранятся **локально** на компьютере пользователя в `%APPDATA%\shorts-studio\storage\db.json`.
- Все `.exe` сборки могут проверяться по контрольным суммам `SHA256SUMS.txt` и собираются открытым CI-пайплайном `.github/workflows/release.yml`.

## 2. Проверка подлинности релиза (Windows PowerShell)
```powershell
Get-FileHash ".\Shorts Studio 1.0.0.exe" -Algorithm SHA256
Get-FileHash ".\Shorts Studio Setup 1.0.0.exe" -Algorithm SHA256
```

## 3. Сообщение об уязвимостях
Если вы обнаружили уязвимость безопасности в веб-сайте, Electron main-процессе, FFmpeg-пайплайне или OAuth-обработчиках:
- Пожалуйста, не публикуйте эксплойт публично до выпуска патча.
- Отправьте отчёт с шагами воспроизведения через GitHub Security Advisories (`Private vulnerability reporting`) в репозитории `https://github.com/q3nxyy/shorts-studio`.
