"""Startup routing tests without launching services or accessing the database."""
import ast
import os
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


class BridgeStartupTests(unittest.TestCase):
    def test_direct_and_cli_startup_ensure_bridge_but_plain_import_does_not(self):
        source = ast.parse((Path(__file__).resolve().parents[1] / 'web-application/app.py').read_text(encoding='utf-8'))
        startup = source.body[-1]
        self.assertIsInstance(startup, ast.If)
        code = compile(ast.Module(body=[startup], type_ignores=[]), 'startup', 'exec')
        for name, cli, expected in [('__main__', '', 1), ('app', 'true', 1), ('app', '', 0)]:
            with self.subTest(name=name, cli=cli):
                ensure = Mock()
                app = SimpleNamespace(run=Mock())
                with patch.dict('sys.modules', {'bridge_runtime': SimpleNamespace(ensure_bridge_running=ensure)}), patch.dict(os.environ, {'FLASK_RUN_FROM_CLI': cli}):
                    exec(code, {'__name__': name, 'os': os, 'app': app})
                self.assertEqual(ensure.call_count, expected)
                self.assertEqual(app.run.call_count, int(name == '__main__'))
