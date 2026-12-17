"""Who is calling: verify the Cognito access token the app sends as `Authorization: Bearer <jwt>`.

The Function URL is public (auth type NONE) because the app signs in with Cognito user pools, not IAM. Every
request is checked here against the pool's published keys (JWKS): RS256 signature, issuer, expiry, token_use
"access" and the app's client id. The verified `sub` is the user id that every read and write is bound to; it is
never taken from the request body or from the model.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache

import jwt


class AuthError(Exception):
    """The request has no valid sign-in. The message is safe to show."""


@dataclass(frozen=True)
class Caller:
    user_id: str  # Cognito `sub`; also the ownerId on every model
    username: str


def _issuer() -> str:
    region = os.environ.get("AWS_REGION", "ap-south-1")
    return f"https://cognito-idp.{region}.amazonaws.com/{os.environ['USER_POOL_ID']}"


@lru_cache(maxsize=1)
def _jwks() -> jwt.PyJWKClient:
    # Caches the keys; fetches again only when a token names a key id it hasn't seen (key rotation).
    return jwt.PyJWKClient(f"{_issuer()}/.well-known/jwks.json", cache_keys=True, lifespan=6 * 3600)


def verify(authorization: str | None) -> Caller:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise AuthError("Sign in to chat with Supermom.")
    token = authorization[7:].strip()
    try:
        key = _jwks().get_signing_key_from_jwt(token).key
        claims = jwt.decode(
            token,
            key,
            algorithms=["RS256"],
            issuer=_issuer(),
            options={"require": ["exp", "iat", "sub", "token_use"], "verify_aud": False},  # access tokens carry client_id, not aud
            leeway=30,
        )
    except jwt.ExpiredSignatureError as e:
        raise AuthError("Your session expired. Open the app again.") from e
    except (jwt.PyJWTError, KeyError, ValueError) as e:
        raise AuthError("Sign in to chat with Supermom.") from e
    if claims.get("token_use") != "access" or claims.get("client_id") != os.environ["USER_POOL_CLIENT_ID"]:
        raise AuthError("Sign in to chat with Supermom.")
    return Caller(user_id=claims["sub"], username=claims.get("username") or claims["sub"])
