# Disposable loopback-only HTTPS test fixture. No OS trust-store changes.
from cryptography import x509
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import serialization,hashes
from datetime import datetime,timezone,timedelta
from pathlib import Path
from ipaddress import ip_address
k=ec.generate_private_key(ec.SECP256R1())
name=x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME,'local-test')])
now=datetime.now(timezone.utc)
cert=(x509.CertificateBuilder().issuer_name(name).subject_name(name).public_key(k.public_key()).serial_number(x509.random_serial_number()).not_valid_before(now-timedelta(minutes=5)).not_valid_after(now+timedelta(days=1)).add_extension(x509.SubjectAlternativeName([x509.IPAddress(ip_address('127.0.0.1'))]),critical=False).sign(k,hashes.SHA256()))
Path('tmp/fixture.key').write_bytes(k.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
Path('tmp/fixture.crt').write_bytes(cert.public_bytes(serialization.Encoding.PEM))
