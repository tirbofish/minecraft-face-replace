import { useEffect, useRef, useState, type DragEvent } from "react";
import { Check, ChevronDown, Download, Loader2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import "./index.css";
// One source for these pages: the same files are in the repo.
import policy from "../policies/PRIVACY_POLICY.md" with { type: "text" };
import apiDocs from "../docs/API.md" with { type: "text" };
import whatIsThis from "../policies/WHAT_IS_THIS.md" with { type: "text" };

type Step = "upload" | "faces" | "done";
// `head` is the square the Minecraft head will cover, hair included (from the server).
type Face = {
  x: number;
  y: number;
  w: number;
  h: number;
  confidence: number;
  head?: { x: number; y: number; size: number }; // missing from older APIs
};
type Pick = {
  username: string;
  state: "idle" | "loading" | "ok" | "error";
  head?: string; // object URL of the 8x8 head
  error?: string;
  status?: number; // HTTP status of the error, if it came from the server
};
type Progress = { label: string; pct: number | null };

const USERNAME = /^[A-Za-z0-9_]{3,16}$/;
const STEPS: Step[] = ["upload", "faces", "done"];
const REPO = "https://github.com/tirbofish/minecraft-face-replace";

type Page = "app" | "api" | "privacy";
const DOC_PAGES = ["api", "privacy"] as const;
const DOCS: Record<(typeof DOC_PAGES)[number], string> = { api: apiDocs, privacy: policy };

function pageFromHash(): Page {
  const hash = location.hash.slice(1);
  return (DOC_PAGES as readonly string[]).includes(hash) ? (hash as Page) : "app";
}

/** An error to show, with its HTTP status when there is one (for the cat). */
type Problem = { message: string; status?: number };

class HttpError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

async function errorOf(res: Response): Promise<HttpError> {
  if (res.status === 401) return new HttpError("session expired, upload the photo again", 401);
  const body = await res.json().catch(() => null);
  return new HttpError(body?.error ?? `request failed (${res.status})`, res.status);
}

function problemOf(err: unknown): Problem {
  return err instanceof HttpError
    ? { message: err.message, status: err.status }
    : { message: err instanceof Error ? err.message : String(err) };
}

/** Upload with real progress: fetch() cannot report upload progress, XHR can. */
function upload(file: File, onProgress: (p: Progress) => void) {
  return new Promise<{ token: string; faces: Face[] }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/upload");
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) =>
      e.lengthComputable &&
      onProgress({ label: "uploading", pct: Math.round((e.loaded / e.total) * 100) });
    xhr.upload.onload = () => onProgress({ label: "finding faces", pct: null });
    xhr.onload = () =>
      xhr.status < 300
        ? resolve(xhr.response)
        : reject(new HttpError(xhr.response?.error ?? `upload failed (${xhr.status})`, xhr.status));
    xhr.onerror = () => reject(new Error("could not reach the server"));
    const form = new FormData();
    form.append("image", file);
    xhr.send(form);
  });
}

/** head_box() in skin.py when the eyes are unknown: 1.45x the face, bottom at the chin. */
function fallbackHead(f: Face) {
  const size = Math.round(Math.max(f.w, f.h) * 1.45);
  return { x: f.x + Math.floor(f.w / 2) - Math.floor(size / 2), y: f.y + f.h - size, size };
}

/** The square a head covers, as % of the image. The server computes it. */
function headBox(face: Face, W: number, H: number) {
  // An older API sends no `head`. The website and the API deploy separately,
  // so fall back to the same square the server uses, without the eye lineup.
  const head = face.head ?? fallbackHead(face);
  return {
    left: `${(head.x / W) * 100}%`,
    top: `${(head.y / H) * 100}%`,
    width: `${(head.size / W) * 100}%`,
    height: `${(head.size / H) * 100}%`,
  };
}

export function App() {
  const [step, setStep] = useState<Step>("upload");
  // #api and #privacy open those pages directly, so they can be linked to.
  const [page, setPageState] = useState<Page>(() => pageFromHash());
  function setPage(next: Page) {
    setPageState(next);
    history.replaceState(null, "", next === "app" ? location.pathname : `#${next}`);
  }
  const [token, setToken] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [size, setSize] = useState({ w: 1, h: 1 });
  const [faces, setFaces] = useState<Face[]>([]);
  const [picks, setPicks] = useState<Record<number, Pick>>({});
  const [selected, setSelected] = useState<number | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [resultExt, setResultExt] = useState("jpg");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<Problem | null>(null);
  const [dragging, setDragging] = useState(false);

  const timers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const latest = useRef(picks);
  latest.current = picks;

  const busy = progress !== null;
  const ready = Object.values(picks).filter((p) => p.state === "ok").length;
  const pending = Object.values(picks).some((p) => p.state === "loading");

  // Escape deselects the current face.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSelected(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The server keeps the photo only while this page is open: ping it so the
  // session stays alive, and end it when the page closes.
  useEffect(() => {
    if (!token) return;
    const ping = setInterval(async () => {
      const res = await fetch("/api/ping", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => null);
      if (res?.status === 401) reset({ message: "session expired, upload the photo again", status: 401 });
    }, 30_000);
    const end = () => navigator.sendBeacon("/api/end", token);
    window.addEventListener("pagehide", end);
    return () => {
      clearInterval(ping);
      window.removeEventListener("pagehide", end);
    };
  }, [token]);

  function reset(problem: Problem | null = null) {
    if (photo) URL.revokeObjectURL(photo);
    if (result) URL.revokeObjectURL(result);
    setToken(null);
    setPhoto(null);
    setFaces([]);
    setPicks({});
    setResult(null);
    setSelected(null);
    setError(problem);
    setStep("upload");
  }

  async function start(file: File) {
    // A new photo replaces the old one: delete the old one on the server now.
    if (token) navigator.sendBeacon("/api/end", token);
    reset();
    setProgress({ label: "uploading", pct: 0 });
    try {
      const body = await upload(file, setProgress);
      setProgress({ label: "loading photo", pct: null });
      const res = await fetch("/api/image", {
        headers: { Authorization: `Bearer ${body.token}` },
      });
      if (!res.ok) throw await errorOf(res);

      // The server image is EXIF-rotated like the one faces were found in.
      const url = URL.createObjectURL(await res.blob());
      const img = new Image();
      img.src = url;
      await img.decode();

      setToken(body.token);
      setPhoto(url);
      setSize({ w: img.naturalWidth, h: img.naturalHeight });
      setFaces(body.faces);
      setSelected(body.faces.length === 1 ? 0 : null);
      setStep("faces");
    } catch (err) {
      setError(problemOf(err));
    } finally {
      setProgress(null);
    }
  }

  function setUsername(index: number, username: string) {
    clearTimeout(timers.current[index]);
    const old = latest.current[index];
    if (old?.head) URL.revokeObjectURL(old.head);

    if (!username) {
      setPicks(({ [index]: _, ...rest }) => rest);
      return;
    }
    if (!USERNAME.test(username)) {
      const error = username.length < 3 ? undefined : "3 to 16 letters, numbers or _";
      setPicks((p) => ({ ...p, [index]: { username, state: error ? "error" : "idle", error } }));
      return;
    }

    setPicks((p) => ({ ...p, [index]: { username, state: "loading" } }));
    // Wait for typing to pause before asking Mojang.
    timers.current[index] = setTimeout(async () => {
      let next: Pick;
      try {
        const res = await fetch(`/api/head/${username}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        next = res.ok
          ? { username, state: "ok", head: URL.createObjectURL(await res.blob()) }
          : await errorOf(res).then((e) => ({ username, state: "error" as const, error: e.message, status: e.status }));
      } catch {
        next = { username, state: "error", error: "could not reach the server" };
      }
      // Drop the answer if the name changed while it was loading.
      if (latest.current[index]?.username !== username) {
        if (next.head) URL.revokeObjectURL(next.head);
        return;
      }
      setPicks((p) => ({ ...p, [index]: next }));
    }, 400);
  }

  async function overlay() {
    setError(null);
    setProgress({ label: "overlaying heads", pct: null });
    try {
      const heads = Object.entries(picks)
        .filter(([, p]) => p.state === "ok")
        .map(([face, p]) => ({ face: Number(face), username: p.username }));
      const res = await fetch("/api/replace", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ heads }),
      });
      if (!res.ok) throw await errorOf(res);
      if (result) URL.revokeObjectURL(result);
      const blob = await res.blob();
      setResultExt(blob.type === "image/png" ? "png" : "jpg"); // server picks the format
      setResult(URL.createObjectURL(blob));
      setStep("done");
    } catch (err) {
      setError(problemOf(err));
    } finally {
      setProgress(null);
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file && !busy) start(file);
  }

  const canGo = { upload: !busy, faces: !busy && !!token, done: !busy && !!result };
  const pick = selected !== null ? picks[selected] : undefined;

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-4xl flex-col px-4 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3 py-5">
        <h1 className="text-lg font-semibold tracking-tight">
          <button type="button" onClick={() => setPage("app")}>
            mc face
          </button>
        </h1>
        <div className="flex flex-wrap items-center gap-1">
          <nav aria-label="steps" className="flex gap-1">
            {STEPS.map((s) => (
              <button
                key={s}
                type="button"
                disabled={!canGo[s]}
                aria-current={page === "app" && step === s ? "step" : undefined}
                onClick={() => {
                  setPage("app");
                  setStep(s);
                }}
                className={cn(
                  "rounded-md px-2 py-1.5 text-sm transition-colors sm:px-3 disabled:opacity-30",
                  page === "app" && step === s
                    ? "bg-secondary text-foreground"
                    : "text-muted-foreground enabled:hover:text-foreground",
                )}
              >
                {s}
              </button>
            ))}
          </nav>
          <span aria-hidden className="mx-2 h-4 w-px bg-border" />
          {DOC_PAGES.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={page === p}
              onClick={() => setPage(page === p ? "app" : p)}
              className={cn(
                "rounded-md px-2 py-1.5 text-sm transition-colors sm:px-3",
                page === p ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {p}
            </button>
          ))}
          <a
            href={REPO}
            target="_blank"
            rel="noreferrer"
            aria-label="source code on github"
            className="rounded-md p-2 text-muted-foreground transition-colors hover:text-foreground"
          >
            <GitHubMark className="size-4" />
          </a>
        </div>
      </header>

      {page !== "app" && (
        <Doc title={page} text={DOCS[page]} onBack={() => setPage("app")} />
      )}

      {/* hidden, not removed, so the photo and picks survive a visit to the docs */}
      <main hidden={page !== "app"} className="flex flex-1 flex-col gap-4 pb-10">
        {step === "upload" && (
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={cn(
              "flex min-h-[60vh] flex-col items-center justify-center gap-4 rounded-lg border border-dashed border-white/25 p-6 text-center transition-colors",
              busy ? "cursor-wait" : "cursor-pointer hover:border-ring",
              dragging && "border-foreground bg-secondary",
            )}
          >
            <input
              id="photo"
              type="file"
              accept="image/png,image/jpeg"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = ""; // allow picking the same file again
                if (file) start(file);
              }}
            />
            {progress ? (
              <ProgressBar progress={progress} />
            ) : (
              <>
                <span className="text-base">drop a photo here, or click to pick one</span>
                <span className="text-sm text-muted-foreground">png or jpg, up to 10 MB</span>
              </>
            )}
          </label>
        )}

        {step === "upload" && (
          <details className="group rounded-lg border px-4 py-3 text-[15px] leading-relaxed">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm [&::-webkit-details-marker]:hidden">
              what is this website?
              <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <div className="flex flex-col gap-3 pt-3">
              <DocBody text={whatIsThis} />
            </div>
          </details>
        )}

        {step === "faces" && photo && (
          <>
            <div
              className="relative mx-auto w-full overflow-hidden rounded-lg"
              style={{ maxWidth: `min(100%, calc(65vh * ${size.w / size.h}))` }}
            >
              <img src={photo} alt="your photo" className="block w-full rounded-lg" />
              {faces.map((f, i) => {
                const p = picks[i];
                return (
                  <button
                    key={i}
                    type="button"
                    aria-label={`face ${i + 1}${p?.state === "ok" ? `, ${p.username}` : ""}`}
                    aria-pressed={selected === i}
                    onClick={() => setSelected(selected === i ? null : i)}
                    style={headBox(f, size.w, size.h)}
                    className={cn(
                      "absolute rounded-sm transition-[outline-color] outline-offset-2",
                      selected === i
                        ? "outline-2 outline-white"
                        : "outline-1 outline-dashed outline-white/70 hover:outline-white",
                    )}
                  >
                    {p?.head && (
                      <img
                        src={p.head}
                        alt=""
                        className="size-full [image-rendering:pixelated]"
                      />
                    )}
                    {p?.state === "loading" && (
                      <Loader2 className="absolute inset-0 m-auto size-5 animate-spin text-white" />
                    )}
                  </button>
                );
              })}
            </div>

            {faces.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">
                  no faces found, so the photo stays as it is
                </p>
                <Button variant="outline" onClick={() => setStep("upload")}>
                  pick another photo
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
                <div className="flex min-h-[4.5rem] flex-1 flex-col justify-end gap-2">
                  {selected === null ? (
                    <p className="text-sm text-muted-foreground">
                      click a face to give it a minecraft head. faces you skip stay as they are.
                    </p>
                  ) : (
                    <>
                      <Label htmlFor="username">face {selected + 1}: minecraft username</Label>
                      <div className="flex items-center gap-2">
                        <Input
                          key={selected}
                          id="username"
                          autoFocus
                          placeholder="Notch"
                          maxLength={16}
                          autoComplete="off"
                          spellCheck={false}
                          value={pick?.username ?? ""}
                          onChange={(e) => setUsername(selected, e.target.value.trim())}
                          aria-invalid={pick?.state === "error"}
                          className="text-base"
                        />
                        {pick?.state === "ok" && <Check className="size-4 shrink-0" />}
                        {pick && (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="clear this face"
                            onClick={() => setUsername(selected, "")}
                          >
                            <X />
                          </Button>
                        )}
                      </div>
                      {pick?.state === "error" && (
                        <ErrorCat message={pick.error ?? ""} status={pick.status} small />
                      )}
                    </>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <span className="text-sm whitespace-nowrap text-muted-foreground">
                    {ready} of {faces.length} {faces.length === 1 ? "face" : "faces"}
                  </span>
                  <Button onClick={overlay} disabled={busy || pending || ready === 0}>
                    {busy && <Loader2 className="animate-spin" />}
                    {progress ? progress.label : "overlay"}
                  </Button>
                </div>
              </div>
            )}
          </>
        )}

        {step === "done" && result && (
          <>
            <img
              src={result}
              alt="your photo with minecraft heads"
              className="mx-auto block w-full rounded-lg"
              style={{ maxWidth: `min(100%, calc(65vh * ${size.w / size.h}))` }}
            />
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setStep("faces")}>
                edit faces
              </Button>
              <Button variant="outline" onClick={() => setStep("upload")}>
                new photo
              </Button>
              <Button asChild>
                <a href={result} download={`mc-face.${resultExt}`}>
                  <Download />
                  download
                </a>
              </Button>
            </div>
          </>
        )}

        {error && <ErrorCat message={error.message} status={error.status} />}
      </main>

      <footer className="py-6 text-center text-sm text-muted-foreground">
        made with <span aria-label="love">❤️</span> by{" "}
        <a
          href="https://tirbo.fish"
          target="_blank"
          rel="noreferrer"
          className="text-foreground underline-offset-4 hover:underline"
        >
          tirbofish
        </a>
      </footer>
    </div>
  );
}

type Block =
  | { kind: "h"; text: string }
  | { kind: "p"; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "code"; text: string };

/**
 * A tiny reader for the doc files: "## " headings, "- " list items,
 * ``` code fences and paragraphs. Enough for them, no library needed.
 */
function parseDoc(text: string): Block[] {
  text = text.replaceAll("{origin}", location.origin);
  // Bun's dev server hands over .md files as HTML unless md-text.ts is loaded
  // (it only loads at startup). Read that HTML too, so the pages never break.
  if (text.trimStart().startsWith("<")) return blocksFromHtml(text);

  const blocks: Block[] = [];
  const lines = text.replace(/\r/g, "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith("```")) {
      const code: string[] = [];
      while (++i < lines.length && !lines[i]!.startsWith("```")) code.push(lines[i]!);
      blocks.push({ kind: "code", text: code.join("\n") });
    } else if (line.startsWith("## ")) {
      blocks.push({ kind: "h", text: line.slice(3) });
    } else if (line.startsWith("- ")) {
      const last = blocks.at(-1);
      if (last?.kind === "ul") last.items.push(line.slice(2));
      else blocks.push({ kind: "ul", items: [line.slice(2)] });
    } else if (line.trim()) {
      const last = blocks.at(-1);
      if (last?.kind === "p" && lines[i - 1]?.trim()) last.text += ` ${line.trim()}`;
      else blocks.push({ kind: "p", text: line.trim() });
    }
  }
  return blocks;
}

/** The same blocks, read from markdown that was already turned into HTML. */
function blocksFromHtml(html: string): Block[] {
  // Inline text back to the markdown form Inline reads: <code> becomes `code`.
  const inline = (el: Element) =>
    Array.from(el.childNodes, (n) =>
      n instanceof Element && n.tagName === "CODE" ? `\`${n.textContent}\`` : (n.textContent ?? ""),
    )
      .join("")
      .replace(/\s+/g, " ")
      .trim();

  const body = new DOMParser().parseFromString(html, "text/html").body;
  return Array.from(body.children).flatMap((el): Block[] => {
    if (/^H[1-6]$/.test(el.tagName)) return [{ kind: "h", text: el.textContent ?? "" }];
    if (el.tagName === "UL" || el.tagName === "OL")
      return [{ kind: "ul", items: Array.from(el.querySelectorAll(":scope > li"), inline) }];
    if (el.tagName === "PRE") return [{ kind: "code", text: (el.textContent ?? "").replace(/\n$/, "") }];
    return [{ kind: "p", text: inline(el) }];
  });
}

/** Text with `code` spans. */
function Inline({ text }: { text: string }) {
  return (
    <>
      {text.split("`").map((part, i) =>
        i % 2 ? (
          <code key={i} className="rounded bg-secondary px-1 py-0.5 text-[13px] text-foreground">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** The blocks of a doc file, without a page around them. */
function DocBody({ text }: { text: string }) {
  return (
    <>
        {parseDoc(text).map((b, i) =>
          b.kind === "h" ? (
            <h3 key={i} className="pt-2 text-base font-semibold">
              {b.text.toLowerCase()}
            </h3>
          ) : b.kind === "ul" ? (
            <ul key={i} className="flex list-disc flex-col gap-2 pl-5 text-muted-foreground">
              {b.items.map((item, j) => (
                <li key={j}>
                  <Inline text={item} />
                </li>
              ))}
            </ul>
          ) : b.kind === "code" ? (
            <pre key={i} className="overflow-x-auto rounded-lg border bg-card p-4 text-[13px] leading-relaxed">
              <code>{b.text}</code>
            </pre>
          ) : (
            <p key={i} className="text-muted-foreground">
              <Inline text={b.text} />
            </p>
          ),
        )}
    </>
  );
}

function Doc({ title, text, onBack }: { title: string; text: string; onBack: () => void }) {
  return (
    <article className="flex max-w-2xl flex-1 flex-col gap-4 pb-10 text-[15px] leading-relaxed">
      <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
      <DocBody text={text} />
      <div>
        <Button variant="outline" onClick={onBack}>
          back
        </Button>
      </div>
    </article>
  );
}

/** GitHub's mark. lucide-react 1.x no longer ships brand icons. */
function GitHubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden className={className}>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

/** An error, with its status code as a cat from http.cat when it has one. */
function ErrorCat({ message, status, small }: Problem & { small?: boolean }) {
  return (
    <div role="alert" className="flex flex-col gap-2">
      {status !== undefined && status >= 400 && (
        <img
          src={`https://http.cat/${status}`}
          alt={`http cat ${status}`}
          referrerPolicy="no-referrer"
          className={cn("rounded-md border", small ? "w-40" : "w-full max-w-sm")}
        />
      )}
      <p className="text-sm text-destructive">{message}</p>
    </div>
  );
}

function ProgressBar({ progress }: { progress: Progress }) {
  return (
    <div className="flex w-full max-w-xs flex-col gap-2" role="status" aria-live="polite">
      <div className="flex justify-between text-sm">
        <span>{progress.label}</span>
        {progress.pct !== null && <span className="tabular-nums">{progress.pct}%</span>}
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-secondary">
        <div
          className={cn(
            "h-full bg-foreground transition-[width]",
            progress.pct === null && "w-1/3 animate-[slide_1.2s_ease-in-out_infinite]",
          )}
          style={progress.pct !== null ? { width: `${progress.pct}%` } : undefined}
        />
      </div>
    </div>
  );
}

export default App;
