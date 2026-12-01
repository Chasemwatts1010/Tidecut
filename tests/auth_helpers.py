"""Sign test accounts in without Apple: a guest account with a fixed ID, and its token."""


def auth_headers(client, user_id: str) -> dict:
    """Authorization headers for account `user_id` (made on first use)."""
    accounts = client.app.state.accounts
    if not accounts.get(user_id):
        accounts.create_guest(user_id)
    cache = client.__dict__.setdefault("_tokens", {})
    if user_id not in cache:
        cache[user_id] = accounts.new_session(user_id)
    return {"Authorization": f"Bearer {cache[user_id]}"}
