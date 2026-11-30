# KNABA Template Package v1: створення власного шаблону

У кабінеті власника `/studio/templates/` можна завантажити ZIP, перевірити результат, переглянути дизайн і окремо активувати його. Завантаження не означає публікацію. Контакти, юридичні сторінки, заявки, облікові записи, переклади та контент не входять до пакета дизайну.

Готовий приклад: [knaba-template-example-v1.zip](knaba-template-example-v1.zip). Його ID `customer-business` відрізняється від вбудованих шаблонів. Ілюстрація всередині показує кольори й блоки прикладу; фактичну сторінку перевіряють у Studio preview.

## Структура

| Файл | Зміст |
|---|---|
| `template.json` | ID, name, version, author/license, engine, шість мов, обов’язкові slots, references, asset inventory, preview, provenance |
| `layouts/public.json` | Зареєстрований preset і чотири незмінні структурні блоки; optional `heroAsset` |
| `tokens.json` | `accent`, `surface`, `ink`, `radius`, `density` |
| `assets/preview.png` | Обов’язкове локальне зображення для manifest preview |
| `assets/name.png` | Додаткові дозволені PNG, якщо вони є в inventory |
| `LICENSE.txt` | Умови використання в plain text |
| `checksums.json` | SHA-256 кожного іншого файла, включно з `template.json` |

JSON Schema: [manifest](template.schema.json), [layout](layout.schema.json), [tokens](tokens.schema.json), [checksums](checksums.schema.json). Сервер додатково перевіряє унікальність JSON keys, повний inventory, hash references, contrast, PNG bitstream та ліміти. Перевірка JSON Schema сама по собі не замінює імпорт у систему.

## Дозволений дизайн

Engine: `{"id":"knaba-presentation","version":1}`. Preset: `original`, `business` або `modern`. Це декларативна система з фіксованими функціональними блоками. Порядок `site.header`, `page.content`, `site.footer`, `site.assistant` і відповідні `slot` не змінюють. Не можна сховати юридичні посилання, підмінити форми або виконати власний JavaScript.

`supportedLocales` містить рівно `de`, `en`, `pl`, `lt`, `ru`, `uk`, без повторів. Тексти сторінок беруться із системи. Для `heroAsset` використайте шлях до PNG з inventory або `null`; зовнішні URL не дозволені.

Кольори — шість hex-цифр, наприклад `#174b67`. Контраст `ink/surface` та білого тексту на `accent` — не менше 4.5:1. `radius` — ціле 0–24, `density` — `comfortable` або `compact`. Ця перевірка пар кольорів не доводить доступність усієї сторінки: клавіатуру, масштабування, довгі тексти й мобільні ширини перевіряють окремо.

## Ліміти та захист

- ZIP ≤2 MiB, сумарно розпаковані файли ≤3 MiB, не більше 13 файлів; compression ratio ≤100 для кожного запису.
- Один–вісім PNG, кожний ≤512 KiB та ≤1024×1024; сумарно ≤4,194,304 pixels. Приймаються 8-bit noninterlaced grayscale/RGB, з alpha або без нього. Палети, анімація та довільні metadata chunks не підтримуються; допустимі лише `IHDR`, `IDAT`, `IEND`, `sRGB`, `gAMA`, `pHYs`.
- Імена PNG: `assets/` + lowercase ASCII letter + до 60 lowercase ASCII letters/digits/hyphens + `.png`. Вкладені папки, Unicode paths, absolute paths, symlinks, дублікати й `..` заборонені.
- JSON metadata ≤16 KiB, layout ≤4 KiB, tokens ≤2 KiB, checksums ≤4 KiB, licence ≤16 KiB. Максимальна вкладеність JSON — 8; не більше 2048 значень. Duplicate/prototype keys заборонені.
- JS, HTML, SVG, CSS-файли, шрифти, executable hooks, remote imports, ZIP comments/extra fields, encrypted/nested/ZIP64 archives не приймаються. Система зберігає власні перевірені шрифти.

Це обмеження підтримуваного формату v1. Не перейменовуйте довільний HTML theme у ZIP цього формату. SHA-256 доводить цілісність файлів, а не надійність автора або право використання.

## Як підготувати ZIP

1. Розпакуйте приклад у нову папку. Змініть ID/name/version, provenance і справжні ліцензійні умови.
2. Змініть tokens/preset. За потреби підготуйте plain PNG без анімації, текстових/ICC/EXIF metadata та додайте їх до assets.
3. Перерахуйте `sha256` у refs layout/tokens, `bytes` і `sha256` в inventory, потім хеш самого manifest у `checksums.json`. `checksums.json` не хешує себе.
4. Архівуйте **файли всередині папки**, без верхньої папки й службових directory entries. Приклад нижче використовує Python standard library й stored ZIP, щоб не додавати platform metadata.
5. Увійдіть як власник, імпортуйте ZIP і перегляньте validation result. Відкрийте preview потрібних мов. Активуйте лише перевірені package digest і поточну content revision. Після зміни контенту повторіть preview.

Приклад пакування вже підготовлених файлів (запуск у папці шаблону):

```python
import hashlib, json, pathlib, zipfile
root = pathlib.Path('.')
manifest = json.loads((root / 'template.json').read_text(encoding='utf-8'))
digest = lambda name: hashlib.sha256((root / name).read_bytes()).hexdigest()
for ref in [manifest['layouts']['public'], manifest['tokens']]:
    ref['sha256'] = digest(ref['path'])
for asset in manifest['assets']:
    asset['bytes'] = (root / asset['path']).stat().st_size
    asset['sha256'] = digest(asset['path'])
(root / 'template.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
names = ['template.json', 'layouts/public.json', 'tokens.json', 'LICENSE.txt'] + [a['path'] for a in manifest['assets']]
(root / 'checksums.json').write_text(json.dumps({n: digest(n) for n in names}, indent=2) + '\n', encoding='utf-8')
with zipfile.ZipFile('knaba-template.zip', 'w', compression=zipfile.ZIP_STORED) as archive:
    for name in sorted(names + ['checksums.json']):
        archive.writestr(name, (root / name).read_bytes())
```

Зміна будь-якого файла потребує нової версії пакета та нових hashes. Не підмінюйте вже перевірений ID/version іншими bytes. Rollback змінює дизайн; нові заявки й контент не відкочуються разом із ним. Після rollback перевірте сторінку, актуальні контакти, форму й асистент.
