#!/usr/bin/env python3
"""
Server HTTPS locale con certificato autofirmato: serve a far funzionare la FOTOCAMERA sul telefono
senza hosting e senza comprare nessun certificato. Alla prima apertura il telefono mostra un avviso
("connessione non privata"): lo accetti una volta sola e la fotocamera funziona.
Il certificato si crea da solo (serve il pacchetto 'cryptography', si installa da solo).
"""
import datetime
import ipaddress
import os
import socket
import ssl
import subprocess
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

BASE = os.path.dirname(os.path.abspath(__file__))
CERT_DIR = os.path.join(BASE, "cert")
CERT, KEY, SANS = (os.path.join(CERT_DIR, n) for n in ("cert.pem", "key.pem", "indirizzi.txt"))
PORT = int(os.environ.get("PORTA_HTTPS", "8443"))


def lan_ips():
    ips = {"127.0.0.1"}
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ips.add(s.getsockname()[0])
        s.close()
    except Exception:
        pass
    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            if not ip.startswith("169.254."):
                ips.add(ip)
    except Exception:
        pass
    return sorted(ips)


def ensure_crypto():
    try:
        import cryptography  # noqa: F401
    except ImportError:
        print("Installo il pacchetto 'cryptography' (una volta sola)...")
        subprocess.check_call([sys.executable, "-m", "pip", "install", "--user", "--quiet", "cryptography"])


def make_cert(ips):
    ensure_crypto()
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Scanner Pokemon locale")])
    san = [x509.DNSName("localhost")] + [x509.IPAddress(ipaddress.ip_address(i)) for i in ips]
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(days=1))
            .not_valid_after(now + datetime.timedelta(days=800))
            .add_extension(x509.SubjectAlternativeName(san), critical=False)
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
            .sign(key, hashes.SHA256()))
    os.makedirs(CERT_DIR, exist_ok=True)
    with open(KEY, "wb") as f:
        f.write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL,
                                  serialization.NoEncryption()))
    with open(CERT, "wb") as f:
        f.write(cert.public_bytes(serialization.Encoding.PEM))
    with open(SANS, "w") as f:
        f.write("\n".join(ips))


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=BASE, **k)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, *a):
        pass


def main():
    ips = lan_ips()
    old = open(SANS).read().split("\n") if os.path.exists(SANS) and os.path.exists(CERT) else None
    if old != ips:
        print("Creo il certificato per:", ", ".join(ips))
        make_cert(ips)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(CERT, KEY)
    httpd = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)
    print("=" * 60)
    print("  Webapp HTTPS (fotocamera attiva). Sul telefono apri:")
    for ip in ips:
        if ip != "127.0.0.1":
            print(f"      https://{ip}:{PORT}")
    print(f"  PC: https://localhost:{PORT}")
    print("  La prima volta compare un avviso: Avanzate -> Procedi.")
    print("  Per chiudere: Ctrl+C")
    print("=" * 60)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
