# minecraft-face-replace

a website that allows you to redact your face (or your friends) by overlaying their minecraft skin on-top. this website does not steal any personal data and automatically deletes your photos 3 minutes after your last request (so download quickly). 

it's also an API and a python library. 

## launch

The deployed version already exists under [mcface.tirbo.fish](https://mcface.tirbo.fish), however this guide is mainly for those who want to deploy it themselves. 

Firstly, the python library uses deepface, which in-turn uses onnxruntime. It might require a GPU (or CPU but it'll be slow).

You'll also need Python 3.13 or newer with [uv](https://docs.astral.sh/uv/), and [Bun](https://bun.com) 1.4.5 or newer.

```bash
uv sync
bun install
```

Start the API and the website in two terminals:

```bash
uv run src/main.py   # API on http://127.0.0.1:5000
bun dev              # website on http://localhost:3000
```

Open http://localhost:3000. The first upload will take longer because DeepFace downloads its face detection weights.

## configuration
| Variable | Used by | Default | What it does |
|---|---|---|---|
| `PORT` | Bun | `3000` | Port of the Bun server |
| `FLASK_URL` | Bun | `http://127.0.0.1:5000` | Where Bun forwards `/api` requests |
| `TRUST_PROXY` | Bun | off| Set to `1` behind a proxy such as Cloudflare, so rate
limits count the client IP from `X-Forwarded-For` instead of the proxy's |
| `MAX_DETECTIONS` | Flask | `2` | Face detections allowed at once |
| `DETECTION_WAIT` | Flask | `20` | Seconds an upload waits for a free detection before it gets `503` |

# license

This website is licensed under the MIT license