# Android APK для підпису власником

Власник KNABA може підписати вже зібраний пакет `de.knaba.mobile` на своєму комп’ютері. Потрібні Python 3.11+, JDK з `keytool`, Android Build Tools 35.0.0 і доступ до затвердженого сховища ключів компанії. Процедура працює локально.

1. Візьміть вихідний код потрібної версії та розпакуйте відповідний GitHub Actions артефакт `knaba-unsigned-release-<SHA>` в окрему теку. За прийнятим результатом CI звірте точний коміт і SHA-256 вкладеного `knaba-release-unsigned.apk`. GitHub також показує окремий SHA-256 самого ZIP.
2. Візьміть довірений SHA-256 **сертифіката підпису застосунку** з попереднього затвердженого релізу або з реєстру ключів власника. Для встановлень із Google Play врахуйте сертифікат Play App Signing. Ключ завантаження до Play може мати інший відбиток. Для першого випуску власник затверджує відбиток окремо.
3. На комп’ютері власника задайте `ANDROID_HOME`, `KNABA_ANDROID_KEYSTORE`, `KNABA_ANDROID_KEY_ALIAS` і `KNABA_ANDROID_EXPECTED_CERT_SHA256` (64 шістнадцяткові цифри без двокрапок). Приклад для Bash у корені репозиторію використовує нове ім’я результату й ізолює паролі в підоболонці.

```bash
(
  set -e
  read -rs -p 'Пароль сховища ключів: ' KNABA_ANDROID_STORE_PASSWORD
  echo
  read -rs -p 'Пароль ключа: ' KNABA_ANDROID_KEY_PASSWORD
  echo
  export KNABA_ANDROID_KEYSTORE KNABA_ANDROID_KEY_ALIAS KNABA_ANDROID_EXPECTED_CERT_SHA256
  export KNABA_ANDROID_STORE_PASSWORD KNABA_ANDROID_KEY_PASSWORD
  python3 scripts/mobile/sign-release-candidate.py ./unsigned-release \
    --source "$APPROVED_SOURCE_SHA" --unsigned-sha256 "$APPROVED_UNSIGNED_APK_SHA256" \
    --output ./KNABA-release-signed.apk
)
```

`APPROVED_SOURCE_SHA` та `APPROVED_UNSIGNED_APK_SHA256` задайте за кроком 1. Скрипт звіряє APK, версію з `docs/mobile/RELEASE_VERSIONS.json` і сертифікат перед підписом. Потім перевіряє підпис, вирівнювання та вміст кожного запису APK. Після успішної перевірки з’являється новий APK, а термінал показує SHA-256 підписаного файла. Існуючий файл за тим самим шляхом зберігається.

Для приймання використовуйте саме підписаний APK із цим SHA-256. Зафіксуйте встановлення на фізичний Android, оновлення попередньої підтримуваної версії зі збереженням даних та вхід у погоджений робочий ERP. Ключі та паролі залишаються у власника.
