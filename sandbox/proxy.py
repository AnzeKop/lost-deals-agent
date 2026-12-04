#!/usr/bin/env python3
"""The one door out of the agent's network.

The sandbox sits on a network with no route to the internet. This proxy is the only
way out, and it only opens HTTPS tunnels to the hosts in ALLOW. Everything else gets 403.
"""
import asyncio
import os

ALLOW = {h.strip().lower() for h in os.environ.get("ALLOW", "api.hubapi.com").split(",") if h.strip()}


async def pipe(reader, writer):
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
    except Exception:
        pass
    finally:
        try:
            writer.close()
        except Exception:
            pass


async def handle(client_reader, client_writer):
    try:
        request = (await client_reader.readline()).decode("latin1").strip()  # CONNECT api.hubapi.com:443 HTTP/1.1
        while (await client_reader.readline()) not in (b"\r\n", b"\n", b""):
            pass  # skip the headers
        method, target = (request.split(" ") + ["", ""])[:2]
        host, _, port = target.partition(":")

        if method != "CONNECT" or port != "443" or host.lower() not in ALLOW:
            print(f"BLOCKED  {request}", flush=True)
            client_writer.write(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
            await client_writer.drain()
            client_writer.close()
            return

        print(f"allowed  {host}", flush=True)
        upstream_reader, upstream_writer = await asyncio.open_connection(host, 443)
        client_writer.write(b"HTTP/1.1 200 Connection established\r\n\r\n")
        await client_writer.drain()
        await asyncio.gather(pipe(client_reader, upstream_writer), pipe(upstream_reader, client_writer))
    except Exception as error:
        print(f"error    {error}", flush=True)
        try:
            client_writer.close()
        except Exception:
            pass


async def main():
    server = await asyncio.start_server(handle, "0.0.0.0", 8080)
    print(f"Proxy up. Allowed hosts: {', '.join(sorted(ALLOW))}", flush=True)
    async with server:
        await server.serve_forever()


asyncio.run(main())
