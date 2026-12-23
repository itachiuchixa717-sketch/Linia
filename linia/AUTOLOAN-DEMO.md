# «Линия»: учебная входящая линия по автокредитам

Предпочтительный изолированный запуск: START-AUTOLOAN-DEMO.cmd (локальный адрес http://127.0.0.1:4180/autoloan). Этот отдельный сервер обслуживает только статические файлы учебного режима, не имеет API телефонии/моделей/CRM. Существующий START-DEMO.cmd и порт 4178 не затрагивает. В полной «Линии» также доступна ссылка «Автокредиты · демо» на http://127.0.0.1:4178/autoloan. Это **симуляция**: вымышленная методичка, синтетические роли, карточки хранятся в localStorage. Никаких реальных звонков, реальной CRM, индивидуальных условий, заявок на кредит, платежей или персональных данных.

## Что показывать

1. Открыть «Автокредиты · демо» и показать загруженную вымышленную методичку (6 правил). Скачать пример JSON, изменить ответы/загрузить другой учебный JSON. Поля: id (FAQ-...), topic, phrases (массив), answer, nextStep, необязательный followup (реплика для уточнения «что дальше?»).
2. Нажать «Запустить сценарий» и посмотреть диалог, ссылку на пункт методички и карточку. Три различных кейса: документы и условия, статус и просьба о сотруднике, график платежей и досрочное погашение + неизвестный вопрос. Ответы рассчитывает локальный детерминированный движок на каждой реплике; нет жёстких пар «номер сценария → итог».
3. Нажать «Прогнать все три»: три уникальные проверяемые учебные карточки в журнале. Повторный запуск обновляет прежнюю карточку. «Скачать карточки JSON» экспортирует их.
4. «Новый разговор» позволяет ввести собственные вымышленные реплики. При вопросе за пределами методички бот не выдумывает ответ и отмечает ручную проверку. Не вводить реальные идентификаторы; редактирование в демонстрации уменьшает риск случайной передачи номеров, не заменяет проверку защиты данных.

## Воспроизведение

- `node --test linia/checks/autoloan-demo.test.mjs` — направленные тесты методички, трёх кейсов, неизвестной формулировки, неоднозначности, защитных ответов и сохранения карточки.
- `node linia/checks/autoloan-demo-runner.mjs` — JSON с фактическими репликами и карточками для трёх тестовых звонков (входы заранее составлены, ответы вычисляются движком).
- Эта версия **не** подключает голосовую цепочку к новому режиму, не проверяет задержку, шум, акценты, перебивания или настоящую телефонию. Отдельные озвученные записи, если подготовлены, являются монтажом из рассчитанных реплик, не живыми звонками. Текущая голосовая ветка Astra, установленное приложение и прежние режимы сохранены.

## Windows demo app v2
Run START-LINIA-APP.cmd in the separate portable folder. It opens Chrome/Edge app mode (normal default browser fallback) on loopback 4181 and reuses only a verified v2 server. Do not copy over installed Linia. The clone includes three compact verified MP3s and matching reports in public/. No voice model or GPU is needed to play them. An existing Windows installation with the earlier audio-report and WAV-only assets can still play WAV. On non-Windows, run node autoloan-demo-server-v2.mjs and open http://127.0.0.1:4181/autoloan. The player only enables playback when every case transcript, speaker and FAQ source ID matches. Recordings are prerecorded and do not demonstrate live telephony, latency, or live speech recognition.

Audio provenance: public/audio-report.json reports the original WAV SHA-256, not the MP3 hash; public/compact-meta.json contains the exact MP3 sizes, hashes and durations. demo-audio/workflow-report.json and render_calls.py preserve the original fictional input/output and CPU rendering script. Re-rendering requires installed LiniaLab models; playing the committed MP3s does not. Audio bundle SHA-256 946b4ceabec30456f8a5f0f42f5bfae7506c729efb6e737068e36bce5b2a6776.

## V3 public-source training demo (23.12.2026)
Launch START-LINIA-APP-v3.cmd or node autoloan-demo-server-v3.mjs, opening 127.0.0.1:4182/autoloan. Earlier version remains separate. Guide uses public T-Bank help and product materials; not official T-Bank service, not an offer. Each FAQ contains its source URL and verification date. Workflow uses synthetic first call with website interest Toyota Corolla and explicit switch to Kia K5 automatic, preserving prior browsing history; no dealership inventory or eligibility inferred.

Conversation design references, public material: https://www.bitrix24.ru/journal/obrabotka-zvonkov/ ; https://helpdesk.bitrix24.ru/open/29192464/ ; https://www.retailcrm.ru/blog/posts/potrebnosti-klienta ; https://www.retailcrm.ru/blog/cases/belmarko . Greeting, contextual needs, answer, next action, updated card.

V3 compact audio replaces the demo player recording set; MP3 metadata in public/compact-meta.json, original waveform metadata in public/audio-report.json, rendering provenance in demo-audio/workflow-report-v3.json and render_calls_v3.py. Verified bundle SHA256 1c9ca88eceb9fb9b792ed2c8f9f1af5a6c3ecc23aac4acd57f5ef3e7cc828b99. Earlier recordings remain in Git history.

## V4 presentation app
Launch START-LINIA-APP-v4.cmd (4183). Local catalog/CRM: seed three fictional records and four fictional vehicle rows, select a demo ID and start conversation. JSON import validates the sample format. Operator can read prior interest, retrieve catalog data, change preference on explicit correction, record requested next action and commit to the local journal. No real dealership inventory or loan operations. Live mic is opt-in push-to-talk via local Vosk/T-One and Silero CPU, requiring local Windows LiniaLab runtime; if absent, continue text/recorded demo. No live performance claim.
