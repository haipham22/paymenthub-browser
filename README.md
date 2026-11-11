# OnePay VietQR PWA

[![Docker CI](https://github.com/haipham22/paymenthub-browser/actions/workflows/docker.yml/badge.svg)](https://github.com/haipham22/paymenthub-browser/actions/workflows/docker.yml)

The APK is a native Android app, not a WebView app, so it cannot be converted byte-for-byte into a PWA. This project recreates the app flow as an installable web app:

1. Scan a `888888...0208QRIBFTTA` VietQR code.
2. Call OnePay’s `getbill` API through the local Node proxy.
3. Enter/confirm amount and remark.
4. Call OnePay’s `paybill` API and show success/failure.

## Why a proxy is required

- The checksum secret is embedded in the APK, but it must not be copied into browser JavaScript.
- OnePay APIs may not allow browser CORS.
- PWA + camera require HTTPS in production.

## Configure

```bash
cp .env.example .env
# Fill the BIDV/OnePay values from the APK.
```

## Run

```bash
npm start
```

Open `http://localhost:3000`. For real phone testing/installation, expose the server over HTTPS.

## Docker

Build and run locally:

```bash
docker compose up --build
```

Then open:

```text
http://localhost:3000
```

`docker-compose.yml` reads payment configuration from `.env`; it does not copy `.env` into the image. To change the public host port:

```bash
APP_PORT=8080 docker compose up --build
```

Build a deployment image:

```bash
docker build -t onepay-vietqr-pwa:latest .
```

CI also builds and pushes `linux/amd64` and `linux/arm64` images to GitHub Container Registry:

```text
ghcr.io/haipham22/paymenthub-browser:latest
```

Pull it on a deployment server:

```bash
docker pull ghcr.io/haipham22/paymenthub-browser:latest
```

If the GHCR image is private, authenticate first:

```bash
echo "$GITHUB_TOKEN" | docker login ghcr.io -u haipham22 --password-stdin
```

Run the image and inject config:

```bash
docker run --rm -p 3000:3000 \
  --env-file .env \
  -e HOST=0.0.0.0 \
  -e PORT=3000 \
  onepay-vietqr-pwa:latest
```

## Deploying for phone/PWA testing

Because camera access and PWA installation require a secure context, use HTTPS for any non-localhost deployment. Put a reverse proxy such as Caddy, Nginx, Traefik, or your cloud load balancer in front of port `3000` and terminate TLS there.

## PWA installation

Deploy to any HTTPS host, then open the site and use the browser’s **Add to Home Screen / Install app** action.
