"""Preview or apply one human Firebase role using trusted administrator credentials."""

import argparse

import firebase_admin
from firebase_admin import auth

ROLES = ("requester", "viewer", "operator", "helpdesk", "admin")


def set_role(uid, role, apply=False):
    if role not in ROLES:
        raise ValueError("Unknown human role")
    user = auth.get_user(uid)
    claims = dict(user.custom_claims or {})
    previous = claims.get("role", "requester")
    if previous not in ROLES:
        raise ValueError("Existing non-application role requires manual review")
    if role == "requester":
        claims.pop("role", None)
    else:
        claims["role"] = role
    print(f"{uid}  {previous} -> {role}")
    if not apply:
        print("Preview only. Use --apply to write this change.")
        return
    auth.set_custom_user_claims(uid, claims)
    if (auth.get_user(uid).custom_claims or {}) != claims:
        raise RuntimeError("Claim verification failed. Review the user's current claims.")
    print("Verified. Sign in again to obtain a fresh token.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--uid", required=True)
    parser.add_argument("--role", choices=ROLES, required=True)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    firebase_admin.initialize_app(options={"projectId": args.project})
    set_role(args.uid, args.role, args.apply)
