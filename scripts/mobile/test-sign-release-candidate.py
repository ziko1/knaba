import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile


spec = importlib.util.spec_from_file_location('sign_candidate', Path(__file__).with_name('sign-release-candidate.py'))
signer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(signer)


class ReleaseSigningChecks(unittest.TestCase):
    def test_only_identical_payloads_pass(self):
        with tempfile.TemporaryDirectory() as folder:
            unsigned = Path(folder, 'unsigned.apk')
            signed = Path(folder, 'signed.apk')
            original = {'AndroidManifest.xml': b'manifest', 'classes.dex': b'code'}

            def write_apk(path, entries):
                with zipfile.ZipFile(path, 'w') as archive:
                    for name, content in entries.items():
                        archive.writestr(name, content)

            write_apk(unsigned, original)
            write_apk(signed, original)
            signer.compare_payload(unsigned, signed)
            for changed in (dict(original, other=b'extra'), dict(original, **{'classes.dex': b'other code'}),
                            {'classes.dex': b'code'}):
                with self.subTest(changed=list(changed)):
                    write_apk(signed, changed)
                    with self.assertRaises(ValueError):
                        signer.compare_payload(unsigned, signed)

    def test_signature_must_be_valid_single_signer_and_pinned(self):
        fingerprint = 'ab' * 32
        report = ('Verified using v3 scheme (APK Signature Scheme v3): true\nNumber of signers: 1\n'
                  'Signer #1 certificate SHA-256 digest: ' + fingerprint)
        signer.check_signature(report, fingerprint)
        for invalid in (report.replace(fingerprint, 'cd' * 32), report.replace('true', 'false'),
                        report.replace('signers: 1', 'signers: 2')):
            with self.subTest(report=invalid), self.assertRaises(ValueError):
                signer.check_signature(invalid, fingerprint)

    def test_bad_source_payload_or_existing_output_stops_before_signing(self):
        from argparse import Namespace

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'source-sha.txt').write_text('0' * 40)
            (root / 'knaba-release-unsigned.apk').write_bytes(b'candidate')
            keystore = root / 'test.keystore'
            keystore.touch()
            args = Namespace(artifact=root, source='1' * 40, unsigned_sha256='0' * 64, output=root / 'signed.apk')
            env = dict(KNABA_ANDROID_KEYSTORE=str(keystore), KNABA_ANDROID_KEY_ALIAS='test', KNABA_ANDROID_STORE_PASSWORD='test',
                       KNABA_ANDROID_KEY_PASSWORD='test', KNABA_ANDROID_EXPECTED_CERT_SHA256='11' * 32, ANDROID_HOME=folder)
            with patch.dict(os.environ, env, clear=True), patch('subprocess.run') as external:
                with self.assertRaisesRegex(ValueError, 'source SHA'):
                    signer.sign(args)
                args.source = '0' * 40
                with self.assertRaisesRegex(ValueError, 'digest mismatch'):
                    signer.sign(args)
                self.assertFalse(args.output.exists())
                args.output.write_text('previous')
                with self.assertRaisesRegex(ValueError, 'already exists'):
                    signer.sign(args)
                self.assertEqual(args.output.read_text(), 'previous')
                external.assert_not_called()


if __name__ == '__main__':
    unittest.main()
