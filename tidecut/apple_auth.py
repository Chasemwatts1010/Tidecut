"""Sign in with Apple, on the server.

1. Verify the identity token the app gets from Apple: an RS256 JWT signed with one of
   Apple's public keys (https://appleid.apple.com/auth/keys), issued by
   https://appleid.apple.com, for our bundle ID, and not expired. Its "sub" claim is
   the user's stable Apple ID.
2. Optionally exchange the one-time authorization code for a refresh token, and revoke
   that token when the user deletes their account, as Apple asks apps to do. This needs
   a Sign in with Apple key from the Apple Developer account (team ID, key ID, .p8 file).
   Without one, sign-in still works; only the revocation step is skipped.
"""

from __future__ import annotations

import logging
import time

import httpx
import jwt

log = logging.getLogger("tidecut.apple")

APPLE_ISSUER = "https://appleid.apple.com"
KEYS_URL = "https://appleid.apple.com/auth/keys"
TOKEN_URL = "https://appleid.apple.com/auth/token"
REVOKE_URL = "https://appleid.apple.com/auth/revoke"
KEYS_MAX_AGE_S = 24 * 3600


class AppleAuthError(Exception):
    """The identity token isn't valid (bad signature, wrong app, expired, ...)."""


class AppleUnavailable(Exception):
    """Apple's servers couldn't be reached."""


class AppleAuth:
    def __init__(self, bundle_id: str, team_id: str | None = None, key_id: str | None = None,
                 private_key: str | None = None, timeout: float = 10.0):
        self.bundle_id, self.team_id, self.key_id = bundle_id, team_id, key_id
        self._private_key = private_key
        self.timeout = timeout
        self._keys: dict[str, jwt.PyJWK] = {}
        self._keys_at = 0.0

    @property
    def can_revoke(self) -> bool:
        return bool(self.team_id and self.key_id and self._private_key)

    # ---- identity token ----------------------------------------------------------

    def _fetch_keys(self) -> None:
        try:
            res = httpx.get(KEYS_URL, timeout=self.timeout)
            res.raise_for_status()
            keys = {k["kid"]: jwt.PyJWK(k) for k in res.json()["keys"]}
        except (httpx.HTTPError, ValueError, KeyError, jwt.PyJWKError) as e:
            raise AppleUnavailable(f"couldn't load Apple's public keys: {e}") from e
        self._keys, self._keys_at = keys, time.monotonic()

    def _key_for(self, kid: str) -> jwt.PyJWK:
        stale = time.monotonic() - self._keys_at > KEYS_MAX_AGE_S
        if stale or kid not in self._keys:  # Apple rotates keys; fetch again for an unknown one
            self._fetch_keys()
        if kid not in self._keys:
            raise AppleAuthError("identity token was signed with an unknown key")
        return self._keys[kid]

    def verify(self, identity_token: str) -> dict:
        """The token's claims if it's a valid Apple identity token for this app."""
        try:
            header = jwt.get_unverified_header(identity_token)
        except jwt.PyJWTError as e:
            raise AppleAuthError("identity token is malformed") from e
        if header.get("alg") != "RS256" or not header.get("kid"):
            raise AppleAuthError("identity token isn't signed the way Apple signs them")
        key = self._key_for(header["kid"])
        try:
            claims = jwt.decode(identity_token, key=key, algorithms=["RS256"], audience=self.bundle_id,
                                issuer=APPLE_ISSUER, options={"require": ["sub", "exp", "iat", "iss", "aud"]},
                                leeway=60)
        except jwt.ExpiredSignatureError as e:
            raise AppleAuthError("identity token has expired") from e
        except jwt.InvalidAudienceError as e:
            raise AppleAuthError("identity token is for a different app") from e
        except jwt.PyJWTError as e:
            raise AppleAuthError(f"identity token is invalid: {e}") from e
        return claims

    # ---- refresh tokens (for revocation) ---------------------------------------------

    def client_secret(self) -> str:
        now = int(time.time())
        claims = {"iss": self.team_id, "iat": now, "exp": now + 300, "aud": APPLE_ISSUER, "sub": self.bundle_id}
        return jwt.encode(claims, self._private_key, algorithm="ES256", headers={"kid": self.key_id})

    def exchange_code(self, code: str) -> str | None:
        """Trade the one-time authorization code for a refresh token. None if not configured or it fails."""
        if not self.can_revoke or not code:
            return None
        try:
            res = httpx.post(TOKEN_URL, timeout=self.timeout, data={
                "client_id": self.bundle_id, "client_secret": self.client_secret(),
                "code": code, "grant_type": "authorization_code",
            })
            res.raise_for_status()
            return res.json().get("refresh_token")
        except (httpx.HTTPError, ValueError) as e:
            log.warning("couldn't exchange the Apple authorization code: %s", e)
            return None

    def revoke(self, refresh_token: str) -> bool:
        if not self.can_revoke or not refresh_token:
            return False
        try:
            res = httpx.post(REVOKE_URL, timeout=self.timeout, data={
                "client_id": self.bundle_id, "client_secret": self.client_secret(),
                "token": refresh_token, "token_type_hint": "refresh_token",
            })
            res.raise_for_status()
            return True
        except httpx.HTTPError as e:
            log.error("couldn't revoke the Apple token: %s", e)
            return False
