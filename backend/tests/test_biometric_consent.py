import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from src.db import is_active_biometric_identity


class BiometricConsentTests(unittest.TestCase):
    def test_active_identity_query_requires_granted_consent(self):
        conn = MagicMock()
        conn.execute.return_value.fetchone.return_value = None
        with patch("src.db.get_db") as get_db:
            get_db.return_value.__enter__.return_value = conn
            self.assertFalse(is_active_biometric_identity("org-a", "person-a"))
        sql = conn.execute.call_args.args[0]
        self.assertIn("biometric_consents", sql)
        self.assertIn("consent_status='granted'", sql)

    def test_migration_defines_versioned_consent(self):
        migration = Path(__file__).resolve().parents[1] / "migrations/104_biometric_consent.sql"
        text = migration.read_text(encoding="utf-8")
        self.assertIn("policy_version", text)
        self.assertIn("withdrawn_at", text)
        self.assertIn("organization_id", text)


if __name__ == "__main__":
    unittest.main()
