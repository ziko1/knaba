import contextlib
import io
import json
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import knaba


class PartnerAccessTest(unittest.TestCase):
    def setUp(self):
        private = tempfile.TemporaryDirectory()
        self.addCleanup(private.cleanup)
        self.root = Path(private.name)
        (self.root / 'config').mkdir()
        self.app = object.__new__(knaba.Installation)
        self.app.root = self.root
        self.app.settings = {'mode': 'production', 'siteDomain': 'site.example.org',
                             'erpDomain': 'erp.example.org', 'companyId': 'example-company'}
        self.app.meta = {'installId': 'a' * 32, 'postgresInitialized': True}
        self.app.compose = Mock()
        self.site = {'KNABA_PUBLIC_ORIGIN': 'https://site.example.org'}
        self.erp = {'PUBLIC_ORIGIN': 'https://erp.example.org', 'APP_MODE': 'PRODUCTION',
                    'COMPANY_ID': 'example-company'}
        self.write_env(self.site, self.erp)
        def persist(changed, scopes):
            self.assertEqual(scopes, ['site', 'erp'])
            for name, value in changed.items():
                (self.root / 'config' / name).write_text(value)
            return {'status': 'CONFIGURATION_APPLIED'}
        self.app.apply_configuration = Mock(side_effect=persist)

    def write_env(self, site, erp):
        for name, values in [('site.env', site), ('erp.env', erp)]:
            (self.root / 'config' / name).write_text(knaba.env_text(values))

    def test_generated_peer_works_with_both_runtimes_and_retry_preserves_key(self):
        self.assertEqual(self.app.enable_partner_access(), {'status': 'CONFIGURATION_APPLIED'})
        site = knaba.read_env(self.root / 'config/site.env')
        erp = knaba.read_env(self.root / 'config/erp.env')
        for key in ['SITE_IDENTITY_PEER_JSON', 'SITE_IDENTITY_SESSIONS_ENABLED']:
            self.assertEqual(site[key], erp[key])
        bindings = json.loads(site['SITE_IDENTITY_PEER_JSON'])
        self.assertNotIn('ownerUserId', bindings)
        self.assertEqual(bindings['companyId'], self.erp['COMPANY_ID'])
        script = """
          import {readFileSync} from 'node:fs';
          const env = JSON.parse(readFileSync(0, 'utf8'));
          for (const path of ['./corporate-site/vps/site-identity-protocol.mjs',
                              './erp/packages/integrations/site-identity-protocol.mjs']) {
            const protocol = await import(path);
            protocol.requireActive(protocol.parsePeerConfig(env.SITE_IDENTITY_PEER_JSON));
            if (!protocol.parseSessionAuthorityEnabled(env.SITE_IDENTITY_SESSIONS_ENABLED)) process.exit(1);
          }
        """
        subprocess.run(['node', '--input-type=module', '-e', script], cwd=knaba.SOURCE_ROOT,
                       input=json.dumps(site), text=True, check=True, capture_output=True)
        self.assertEqual(self.app.enable_partner_access()['status'], 'ALREADY_CONFIGURED')
        self.app.apply_configuration.assert_called_once()
        self.app.compose.assert_called_once()

    def test_existing_partial_binding_is_preserved(self):
        self.site['SITE_IDENTITY_PEER_JSON'] = '{}'
        self.write_env(self.site, self.erp)
        with self.assertRaises(knaba.OperatorError):
            self.app.enable_partner_access()
        self.app.apply_configuration.assert_not_called()

    def test_other_company_cannot_be_enabled(self):
        self.erp['COMPANY_ID'] = 'another-company'
        self.write_env(self.site, self.erp)
        with self.assertRaises(knaba.OperatorError):
            self.app.enable_partner_access()
        self.app.apply_configuration.assert_not_called()


class RetentionSetupTest(unittest.TestCase):
    def setUp(self):
        private = tempfile.TemporaryDirectory()
        self.addCleanup(private.cleanup)
        self.root = Path(private.name)
        self.app = object.__new__(knaba.Installation)
        self.app.settings = {'mode': 'production'}
        self.app.meta = {'postgresInitialized': True, 'erpActive': False}
        self.app.compose = Mock()
        self.request = self.root / 'request.json'
        self.request.write_text('{}')
        self.request.chmod(0o600)
        self.receipt = self.root / 'receipt'

    def test_only_named_private_inputs_are_mounted(self):
        with contextlib.redirect_stdout(io.StringIO()):
            self.app.retention_setup('apply', self.request, None, self.receipt)
        args = self.app.compose.call_args.args[0]
        self.assertIn(f'{self.request}:/run/knaba/request.json:ro', args)
        self.assertIn(f'{self.receipt}:/run/knaba/receipt:rw', args)
        self.assertEqual(stat.S_IMODE(self.receipt.stat().st_mode), 0o700)
        with self.assertRaises(knaba.OperatorError):
            self.app.retention_setup('apply', self.request, None, self.receipt)
        self.app.compose.assert_called_once()

    def test_active_service_or_public_request_cannot_be_used_for_commissioning(self):
        self.app.meta['erpActive'] = True
        with self.assertRaises(knaba.OperatorError):
            self.app.retention_setup('apply', self.request, None, self.receipt)
        self.app.meta['erpActive'] = False
        self.request.chmod(0o644)
        with self.assertRaises(knaba.OperatorError):
            self.app.retention_setup('apply', self.request, None, self.receipt)
        self.assertFalse(self.receipt.exists())
        self.app.compose.assert_not_called()

    def test_interrupted_install_blocks_commissioning(self):
        (self.root / 'operation.pending.json').write_text('{}')
        commands = [('erp-bootstrap-owner', '--input', str(self.request)),
                    ('erp-retention', 'apply'), ('erp-activate',)]
        for args in commands:
            with self.subTest(args=args), patch.object(knaba, 'root_for_write'), \
                    patch.object(knaba, 'Installation', return_value=self.app), \
                    patch.object(sys, 'argv', ['knaba.py', '--root', str(self.root), *args]):
                with self.assertRaisesRegex(knaba.OperatorError, 'Recover the interrupted'):
                    knaba.main()
        self.app.compose.assert_not_called()

    def test_incomplete_retention_starts_no_services(self):
        self.app.retention_setup = Mock(side_effect=knaba.OperatorError('missing approval'))
        with self.assertRaises(knaba.OperatorError):
            self.app.activate_erp()
        self.app.compose.assert_not_called()
        self.assertFalse(self.app.meta['erpActive'])

    def test_failed_activation_stops_only_new_services(self):
        self.app.retention_setup = Mock()
        self.app.verify = Mock(return_value={'status': 'FAIL'})
        self.app.save = Mock()
        for already_active in [False, True]:
            with self.subTest(already_active=already_active):
                self.app.meta['erpActive'] = already_active
                self.app.compose.reset_mock()
                self.assertEqual(self.app.activate_erp()['status'], 'FAIL')
                stops = [call for call in self.app.compose.call_args_list if 'stop' in call.args[0]]
                self.assertEqual(len(stops), 0 if already_active else 1)
                self.assertEqual(self.app.meta['erpActive'], already_active)
        self.app.save.assert_not_called()
