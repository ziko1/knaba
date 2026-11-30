# KnaBa — інтегрована пам'ять продукту

## 30.11.2026 — стан демонстрації та робочого підключення

Android Demo 17 на `7690352e15146835c05788e820c233c6f685f7c5` пройшов на емуляторі Android 16 автономні сценарії партнера й працівника. SHA-256 встановленого APK — `ae723eb644af99f7115e3ec52e5e89d5392cb5949ad89d9a72bb9dbe7f12006e`. [Перевірка збірки](https://github.com/ziko1/knaba/actions/runs/46425371808).

30 листопада партнерський `/ready` повернув `ready=true`, `database=CONNECTED`, `mode=TEST`. Офіційний `knaba.de/api/public/release` повернув `stage=prototype`, `erpOrigin=null` та статус `pending` для Android і iOS. Для приймання робочої версії ще потрібні підписані пакети власника, робоче підключення ERP та перевірка погоджених сценаріїв на фізичних пристроях. Повний перелік включає також передачу оператору й приймання компанією. [Критерії передачі](CONTINUATION_2026-11-21_UK.md).

## 25.11.2026 — партнерські замовлення

Погоджений партнер отримує замовлення через прив’язку акаунту сайту до користувача ERP та чинне призначення контрагента власником. Вебкабінет і мобільні клієнти використовують спільну серверну проєкцію замовлення. Власник зі свіжою MFA може перевірити версію призначення перед відкликанням. Дії, відповіді та порядок відкликання до відкату описано в [контракті](PARTNER_CABINET_CONTRACT_UK.md).

У публічному маніфесті KNABA 25 листопада `erpOrigin` був порожнім. Бот на `bot.knaba.de` повідомляв інший SHA. Приймання на окремому TEST-сервері та фізичних пристроях відкрите. Для вимог усіх ролей, оператора та передачі замовнику чинний [план приймання](CONTINUATION_2026-11-21_UK.md).

## 08.11.2026 — спільний серверний кандидат, реалізації з паралельних гілок

Зведено акаунт/пароль/сесії з auth migration002, guest expiry/revoke з Drizzle0015, Lead Agent, vehicle trips, native0.6.0 build10, партнерів та private backup guards на базі131e582 без заміни чинних F2/F4/C08. Виявлено й виправлено routine deploy guard для VPS SQL. [Обсяг, міграція, фактичні обмеження і відкрита черга](SERVER_INTEGRATION_2026-11-08_UK.md); [source/independent/server evidence](evidence/server-integration-20261108/). Exact combined CI і upload receipts записуються після виконання. Серверний upload дозволено користувачем; activation блокується доступом до /srv/knaba. Whole product NOT_READY; первинні V3/V4 критерії не перепозначено.

## 08.11.2026 — C08-C прийнято; F4-C1 identity privacy export

C08-C прийнято на `4e6ac0990ddd73bed142ab05b5f7579d8ed3048a` / [PR136](https://github.com/ziko1/knaba/pull/136), [CI42491574791](https://github.com/ziko1/knaba/actions/runs/42491574791), attempt1: ERP3144/126 файлів, notification-policy PostgreSQL21 включно з7 новими cases, template-origin19; bridge82, site732+37+35+10+8+297, root30. Усі4 mandatory jobs SUCCESS, acceptance skips0, independent source/raw-log ACCEPT. [Receipt](evidence/template-origin-20261108/accepted-4e6ac0.json). Duplicate push42491540824 SUCCESS; correction не знадобилась.

F4-C1 додає окремо погоджуваний `knaba-dsar-v2` для власної ERP-local identity history у PROFILE. Initial actual-builder RED відтворив відсутність exact legal-approval revision guard; новий код перевіряє reviewed revision і збережену request projection. Legacy approved без поля лишається v1; canonical v1 bytes та вже створені artifacts збережено. Reader працює в поточній company transaction, виключає proof/credential hashes і непідтверджені чужі preview identities, відхиляє overflow/invalid lineage до artifact write. Початково97 CPU PASS; після незалежного review scope-mutation RED→GREEN фінальні36 нових +62 governance =98 PASS. Final TypeScript exit0 і root30 PASS;12 незалежно написаних PostgreSQL cases прийняті root на рівні source, локально NOT_RUN. Exact-source CI нового кандидата ще NOT_RUN. [Контракт](IDENTITY_PRIVACY_EXPORT_2026-11-08_UK.md).

F3 issuance, F4 identity retention/erasure/restore/background policy, TPL01–18 та specialist/device/company/provider/load gates залишаються OPEN. Паралельний mobile branding0.6.0 у PR135 має власний source/CI; прийняті bb223af0.5.x packages не називаються найновішими. Whole product NOT_READY; original72 V4/475 V3 не перепозначено.

## 08.11.2026 — KN-C08-B прийнято; template delivery consumer

KN-C08-B прийнято на `d76bb939c83103fcbf4ed4374a48f4ea85b920d2` / [PR134](https://github.com/ziko1/knaba/pull/134), [CI42489218942](https://github.com/ziko1/knaba/actions/runs/42489218942): ERP3118/125 файлів, зокрема всі244 configuration cases; bridge82, site732+90+297, root30. Усі4 required jobs SUCCESS, acceptance skips0; independent source/raw-log ACCEPT. [Receipt](evidence/production-config-20261108/accepted-d76bb9.json). Native artifacts лишаються на окремому accepted bb223af.

KN-C08-C продовжує підтверджений template-origin consumer gap. TEMPLATE без явної валідної адреси має завершуватися FAILED/DEFINITIVE до SENDING/provider call, зі збереженням TEXT/WEB без origin та validated raw URL у claim snapshot. Початковий actual-consumer RED відтворив SENDING/attempts1; після fix237 focused CPU PASS, включно з19 новими cases. Ці SQL/actor/provider doubles не є PostgreSQL або live Meta acceptance. Незалежний runtime/CPU review ACCEPT; root окремо прийняв7 нових actual leased PostgreSQL cases на рівні source. Фінальні TypeScript і root30 PASS. Actual SQL та exact-source CI нового commit ще NOT_RUN. [Контракт](TEMPLATE_ORIGIN_GUARD_2026-11-08_UK.md).

F3 issuance, решта F4 policy/privacy, template catalog і specialist journeys, GIT_SHA adjacent audit та physical/company/provider/load/restore gates лишаються OPEN. Whole product NOT_READY; original72 V4/475 V3 не перепозначено.

## 08.11.2026 — зведений native/backend кандидат прийнято; KN-C08-B

Спільний source `bb223af67af9eae5f11e7ca225f89ddf97a8e4e2` / [PR133](https://github.com/ziko1/knaba/pull/133) прийнято незалежно: [repository CI42486326925](https://github.com/ziko1/knaba/actions/runs/42486326925) — ERP 2969/124 файли, bridge 82, site 732+90+297, root 30; [native CI42486326902](https://github.com/ziko1/knaba/actions/runs/42486326902) — Android 32 JUnit, lint 0 errors/20 warnings, APK/AAB; iOS 67 XCTest на iPhone 16/iOS 18.5 Simulator. Усі required jobs SUCCESS, acceptance skips 0. [Source-bound receipt](../mobile/evidence/native-consolidation-20261108/accepted-bb223af.json). Це debug Android і unsigned iOS simulator; owner signing/device/store gates відкриті.

На цій прийнятій базі ізольовано реалізовано KN-C08-B: explicit production company, strict/canonical API origin, optional raw worker origin, узгоджені BOT/preflight guards і runtime Docker dependency. Локально initial focused 238 PASS; після вузького BOT grammar RED→GREEN — final affected 137 PASS, TypeScript PASS. Ці overlapping runs не підсумовуються. Exact-source hosted acceptance нового source ще PENDING. [Контракт](PRODUCTION_CONFIG_GUARDS_2026-11-08_UK.md), [input evidence](evidence/production-config-20261108/verification.json).

F3 issuer, решта F4 privacy/retention/background policy, template-origin consumer gap, повні specialist/device/company/provider/load/restore acceptance залишаються OPEN. Whole product NOT_READY; вихідні 72 V4 / 475 V3 критерії не перепозначені.

## 08.11.2026 — C08 accepted; current native/backend source consolidation

C08 прийнято на `e747fd94e219e09faffea96c2f9f84be15a6def1`, [PR132](https://github.com/ziko1/knaba/pull/132), [CI42483792274](https://github.com/ziko1/knaba/actions/runs/42483792274): ERP 2905/124 файли, bridge 82, site 732+90+297, root 30, усі required jobs SUCCESS, independent ACCEPT. Ці результати належать саме e747.

Ізольоване зведення переносить прийняті iOS 0.5.1 source changes з `65f341e…` до цієї backend-бази. Android, API/worker та сайт збережені. Локально 126 native registry contracts, TypeScript і 30 root checks PASS; combined exact-source/native CI ще NOT_RUN. [Контракт зведення](NATIVE_CONSOLIDATION_2026-11-08_UK.md). COMPANY_ID/origin audit стоїть окремо в черзі. Whole product NOT_READY; original V4/V3 criteria не перепозначені.

## 08.11.2026 — F4-B accepted; KN-C08 explicit runtime mode

F4-B прийнято на e740ef969e2a6a261f0e7ba613b741ed889ec0fe / [PR131](https://github.com/ziko1/knaba/pull/131) / [CI42481614075](https://github.com/ziko1/knaba/actions/runs/42481614075): ERP — 2832 тести у 122 файлах; bridge — 82 (усі 51 F4-B, upgrade та 17 self-dispatch); site — 732+90+297; root — 30; усі 4 jobs SUCCESS без acceptance skips, незалежний review ACCEPT. Початковий fixture FAIL збережено в [evidence](evidence/federated-session-authority-20261108/verification.json).

Наступна ізольована гілка feat/knaba-explicit-runtime-mode-20261108 виправляє KN-C08: явний APP_MODE до запуску API/worker/preflight, узгодженість injected Engine і worker mode, staging helper без implicit DEMO. [Контракт](EXPLICIT_RUNTIME_MODE_2026-11-08_UK.md). Незалежний source review ACCEPT; локально 123/123 focused, 1 цільова integration fixture, TypeScript і 30/30 root PASS. Exact-source hosted acceptance ще PENDING; F3, решта F4, F5 та whole product NOT_READY.

## 08.11.2026 — F4-B source reviewed; actual acceptance pending

Незалежно прийнято separate federated store/reader та current signed site authority, exact outage-safe logout і вузьке завершення self-dispatch із terminal session revocation. Додано51 actual bridge case; SQL/HTTP acceptance ще NOT_RUN. Локально128 focused CPU (останній guard delta повторно27),95 site checks,30 root, candidate ERP build; ці overlapping proofs не додаються й не замінюють exact-commit CI. [Input hashes, review, local logs і межі](evidence/federated-session-authority-20261108/verification.json). Новий flag defaultoff; F3 issuance, рештаF4 policy/privacy, F5 і весь продукт NOT_READY.

## 08.11.2026 — F4-A accepted; F4-B source continuation

F4-A accepted на exact source `5133519984b6b50676393a7c4c4e541677d2cefa`, tree `4f0115028e6677a788b1579a18507f045e2c0070`, [PR130](https://github.com/ziko1/knaba/pull/130), [CI42475824054](https://github.com/ziko1/knaba/actions/runs/42475824054): ERP2820/122 files (22 actual request-authority HTTP/PG +16 CPU), bridge31, site732+90+268, root30, усі4 required jobs SUCCESS без acceptance skips. Незалежно звірено10input hashes і4raw logs. Це приймання local cookie/device fences, не всього F4.

Наступний isolated candidate `feat/knaba-federated-session-guards-20261108` від513351 додає окремий federated session store/reader, current signed site introspection, terminal revocation і outage-safe exact logout. Browser issuer/login exchange не створено; новий flag defaultoff. [Контракт і межі](FEDERATED_SESSION_AUTHORITY_2026-11-08_UK.md). Actual combined PostgreSQL/SQLite acceptance F4-B ще NOT_RUN; F3, повний F4 privacy/background policy, F5 і whole product NOT_READY.

## 08.11.2026 — F4-A local session/device authority candidate

Ізольована гілка `feat/knaba-session-authority-20261108` від accepted F2 `1a6e837de7a351a67bf4bef3bda00961aed19d83`: обов’язковий HTTP request context, перевірки original cookie/device до та після business transaction і перед відповіддю; logout під company lock; exact committed ACK для власного logout/password/MFA/device retirement. Виправлено final media-copy selection і SSE slot cleanup. Поведінка idempotent recovery зі свіжим входом того самого користувача збережена. [Контракт](REQUEST_AUTHORITY_2026-11-08_UK.md), [input/test evidence](evidence/request-authority-20261108/verification.json).

Локально16 guard CPU +45 operations +114 existing focused tests PASS; фактичний Nest HTTP smoke використовує явні SQL/Engine doubles. Незалежно підготовлено22 actual PostgreSQL/HTTP cases; до hosted exact-source запуску вони NOT_RUN. Runtime/schema/production activation для F3 не додано. F3, повний F4 cross-system revocation/policy/retention/background і F5 browser/device/company acceptance залишаються OPEN; whole product NOT_READY.

## 08.11.2026 — F2 actual SQL/HTTP acceptance

Source `1a6e837de7a351a67bf4bef3bda00961aed19d83`, tree `0bf71d43846899fd288c01b95a5f52f8a55d7977`: [CI42472941316](https://github.com/ziko1/knaba/actions/runs/42472941316), усі4 required jobs PASS; bridge31 (22 F2 +9 intake), ERP2782/120 files, site732+90+268, root30, без failed/skipped acceptance. Перший fixture failure40e31ac збережено, production runtime/schema при корекції не змінено. [Evidence](evidence/site-identity-dual-consent-20261108/verification.json). F3–F5 та whole product NOT_READY; F4 local-session fence є наступним independent code slice, спільних sessions ще немає.

## 08.11.2026 — F2 dual-consent candidate; PostgreSQL acceptance pending

У чинному Draft PR128 від `a670ff0be70abd1bb8f07065e237b5e3de8a7a84` реалізовано явну прив’язку двох акаунтів: повторний ERP password/MFA, первинні сесії обох сторін, signed online exchange, показ exact account/company перед згодою, атомарні ERP binding/challenge/audit, recovery після втрати відповіді, unlink без доступного peer і same-user relink наступним поколінням. Ролі, memberships і нові federated sessions не видаються. [Контракт, міграція та межі](SITE_IDENTITY_DUAL_CONSENT_2026-11-08_UK.md); [source/input evidence](evidence/site-identity-dual-consent-20261108/verification.json).

Локально: ERP TypeScript/build і 114 цільових CPU tests; site check/build/official verify:build; consent SQLite38, protocol HTTP8, site-handler HTTP20, migration SQLite5; root30. Повний VPS267 пройдено перед останнім HTTP expiry regression; ці overlapping runs не підсумовуються. Додано22 actual PostgreSQL/Nest/VPS bridge cases; локально PostgreSQL NOT_RUN, потрібен exact-source CI. Незалежний source review не підміняє browser/device/SQL acceptance. F1 acceptance на `0fede54f` збережено окремо; F3–F5 та продукт NOT_READY. Production config/migration, merge і deployment не виконано.

Окремий native checkpoint у PR127: iOS0.5.1/build7, source `65f341e76749a03fc62997da5a77e17b84caf8ba`, [native run42467913707](https://github.com/ziko1/knaba/actions/runs/42467913707), iOS job128691606881 — 67/67 actual XCTest; усі48 bundle hashes і simulator archive незалежно перевірено. Android job128691606643 цього run впав до compilation на dependency HTTP504; попередній Android0.5.0 на `fb4be719` має власний успішний run/artifact. PR128 поки не містить iOS0.5.1 changes; це різні джерела й докази, не єдиний accepted artifact. Device/signing/store/UAT залишаються відкритими.

## 08.11.2026 — F1 actual PostgreSQL acceptance

Exact runtime/test source `0fede54f80895a425e72df1d921a643b40a4eaf0`, [CI 42464719363](https://github.com/ziko1/knaba/actions/runs/42464719363): all 4 mandatory jobs PASS; ERP 2782 tests in 120 files, including 16 new real PostgreSQL 17.6 cases and 27 CPU trust cases; bridge 9; no failed/skipped acceptance tests. Synthetic previous-schema upgrade, repeated migration and old-runtime rollback preserve users, bindings and audit. Independent source review accepted the exact inputs. [Evidence](evidence/site-identity-foundation-20261108/verification.json). F1 storage is verified; F2–F5 and shared SSO remain unimplemented/open, full product NOT_READY. No production migration or deployment.

## 08.11.2026 — F1 identity storage source candidate

Продовження KN-C04 / KN-U09: canonical site authority + immutable site_user_id, server-owned company/trust mapping, additive binding schema, immutable target і terminal revoked tombstone. Внутрішні bind/revoke operations та audit атомарні; public login/session/catalog не додано. CPU trust tests 27 PASS, TypeScript PASS; реальні SQL acceptance до hosted CI залишаються NOT_RUN. Контракт і обрані рішення: `SITE_IDENTITY_FOUNDATION_2026-11-08_UK.md`. F2–F5, shared login і повний продукт залишаються відкритими; немає production activation або міграції реальних даних.

## Exact-source CI checkpoint — 08.11.2026

Runtime/test commit **`fddd1601d989af3054099706589e1e8ab91ecf40`**, tree **`4d413410bc748085b60d679d42586ee86f4d1e8a`**: [run 42455220007](https://github.com/ziko1/knaba/actions/runs/42455220007) завершив усі чотири обов’язкові jobs успішно. ERP **2677/2677** у 117 файлах зі справжньою PostgreSQL17.6 (включно з 8 новими SQL cases), bridge **9/9**, site **732 Vitest + 90 Node + 197 VPS**, root **28/28**; 0 FAIL/SKIP. Typecheck, migrations, clean build identity та site build/budgets пройшли. Попередній локальний SQL NOT_RUN лишається історичним фактом; hosted CI є окремим виконанням.

Поточне доповнення з CI evidence є documentation-only; 34 runtime/test input hashes незмінні. Подальший documentation HEAD не змінює tested executable identity і не доводить browser/device/provider/UAT. **SSO NOT_IMPLEMENTED, продукт NOT_READY.**

## 2026-11-08 — PR123: спільна ідентичність і відкликання

Продовження чинної гілки `feat/knaba-integrated-completion-20261108` від `d03e72b8c5030390c635f3aac9133d977078dedf`. [Детальне зіставлення та контракт](IDENTITY_RECONCILIATION_2026-11-08_UK.md), [source-bound evidence](evidence/identity-20261108/verification.json). Історичний run42430003249 не є перевіркою цього патча.

Виправлено OIDC linking після відкликання початкової VPS session, owner subject binding і поточну авторизацію захищених SQL/API операцій сайту; ERP перевіряє чинний contact proof/device, повний scope membership administration, єдиний current-membership predicate та атомарну фіналізацію login після password/MFA rotation. Legacy subject aliases підтримуються без створення другого активного grant. Наявний intake bridge і його міграції не змінені.

**Спільний site↔ERP login/SSO NOT_IMPLEMENTED; весь продукт NOT_READY.** Наступний KN-C04 / KN-U09 slice: F1–F4 з dual-session proof, trusted company mapping, окремими entitlements і актуальним revocation channel. Явний `OWNER_USER_ID` потрібен для стабільного owner pin між VPS restart; hosted Sites без нього зберігає legacy email fallback. Перевірки і результати прив'язані до конкретних sources; local doubles не є PostgreSQL/browser/device acceptance. Production, DNS, реальні дані, paid activation і merge не виконувалися.

## 2026-11-08 — актуальний аудит і продовження

**NOT_READY_FOR_CLIENT_DELIVERY.** База `557838e23356cb463f273803099ab6321e675019` (PR120, містить PR119/118), окрема гілка `feat/knaba-completion-audit-20261108`. Актуальний повний [план](COMPLETION_PLAN_2026-11-08_UK.md), [114 рядків вимог](REQUIREMENTS_TRACEABILITY.csv), [докази](evidence/completion-20261108/verification.json). Попередні записи нижче датовані й не є статусом цього кандидата.

Реалізація: additive outbox0013 та explicit dispatcher до існуючого ERP HMAC endpoint; цілісна Studio publication з перевіркою актуальної VPS-сесії всередині транзакції; Android0.4.1 durable encrypted pending command і actor/epoch fences; seed лише з явним APP_MODE; відновлені server-only owner contacts/favicon, незмінний CSS budget. Старі міграції й нормативні специфікації не переписані. Site→ERP auto-delivery не увімкнено.

У source вже є D07 decline/expire, order.link_site і ReportRemainingScope; застарілий backlog не означає їх відсутність. Повний template catalog/upload/activation/rollback, спільна identity, assistant bridge, iOS recovery, зовнішні канали та людський UAT лишаються відкритими. Зовнішній release endpoint відповідає `stage=prototype`, `erpOrigin=null`, канали pending; це не proof поточного candidate.

Фактично працювали root і4 окремі агенти (ERP, web, mobile, QA). Перевірка SQL — ізольована синтетична PostgreSQL на чинному сервері, без production ports/data. Немає merge, production migration/deploy, реальних повідомлень або активації paid providers. Нові external spending authorization:0 EUR; фактичні hosting/model quotas UNKNOWN.

## 2026-11-07 — native Android test continuation

Candidate based on `87fdba936bb8ed7d9b8c7493c49895c48395250b`; branch `feat/knaba-android-test-20261107`. Android0.4.0-test improves native task/chat workflows and introduces a clearly labelled memory-only demo plus isolated package identity. Site and ERP identities remain separate. No production, database, domain, provider or merge action. Canonical mobile scope/evidence: `../mobile/BACKLOG.json`, `../mobile/evidence/android-test-20261107/verification.json`; full product gates retained.

**Проєкт:** KnaBa Gebäudereinigung, окремий від AVENQO. **Репозиторій:** https://github.com/ziko1/knaba. **Дата фактичної перевірки:** 2026-10-24.
**Статус:** INTEGRATION_PLANNED / DELIVERY_NOT_READY. Є перевірені окремі модулі та історичні runtime receipts; спільний release SHA/artifact і клієнтський UAT відсутні.

**Оновлення corporate TEST, 2026-10-28:** окремий корпоративний TEST v8 опублікований і має scoped hosted/browser evidence нижче. Наведені датовані інвентарі зберігаються як історичні checkpoints; спільний ERP runtime, клієнтський UAT і production handover залишаються неприйнятими.

## Непорушні джерела
1. ERP: `KNABA_DE_TARGET_SPEC.md` (V4, на ERP-гілках) є target; `KNABA_DE_MASTER_SPEC.md` — історична V3/специфікація, неперекреслені вимоги зберігати. Root `AGENTS.md`, `PROJECT_MEMORY.md`, `MASTER_ROADMAP.md`, `docs/planning/DEVELOPMENT_BACKLOG.json` на ERP-гілках — **не перезаписувати**.
2. Маркетинг: `corporate-site/PROJECT_MEMORY.md`, `ROADMAP.md`, SEO/legal audits, Russian і PublicAssistant receipts — зберегти в первісному вигляді.
3. Ця інтеграційна пам'ять і `BRANCH_AUDIT_2026-10-24.md` — **індекс**, не підміна вихідних документів. Конфлікти контрактів фіксувати в ADR і закривати окремими перевірками.

## Інвентар стану
- GitHub main `ff748a2e5731e973883344ed28f3e82cf8a3bc06`: не містить повний runtime. 14 гілок і 10 Draft PR (всі unmerged) перевірені, перелік у BRANCH_AUDIT.
- Поточна integration source branch base `db6c514c52d038b6491aa101bca6cd5fa76cc102` — site + RU + публічний інформаційний помічник.
- ERP кандидат `deploy/knaba-vps-20261013` `35b687c400d423966742bac9f1e503032794dbf1`, але не сертифікований як інтегрований production; PR #6 pinned runtime success стосується `a10e70911fb519ec7d8199fa66141cd12b462926`.
- Сайт `kneba.vsp.rest` HTTP 200 2026-10-24; корпоративне джерело `corporate-site/`, Astro 7.4.2 + SolidJS/Vue/Svelte, Worker + D1 для заявок, чат лише на локальному наборі знань. Публічний /konto/ = Assistent, приватний /portal/ = рольовий портал.
- Контакт із власником: заявка через наявний `POST /api/leads` зберігається в D1 і видима уповноваженій адміністрації; ДВОСТОРОННЯ переписка з анонімним відвідувачем, автоматичні повідомлення власника (email/WhatsApp) і LLM-provider — НЕ підтверджені як готові.
- Оркестрація: SentinelX VPS agent відповів pong (версія 0.23.27); ai-team service виявлений в конфігурації управління, але запуск підлеглих агентів/нові модельні кредити не перевірені; **жоден субагент у цьому аудиті не заявляється як запущений**.
- VPS `vsp`: 197 GiB filesystem, 164 GiB used, ~24 GiB available (88% full) станом на перевірку; не розміщувати додаткові CI-кеші без дискового бюджету.
- Можливості локального QA: системний Node v18.19.1 НЕ відповідає `corporate-site/package.json` engines >=22.23.4; Node v22.23.3 знайдено в `/srv/avenqo/toolchains/node22`, але також нижче заявленої patch-версії. Тести на невідповідному runtime не називати релізними.
- Мета: повний handover клієнту **тільки після** технічних, бізнес-, правових, provider/credential, безпекових та людських acceptance gates.

## Рішення архітектури, що зберігають чинний код
- Пропозиція: один репозиторій, дві окремі deployable одиниці на перехідний період: `corporate-site/` (public+role portal+BFF/D1) і `apps/ packages/` (ERP/API/worker/PostgreSQL). Без Big Bang rewrite, без Redis без виміряного bottleneck.
- ERP PostgreSQL — головна система обліку замовлень, працівників, часу, грошей та незмінного аудиту. D1 — edge storage для intake/тимчасових розмов, **не друге джерело ERP-істини**.
- Єдиний lead-to-order contract через versioned authenticated outbox/inbox з idempotency, replay, tenant/company/site scope; не дублювати PII або перерахунок грошей на клієнті.
- Ролі визначаються довіреною серверною identity, а не query/cookie/browser claims. Для ERP↔site потрібен зв'язок stable subject та tenant membership, не лише рівність email.
- "KNABA Assistant" — локальні перевірені відповіді без обману щодо AI; передавання запиту власнику через persisted Lead уже можливо. Діалог real human + AI provider/WhatsApp лише після контракту, прав, consent, audit, бюджетів та наскрізних тестів.

## Безпека і бюджет
- **Нових витрат і активованих платних сервісів в цьому етапі: 0 EUR.** Залишок реальних квот та повна вартість hosting/AI/WhatsApp — UNKNOWN; це не твердження про безкоштовний runtime.
- Нічого не merge, production deploy, не змінювати D1/Postgres дані, не перевидавати secrets без конкретного схвалення. Захищати PII, GDPR права, retention, AVV, провайдерні MFA. Тестувати на synthetic fixtures.
- Зберегти існуючі пороги й Railway authorization EUR10/month із ERP governance; його expired cutoff НЕ продовжується автоматично.

## Продовження
Порядок залежностей, команди, checks і критерії завершення — `MASTER_ROADMAP.md`, `BACKLOG.md`, `INTEGRATION_CONTRACT.md` і `docs/plans/2026-10-24-knaba-integration-handover.md`. Записувати кожний наступний checkpoint з точним source SHA, diff, тестами PASS/FAIL/NOT_RUN та rollback, не змінюючи попередні receipts.

## 2026-10-24 — source tree assembly checkpoint
- Added `erp/` as an unchanged Git tree reference from deploy candidate `35b687c400d423966742bac9f1e503032794dbf1`; tree `a242ddb1a8b6395cafbc3cacbc0ce510f0be3c43`.
- Preserved exact `corporate-site/` tree `6ce56eb811af9733ce9b0b08dab3b636dfaf6371`, all original local memory, inherited tests and original ERP `erp/AGENTS.md`.
- Integration root `AGENTS.md` is a wrapper; ERP original remains authoritative inside `erp/`. New root `package.json` provides intentional per-module scripts with no dependencies; scripts do not certify runtime acceptance.
- Source assembly verification instructions and boundaries: `docs/unified/SOURCE_IMPORT_2026-10-24.md`. Runtime integration **NOT_RUN / NOT_READY**; no merge, deploy or database changes.

## 2026-10-24 — fail-closed delivery gate
- Added `scripts/release-readiness.mjs`, CLI and 5 policy tests, and `docs/unified/RELEASE_READINESS.json`. Syntax/structure QA 5/5 PASS on isolated Node18 interpreter (policy is pure JS). Gate intentionally BLOCKED with missing source-specific release evidence, owner approval and handover. This is NOT Node24 ERP/site runtime testing.
- Opened unmerged Draft PR #12 https://github.com/ziko1/knaba/pull/12 for unified source; new branch count 15 (original inventory of 14 preserved as historical snapshot). No source-modifying CI/production changes.

## 2026-10-24 — KN-U03/KN-U04 local owner conversation checkpoint
- На незлитій integration branch реалізовано `corporate-site/worker/assistant-threads.ts`, локальну D1 migration 0001, guest + owner UI, private capability за заголовком, idempotency, audit, owner-only permission, IP-bucket rate-limit, routing до Cloudflare Worker.
- TDD red/green: 404→201; rate-limit 201→429; відсутній CF-IP 201→503; worker Assets missing `/api/assistant/*`→fixed. Локальні тестові журнали у VPS temporary folder; точний commit SHA додається до PR після GitHub write/verify.
- Гарантованого live owner identity, production D1, полів GDPR retention, A11Y/devices, delivery notifications чи ERP synchronization поки немає. Existing information assistant зберігся, real generative AI НЕ підключено. Release guard block залишається.
- Деталі: `docs/unified/KNABA_ASSISTANT_IMPLEMENTATION_2026-10-24.md`. Original `erp/` Git tree не змінювати.
- 2026-10-24 later QA: exact GitHub source SHA `f6b95f9b26d39bf246e307f3f00255da3f116ea7` ran 76/76 Vitest +8/8 inquiry, typechecks/build and static 51-page checks PASS. Astro hydration island `uid` HTML is not byte-deterministic across builds: preserve actual per-build artifact, not fake reproducibility. New verifier regression prevents rewriting tracked historical report. Code checkpoint for the verifier fix requires separate SHA and rerun.

## 2026-10-24 — exact code checkpoint and local HTTP end-to-end
- Verified **code SHA** `d803f42cc5ac007181d0dc77fb1c9c3fa017d27b`: clean checkout, ERP tree `a242ddb1a8b6395cafbc3cacbc0ce510f0be3c43`, corporate tree `24da512923a3ac96558698c1d5903f1a70985f6f`.
- Node24.21.0: Astro/Vue/Svelte 0 errors/warnings, 76/76 Vitest + 8/8 inquiry cases PASS; static build 51 pages, routing/noindex verifier and one evidence-nonmutation regression PASS. SHA256 of **one** built static artifact: `7143b6c18874a5d9b957e2d168ab7c0f160c4efd2e462173257882fc89ad3f79`. HTML Astro hydration UIDs cause nondeterministic byte hashes between builds. Do not relabel this hash as another build.
- Real **local** Wrangler Worker using synthetic D1 and artificial owner identity: guest POST 201, owner inbox GET 200, owner reply POST 201, guest message GET 200, mismatched owner 403. No real Sites Auth, real D1 production, real WhatsApp/email or user acceptance.
- Release safety gate remains intentionally blocked (exit 1; 25 required conditions) and the PR is Draft/unmerged. Source-linked local checkpoint: `docs/evidence/knaba-unified/assistant-chat-local-20261024.json`.
- Security blocker: verify that production Sites trusted identity headers are injected/sanitized and cannot be supplied by arbitrary browsers/direct-origin requests before any provider deployment. Also approve GDPR message retention, erasure, vendor AVV and operator access policy. No production changes or paid activation performed.


## 2026-10-25 — KNABA Assistant 360 voice/dispatch candidate
- Child feature branch: feat/knaba-assistant-360-voice-20261025 based on integration Draft PR #12 HEAD 1c15e5a4451ef26d080863ba3ddcaeaefbf7b0d4. Full plan: docs/plans/2026-10-25-knaba-assistant-360-voice.md.
- Public-only DE/EN/RU/UK intent routing, role selector, click-to-listen browser Web Speech STT/TTS, stop/reset/locale cleanup, owner form handoff and discoverable site navigation in existing Astro/Solid UI. No backend auth, D1, ERP or old contract modified; worker/customer roles remain server protected.
- Local Node 24.22.1 candidate checks: Vitest 96/96, Node inquiry 8/8, Astro/Vue/Svelte diagnostics clean, build/static verifier PASS before the final nav copy amendment; rerun on final SHA before claiming final proof. Browser-native microphone/vendor voices and actual live WhatsApp calling NOT_RUN.
- No real WhatsApp Business account eligibility, phone/media provider, owner softphone, D1↔ERP bridge or legal/UAT acceptance confirmed. All external calls/providers remain off. No merge, production deploy or new paid activation. VPS disk ~95% used, capacity constrained.
- Prior source pins and historical receipts remain unchanged; independent review and release gates remain open. Follow the new plan, not a claimed full product acceptance.

## 2026-10-25 — Telegram channel checkpoint (development branch)
- Draft source is stacked on KNABA Assistant 360 PR #38, not the live `kneba.vsp.rest` VPS release. Reuses existing ERP PostgreSQL `webhook_inbox` and worker; no new database or dependency. Adds private-only Telegram webhook parsing, secret-header protection, idempotent atomic inbox acceptance, unlinked guest private conversations/human queue, manual media/callback review, disabled-by-default outbound helper.
- Local standalone Node22 `--experimental-strip-types --test` 14/14 Node built-in tests PASS for parser, policy, synthetic provider and fake DB inbox. **Node24 runtime/typecheck/full Vitest/actual PostgreSQL/worker integration, live Telegram account, external costs, owner/physical UAT and source/artifact acceptance NOT_RUN**. Full release guard remains blocked. No merge, VPS deploy, paid usage or real data change.
- New Telegram approval/delivery and environment requirements are additive to, not replacements for, canonical ERP/KNABA rules and old provider migration blockers. Plan: `docs/plans/2026-10-25-knaba-assistant-360-telegram.md`.

## 2026-10-25 — KN-U19/KN-U20 Telegram ↔ operator stage, genuine SQL checkpoint

- Source code SHA `8d7f5530067ddead1164b26ff4cc7a45f65e6e04`, isolated Draft PR #41 stacked on Draft #38; no merge or live VPS change. New `erp/apps/worker/telegram-delivery.ts` stages exactly one human operator reply to a Telegram-sourced private thread after `handoff.take`, and revalidates role, membership, active contact identity, revocation, consent/version/opt-out and message version before any allowed outbound. A missing provider is `BLOCKED`; uncertain network outcome is `UNKNOWN`, never blind resend. Original records remain in ERP Postgres; no new SQL migration/CRM/database.
- Isolated existing cached Node 24.22.1 image and source-matched package-lock dependencies: TypeScript `npm run typecheck` **PASS**. Genuine PostgreSQL 17.11 in a no-host-port private Docker network/tmpfs: `vitest run tests/telegram.integration.test.ts` **5/5 PASS**, including provider HTTP double (never live API), post-stage revocation and timeout/replay. This corrected a genuine earlier bug: an incorrectly escaped Telegram sender regex had yielded `ACCESS_DENIED`; red at initial code, green after `288a485...`, then delivery RED→GREEN at `dae7051...`. These test counts prove only their exact scope.
- Broad Node24 no-PG Vitest at code SHA `8d7f553...`: **1858 PASS, 6 FAIL**, 434 SKIPPED (6 unrelated `tests/resources.test.ts` cases require `openpyxl`, absent from ephemeral Python3.12 image). Do not describe whole suite PASS; missing real PostgreSQL suites are skipped in that run. New permanent production Python requirement has NOT been added.
- New external paid AI/WhatsApp/Telegram spend 0 activated; current provider cost/quota unknown. Real Telegram BotFather/WABA, human owner account, consent/privacy processing/DPA, old Sites dataset/ERP bridge, backups, actual sending/read receipt, physical browser/voice and full product release gates remain `BLOCKED_EXTERNAL / NOT_RUN`. Site PR #36/#37 code/live deployment is a separate history; do not claim this Telegram PR is deployed.
- Detailed contract: `erp/docs/TELEGRAM_CHANNEL_UK.md`; implementation plan `docs/plans/2026-10-25-knaba-assistant-360-telegram.md`.

## 2026-10-25 — KNABA Assistant 360 Telegram QA recovery (full source-pinned checkpoint)

- **Tested code SHA:** `7c79bca070c782c6a95a5c4e42b9776d9efd9991`; Draft PR #41 stacked on #38, **NO merge/deploy**. Two reproduced defects fixed: `erp/tests/engine.integration.test.ts` previously omitted `db.migrate()` and raced against other PostgreSQL test suites; and private Telegram `STOP`/`/stop` did not persist consent revocation. Genuine SQL negative RED and same-case GREEN were observed for both. `/start` does not auto-consent again.
- **Full ERP/real PostgreSQL acceptance scope:** isolated PostgreSQL `17.11`, Node `24.22.1`, npm `11.19.1`, Python QA helpers openpyxl/Pillow/pdftotext. `cd erp && npm test`: **2300/2300 PASS**, 91/91 suites, **0 skipped** at tested code SHA. Earlier six file-export failures were QA-environment missing `openpyxl`/`Pillow`/`pdftotext`; isolated `tests/resources.test.ts` independently 68/68 PASS after QA-only dependency installation. No production package-lock mutation.
- **Build:** `npm run build` exit **0** in isolated Node24 Docker, exact `GIT_SHA` and `KNABA_BUILD_CONTEXT=PINNED_SOURCE`. Total elapsed ~314s, Vite transform 120 modules, Vite build ~4m54s; server/worker/web artifacts independently hashed and syntax checked; `dist/release.json` source SHA matches and host Git source clean. Original `dist/server.mjs` SHA256 `3184e8415e85d150d3d0b92b35ac2b686e6d3d280150cbe29e3cd8f1f7608421`, `dist/worker.mjs` SHA256 `2a0ef34d9457736579f2080a07b1a43800602dd8c77cb09843b4284911cf97e4`. Vite warns >500 kB JS chunk (653.95 kB minified, 207.75 kB gzip), optimization AFTER actual mobile startup/CWV baseline, not claimed.
- **Isolated built-binary smoke:** PostgreSQL 17, no public ports/no external provider calls; API `/health` 200, `/version` 200 exact SHA, web `/` 200, `/ready` 503 as intended for unconfigured company, Telegram webhook 503 MISSING_CONFIGURATION for unset secret. Built worker starts and emits heartbeat in TEST. Canonical policy tests 5/5 PASS; release gate on verified source intentionally exit 1 due missing source-bound production receipt, independent approvals, real company/browser/device/notification/backup/legal gates.
- Source-bound receipts: `docs/evidence/knaba-assistant-360/telegram-qa-followup-2026-10-25.json` and `docs/evidence/knaba-assistant-360/telegram-build-smoke-2026-10-25.json`. New repeatable **QA-only** Dockerfile at `erp/infra/qa/Dockerfile`. Actual KNABA owner account, old D1 to ERP bridge, real Telegram/WhatsApp credentials/test recipients, GDPR retention/AVV and full live UAT still BLOCKED. No production data, domains, secrets, provider billing or running services changed.

## 2026-10-25 — Telegram identity and operator-access security continuation (code candidate)

- Source-only PR #41 code SHA **`683c09d0346fd05e0f2cd323da640bbb176c5c47`** is stacked on #38, independent from latest live KNABA Studio PR #64. No merge/deploy/migration/provider activation occurred.
- **SEC-TG-AUTH-001 (reproduced RED → GREEN):** prior Telegram worker trusted an existing verified `contact_identity.type=TELEGRAM` pointing at an internal `DIRECTOR` user, and authored inbound chat as that director. Real PostgreSQL test at `d769a772b90aeb457ab12db173fc75ec29d6932b` reproduced unauthorized privileged author. New Telegram guests use only role `GUEST`, retaining canonical `ROLE_PERMISSIONS.GUEST` without importing `CLIENT`, worker or owner roles. Existing identity is now required to reference a currently active guest-only principal with no effective tenant/site/customer/warehouse scope elevation or non-guest effective rights; a privileged link fails closed. Focused 9/9 Telegram integration PASS at `e1e32fdaefd9d3355a59a7c7dfdf9200b98409ad`.
- **SEC-TG-OPERATOR-002 (reproduced RED → GREEN):** an existing `HUMAN_ACTIVE` channel with revoked human membership previously allowed queued reply send and returned `API_ACCEPTED`. Real PostgreSQL test at `c66ed6ea466a13f127d8d77a9edf959d71275520` demonstrated the defect; `telegram-delivery.ts` now checks current, non-revoked operator membership when creating the ticket AND immediately before external provider dispatch. The same focused case and all 10/10 Telegram integration cases PASS at `683c09d0346fd05e0f2cd323da640bbb176c5c47`.
- Full genuine PostgreSQL17.11 + Node24.22.1 `cd erp && npm test`: **2,303/2,303 PASS**, 91/91 test files, zero failures/skips at source SHA `683c09d0346fd05e0f2cd323da640bbb176c5c47`. TypeScript typecheck PASS. Exact-source fresh build and artifact attestation still require their own receipt; this statement does not pass release.
- No independent PR security review yet; GitHub PR #41 has zero review submissions. Actual Meta/Telegram BotFather, opt-in/versioned German privacy, linked worker/owner MFA, live send/softphone, newest KNABA Studio SQLite↔ERP PostgreSQL bridge, restore/client UAT remain BLOCKED_EXTERNAL or NOT_RUN. No current company privilege is inferred from a Telegram ID. No secrets/provider calls/paid spend introduced.

## 2026-10-25 — Verified artifact build + isolated runtime for Telegram security SHA

- Executable code frozen at `683c09d0346fd05e0f2cd323da640bbb176c5c47`; `npm run build` on Node24.22.1 exit **0** and artifact `dist/server.mjs` SHA256 `7545b8ca6bd801666d469fb939f72452d77b1d563a9713b0b46606558ada2f8a`, worker `45a17c79158cdfd090b290d7cdca012e87157c49b816bf6c03ee739c3486bd0e`, release receipt `53f03af44c944dfada217971abb2a27a9d184029c5f62f2985be90073de6fe1b`. Full genuine PostgreSQL ERP QA **2303/2303 PASS**, 91/91, 0 skipped. Exact source/artefact IDs and negative security TDD proofs: `docs/evidence/knaba-assistant-360/telegram-security-2026-10-25.json`.
- Isolated TEST runtime API+Worker+PostgreSQL smoke PASS: `/health`200, `/version`200 exact SHA, `/ready`503 on intentionally unconfigured synthetic company and Telegram webhook 503 without configured secret, worker heartbeat PASS. This is not a live provider or real company acceptance. `git diff --check` and worktree-clean PASS. Release guard exit1 by design (absent owner/legal/device/real-notification/evidence).
- GitHub PR41 has no independent submitted reviews; newer KNABA Studio/site PR64 remains an independent divergent source. Do not overwrite, merge or claim integrated SQLite/D1↔ERP until versioned bridge accepted. No production deployment, data change, webhook registration, real provider call or external spending.

## 2026-10-26 — source provenance repair (source-only)

Historical import remains `66b07fb46d23c7110473c51fc23ce58d3c40a1b1`; committed current ERP/site changes are reported separately, with whole-worktree dirty/staged/untracked and tracked canonical-file checks. Node24 root suite 20/20 PASS at `58ddae49ff142aa41c88a3d8afd17717265b7f9b`; source audit PASS; release gate intentionally exit1. Evidence: `docs/evidence/readiness-repair-20261026/verification.json`. No ERP/site runtime file changed. Separate PR67-based migration repair preserves divergent site features; unified runtime and independent review not accepted.

## 2026-10-26 — modular CMS/ERP candidate
Latest observed test release source `0721d55c6673b1e4324c68daf41a82b4a7a7ee2e`. Separate source-only branch imports the exact preserved ERP tree `d7022fdce70548ff64f0ce3e27b8408baa24bdb9` and reuses existing site modules via typed manifest/lazy adapter. Full ERP is NOT live-connected. See `KNABA_MODULAR_CMS_RECOVERY_2026-10-26_UK.md`, final Draft PR and QA logs. No data migration, main merge, official-domain change or paid APIs.

## 2026-10-26 — KNABA owner-issued user registration source candidate
Base dbff693216c3c6b53a38ef9fed0ab919fd54d095. Added additive SQL 0007, owner-only /invite-user/, one-use email-scoped client/worker /register/; existing salted scrypt /login/, approved/pending role + owner decision, site design, CMS/CRM/Assistant, owner invite 0006 and ERP tree all preserved. Synthetic local Node24 QA VPS 55/55, site 256 Vitest +68 Node, root 25, check/build/verify PASS. Unintegrated ERP, verified email/provider, independent review, human UAT, live release NOT_RUN. Detailed: KNABA_AUTH_REGISTRATION_2026-10-26_UK.md. No merge/deploy.

## 2026-10-26 — KNABA auth hardening continuation (source-only)
On PR #107 base a7a6a1cbef9c96837eda7dee008c98be182543b2: shared TCP login source limiter, owner invitation revocation + HTTP UI, signed-in credential rotation with all-session revocation, existing Portal localized links. Local Node24 site checks, build, verifier, VPS 59/59, website 256+68, root 25/25 PASS. Actual HTTP POST rotation integration test blocked; live/provider/real owner/independent review remain OPEN. See KNABA_AUTH_SECURITY_CONTINUATION_2026-10-26_UK.md. No merge, deploy or SQL migration.

## 2026-10-26 · continuation PR109 G2 access requests
Source candidate of public /join/ application to owner-only pending queue, no automated user/role creation, existing invitation reused. Added forward 0008 SQL and honest /forgot-password/ help; details KNABA_ACCESS_REQUESTS_2026-10-26_UK.md. Node24 VPS 62/62; verified sender and owner UAT OPEN.


## 2026-10-27 — Owner inbox prefilled guarded personal invitation (test-domain candidate)
- The owner-only access-requests page now renders an existing invitation endpoint POST form per pending request, pre-filling HTML-escaped applicant email and database-validated client/worker requested role. The owner must visibly acknowledge independent identity verification. The checkbox is a UI requirement, not independent server-side evidence of identity verification; owner session authorization, origin policy, invite rate limits and pending approval remain server-enforced.
- Public submission never grants account, password, session or operational role. Invitation issuance alone does not create the applicant account, and a later owner Portal approval is still required.
- No new SQL/schema change, no provider, no production domain, no frontend replacement, no privileged data mutation in this candidate.
- TDD RED observed: the owner pending view originally lacked POST invitation form. GREEN synthetic HTTP test checked prefill, owner-only response, invocation of existing invite handler, the role client and no applicant account creation. Full VPS Node24 suite: 62/62 PASS on source.
- Real browser remains BLOCKED_ENV: isolated Playwright runtime missing headless shell and installed browser crashed; no changes to Chromium policy or sandbox. Device validation remains NOT_RUN.
- Verified sender for KNABA, real owner human UAT, open email self-signup, account loss recovery, ERP tenant identity and independent security review remain OPEN.

## 2026-10-27 — KNABA owner attestation gate for invitation requests
Continued existing Draft PR #109 (parent f60d0fb0b8327bd1cee26ca7f9bc71e1650cbf33). Owner-issued account invitation now requires exact POST identity_verified=on and true lower-layer assertion; SQL audit records owner assertion by digest, never the bearer token. Existing pending role/approval and site components preserved; RED->GREEN focused 9/9; Node24 with current preview frontend 63/63. Sender/email proof, owner human UAT and production gates remain OPEN. Details: KNABA_AUTH_SECURITY_CONTINUATION_2026-10-26_UK.md.


## 2026-10-28 — partner-request reuse and source QA

One scoped partner-account enhancement is being developed on existing customer PR #110 lineage without changing owner/developer login, migrations or official domain. Partners only submit and track their own requests in the existing cleaning_requests store; server-scoped filtering and conditional SQL guards ensure authorized partner/approved membership. Worker notes, third-party requests, CRM, employees and admin role changes stay inaccessible. Evidence will bind final source SHA to full Node24, HTTP/SQLite and isolated Chromium results. ERP/WhatsApp/provider identity linkage and human customer acceptance are not implied.


## 28.10.2026 — KNABA no-duplicate continuity and access-retention

Per owner instructions, before each continuation inspect accessible prior conversation requirements and current GitHub HEAD/PR/worktrees/test domain, then patch the active leaf instead of duplicating code/PRs. Source-only ongoing ERP runner scheduling, PR #112 mobile/PWA and PR #103 messenger work are separate and must not be silently overwritten or represented as deployed. Access retention was incomplete: 30-day expiry was lazy on new /join/. This cycle adds guarded private reporting/backup-before-delete to existing VPS manage CLI and daily read-only systemd audit templates; legal approval for erasure, backup-retention and provider-connected workflows is still external. The official knaba.de production domain remains untouched.

## 28.10.2026 — KN-ROLE-WORKSPACES-20261028 / pre-release checkpoint

Owner authorized existing website cabinets/admin, same-window navigation and role redirects, own requests, worker/manager conversations, isolated developer test data and deployment on kneba.vsp.rest. Recovered KN-ROLE-UX-20261028 and PR #114 source work is consolidated into the active `feat/knaba-role-workspaces-20261028` task; do not reimplement or start a competing release. Preserve the concurrent owner-settings checkout. Plan and acceptance matrix: `ROLE_WORKSPACES_2026-10-28_UK.md`.

Full Node24 logs record 319 Vitest + 77 native website assertions, 108 VPS tests and root `npm test` four file wrappers PASS, zero failures (`/tmp/knaba-role-final-{site,vps,root}-tests.log`). Earlier UI check: 332 files, zero errors/warnings; 134 HTML pages, four locales and unchanged payload budgets passed. Real browser QA of prior client candidate `03eb582` found Astro intercepting Solid navigation, focus and Back. The `data-astro-reload` correction is rebuilding; final source/artifact pins, full browser acceptance and live release are not yet confirmed. Historical KN-ROLE-UX browser PASS is not acceptance of this candidate.

Seven inactive KNABA QA dependency directories were archived reversibly, with complete byte/mode/symlink verification and private SHA256/size/restore receipts at `/srv/knaba/ops/knaba-qa-dependency-archives-20261028-role-workspaces/receipt.json`. Storage checkpoint PASS: 89.9024104% used, 21,333,299,200 B available; the original <90% / 10 GiB rule remains unchanged and needs a fresh cutover check. Source, customer databases, backups, evidence and other projects were preserved. Public GitHub push was not retried or routed around the earlier automatic approval rejection; root will persist a private source bundle and exact final receipts. This website task does not establish an ERP/PostgreSQL bridge, external provider delivery, physical-device or real-owner acceptance.

## 28.10.2026 — KN-ROLE-WORKSPACES scoped deployment completed

The authorized kneba.vsp.rest release is live at exact runtime `76f96f6f83d22403a1aa255e8bf2b98311807985`, client SHA256 `8dccc07f54aa2ebd789567409053895f2c11d3ba055165319c03363b1a139ac0`; UID1000 container healthy, 360 runtime hashes match. Fresh accepted Chromium155 receipts record role 98/98 and developer 36/36 PASS, zero JS errors, developer primary-data fingerprints unchanged. Final role suite reran against runtime76f; this supersedes the prior browser/rollout IN_PROGRESS checkpoint, without reusing KN-ROLE-UX's older receipt.

Consistent-backup rehearsal preserved all preexisting row/column fingerprints through migration, and previous runtime with current schema passed isolated rollback rehearsal. Live: 13 migrations, historical SQL0000–0011 unchanged, 13-route smoke PASS, clean integrity and existing business row counts retained. Evidence: `corporate-site/docs/evidence/role-workspaces-20261028/acceptance-report.md` and `deployment-receipt.json`. Later docs/evidence commits do not replace this runtime pin. No public source push/main merge or official-domain change; owner-settings overlay untouched.

Developer invitation PREPARED / USER_ACTIVATION_REQUIRED: `READY_FOR_OWNER_HANDOFF` confirmed at 2026-10-28 11:08:08 UTC, with historical two-hour expiry at 13:08:08.382 UTC the same day. Primary application data and preexisting invitations unchanged; accepted runtime verified and healthy. No primary developer account created, password generated or email sent. Recheck expiry before future handoff; user activation and authenticated live UAT remain PENDING. KN-ROLE-UX source is consolidated into this task; do not duplicate implementation or rollout. Full prior-chat access remains unavailable; continuity uses accessible source/memory/worktrees. ERP/PostgreSQL bridge, provider/OIDC delivery, physical-device/cross-browser/screen-reader and real-owner acceptance remain independent open work.


## 2026-10-28 — TEST-V8-20261028: корпоративний сайт опубліковано, unified release відкритий

Дозволений public TEST: [https://kneba-temporary-preview.just-fawn-8470.chatgpt.site/uk/](https://kneba-temporary-preview.just-fawn-8470.chatgpt.site/uk/). Canonical executable code `c35ac616d60bcf9269e53f98d0c483312030b5d7`; native source `ca2d68e19b659603e253462466359b827f8bb8fb`; deployment `appgdep_6ae207db10c081919e32386f0cd902b2` від `2026-10-28T14:34:18.077544+00:00`. Це окрема корпоративна публікація, не production `knaba.de`, DNS/індексаційний cutover або приймання ERP.

Фінальні докази: 333 Vitest/47 files, native regression chain PASS (9 modules у фінальному runner), 90 VPS HTTP, 9 artifact-preparation fixtures; Astro/typechecks0 errors/0 warnings/7 hints; обидві verified builds, CSS39,824 gzip за початкового40KiB ліміту. Hosted v8 PASS:134 точних HTML/hash +134 meta/HTTP noindex +134 TEST OG origins,9 assets,3 indexing files,13 anonymous API/read/authorization і5 HEAD/304/404 checks. Початкові130 маршрути/938 controls збережені в134-page артефакті з зафіксованими mobile/privacy додатками.

Native HTML finalizer закрив підтверджений dispatcher bypass: початкові HTML перевіряються, зберігаються в audit copy і передаються через чинний Worker headers policy; видаляються лише generated HTML із native publication tree. TEST-only social origin і виключення generated prerender code виправлені без зміни templates/API/auth/migrations, client content чи бюджетів. Історичні v6/v7 failures лишаються окремими receipts.

Browser: фінальний v8 UK visual reload без overflow/несправних завантажених зображень. Desktop interaction flows виконано на v6 із тими самими client modules для перевірених сценаріїв: carousel/FAQ, Inquiry3steps→review→home→Back із відновленням і renewed consent, DE→UK typed content, gateway/app/Assistant Escape/focus. Немає форм/повідомлень/auth/provider submissions у цьому browser/read-only acceptance. Це не mobile/owner/role/Studio/ERP UAT.

Не змінено G2–G10/unified readiness: source-only ERP scheduling, mobile/PWA та messenger branches не видаються за активований runtime; D1→Postgres bridge, owner identity/conversation UAT, providers, legal/retention/backup, physical devices та customer handover відкриті. Реальні функціональні прогалини: structural Studio composer, controlled media upload і95 reviewed locales; native signed distributions/ERP SSO не прийняті. Паралельний VSP private TEST v1 має14 HTTPS PASS, але browser owner gate не є product visual acceptance й не належить до інтеграційного доказу KnaBa.

Джерела: `corporate-site/docs/KNABA_REQUIREMENTS_RECONCILIATION_2026-10-28_UK.md` та `corporate-site/docs/evidence/requirements-followup-20261028/` (`test-publication.json`, `hosted-test.json`, `final-validation.json`, `browser-desktop.json`, `preservation.json`). `docs/unified/RELEASE_READINESS.json` не підвищується на підставі цієї website-публікації.

## 28.10.2026 — customer ownership / production-testing boundary

User now requests only KNABA resources move to customer accounts, with `knaba.de` production and private `testing.knaba.de`, preserving the developer's other projects. Domain connection will follow preparation. Future production updates require user instruction plus confirmed customer approval. Additive site deployment tooling under `corporate-site/vps/customer-environments/` is locally checked (12 Python +14 gateway HTTP +28 root policy/source tests), not deployed. Physical host control is blocked by one-active-host limit; customer Cloudflare/GitHub destination is unavailable. No ERP runtime, historical import, integration contract, whole-product acceptance receipt, DNS, external provider or other project was changed. See site memory/runbook for exact remaining source/domain/account/user acceptance. Infrastructure checks do not establish a SQLite↔PostgreSQL bridge or full product acceptance.

## 29.10.2026 — account clarification and verified internal deployment

- Latest user instruction narrows the earlier ownership request: Ivan keeps all existing accounts, repositories and VPS. Customer Cloudflare will own the KNABA zone/DNS/Tunnel/Access/Turnstile; a customer GitHub destination or repository transfer is not required. Other account/ownership transfers need a separate explicit instruction. Earlier 28.10 wording remains historical, superseded by this clarification.
- Physical `knaba` control returned; preflight PASS at 00:00:18Z and bootstrap completed at 00:01:01Z on 29.10.2026 (01:01 Europe/Berlin). Unchanged tooling source `4863aa70982df2b6af52682c761d9d32a89cdd08`, staged at `/srv/knaba/customer-setup-staging/20261029-4863aa70982d`, cloned the preserved restored runtime: full artifact SHA256 `d1ff8e64f38f4d55bbf936b6d070d9578200e233d7f1d86a157b8a1ea4fd3b21`, 411 files. State **INTERNAL_ENVS_RUNNING_PUBLIC_NOT_READY**; original preview retained, no newer unapproved application branch deployed.
- Production health/readiness200, testing health200/readiness503 until separate operator enrollment, public home/locales/login200 and anonymous CRM401. Testing gateway503 with noindex/private response until customer Access. Follow-up 00:01:47Z confirmed distinct non-root runtime identities and DB inodes, read-only rootfs, loopback-only published ports, original preview health200; manual production backup-service Result=success/ExecMainStatus=0 and a resulting backup. Initial online backup integrity/FK checks passed. Receipt `/srv/knaba/customer/receipts/host-verification-20261029.json`; actual timed fire, reboot/restart, restore and off-host recovery are separate acceptance.
- Customer Cloudflare access is still unavailable; accepted member invitation, appropriate roles/API access and verified account ID are the next external dependency. Domain/mail DNS remain unchanged; preserve one.com MX until separately verified mail replacement. No mailboxes or SMTP/IMAP service are claimed created. Existing GitHub ownership is not a blocker.
- Retain exact-artifact dual approval for every future production change (explicit Ivan instruction plus customer approval), protected `testing.knaba.de`, source/canonical/provider/customer-browser gates and the unchanged full-product release guard. These infrastructure results do not prove a SQLite↔PostgreSQL bridge, complete ERP, new-design acceptance, actual provider delivery or public cutover. See the updated corporate-site runbook for the current scoped procedure.

## GitHub source reconciliation — 2026-10-30

Остання пряма вказівка користувача дозволяє публікацію завершених джерел у робочій гілці. Створено `release/knaba-working-20261030` і [draft PR118](https://github.com/ziko1/knaba/pull/118), де визначається актуальний remote HEAD. Початковий remote `fb79ce4aba3e5645eeb8945ecd6849f33c46ccec` має точне дерево `9b2924cca836eb6bba13048e2d99adbb7de19b2e` локального `25460e7136639d8379f11924deafb361c757b266`. Git Data API зберіг байти/file modes; 25 початкових commit збережені локально й не заявляються як remote ancestors. Main перевірено на `ff748a2e5731e973883344ed28f3e82cf8a3bc06`.

Збережено локальну базу й PR114/116; перенесено завершені SEO, ArticleStudio, async, ERP accounting/chat і native-preparation slices. Неготові ERP bridges залишаються явними exclusions. ERP: **2510/2510, 300 suites, typecheck/build PASS**, source `d4890a5c4ec05a4743ddda9b668d9698be003103`, tree `38c5257cfdd9495ece494e32ef26f714e6dd4dd1`. Native CPU 9 включені до 2510 і не є XCTest/device acceptance.

Final site runtime `a193ffd4f031727ca7f3b9e67f72fbf0bab66fbc`: check PASS; **466 Vitest +86 Node +137 VPS**, build 160 сторінок/verify PASS; CSS 40 958< 40 960 B, all-emitted JS 222 112< 225 280 B. Root clean result та remote readback зберігати у відповідних receipts. Browser source 25460e7: **BLOCKED_ENV — No usable sandbox**, actual journeys NOT_RUN; sandbox не вимикався. Source authorization не відкриває main/deployment/live-data/production gates. [Повний звіт і evidence index](GITHUB_RECONCILIATION_2026-10-30_UK.md).

Пізня звірка також включила точний пакет PR117 `ops/sitepanel/` (13 файлів, source `3a873771bc69947b0db9444d72fb6876e4bf355e`): 34 Python + 18 simulated DOM/CLI PASS. SQLite ResourceWarning зафіксовано; install/account-policy scripts не виконувалися, live host/browser acceptance окрема. Додавання пакета не змінило перевірені site/ERP inputs.

## 2026-10-30 — KN-PANEL-LIVE-20261030: scoped host isolation continuation

The existing PR117/PR118 implementation was reused; no second panel, installer rerun, credential change, DNS change, site source deployment or merge occurred. Tested source: `30191734a356b879d6f7005d077657f1fd9dd11d`; all 13 package blobs match PR117 `3a873771bc69947b0db9444d72fb6876e4bf355e`. Independent source checks: 34/34 Python and 18/18 simulated DOM/CLI. Installed broker/UI/service hashes match the corresponding source files.

**Live correction (08:37 Berlin):** an old KNABA graphical session retained adm/sudo/lxd membership despite the restricted account database. The coordinator restarted only the display manager and that user manager, preserving the configured desktop/autologin preference. Independent reviewer `/root/host_security_review` confirmed fresh groups and denial of LXD/Docker, system logs, VSP private roots and temporary artifacts. Two VSP-owned temporary directories were restricted to mode0700; owner data was preserved. All 11 running Docker container IDs/start times and three sampled systemd processes remained unchanged.

**Live verified:** Linux-UID own-site catalogs; foreign-site unsupported-action rejection before action authorization; direct Docker socket denial; PAM account stage accepts knaba/vsp and rejects root/service/unknown accounts; current registry targets/namespaces/mount roots/systemd dependencies do not cross account ownership. Real broker start of already-running own containers succeeded for both accounts without restart; one KNABA-only SQLite online backup succeeded (integrity ok, zero foreign-key errors, root0600). These checks do not prove all stop/restart paths.

**Open gates / HOLD for full panel handover:** authenticated PAM password/browser journeys, hostname-valid trusted VPN TLS, actual post-change host reboot. Current TLS works when explicitly trusting the installed certificate for localhost, but VPN IP hostname validation fails. A staged certificate request was rejected by Tailscale: account does not support getting TLS certificates; no certificate installed or account setting changed. Cloud browser could not reach the private VPN endpoint. Existing VSP application processes still retain old supplementary sudo group; current explicit sudoers deny prevents sudo, and application restarts were deferred to preserve running sites. Some VSP inventory entries remain external/nonoperable; direct production secrets/backups remain administrator-only.

Future source hardening: reject cross-owner duplicate runtime targets, shared Docker namespaces and cross-account systemd dependencies in the broker itself. Current root-owned configuration was inspected separately; synthetic guard gaps are not relabeled as an observed current tenant exploit. Review package and private host receipts are retained outside Git; see [scoped continuation](SITEPANEL_LIVE_CONTINUATION_2026-10-30_UK.md). Unified product/release gates stay open.

## 2026-10-30 09:28 Berlin — KN-PANEL-HARDENING continuation

SP-R1–SP-R3 source hardening implemented and installed in the existing broker: duplicate configured/runtime target aliases, shared Docker namespaces, nonstandard resolved systemd lifecycle relationships, and host-level manager actions are refused. Exact broker SHA256 `74c5b9d0dc6475144e14f115bbb9c8d8b00b437fda00f974d33adacce7e5ee2e`. 47 Python +18 simulated DOM/CLI PASS, with independent source review; 47 Python also passed on the physical host. No installer/account helper rerun.

Broker-only atomic update at 09:26:46–56 Berlin passed, with socket admission fencing, accepted-client drain, pending0, exact backup and rollback guards. Own catalogs and two own already-running-container starts passed; foreign unsupported actions denied. All11 containers and2 VSP app services retained runtime identities/start times;6HTTP probes200; ledger5/pending0. Independent live review at09:27:58 confirmed these facts. Offline restoration of the previously created backup passed exact bytes/logical data/integrity/FK/write-rollback; full application restore remains NOT_RUN.

HTTPS remains BLOCKED_AUTH/CONFIG: current certificate covers localhost only; no active Tailscale admin session, no repeated certificate issuance or network/account changes. Password/PAM browser journeys, recovery login and actual host reboot remain OPEN. Standard root-managed systemd boot primitives/administrator TOCTOU, backup mapping generalization and shared resource isolation remain explicit boundaries. No site source/image/data, credentials, DNS or main merge changed. [Scoped evidence, commands and rollback](SITEPANEL_HARDENING_2026-10-30_UK.md).


## 2026-11-07 — поточний baseline і кореневий CI

[Звіт про завершення](COMPLETION_STATUS_2026-11-07_UK.md) відокремлює реалізований код, реальні локальні докази, незавершені identity/ERP bridge та зовнішні gates. ERP typecheck/build і 2050 CPU assertions PASS; 460 SQL cases у цьому локальному прогоні NOT_RUN. [Кореневий CI](CI_SETUP_2026-11-07_UK.md) підготовлено й перевірено локально, remote execution ще NOT_RUN. Окремі template/native продовження не отримують чужих test receipts. Загальний статус залишається NOT_READY; історичні source/runtime докази збережено.

## 08.11.2026 — integrated completion candidate

Candidate branch `feat/knaba-integrated-completion-20261108` reconciles PR121 (`7e448c6024718b932b79eeb2d38f3e3af672a1ae`) and PR122 (`690a0b9c882f5a3ef5d08e83c043f39091676603`), retaining both histories. Current execution/evidence is tracked in the candidate Draft PR and its exact-head GitHub Actions run; earlier receipt counts are historical, not acceptance of this composition.

Implemented: template ZIP selection/upload/preview/publication/rollback; Studio atomic publication/session fences; Android0.4.1 recovery source; a single reference-only `site_erp_outbox` shared by Worker/VPS/manual CLI, pinned company/mapping/privacy/body hashes, bounded retry/lease/UNKNOWN and owner-only status; ERP signed target-company enforcement; 24-hour invitation cap including legacy tokens. Site template migration0013 stays byte-for-byte; bridge is0014. An existing PR122-only0013 database requires separately reviewed backup/reconciliation, never ledger relabeling. External transmission remains disabled without both explicit gates and complete trusted configuration.

Independent scoped source review ACCEPT. Focused core58, SQLite migrations30, transport45, scheduler3, CLI22, Worker restart1, ERP target-company5 and identity29 cases passed before composition freeze. Full aggregate build/SQL/HTTP CI must pass on the final committed source; do not add these overlapping groups to future suite totals. No browser, physical device, provider delivery, deployment or client acceptance is inferred.

Whole product remains NOT_READY. The canonical72 AC registry is not bulk-updated. Remaining code includes stable site/ERP federation, two-channel guest conversation transfer and vehicle/person trip reconciliation; external gates include browser/device, iOS distribution, provider/owner/legal/restore/load/UAT. Zod advisory remains OPEN_WITH_MITIGATION. See `CONSOLIDATION_2026-11-08_UK.md`, `AC_EVIDENCE_MAP_2026-11-08_UK.md` and `COMPLETION_PLAN_2026-11-08_UK.md`. No main merge, production/DNS/data mutation, paid activation or client handover was performed.

## 08.11.2026 — exact integrated CI checkpoint

Tested source `09e267dad63f1a443ce08f532889b9f0f5d2dca5`, tree `de365326e7fe81a53a38a0bb1bf2c0da1b178305`, [Draft PR123](https://github.com/ziko1/knaba/pull/123), [GitHub Actions42430003249](https://github.com/ziko1/knaba/actions/runs/42430003249): all four required jobs SUCCESS. ERP2549/2549 in112 files (real PostgreSQL17.6 included), actual site-SQLite→ERP-HTTP→PostgreSQL9/9, site730 Vitest+90 Node+172 VPS, root28;0 FAIL/SKIP. Site161HTML, CSS40930B gzip and JS225019B gzip within unchanged budgets. Local ERP release.json matches exact source, source_dirty=false/GIT_WORKTREE; its existing large-JS-chunk warning remains visible.

The first1988090 run had six stale14-migration fixture failures; correction verifies exact ordered SQL/journal filenames without weakening guards. Both independent review and full repeat passed. The4 adapter SQL cases are already included in2549;9 HTTP cases are separate.

Browser on09e267d is BLOCKED: prior Chromium environment restriction is preserved; WebKit/Firefox executables unavailable. Native APK0.4.1 is the previously verified artifact d7d452189331e4b2bfd0f8f0772b297db8cac0bca69825d876a87f01fc6a2b4b, not a newly built/signed release:44 manifest runtime/build/test inputs match and only README differs. Physical devices, iOS distribution, providers, live production, complete restore/load/legal/company UAT remain NOT_RUN/BLOCKED. Whole-product status remains NOT_READY; federation, two-channel guest transfer, trip reconciliation and full compound AC coverage remain open. Zod advisory remains OPEN_WITH_MITIGATION; lockfiles unchanged.

Evidence: `docs/unified/evidence/integrated-20261108/verification.json` and `ci-excerpts.json`. This checkpoint is documentation only after the tested runtime. Do not label a later documentation commit as a newly built APK or ERP artifact. No merge to main, production/DNS/live-data change, paid activation or customer handover. Next: close source gaps by the existing AC evidence map, then authorize isolated target/device/provider/restore acceptance and review the exact release artifact.
