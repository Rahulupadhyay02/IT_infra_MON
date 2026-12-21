import unittest
from types import SimpleNamespace
from unittest.mock import patch

from scripts.set_role import set_role


@patch("scripts.set_role.auth")
class RoleTests(unittest.TestCase):
    def test_preview_does_not_write(self, auth):
        auth.get_user.return_value.custom_claims = None
        set_role("u1", "viewer")
        auth.set_custom_user_claims.assert_not_called()

    def test_revoke_preserves_other_claims(self, auth):
        auth.get_user.side_effect = [
            SimpleNamespace(custom_claims={"role": "operator", "team": "north"}),
            SimpleNamespace(custom_claims={"team": "north"}),
        ]
        set_role("u1", "requester", apply=True)
        auth.set_custom_user_claims.assert_called_once_with("u1", {"team": "north"})

    def test_machine_role_is_not_assignable(self, auth):
        with self.assertRaises(ValueError):
            set_role("u1", "ingestion", apply=True)
        auth.set_custom_user_claims.assert_not_called()
