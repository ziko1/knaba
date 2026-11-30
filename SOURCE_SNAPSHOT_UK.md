# Вихідний код KNABA на 30 листопада 2026 року

Основою знімка є [коміт cc340b0f](https://github.com/ziko1/knaba/commit/cc340b0fb4cf6f8f00db28e81ce673fc6a9e3d89) з [PR #154](https://github.com/ziko1/knaba/pull/154). Усі 2171 файл цього коміту перенесено з тими самими байтами та правами виконання. Дерево прикладного коду в Git — `75e4e5ff12ad5f81e706cabf57d149346599d1e1`.

| Версія | Що містить |
|---|---|
| [Прикладний код](https://github.com/ziko1/knaba/tree/cc340b0fb4cf6f8f00db28e81ce673fc6a9e3d89) | Корпоративний сайт, ERP, вебкабінет, Android, iOS, сервіс фонового оброблення, тести та документація |
| [Партнерський TEST](https://github.com/ziko1/knaba/tree/5345a876cc853e25d21f2bc9700ecd036cd0c15c) | Версія ERP, яку під час звірки повернув публічний `partner.knaba.de/version` |
| [Бот TEST](https://github.com/ziko1/knaba/tree/716c869f7829ca895df8a0acc729fda490c0ae15) | Версія `bot.knaba.de` та її окрема гілка згоди в Telegram |
| [Федеративний вхід](https://github.com/ziko1/knaba/tree/943328fbcacf13010495b58f24ef02549acb46b1) | Окремий кандидат з [PR #129](https://github.com/ziko1/knaba/pull/129) |
| [Архів робочої копії](https://github.com/ziko1/knaba/tree/0f3bdfafa0a6d978413347e80ef9b60bdda808ea) | 137 змінених або нових файлів на власній базі `690a0b9c`. Дерево `49415898bde0f9323408c262896394092b2d93f2` |
| [Архів політики паролів](https://github.com/ziko1/knaba/tree/d9b02a23306c791ac143e2a63ae8a1c16f00a559) | 21 змінений файл серверної робочої копії на базі `dca1ae0e`. Дерево `7b042532a6435982fbf2666c7761541854b1d8e6` |

## Файли партнерського TEST

У [ops/partner-test](ops/partner-test/) збережено чотири файли з виділеного середовища. `runtime/gateway.mjs` маршрутизує запити, `compose.yaml` описує служби, `build-site/Dockerfile` збирає образ сайту, а `build-site/image-smoke.mjs` перевіряє його запуск. Контрольні суми відповідають байтам на сервері під час звірки.

| Файл | SHA-256 |
|---|---|
| `runtime/gateway.mjs` | `e2d9046a686569c38f677c1d9dad4f07c2878b7a0034eedaee0096da7deea62a` |
| `build-site/Dockerfile` | `36c54ccd13fb11d401a8085cb882ca3a568835554b865e253390857f82c10a1e` |
| `build-site/image-smoke.mjs` | `5a31661821fab224be1a51980c21a810737623a0c3515b311af0a62d7a6018d9` |
| `compose.yaml` | `3393f4c57b9756f8ba90c7b8ce3e09e813707afcc4da676ea1198c34755671d1` |

Для запуску конфігурації Compose потрібні зовнішні образи, приватне налаштування середовища, TLS та сховища даних. Експлуатаційні сценарії спільного сервера KNABA/VSP і приватне створення тестових акаунтів належать до адміністрування сервера. Архівні гілки служать для відновлення окремих версій коду. Для їхнього впровадження потрібно окремо звірити міграції та пройти тести.
