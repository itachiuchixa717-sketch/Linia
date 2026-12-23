# Восстановление «Линии» на другом компьютере

23.12.2026. **Это пошаговое восстановление учебного стенда, не готовый голосовой продукт.** Не копируйте целиком старый LiniaLab, Python venv, записи, базы, ключи и установленное приложение. В переданном инвентаре 26 каталогов суммарно занимают 12 939,2 MiB (12,64 GiB / около 13,6 GB). Большая часть — несколько альтернативных моделей, библиотеки и GPU-окружения; они не нужны одновременно. Предыдущие «около 11 ГБ» — грубая оценка.

## 1. Самый простой проверенный показ: без моделей

- Клонировать закрытый репозиторий на свой компьютер, установить Node.js 24 LTS с [nodejs.org](https://nodejs.org/en/download), если его нет.
- Windows: из каталога репозитория запустить `linia\START-DEMO.cmd`. Linux: `cd linia && node server.mjs`, затем открыть http://127.0.0.1:4178/.
- Для свежей исправленной диагностики используйте отдельную ветку `dot/browser-demo-1223` (не заменяет main). Сценарий этой ветки — текстовый, не готовый голосовой оператор.
- Включить «IT-поддержка», оставить голос и передачу в Django CRM выключенными. Ввести реплики клиента (см. `linia/DEMO-README.md`) и сохранить итог. Локальный учебный журнал не является интеграцией с рабочей CRM.
- Из `linia/` выполнить `node --test`. Эта проверка не скачивает веса и не запускает GPU.

**Почему на другой машине отсутствуют голос/модели:** текущие JS-воркеры ищут строго `%LOCALAPPDATA%\LiniaLab\env\Scripts\python.exe`, локальные бинарники и модели по именам ниже. На Linux этот путь Windows-специфичен. Текстовый интерфейс и тесты работают без моделей; Linux ASR/TTS/Qwen integration требует отдельного порта путей. Простое копирование Python venv между ОС не работает. `START-DEMO.cmd` специально очищает LINIA_* и использует пустой demo-profile; это предохранитель, а не ошибка установки.

## 2. Сначала диагностика: ничего не меняет и не скачивает

В репозитории есть Python 3.10+ stdlib скрипт `handoff/restore_lab.py`. Из корня:

```powershell
# Проверить произвольную отдельную рабочую папку; путь должен быть абсолютным.
$profile = Join-Path (Get-Location) 'runtime'
$lab = Join-Path $profile 'LiniaLab'
python -B handoff/restore_lab.py --lab "$lab"
python -B handoff/restore_lab.py --lab "$lab" --json
python -B handoff/test_restore_lab.py
```

По умолчанию в Windows проверяется только указанная или обычная LOCALAPPDATA, по известным именам, типам и размерам файлов. Не читает записи/содержимое базы, не запускает воркер, не скачивает. `--hash-local` дополнительно проверяет SHA-256 публичных файлов ASR/Piper, полученные с оригинального компьютера; `--hash-qwen15` отдельно считает SHA-256 компактной модели (более 1 ГБ). Отчёт `PATHS OK` означает **наличие путей, а не работоспособность или проверенную лицензию**. Linux требует явный `--lab`.

`model-files.json` — исходные размеры; `model-local-fingerprints.json` — полученные 23.12 SHA-256 ровно 36 публичных файлов Vosk, T-One и Piper, без пользовательских данных. Суммы архивов Vosk/T-One у издателя не подтверждены, зато скрипт строго проверяет извлечённые файлы по локальным SHA-256. Никаких весов этот коммит не содержит.

## 3. Отдельный Windows x64 профиль (CPU, без установки на систему)

Порядок действий для друга — только после выбора новых пустых путей. Если у него уже есть LiniaLab/venv, не поверх него. Python 3.14 x64 соответствует снимку исходной машины; версии PyPI ниже проверены как существующие, но полный чистый install и совместимость зависимостей пока не проверены. На другой машине их проверяет `pip --dry-run` и импорт. При ошибке не подменять драйверы и не ставить неизвестные DLL.

```powershell
# Только новая папка (заранее убедитесь, что она не существует).
New-Item -ItemType Directory -Path "$profile"
New-Item -ItemType Directory -Path "$lab"
py -3.14 -m venv "$lab\env"
$python = Join-Path $lab 'env\Scripts\python.exe'
& $python -m pip install --dry-run --only-binary=:all: 'vosk==0.3.45' 'numpy==2.5.5'
# Если dry-run успешен, явно установить только в новую среду:
& $python -m pip install --only-binary=:all: 'vosk==0.3.45' 'numpy==2.5.5'
& $python -m pip check
& $python -c "import vosk,numpy; print(numpy.__version__)"
```

Версии: [Vosk 0.3.45](https://pypi.org/project/vosk/0.3.45/), [NumPy 2.5.5](https://pypi.org/project/numpy/2.5.5/). Это минимальная среда ASR, не весь снимок `python-packages.json` и не lockfile. Установка является явным шагом на компьютере друга, не выполнена автоматически.

### Базовые модели из официальных источников

Скрипт загружает **ровно один указанный ресурс**, только при `--allow-download` и явном `--lab`; без флага печатает маршрут и размер, ничего не пишет. Проверяет размер/хэш, отказ при существующей цели/ссылках, ограничивает распаковку, не запускает бинарники. Ошибка проверки не устанавливает модель. `--allow-unpinned-archive` нужен для Vosk и T-One только потому, что SHA-256 целого архива издателем в доступных материалах не подтверждён: локальные файлы-оригиналы всё равно сверяются по SHA-256.

```powershell
# Сначала сухой план:
python -B handoff/restore_lab.py --lab "$lab" --fetch vosk22
# Затем опционально публичный архив ~45 MB (Alpha Cephei, Apache 2.0):
python -B handoff/restore_lab.py --lab "$lab" --fetch vosk22 --allow-download --allow-unpinned-archive
# Ускоренный профиль факультативен, точный файл конфигурации восстановлен.
# Выполнять только если "$lab\vosk-linia-short-turns" ещё не существует.
Copy-Item -LiteralPath "$lab\vosk-model-small-ru-0.22" -Destination "$lab\vosk-linia-short-turns" -Recurse
Copy-Item -LiteralPath 'handoff\vosk-short-turns.conf' -Destination "$lab\vosk-linia-short-turns\conf\model.conf" -Force
# Перепроверьте итоговые файлы, включая конфиг:
python -B handoff/restore_lab.py --lab "$lab" --hash-local
```

Оригинал [Vosk small-ru 0.22](https://alphacephei.com/vosk/models) сохранён без изменений; сокращённый локальный профиль меняет паузы правила 2/3/4 с 0.5/1.0/2.0 до 0.34/0.65/1.6 с. Это не гарантия задержки ответа: слишком короткое ожидание может обрезать мысль клиента.

Для второго ASR T-One, VAD и Piper нужен Sherpa:

```powershell
& $python -m pip install --dry-run --only-binary=:all: --target "$lab\piper-vits" 'sherpa-onnx==1.12.31'
# При наличии подходящих Windows x64 wheel:
& $python -m pip install --only-binary=:all: --target "$lab\piper-vits" 'sherpa-onnx==1.12.31'
# Опционально T-One (~138 MiB распакованная модель + токены, CPU):
python -B handoff/restore_lab.py --lab "$lab" --fetch t-one --allow-download --allow-unpinned-archive
```

[PyPI sherpa-onnx 1.12.31](https://pypi.org/project/sherpa-onnx/1.12.31/); [точная сборка T-One для Sherpa](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-ctc/t-one-ctc-models.html), [исходная модель/лицензия Apache-2.0](https://github.com/voicekit-team/T-one). Не требуется ставить Linux KenLM или Docker ради этого варианта. Только предыдущий синтетический тест Vosk + T-One на исходном компьютере получил 3/4 корректных основных реплик; не обещаем полное распознавание.

### Локальный генератор Qwen (не нужен для базового текста)

Сначала маленький CPU-вариант. `llama-cpu` — Windows x64 архив 26,4 MB, официальный тег b13468, CPU-only, SHA-256 издателя. Это отличается от прежнего локального Vulkan-пакета, но соответствует ожидаемому имени `llama-server.exe`; чистый запуск нового CPU бинарника не проверен. Не выбирайте CUDA/Vulkan на слабой машине.

```powershell
python -B handoff/restore_lab.py --lab "$lab" --fetch llama-cpu --allow-download
python -B handoff/restore_lab.py --lab "$lab" --fetch qwen15 --allow-download
# Чистая проверка весов (вычисление SHA-256, не инференс):
python -B handoff/restore_lab.py --lab "$lab" --hash-qwen15
```

| Выбор | Точный объём GGUF | Версия источника и подтверждение |
|---|---:|---|
| qwen15 | 1 117 320 736 B | [Qwen Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/commit/dd26da440ef0330c47919d1ecae0966d24022222), SHA-256 издателя и размер совпадают с размером инвентаря |
| qwen3-4b | 2 497 281 120 B | [Unsloth Q4_K_M](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/commit/18727206c51467496bfba014368bd0a30e97f411), SHA-256 источника и совпадающее имя/размер; заголовок GGUF локально указывает Unsloth |
| qwen35-4b | 2 740 937 888 B | [Unsloth Q4_K_M](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/commit/720bb031aae5488eae5d6a78768e6d826662b2ae), SHA-256 источника и совпадающее имя/размер; заголовок GGUF локально указывает Unsloth |

Каждый ресурс зафиксирован в коде конкретным полным commit и SHA-256, но **полный хэш существующих трёх локальных GGUF не вычисляли** (не перегружаем ноутбук). Если другу нужны именно старые байты, сравнить локальный SHA-256. Модели 4B загружать по одной, только по необходимости; параметры CPU производительности с ними ещё не доказаны. Лицензия моделей на указанных карточках Apache-2.0; [релиз llama.cpp b13468](https://github.com/ggml-org/llama.cpp/releases/tag/b13468), [контрольные суммы CPU-архива](https://github.com/ggml-org/llama.cpp/releases/expanded_assets/b13468).

### Запуск из восстановленного изолированного профиля

Только в новой PowerShell-сессии, независимо от установленной программы, порт 4178 должен быть свободен:

```powershell
Get-ChildItem Env:LINIA_* -ErrorAction SilentlyContinue | ForEach-Object { Remove-Item -LiteralPath ('Env:' + $_.Name) }
$env:LOCALAPPDATA = $profile
$env:LINIA_CPU_ONLY = '1'
node .\linia\server.mjs
```

Переменные меняются только в этой сессии, не в системе. Не используйте `START-DEMO.cmd` для этого этапа: он специально задаёт другой профиль. Открыть http://127.0.0.1:4178/modules только для наличия модулей; затем UI с вымышленными репликами, не реальная АТС. В режиме текста и при отключённых интеграциях проверить журнал. Остановить Ctrl+C. Не использовать установленный Vulkan-бинарник и флаг verified.txt CUDA; Mat direct voice не признан качественным, даже если его файлы присутствуют.

## 4. Что ещё требует ручного восстановления

| Компонент | Путь под LiniaLab | Проверенный следующий шаг/неустранённое ограничение |
|---|---|---|
| Piper Dmitri | `piper-files/vits-piper-ru_RU-dmitri-medium/{ru_RU-dmitri-medium.onnx,tokens.txt,espeak-ng-data}` | [Sherpa exact archive](https://k2-fsa.github.io/sherpa/onnx/tts/all/Russian/vits-piper-ru_RU-dmitri-medium.html). Распаковать вручную в новую папку. Четыре исходных файла внесены в local fingerprints; espeak-данные целиком не сверены. [Карточка голоса](https://huggingface.co/rhasspy/piper-voices/raw/main/ru/ru_RU/dmitri/medium/MODEL_CARD) указывает CC0 для датасета, отдельно сверить условия веса/движка. Низкое качество прежнего TTS, не финальный голос. |
| Mat-TTS v2 | `mat-v2/onnx`, `ncm_tts`, `dictionary`, `nn/nn_accent`, CAM++ и вспомогательные файлы; `mat-lib`, `e5-lib` | [Точный исходный commit 0a5d8bd3cd4585dffb8acfc9102999bfaebe7355](https://huggingface.co/matreek/mat-tts-v2/commit/0a5d8bd3cd4585dffb8acfc9102999bfaebe7355) подтверждён. В репозитории есть 612 MB ONNX-файлов: `cfm_cond,cfm_step,stage1_enc,stage2_prefix,stage2_blocks,vocos,stage2_aux,infer_onnx.py`; при ручной загрузке выбирать только ONNX + ncm_tts, а не все ~3 GB. CAM++ и RUAccent загружаются отдельно; их точные pinned версии и `voice_prior_gmm.npz`/локальные mixed-GPU конверсии не восстановлены. [Карточка](https://huggingface.co/matreek/mat-tts-v2) разделяет Apache-2.0 код, OpenRAIL weights, внешние компоненты MIT/Apache; требуется проверка полного набора условий. Не устанавливать общий requirements в старую среду: upstream ограничивает NumPy <2.3, исторический снимок 2.5.5. |
| Semantic E5 + reranker | `e5-files/model_quantized.onnx`, `tokenizer.json`; `rerank-files/model_quint8_avx2.onnx`, `tokenizer.json`; `e5-lib/onnxruntime`, `tokenizers` | Точные локальные размер/имена известны, оригинальная ревизия ONNX не подтверждена; не подменять произвольным E5 или MiniLM. Из инвентаря известны wheel версии onnxruntime 1.32.0, tokenizers 1.0.0, flatbuffers 26.12.11, packaging 26.4 и protobuf 7.37.0. Подбирать новые совместимые модели отдельно и тестировать без автоматического изменения статуса обращений. |
| VAD/Denoise/Focus | `audio-packages/{silero_vad.onnx,dpdfnet2.onnx,voxlock-1.3.1-py3-none-any.whl}`, `voxlock-v2/{enroll,chunk_int8}.onnx` | Локальные имена/версии известны, точные ONNX origins/revisions и лицензии VoxLock/DPDFNet не установлены. Silero VAD 6.3 wheel есть в инвентаре, но какой ONNX файл с него извлечён — не подтверждено. Не включать в релиз до проверки. |
| Voice conversion | `tone-files/{tone_color_extract_model.onnx,tone_clone_model.onnx}`, `pitch-lib` | Оригинальная версия конверсии не подтверждена, не декларировать права. Перенос личных голосовых образцов исключён. |
| CUDA, DirectML, mixed-GPU, PyTorch/Silero | `linia-cuda1244`, `directml-*`, `mat-gpu-mixed-v1`, `sil56/v5_6_ru.pt` | Не нужны для CPU-показа; там разные нативные ABI и громоздкие копии. Не переносить verified.txt с чужой машины. Два уже прослушанных Silero голоса отклонены владельцем. |
| Windows Speak.exe / launcher | Отдельный установленный app, не LiniaLab | Исходники исторических .NET-ярлыков, сборка установщика не найдены; не копировать неподписанные бинарники в новый продукт. /demo и START-DEMO.cmd доступны без них. |
| Fresh Django CRM | `django-crm/linia-lab.sqlite3`, `webcrm/linia_settings.py` | В репозитории есть `lab-crm-source`, исходники и AGPLv3; не копировать прежнюю БД. Для отдельной проверки `& $python -B -I -X utf8 linia/checks/lab-crm-retry.py --crm-source (Resolve-Path lab-crm-source)` после установки совместимых зависимостей в новую среду. Требуется отдельный dry-run requirements (включает mysqlclient/psycopg несмотря на SQLite; если колёс нет, выяснять зависимость, не ставить системный MySQL). Тест сам создаёт временную БД и вымышленного owner. Полный интерфейс Django CRM с шаблонами и статикой необходимо восстановить из [upstream](https://github.com/DjangoCRM/django-crm) в отдельном контуре и проверить AGPL. |

## 5. Честный текущий статус

- Публичные источники Vosk, T-One, компактного Qwen, двух Unsloth-квантов и CPU-пакета llama.cpp определены; зафиксированы точные SHA-256 издателя для GGUF/CPU-бинарника и контрольные суммы оригинальных ASR/Piper файлов.
- Маленькая конфигурация коротких пауз Vosk восстановлена байт-в-байт; не скачивать повторно полный профиль, если стандартный Vosk уже есть.
- Скрипт проверен автономными тестами (без сетевых моделей): защита от обхода пути, неверного размера и перезаписи; dry-run без сети, точный контроль SHA-256 локальных установок. Он **не устанавливает Python, не выбирает драйверы, не выполняет модель**.
- 100% переносимость полного голосового стека не подтверждена. Веса, новые WAV, реальные клиенты и ключи в Git не добавлены. Синтетическая запись короткой фразы VoxCPM2 и экспериментальные ноутбуки не означают рабочую интеграцию. Отдельно: голос естественным не признан, цель ≤1 с и 12 ч не доказаны.

### Реальная контрольная загрузка 23.12
В отдельной облачной временной папке скрипт успешно скачал официальный Vosk small ru 0.22: ровно 46 236 750 байт, наблюдённый SHA-256 архива `961d5ff98a17f4aa6de69864d0aa71fa5bac682301d2b5d17a3f24c5c99a46d4`. Это наблюдённая сумма, не опубликованная издателем подпись. Все 14 распакованных файлов посимвольно совпали с SHA-256 оригинальной Windows-модели. Следовательно, базовые веса Vosk можно воспроизвести без пересылки с ноутбука. Инференс не запускали: в текущей облачной среде не установлен Python-пакет Vosk. Веса остаются вне Git.
