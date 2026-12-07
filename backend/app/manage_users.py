"""CLI helper for managing invite-only Hosted Mode users in data/users.json.

Usage (from repo root, with PYTHONPATH=backend or --app-dir):
    python -m app.manage_users add alice --display-name "Alice" --admin
    python -m app.manage_users passwd alice
    python -m app.manage_users list
    python -m app.manage_users remove alice
"""

import argparse
import getpass
import sys

from . import auth


def _prompt_password(confirm: bool = True) -> str:
    pw = getpass.getpass("Passphrase (min 6 chars): ")
    if len(pw) < 6:
        print("Error: passphrase must be at least 6 characters.", file=sys.stderr)
        sys.exit(1)
    if confirm:
        pw2 = getpass.getpass("Confirm passphrase: ")
        if pw != pw2:
            print("Error: passphrases do not match.", file=sys.stderr)
            sys.exit(1)
    return pw


def main() -> None:
    parser = argparse.ArgumentParser(description="Manage SoundWeave Hosted Mode users.")
    sub = parser.add_subparsers(dest="command", required=True)

    p_add = sub.add_parser("add", help="Add or update a listener account")
    p_add.add_argument("username", help="Lowercase username (2-32 chars: a-z, 0-9, -, _)")
    p_add.add_argument("--display-name", default=None, help="Friendly display name")
    p_add.add_argument("--admin", action="store_true", help="Grant host-admin settings access")
    p_add.add_argument("--password", default=None, help="Passphrase (prompts securely if omitted)")

    p_pw = sub.add_parser("passwd", help="Change passphrase for an existing user")
    p_pw.add_argument("username")
    p_pw.add_argument("--password", default=None)

    p_rm = sub.add_parser("remove", help="Remove a user from data/users.json (keeps Personal Store files)")
    p_rm.add_argument("username")

    sub.add_parser("list", help="List provisioned Hosted Mode users")

    args = parser.parse_args()

    if args.command == "add":
        pw = args.password if args.password is not None else _prompt_password(confirm=True)
        user = auth.upsert_user(
            args.username,
            pw,
            display_name=args.display_name,
            is_admin=args.admin,
        )
        role = "admin" if user["is_admin"] else "listener"
        print(f"Saved user '{user['username']}' ({user['display_name']}, {role}).")
    elif args.command == "passwd":
        existing = auth.get_user(args.username)
        if not existing:
            print(f"Error: user '{args.username}' not found.", file=sys.stderr)
            sys.exit(1)
        pw = args.password if args.password is not None else _prompt_password(confirm=True)
        auth.upsert_user(
            existing["username"],
            pw,
            display_name=existing.get("display_name"),
            is_admin=bool(existing.get("is_admin", False)),
        )
        print(f"Updated passphrase for '{existing['username']}'.")
    elif args.command == "remove":
        if auth.remove_user(args.username):
            print(f"Removed user '{args.username}' from users.json.")
        else:
            print(f"User '{args.username}' not found.", file=sys.stderr)
            sys.exit(1)
    elif args.command == "list":
        users = auth.list_users()
        if not users:
            print("No Hosted Mode users configured yet.")
            return
        for u in users:
            role = "admin" if u["is_admin"] else "listener"
            print(f"- {u['username']:<16} {u['display_name']:<24} [{role}]")


if __name__ == "__main__":
    main()
