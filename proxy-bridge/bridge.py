"""
Eclair Proxy Bridge  (v2)
=========================
Chrome cannot log in to proxies by itself in a robust way (SOCKS5 with a
password is not supported at all). This bridge runs on this PC and turns every
proxy - SOCKS5 or HTTP, with or without a password - into a plain local HTTP
proxy that Eclair uses for Yelp:

    Eclair (Yelp only) -> http://127.0.0.1:8081 -> proxy #1 -> Yelp
    Eclair (Yelp only) -> http://127.0.0.1:8082 -> proxy #2 -> Yelp
    ...

Proxies are managed from Eclair's side panel (Yelp Session -> Save & test).
Eclair sends the list to this bridge's local admin API on 127.0.0.1:8079; the
bridge detects each proxy's type, tests it, saves config.json and starts the
local ports immediately. No restart needed.

* Python standard library only (nothing to install).
* Listens on 127.0.0.1 only: other computers on the network cannot use it.
* The admin API refuses requests from web pages (only Eclair / local tools).
* DNS is resolved by the remote proxy. Passwords are never written to the log.

Usage:
    pythonw bridge.py           run in the background (used by auto-start)
    python  bridge.py           run in a console window (Ctrl+C to stop)
    python  bridge.py --test    check every proxy and print its exit IP
"""

import asyncio
import base64
import json
import logging
import logging.handlers
import os
import struct
import sys
import urllib.parse
from pathlib import Path

VERSION = "2.0"
HERE = Path(__file__).resolve().parent
CONFIG_PATH = HERE / "config.json"
LOG_PATH = HERE / "bridge.log"

CONNECT_TIMEOUT = 20      # seconds to reach the proxy and the target
TEST_TIMEOUT = 20         # seconds for one proxy test
HEADER_TIMEOUT = 30       # seconds for the browser to send its request head
MAX_HEADER_BYTES = 64 * 1024
MAX_PROXIES = 50
BUFFER = 64 * 1024

log = logging.getLogger("bridge")


class UpstreamError(Exception):
    pass


SOCKS5_REPLIES = {
    1: "general SOCKS server failure",
    2: "connection not allowed by ruleset",
    3: "network unreachable",
    4: "host unreachable",
    5: "connection refused",
    6: "TTL expired",
    7: "command not supported",
    8: "address type not supported",
}


# ---------------------------------------------------------------------------
# Upstream connections (SOCKS5 or HTTP CONNECT)
# ---------------------------------------------------------------------------

class UnreachableError(UpstreamError):
    pass


async def connect_to_proxy(upstream):
    try:
        return await asyncio.wait_for(
            asyncio.open_connection(upstream["host"], int(upstream["port"])), CONNECT_TIMEOUT
        )
    except asyncio.TimeoutError:
        raise UnreachableError("cannot reach the proxy (timed out)") from None
    except OSError as err:
        raise UnreachableError(f"cannot reach the proxy ({err.strerror or err.__class__.__name__})") from None


async def open_socks5(upstream, host, port):
    reader, writer = await connect_to_proxy(upstream)
    try:
        user = (upstream.get("username") or "").encode()
        pwd = (upstream.get("password") or "").encode()
        methods = b"\x02" if user else b"\x00"
        writer.write(b"\x05" + bytes([len(methods)]) + methods)
        await writer.drain()
        try:
            ver, method = await asyncio.wait_for(reader.readexactly(2), 8)
        except asyncio.TimeoutError:
            raise UpstreamError("not a SOCKS5 proxy (no answer)") from None
        if ver != 5:
            raise UpstreamError("not a SOCKS5 proxy")
        if method == 0x02:
            if len(user) > 255 or len(pwd) > 255:
                raise UpstreamError("username/password too long")
            writer.write(b"\x01" + bytes([len(user)]) + user + bytes([len(pwd)]) + pwd)
            await writer.drain()
            _, status = await asyncio.wait_for(reader.readexactly(2), CONNECT_TIMEOUT)
            if status != 0:
                raise UpstreamError("proxy rejected the username/password")
        elif method == 0xFF:
            raise UpstreamError("proxy needs a username/password" if not user else "proxy refused the login method")
        elif method != 0x00:
            raise UpstreamError("proxy offered no usable login method")

        host_bytes = host.encode("idna")
        writer.write(b"\x05\x01\x00\x03" + bytes([len(host_bytes)]) + host_bytes + struct.pack(">H", port))
        await writer.drain()
        _, rep, _, atyp = await asyncio.wait_for(reader.readexactly(4), CONNECT_TIMEOUT)
        if rep != 0:
            raise UpstreamError(SOCKS5_REPLIES.get(rep, f"SOCKS5 error code {rep}"))
        if atyp == 1:
            await reader.readexactly(4 + 2)
        elif atyp == 3:
            (length,) = await reader.readexactly(1)
            await reader.readexactly(length + 2)
        elif atyp == 4:
            await reader.readexactly(16 + 2)
        else:
            raise UpstreamError("bad reply from proxy")
        return reader, writer
    except BaseException:
        writer.close()
        raise


async def open_http_proxy(upstream, host, port):
    reader, writer = await connect_to_proxy(upstream)
    try:
        lines = [f"CONNECT {host}:{port} HTTP/1.1", f"Host: {host}:{port}"]
        if upstream.get("username"):
            token = base64.b64encode(f"{upstream['username']}:{upstream.get('password', '')}".encode()).decode()
            lines.append(f"Proxy-Authorization: Basic {token}")
        writer.write(("\r\n".join(lines) + "\r\n\r\n").encode())
        await writer.drain()
        head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), CONNECT_TIMEOUT)
        parts = head.split(b" ", 2)
        if len(parts) < 2 or not parts[0].startswith(b"HTTP/"):
            raise UpstreamError("not an HTTP proxy")
        status = int(parts[1])
        if status == 407:
            raise UpstreamError("proxy rejected the username/password")
        if status != 200:
            raise UpstreamError(f"HTTP proxy answered {status}")
        return reader, writer
    except BaseException:
        writer.close()
        raise


async def open_upstream(upstream, host, port):
    if upstream.get("type") == "http":
        return await open_http_proxy(upstream, host, port)
    return await open_socks5(upstream, host, port)


# ---------------------------------------------------------------------------
# Local HTTP proxy listeners
# ---------------------------------------------------------------------------

async def pipe(reader, writer):
    try:
        while True:
            data = await reader.read(BUFFER)
            if not data:
                break
            writer.write(data)
            await writer.drain()
    except (ConnectionError, OSError, asyncio.CancelledError):
        pass
    finally:
        try:
            if writer.can_write_eof():
                writer.write_eof()
        except (OSError, RuntimeError):
            pass


async def relay(client_r, client_w, remote_r, remote_w):
    await asyncio.gather(pipe(client_r, remote_w), pipe(remote_r, client_w))
    for w in (client_w, remote_w):
        try:
            w.close()
        except Exception:
            pass


def error_response(code, reason, detail):
    body = f"Eclair Proxy Bridge: {detail}\n".encode()
    return (
        f"HTTP/1.1 {code} {reason}\r\nContent-Type: text/plain\r\n"
        f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n"
    ).encode() + body


def split_host_port(value, default_port):
    value = value.strip()
    if value.startswith("["):
        host, _, rest = value[1:].partition("]")
        return host, int(rest[1:]) if rest.startswith(":") else default_port
    if value.count(":") == 1:
        host, port = value.rsplit(":", 1)
        return host, int(port)
    return value, default_port


def _safe_reply(writer, data):
    try:
        writer.write(data)
        writer.close()
    except Exception:
        pass


def make_proxy_handler(upstream):
    name = f"#{upstream['n']}"

    async def handle(client_r, client_w):
        try:
            head = await asyncio.wait_for(client_r.readuntil(b"\r\n\r\n"), HEADER_TIMEOUT)
        except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError, ConnectionError):
            client_w.close()
            return
        lines = head.decode("latin-1").split("\r\n")
        try:
            method, target, version = lines[0].split(" ", 2)
        except ValueError:
            _safe_reply(client_w, error_response(400, "Bad Request", "malformed request"))
            return
        try:
            if method.upper() == "CONNECT":
                host, port = split_host_port(target, 443)
                remote_r, remote_w = await open_upstream(upstream, host, port)
                client_w.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                await client_w.drain()
                await relay(client_r, client_w, remote_r, remote_w)
                return
            url = urllib.parse.urlsplit(target)
            if url.scheme.lower() != "http" or not url.hostname:
                _safe_reply(client_w, error_response(400, "Bad Request", "only proxy requests are accepted"))
                return
            host, port = url.hostname, url.port or 80
            path = urllib.parse.urlunsplit(("", "", url.path or "/", url.query, ""))
            kept = [
                line for line in lines[1:]
                if line and not line.lower().startswith(("proxy-connection:", "proxy-authorization:", "connection:", "keep-alive:"))
            ]
            new_head = "\r\n".join([f"{method} {path} {version}", *kept, "Connection: close", "", ""]).encode("latin-1")
            remote_r, remote_w = await open_upstream(upstream, host, port)
            remote_w.write(new_head)
            await remote_w.drain()
            await relay(client_r, client_w, remote_r, remote_w)
        except UpstreamError as err:
            log.warning("%s %s:%s: %s (for %s)", name, upstream["host"], upstream["port"], err, target)
            _safe_reply(client_w, error_response(502, "Bad Gateway", f"proxy error: {err}"))
        except (asyncio.TimeoutError, OSError, asyncio.IncompleteReadError) as err:
            log.warning("%s %s:%s: no response (%s) for %s", name, upstream["host"], upstream["port"], type(err).__name__, target)
            _safe_reply(client_w, error_response(504, "Gateway Timeout", "proxy did not respond"))
        except Exception:
            log.exception("%s: unexpected error", name)
            _safe_reply(client_w, error_response(500, "Internal Error", "bridge error"))

    return handle


# ---------------------------------------------------------------------------
# Proxy list parsing, type detection, testing
# ---------------------------------------------------------------------------

def parse_proxy_line(line):
    raw = line.strip()
    if not raw or raw.startswith("#"):
        return None
    ptype = "auto"
    lower = raw.lower()
    for prefix, kind in (("socks5h://", "socks5"), ("socks5://", "socks5"), ("http://", "http"), ("https://", "http")):
        if lower.startswith(prefix):
            ptype, raw = kind, raw[len(prefix):]
            break
    raw = raw.rstrip("/")
    user = pwd = ""
    if "@" in raw:
        cred, host_port = raw.rsplit("@", 1)
        user, _, pwd = cred.partition(":")
        user, pwd = urllib.parse.unquote(user), urllib.parse.unquote(pwd)
    else:
        parts = raw.split(":")
        if len(parts) >= 4:
            host_port = f"{parts[0]}:{parts[1]}"
            user, pwd = parts[2], ":".join(parts[3:])
        else:
            host_port = raw
    host, _, port = host_port.rpartition(":")
    if not host or not port.isdigit() or not (0 < int(port) < 65536):
        return None
    if not all(c.isalnum() or c in ".-" for c in host):
        return None
    return {"type": ptype, "host": host.lower(), "port": int(port), "username": user, "password": pwd}


async def fetch_exit_ip(upstream):
    r, w = await open_upstream(upstream, "ip-api.com", 80)
    try:
        w.write(b"GET /json?fields=status,query,country,countryCode,regionName,city,isp HTTP/1.1\r\n"
                b"Host: ip-api.com\r\nConnection: close\r\n\r\n")
        await w.drain()
        raw = await asyncio.wait_for(r.read(), TEST_TIMEOUT)
    finally:
        w.close()
    body = raw.split(b"\r\n\r\n", 1)[1] if b"\r\n\r\n" in raw else b"{}"
    info = json.loads(body or b"{}")
    if info.get("status") != "success":
        raise UpstreamError("proxy connected but the test page failed")
    return info


async def test_proxy(upstream):
    """Detects the type when unknown, then returns test details."""
    candidates = [upstream["type"]] if upstream["type"] in ("socks5", "http") else ["socks5", "http"]
    last_error = "unknown error"
    for kind in candidates:
        trial = {**upstream, "type": kind}
        try:
            info = await asyncio.wait_for(fetch_exit_ip(trial), TEST_TIMEOUT + 5)
            upstream["type"] = kind
            location = ", ".join(x for x in (info.get("city"), info.get("regionName"), info.get("countryCode")) if x)
            return {"ok": True, "type": kind, "ip": info.get("query", ""), "location": location, "isp": info.get("isp", ""), "error": ""}
        except UnreachableError as err:
            last_error = str(err)
            break  # the host itself is unreachable; another protocol will not help
        except UpstreamError as err:
            last_error = str(err)
            # A real answer of the right protocol (e.g. wrong password) stops detection.
            if "not a SOCKS5" not in last_error and "not an HTTP" not in last_error:
                upstream["type"] = kind
                break
        except asyncio.TimeoutError:
            last_error = "timed out"
        except (OSError, asyncio.IncompleteReadError) as err:
            last_error = "connection reset" if isinstance(err, (ConnectionResetError, asyncio.IncompleteReadError)) else f"cannot connect ({err.__class__.__name__})"
    if upstream["type"] == "auto":
        upstream["type"] = candidates[0]
    return {"ok": False, "type": upstream["type"], "ip": "", "location": "", "isp": "", "error": last_error}


# ---------------------------------------------------------------------------
# Bridge state: config, listeners, admin API
# ---------------------------------------------------------------------------

class Bridge:
    def __init__(self, config):
        self.listen_host = config.get("listen_host", "127.0.0.1")
        self.admin_port = int(config.get("admin_port", 8079))
        self.first_port = int(config.get("first_port", 8081))
        self.allowed_origins = set(config.get("allowed_extension_origins", []))
        self.proxies = config.get("proxies", [])
        self.servers = {}
        self.results = {}
        self.lock = asyncio.Lock()

    @staticmethod
    def load():
        if not CONFIG_PATH.exists():
            return {"proxies": []}
        with open(CONFIG_PATH, encoding="utf-8") as f:
            config = json.load(f)
        # v1 format: "bridges": [{name, listen_port, host, port, username, password}]
        if "bridges" in config and "proxies" not in config:
            config["proxies"] = [
                {"n": i + 1, "listen_port": b["listen_port"], "type": "socks5", "host": b["host"], "port": b["port"],
                 "username": b.get("username", ""), "password": b.get("password", "")}
                for i, b in enumerate(config.pop("bridges"))
            ]
        return config

    def is_own_address(self, proxy):
        local = proxy["host"] in ("127.0.0.1", "localhost", "::1", "0.0.0.0")
        own_ports = range(self.first_port, self.first_port + MAX_PROXIES)
        return local and (proxy["port"] in own_ports or proxy["port"] == self.admin_port)

    def save(self):
        config = {
            "listen_host": self.listen_host,
            "admin_port": self.admin_port,
            "first_port": self.first_port,
            "allowed_extension_origins": sorted(self.allowed_origins),
            "proxies": self.proxies,
        }
        tmp = CONFIG_PATH.with_suffix(".json.tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(config, f, indent=2)
        os.replace(tmp, CONFIG_PATH)

    async def apply_listeners(self):
        wanted = {p["listen_port"]: p for p in self.proxies}
        for port in list(self.servers):
            self.servers.pop(port).close()  # open connections finish on their own
        for port, upstream in wanted.items():
            try:
                self.servers[port] = await asyncio.start_server(
                    make_proxy_handler(upstream), self.listen_host, port, limit=MAX_HEADER_BYTES)
                log.info("#%s: http://%s:%s -> %s %s:%s", upstream["n"], self.listen_host, port,
                         upstream["type"], upstream["host"], upstream["port"])
            except OSError as err:
                self.results[port] = {"ok": False, "error": f"local port {port} is busy ({err.strerror})"}
                log.error("#%s: cannot listen on %s:%s (%s)", upstream["n"], self.listen_host, port, err)

    def public_list(self):
        out = []
        for p in self.proxies:
            r = self.results.get(p["listen_port"], {})
            out.append({
                "n": p["n"], "listen_port": p["listen_port"], "type": p["type"],
                "host": p["host"], "port": p["port"], "has_login": bool(p.get("username")),
                "tested": bool(r), "ok": r.get("ok", False), "ip": r.get("ip", ""),
                "location": r.get("location", ""), "isp": r.get("isp", ""), "error": r.get("error", ""),
            })
        return out

    async def test_all(self):
        results = await asyncio.gather(*(test_proxy(p) for p in self.proxies))
        for p, r in zip(self.proxies, results):
            self.results[p["listen_port"]] = r
        log.info("Tested %d proxies: %d working", len(results), sum(1 for r in results if r["ok"]))

    async def set_proxies(self, text):
        parsed, invalid = [], []
        for i, line in enumerate(str(text or "").splitlines(), start=1):
            if not line.strip() or line.strip().startswith("#"):
                continue
            proxy = parse_proxy_line(line)
            if proxy is None or self.is_own_address(proxy):
                invalid.append(i)  # unparseable, or points back at this bridge (would loop)
                continue
            key = (proxy["host"], proxy["port"], proxy["username"])
            if any((p["host"], p["port"], p["username"]) == key for p in parsed):
                continue
            parsed.append(proxy)
        parsed = parsed[:MAX_PROXIES]
        for i, proxy in enumerate(parsed):
            proxy["n"] = i + 1
            proxy["listen_port"] = self.first_port + i
        async with self.lock:
            self.proxies = parsed
            self.results = {}
            await self.test_all()           # detects SOCKS5 vs HTTP
            self.save()
            await self.apply_listeners()
        return invalid

    # ---- admin API -------------------------------------------------------

    async def handle_admin(self, reader, writer):
        try:
            head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), HEADER_TIMEOUT)
            lines = head.decode("latin-1").split("\r\n")
            method, path, _ = lines[0].split(" ", 2)
            headers = {}
            for line in lines[1:]:
                if ":" in line:
                    k, v = line.split(":", 1)
                    headers[k.strip().lower()] = v.strip()
            origin = headers.get("origin", "")
            # Web pages always send an http(s) Origin; refuse them. Extensions/local tools are fine.
            if origin.startswith(("http://", "https://")) or headers.get("x-eclair-bridge") != "1":
                return await self.reply(writer, 403, {"ok": False, "error": "forbidden"})
            if origin.startswith("chrome-extension://") and self.allowed_origins and origin not in self.allowed_origins:
                return await self.reply(writer, 403, {"ok": False, "error": "extension not allowed"})
            length = int(headers.get("content-length", "0") or 0)
            if length > 256 * 1024:
                return await self.reply(writer, 413, {"ok": False, "error": "too large"})
            body = await asyncio.wait_for(reader.readexactly(length), HEADER_TIMEOUT) if length else b""

            if method == "GET" and path == "/status":
                return await self.reply(writer, 200, {"ok": True, "version": VERSION, "proxies": self.public_list()})
            if method == "POST" and path == "/test":
                async with self.lock:
                    await self.test_all()
                return await self.reply(writer, 200, {"ok": True, "version": VERSION, "proxies": self.public_list()})
            if method == "POST" and path == "/proxies":
                data = json.loads(body or b"{}")
                invalid = await self.set_proxies(data.get("text", ""))
                return await self.reply(writer, 200, {"ok": True, "version": VERSION, "invalid": invalid, "proxies": self.public_list()})
            return await self.reply(writer, 404, {"ok": False, "error": "not found"})
        except (asyncio.IncompleteReadError, asyncio.TimeoutError, ConnectionError, ValueError) as err:
            await self.reply(writer, 400, {"ok": False, "error": f"bad request ({type(err).__name__})"})
        except Exception:
            log.exception("admin API error")
            await self.reply(writer, 500, {"ok": False, "error": "bridge error"})

    @staticmethod
    async def reply(writer, status, payload):
        body = json.dumps(payload).encode()
        try:
            writer.write(f"HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {len(body)}\r\n"
                         f"Cache-Control: no-store\r\nConnection: close\r\n\r\n".encode() + body)
            await writer.drain()
        except Exception:
            pass
        finally:
            writer.close()

    async def run(self):
        if self.listen_host not in ("127.0.0.1", "localhost", "::1"):
            log.warning("listen_host %s is reachable from other computers; use 127.0.0.1", self.listen_host)
        try:
            admin = await asyncio.start_server(self.handle_admin, "127.0.0.1", self.admin_port)
        except OSError as err:
            log.error("Cannot open admin port %s (%s). Is the bridge already running?", self.admin_port, err)
            raise SystemExit(1)
        log.info("Admin API on http://127.0.0.1:%s (Eclair manages proxies here)", self.admin_port)
        await self.apply_listeners()
        asyncio.create_task(self.test_all())
        await admin.serve_forever()


def setup_logging(console):
    handler = logging.handlers.RotatingFileHandler(LOG_PATH, maxBytes=1_000_000, backupCount=3, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(handler)
    if console:
        log.addHandler(logging.StreamHandler(sys.stdout))
    log.setLevel(logging.INFO)


def main():
    bridge = Bridge(Bridge.load())
    if "--test" in sys.argv:
        async def cli_test():
            await bridge.test_all()
            ok = True
            for p in bridge.public_list():
                if p["ok"]:
                    print(f"OK   #{p['n']} 127.0.0.1:{p['listen_port']} -> {p['type']} {p['host']}:{p['port']}: "
                          f"exit IP {p['ip']} ({p['location']}, {p['isp']})")
                else:
                    ok = False
                    print(f"FAIL #{p['n']} {p['host']}:{p['port']}: {p['error']}")
            if not bridge.proxies:
                print("No proxies saved yet. Add them in Eclair: Yelp Session > Save & test.")
            return ok
        sys.exit(0 if asyncio.run(cli_test()) else 1)
    console = sys.stdout is not None and sys.stdout.isatty()
    setup_logging(console)
    log.info("Eclair Proxy Bridge %s starting", VERSION)
    try:
        asyncio.run(bridge.run())
    except KeyboardInterrupt:
        log.info("Stopped")


if __name__ == "__main__":
    main()
