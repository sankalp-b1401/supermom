"""AppSync and secrets helpers for Python Lambdas outside the importer (the agent, for now).

The importer has its own copies in services/importer/pipeline.py; move it onto this module when it's next touched.
"""

from __future__ import annotations

import json
import os
import urllib.request

import boto3

_loaded = False


def load_secrets() -> None:
    """Amplify custom functions get secrets as SSM paths in AMPLIFY_SSM_ENV_CONFIG; put their values in os.environ."""
    global _loaded
    if _loaded:
        return
    _loaded = True
    config = json.loads(os.environ.get("AMPLIFY_SSM_ENV_CONFIG") or "{}")
    if not config:
        return
    paths = [p for v in config.values() for p in (v.get("path"), v.get("sharedPath")) if p]
    found = {p["Name"]: p["Value"] for p in
             boto3.client("ssm").get_parameters(Names=paths, WithDecryption=True).get("Parameters", [])}
    for key, v in config.items():
        value = found.get(v.get("path")) or found.get(v.get("sharedPath"))
        if value:
            os.environ[key] = value


def gql(query: str, variables: dict) -> dict:
    """A GraphQL call to the app's AppSync API, signed with the Lambda's IAM role."""
    from botocore.auth import SigV4Auth
    from botocore.awsrequest import AWSRequest

    url = os.environ["GRAPHQL_URL"]
    body = json.dumps({"query": query, "variables": variables})
    session = boto3.Session()
    req = AWSRequest(method="POST", url=url, data=body, headers={"Content-Type": "application/json"})
    SigV4Auth(session.get_credentials(), "appsync", session.region_name or "ap-south-1").add_auth(req)
    http = urllib.request.Request(url, data=body.encode(), headers=dict(req.headers), method="POST")
    with urllib.request.urlopen(http, timeout=15) as res:
        out = json.loads(res.read())
    if out.get("errors"):
        raise RuntimeError(f"AppSync: {out['errors'][0].get('message')}")
    return out["data"]
