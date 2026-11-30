#!/usr/bin/env python3
"""Sign an existing GitHub Actions release APK with a pinned signing identity."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile


def required(condition, message):
    if not condition:
        raise ValueError(message)


def sha256(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def compare_payload(unsigned, signed):
    with zipfile.ZipFile(unsigned) as original, zipfile.ZipFile(signed) as result:
        names = original.namelist()
        required(len(names) == len(set(names)) and names == result.namelist(), 'APK entries changed')
        for name in names:
            required(original.read(name) == result.read(name), f'APK payload changed: {name}')


def check_signature(report, fingerprint):
    lines = report.splitlines()
    required('Number of signers: 1' in lines, 'Expected exactly one APK signer')
    required('Verified using v3 scheme (APK Signature Scheme v3): true' in lines, 'APK v3 signature missing')
    digests = re.findall(r'^Signer #1 certificate SHA-256 digest: ([0-9a-fA-F]{64})$', report, re.M)
    required([value.lower() for value in digests] == [fingerprint], 'Unexpected APK signing certificate')


def sign(args):
    env = os.environ
    for name in ('KEYSTORE', 'KEY_ALIAS', 'STORE_PASSWORD', 'KEY_PASSWORD', 'EXPECTED_CERT_SHA256'):
        required(env.get('KNABA_ANDROID_' + name), 'Missing KNABA_ANDROID_' + name)
    fingerprint = env['KNABA_ANDROID_EXPECTED_CERT_SHA256'].lower()
    required(re.fullmatch(r'[0-9a-f]{64}', fingerprint), 'Expected a 64-digit signing certificate SHA-256')
    required(re.fullmatch(r'[0-9a-f]{40}', args.source), 'Invalid source SHA')
    required(re.fullmatch(r'[0-9a-f]{64}', args.unsigned_sha256), 'Invalid unsigned APK SHA-256')
    required((args.artifact / 'source-sha.txt').read_text().strip() == args.source, 'Wrong artifact source SHA')
    required(not os.path.lexists(args.output), 'Output path already exists')
    sdk_root = env.get('ANDROID_HOME') or env.get('ANDROID_SDK_ROOT')
    tools = env.get('KNABA_ANDROID_BUILD_TOOLS')
    required(tools or sdk_root, 'Set ANDROID_HOME or KNABA_ANDROID_BUILD_TOOLS')
    sdk = Path(tools) if tools else Path(sdk_root) / 'build-tools' / '35.0.0'
    sdk = sdk.resolve()
    version_file = Path(__file__).resolve().parents[2] / 'docs/mobile/RELEASE_VERSIONS.json'
    version = json.loads(version_file.read_text())['android']
    keystore = Path(env['KNABA_ANDROID_KEYSTORE']).resolve(strict=True)
    alias = env['KNABA_ANDROID_KEY_ALIAS']
    with tempfile.TemporaryDirectory(prefix='.knaba-sign-', dir=args.output.parent) as temp:
        unsigned = Path(temp) / 'unsigned.apk'
        signed = Path(temp) / 'signed.apk'
        shutil.copyfile(args.artifact / 'knaba-release-unsigned.apk', unsigned)
        required(sha256(unsigned) == args.unsigned_sha256, 'Unsigned APK digest mismatch')
        subprocess.run([sdk / 'zipalign', '-c', '-P', '16', '4', unsigned], check=True)
        signature_probe = subprocess.run([sdk / 'apksigner', 'verify', unsigned], capture_output=True)
        required(signature_probe.returncode == 1, 'Expected the unsigned release artifact')
        package = subprocess.check_output([sdk / 'aapt', 'dump', 'badging', unsigned], text=True)
        identity = re.search(r"^package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'", package, re.M)
        required(identity and identity.groups() == ('de.knaba.mobile', str(version['build']), version['version']),
                 'Wrong release package or version')
        cert = subprocess.check_output(['keytool', '-exportcert', '-keystore', keystore, '-alias', alias,
                                        '-storepass:env', 'KNABA_ANDROID_STORE_PASSWORD'])
        required(hashlib.sha256(cert).hexdigest() == fingerprint, 'Keystore certificate differs from the trusted fingerprint')
        subprocess.run([sdk / 'apksigner', 'sign', '--ks', keystore, '--ks-key-alias', alias,
                        '--ks-pass', 'env:KNABA_ANDROID_STORE_PASSWORD', '--key-pass', 'env:KNABA_ANDROID_KEY_PASSWORD',
                        '--v1-signing-enabled', 'false', '--v2-signing-enabled', 'true', '--v3-signing-enabled', 'true',
                        '--v4-signing-enabled', 'false', '--out', signed, unsigned], check=True)
        report = subprocess.check_output([sdk / 'apksigner', 'verify', '--verbose', '--print-certs', signed], text=True)
        check_signature(report, fingerprint)
        subprocess.run([sdk / 'zipalign', '-c', '-P', '16', '4', signed], check=True)
        compare_payload(unsigned, signed)
        signed_digest = sha256(signed)
        # Publish the verified file atomically, including when two invocations race.
        os.link(signed, args.output)
    return {'package': 'de.knaba.mobile', 'versionName': version['version'], 'versionCode': version['build'],
            'sourceGitSha': args.source, 'unsignedApkSha256': args.unsigned_sha256, 'signedApkSha256': signed_digest,
            'certificateSha256': fingerprint, 'physicalDeviceInstall': 'NOT_RUN'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('artifact', type=Path, help='Extracted knaba-unsigned-release artifact directory')
    parser.add_argument('--source', required=True, help='Approved GitHub Actions source commit')
    parser.add_argument('--unsigned-sha256', required=True, help='Reviewed SHA-256 of the exact unsigned APK')
    parser.add_argument('--output', type=Path, required=True, help='New path for the signed APK')
    args = parser.parse_args()
    try:
        result = sign(args)
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError, zipfile.BadZipFile) as exc:
        sys.exit(f'Signing stopped: {exc}')
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
