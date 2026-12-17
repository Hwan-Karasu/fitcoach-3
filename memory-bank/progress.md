# Progress — 2026-12-17

- Зафиксирован build78. В «Пред.» ширина и радиус обводки постоянны при смене недели, пустая ячейка прозрачна. Тесты тренировок прошли 328/328. Проверка исправления на телефоне открыта.
- [Следующий срез по Product Contract и предложение «Гибрид»](../docs/PRODUCT_NEXT.md).

Прежняя версия — `archive/progress-before-bkp-audit-2026-11-11.md`.

## Сделано
- **PART-FLICKER-1 / UIX-FIT-14 (12 ноября):** см. `activeContext.md`; test:foundation 1319/1319. Техдолг: нет таймаута у `preload` (`app/navigation/ClientPrimaryNavigators.tsx`, ветка дневника — при зависании SQLite полоса участников занята). TEST-LIST-1: в `test:foundation` склеенные `health-resync` и `visible-set-state` разделены — +10 тестов, 1329/1329.
- **WEEK-NAV-1 (12 ноября, ADR-075):** смена недели в дневнике без выхода к списку; тесты в `training-periodized.test.ts`; test:foundation 1317/1317. Техдолг: `npm run lint` в цепочке иногда видит `artifacts/r7-check` (отдельный запуск чистый).
- **CAL-1 (12 ноября, UI-OWN-094):** единый календарь вместо библиотеки, 10 мест вызова на профилях, точки питания, тест `calendar-rules.test.ts` (10), test:foundation 1315/1315. На телефоне не проверено. Техдолг: время открытия листа (1404 страницы-месяца) не измерено; `MetricScreen`/`PeriodPill` держат свои быстрые периоды отдельно от календаря.
- **ICONS-1 (12 ноября, UI-OWN-093):** значки оборудования владельца, плитки одной высоты, каталог упражнений в боковом меню, build59. Тест `apps/mobile/scripts/equipment-glyphs.test.ts`; test:foundation 1307/1307. На телефоне не проверено. Техдолг: время отрисовки 60 плиток на телефоне не измерено; у фитбола, каната, скамьи, канатов прежние значки (в папке нет подходящих файлов).
- **KBD-GAP-1, UIX-FIT-13 (11 ноября):** пустая полоса под нижней панелью — свой `KeyboardInsetView` вместо KAV keyboard-controller (причина и проверки — `docs/PROJECT_STATUS.md`); фильтры рецептов без полей «от — до». На телефоне не проверено.
- **ARCH-HARDEN-1 (11 ноября):** 4 среза 1a–1d, см. `activeContext.md` и отчёт; стенд `apps/mobile/scripts/boot-bench.ts` (артефакты `artifacts/arch-hardening`). Срез 1e: завершённое восстановление при запуске определяется чтением, без обслуживания базы. Техдолг из отчёта: 10–12 SQL на запись подхода (R2); `previousOf` и `listActiveWorkouts` без подходящего индекса (R3, R4); учёт и анкета по одному клиенту в `rosterOverview.ts:151` (R5).
- **UIX-FIT-11 (11 ноября):** 11a запуск/сводка/KAV, 11b таймер без вопроса + настройка, 11c карусель дней, 11d чип/подсветка/фильтры. typecheck, lint, arch, secrets, source PASS; test:foundation 1291/1291. На телефоне не проверено. Техдолг: мемоизация карточек приёмов `NutritionDiaryScreen.tsx` не сделана (нужен замер); `compactTimerCount` (`restPanelRules.ts:35`) не учитывает более широкий завершённый чип при нескольких таймерах.

## Открыто / техдолг
- **BKP:** BUG-01 не воспроизведён — нужен код ошибки с телефона; Kotlin-хеш не запускался на устройстве; время Hermes/телефона и копия ~70 МБ не измерены; `BackupExclusive.ts` без таймаута нативного вызова; `BackupStorageModule.kt` читает файл трижды при публикации; `AutomaticBackupService.ts` не сверяет внешние файлы без записей. Остаточный риск F1 (native-хеш при создании без JS-подтверждения).
- Из ревью (`docs/REVIEW_FIXES_2026-11-10.md`): жесты `TimelineGrid.tsx:194,278` без `useMemo`; read-model ростера «нет данных календаря» = ноль; `restTimerDiagnostics.render` убрать после приёмки p50/p95; маршруты `WorkspaceDev`/`SqliteDev` в `PrototypeShell.tsx` без входа; `tabBarStyle: {height: 0}` (`RootTabs.tsx`, `ClientWorkspaceNavigator.tsx`); `ApplicationServices.weekCopy/weekSwap` без потребителей.
- UI: статусы IMPLEMENTED_NOT_DEVICE_VERIFIED не равны приёмке; остатки в `docs/ui/UIX_BACKLOG.json`. INPUT-LAG-1: если p95 заметен — memo-карточка упражнения в `WorkoutScreen.tsx`. REST-INSET-1: погрешность нескольких dp.
- AUD28-10 SegmentedControl; WorkoutsEditor/Sortable.Grid (медленная смена недели — решение владельца); CA-23 большие книги; CA-24 inline requires; CA-19 нет react-hooks lint; CA-12 не трогать.
- I01-USER-PARITY: 544 значения и 243 занятия без даты. REL-ANDROID: debug-подпись, releaseReady:false.
Подробный журнал — `docs/PROJECT_STATUS.md`.
