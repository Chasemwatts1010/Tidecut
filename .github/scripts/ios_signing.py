"""Makes the iPhone signing files for an App Store build, with the App Store Connect API.

EAS can only create these itself in an interactive session, so the TestFlight
workflow makes them here instead and hands them to `eas build` as local
credentials (app/credentials.json).

What it does, with the API key in ASC_KEY_P8 / ASC_KEY_ID / ASC_ISSUER_ID:
  1. Finds the bundle ID (registers it if missing) and turns on the capabilities
     the app uses: push notifications and Sign in with Apple.
  2. Reuses the distribution certificate saved by an earlier run (STATE_DIR, kept
     in the Actions cache, its private key encrypted with the API key), or makes a
     new one. If Apple's limit on distribution certificates is reached, the oldest
     one is revoked. Revoking doesn't affect builds already on TestFlight or the
     App Store.
  3. Makes a fresh App Store provisioning profile for that certificate.
  4. Writes the .p12, the .mobileprovision and credentials.json into APP_DIR.

Usage: python ios_signing.py  (settings come from the environment, see main())
"""

import base64
import datetime as dt
import hashlib
import json
import os
import secrets
import sys
import time
import urllib.error
import urllib.request

import jwt
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import NameOID

API = "https://api.appstoreconnect.apple.com/v1"
PROFILE_NAME = "Tidecut App Store (GitHub Actions)"


class AppleError(Exception):
    def __init__(self, status, body):
        super().__init__(f"HTTP {status}: {body}")
        self.status = status
        self.body = body


class Client:
    def __init__(self, key_p8, key_id, issuer_id):
        self.key_p8, self.key_id, self.issuer_id = key_p8, key_id, issuer_id

    def _token(self):
        now = int(time.time())
        return jwt.encode(
            {"iss": self.issuer_id, "iat": now, "exp": now + 1000, "aud": "appstoreconnect-v1"},
            self.key_p8, algorithm="ES256", headers={"kid": self.key_id, "typ": "JWT"})

    def call(self, method, path, body=None):
        url = path if path.startswith("http") else API + path
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method, headers={
            "Authorization": f"Bearer {self._token()}", "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                raw = resp.read()
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            raise AppleError(e.code, e.read().decode(errors="replace")) from None


def find_or_register_bundle(api, identifier, name):
    found = api.call("GET", f"/bundleIds?filter[identifier]={identifier}&limit=200")
    for b in found.get("data", []):
        if b["attributes"]["identifier"] == identifier:
            print(f"Bundle ID {identifier} is registered.")
            return b["id"]
    created = api.call("POST", "/bundleIds", {"data": {"type": "bundleIds", "attributes": {
        "identifier": identifier, "name": name, "platform": "IOS"}}})
    print(f"Registered the bundle ID {identifier}.")
    return created["data"]["id"]


def enable_capabilities(api, bundle_id):
    have = {c["attributes"]["capabilityType"]
            for c in api.call("GET", f"/bundleIds/{bundle_id}/bundleIdCapabilities?limit=200").get("data", [])}
    wanted = {
        "PUSH_NOTIFICATIONS": None,
        "APPLE_ID_AUTH": [{"key": "APPLE_ID_AUTH_APP_CONSENT", "options": [{"key": "PRIMARY_APP_CONSENT"}]}],
    }
    for cap, settings in wanted.items():
        if cap in have:
            print(f"Capability {cap} is on.")
            continue
        attrs = {"capabilityType": cap}
        if settings:
            attrs["settings"] = settings
        api.call("POST", "/bundleIdCapabilities", {"data": {
            "type": "bundleIdCapabilities", "attributes": attrs,
            "relationships": {"bundleId": {"data": {"type": "bundleIds", "id": bundle_id}}}}})
        print(f"Turned on {cap}.")


def _state_passphrase(key_p8):
    return hashlib.sha256(("tidecut-signing:" + key_p8).encode()).hexdigest().encode()


def load_saved_certificate(api, state_dir, key_p8):
    """The certificate and private key from an earlier run, if Apple still has the certificate."""
    path = os.path.join(state_dir, "certificate.json")
    if not os.path.exists(path):
        print("No saved certificate from an earlier run.")
        return None
    with open(path) as f:
        saved = json.load(f)
    try:
        key = serialization.load_pem_private_key(saved["key_pem"].encode(), _state_passphrase(key_p8))
        cert = api.call("GET", f"/certificates/{saved['id']}")["data"]
    except AppleError as e:
        if e.status == 404:
            print("The saved certificate was revoked; making a new one.")
            return None
        raise
    except ValueError:
        print("The saved certificate can't be read with this API key; making a new one.")
        return None
    expires = dt.datetime.fromisoformat(cert["attributes"]["expirationDate"].replace("Z", "+00:00"))
    if expires < dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=7):
        print("The saved certificate expires within a week; making a new one.")
        return None
    print(f"Reusing the distribution certificate {cert['attributes'].get('serialNumber', saved['id'])}.")
    return saved["id"], key, base64.b64decode(cert["attributes"]["certificateContent"])


def create_certificate(api, team_id):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    csr = (x509.CertificateSigningRequestBuilder()
           .subject_name(x509.Name([
               x509.NameAttribute(NameOID.COMMON_NAME, "Tidecut GitHub Actions"),
               x509.NameAttribute(NameOID.ORGANIZATIONAL_UNIT_NAME, team_id)]))
           .sign(key, hashes.SHA256()))
    body = {"data": {"type": "certificates", "attributes": {
        "certificateType": "DISTRIBUTION",
        "csrContent": csr.public_bytes(serialization.Encoding.PEM).decode()}}}
    try:
        created = api.call("POST", "/certificates", body)
    except AppleError as e:
        if e.status != 409:
            raise
        print(f"Apple refused a new certificate ({e.body[:300]}).")
        revoke_oldest_distribution_certificate(api)
        created = api.call("POST", "/certificates", body)
    data = created["data"]
    print(f"Made the distribution certificate {data['attributes'].get('serialNumber', data['id'])}.")
    return data["id"], key, base64.b64decode(data["attributes"]["certificateContent"])


def revoke_oldest_distribution_certificate(api):
    certs = api.call("GET", "/certificates?filter[certificateType]=DISTRIBUTION,IOS_DISTRIBUTION&limit=200").get("data", [])
    if not certs:
        sys.exit("::error::Apple refused a new distribution certificate, and there are none to revoke. "
                 "Check the Certificates page at developer.apple.com.")
    oldest = min(certs, key=lambda c: c["attributes"]["expirationDate"])
    a = oldest["attributes"]
    print(f"Revoking the oldest distribution certificate: {a.get('name')} {a.get('serialNumber')} "
          f"(expires {a['expirationDate']}). Builds already on TestFlight or the App Store are not affected.")
    api.call("DELETE", f"/certificates/{oldest['id']}")


def save_certificate(state_dir, key_p8, cert_id, key):
    os.makedirs(state_dir, exist_ok=True)
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                            serialization.BestAvailableEncryption(_state_passphrase(key_p8)))
    with open(os.path.join(state_dir, "certificate.json"), "w") as f:
        json.dump({"id": cert_id, "key_pem": pem.decode()}, f)


def make_profile(api, bundle_id, cert_id):
    existing = api.call("GET", f"/bundleIds/{bundle_id}/profiles?limit=200").get("data", [])
    for p in existing:
        if p["attributes"]["name"] == PROFILE_NAME:
            api.call("DELETE", f"/profiles/{p['id']}")
            print("Deleted the previous provisioning profile from this workflow.")
    created = api.call("POST", "/profiles", {"data": {
        "type": "profiles",
        "attributes": {"name": PROFILE_NAME, "profileType": "IOS_APP_STORE"},
        "relationships": {
            "bundleId": {"data": {"type": "bundleIds", "id": bundle_id}},
            "certificates": {"data": [{"type": "certificates", "id": cert_id}]}}}})
    print("Made a new App Store provisioning profile.")
    return base64.b64decode(created["data"]["attributes"]["profileContent"])


def write_credentials(app_dir, key, cert_der, profile):
    password = secrets.token_urlsafe(24)
    cert = x509.load_der_x509_certificate(cert_der)
    # Legacy PKCS#12 encryption: the macOS keychain on the build machine imports it reliably.
    encryption = (serialization.PrivateFormat.PKCS12.encryption_builder()
                  .kdf_rounds(50000)
                  .key_cert_algorithm(pkcs12.PBES.PBESv1SHA1And3KeyTripleDESCBC)
                  .hmac_hash(hashes.SHA1())
                  .build(password.encode()))
    p12 = pkcs12.serialize_key_and_certificates(b"Tidecut distribution", key, cert, None, encryption)
    out = os.path.join(app_dir, "ci-signing")
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, "dist.p12"), "wb") as f:
        f.write(p12)
    with open(os.path.join(out, "appstore.mobileprovision"), "wb") as f:
        f.write(profile)
    with open(os.path.join(app_dir, "credentials.json"), "w") as f:
        json.dump({"ios": {
            "provisioningProfilePath": "ci-signing/appstore.mobileprovision",
            "distributionCertificate": {"path": "ci-signing/dist.p12", "password": password}}}, f, indent=2)
    print("Wrote credentials.json for eas build.")


def main():
    key_p8 = os.environ["ASC_KEY_P8"].strip() + "\n"
    api = Client(key_p8, os.environ["ASC_KEY_ID"].strip(), os.environ["ASC_ISSUER_ID"].strip())
    team_id = os.environ["APPLE_TEAM_ID"].strip()
    app_dir = os.environ.get("APP_DIR", "app")
    state_dir = os.environ["STATE_DIR"]
    identifier = os.environ.get("BUNDLE_ID", "app.tidecut")

    bundle_id = find_or_register_bundle(api, identifier, "Tidecut")
    enable_capabilities(api, bundle_id)
    saved = load_saved_certificate(api, state_dir, key_p8)
    if saved:
        cert_id, key, cert_der = saved
    else:
        cert_id, key, cert_der = create_certificate(api, team_id)
        save_certificate(state_dir, key_p8, cert_id, key)
    profile = make_profile(api, bundle_id, cert_id)
    write_credentials(app_dir, key, cert_der, profile)


if __name__ == "__main__":
    try:
        main()
    except AppleError as e:
        sys.exit(f"::error::App Store Connect said {e}")
