#!/usr/bin/env python3
"""Render the BeckCloud wiki vault to static HTML for wiki.becklab.cloud. (v2)

Source of truth: ~/.openclaw/wiki/main/syntheses/*.md (Nova files pages via
wiki_apply). Output: beck-cloud/flux/infrastructure/webapps/wiki/html/*.html
+ generated kustomization.yaml with the matching configMapGenerator file list.

v2 fixes: sidebar layout + prev/next pager + per-page heading TOC; the
auto-appended "## Related" block is replaced by sources chips that resolve —
repo docs link to GitHub blob URLs, the internal audit snapshot gets published
as its own page. All .md links rewritten to .html; link check runs before exit.

Usage:
  /var/tmp/wiki-render-venv/bin/python apps-source/scripts/render-wiki.py \
      [--vault ~/.openclaw/wiki/main] [--repo beck-cloud] [--skip-check]

After rendering: git add + commit + push; Flux `infrastructure` (1m) applies.
"""
import argparse, datetime, html as H, pathlib, re, subprocess, sys

import markdown as md

GROUPS = [
    ("Start", ["beckcloud-cluster-wiki-index"]),
    ("Platform", [
        "beckcloud-hosts-physical-topology",
        "beckcloud-service-catalog",
        "beckcloud-gitops-provisioning-workflows",
        "beckcloud-storage-backups",
    ]),
 ("Network", [
        "beckcloud-network-topology-traffic-paths",
        "beckcloud-firewall-rules-all-layers",
        "beckcloud-edge-ingress-traefik-tls",
    ]),
    ("Security", [
        "beckcloud-identity-sso-rbac",
        "beckcloud-network-security-policies",
    ]),
]

GH_BLOB = "https://github.com/yappingboy/beck-cloud/blob/main/"

CSS = """
:root{color-scheme:dark;--bg:#0d1117;--panel:#161b22;--tx:#c9d1d9;--dim:#8b949e;--acc:#58a6ff;--bd:#30363d}
*{box-sizing:border-box}body{margin:0;font:15px/1.7 -apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:var(--bg);color:var(--tx)}
a{color:var(--acc);text-decoration:none}a:hover{text-decoration:underline}
.layout{display:grid;grid-template-columns:250px minmax(0,1fr) 220px;max-width:1400px;margin:0 auto}
aside{position:sticky;top:0;height:100vh;overflow-y:auto;border-right:1px solid var(--bd);padding:1.1rem .9rem}
.brand{font-weight:700;color:#fff;font-size:1.02rem;padding:.2rem .5rem .1rem}
.brand small{display:block;color:var(--dim);font-weight:400;font-size:.72rem;margin-top:2px}
aside h3{color:var(--dim);font-size:.68rem;letter-spacing:.09em;text-transform:uppercase;margin:1.1rem .5rem .3rem}
aside a{display:block;color:var(--tx);font-size:.84rem;padding:.3rem .55rem;border-radius:6px;line-height:1.35}
aside a:hover{background:var(--panel);text-decoration:none}
aside a.cur{background:#1f6feb;color:#fff}
.genstamp{color:var(--dim);font-size:.68rem;margin:1.4rem .5rem 1rem}
main{padding:1.4rem 2.2rem 4rem;min-width:0}
article{max-width:860px}
.toc{position:sticky;top:0;height:100vh;overflow-y:auto;padding:1.6rem .8rem;font-size:.78rem}
.toc b{display:block;color:var(--dim);font-size:.68rem;letter-spacing:.09em;text-transform:uppercase;margin-bottom:.5rem}
.toc a{display:block;color:var(--dim);padding:.14rem 0;line-height:1.35}
.toc a:hover{color:var(--acc)}
h1{font-size:1.55rem;line-height:1.3;margin:.2rem 0 1rem}
h2{font-size:1.13rem;margin-top:2.2rem;border-bottom:1px solid var(--bd);padding-bottom:.3rem;scroll-margin-top:1rem}
h3{font-size:.97rem;margin-top:1.6rem}
h2 .pil,h3 .pil{opacity:0;font-size:.8em;margin-left:.35rem}
h2:hover .pil,h3:hover .pil{opacity:.6}
code{background:var(--panel);border:1px solid var(--bd);border-radius:5px;padding:.08em .35em;font-size:.84em}
pre{background:var(--panel);border:1px solid var(--bd);border-radius:8px;padding:.85rem 1rem;overflow-x:auto;line-height:1.5}
pre code{border:0;background:none;padding:0}
table{border-collapse:collapse;margin:.8rem 0;font-size:.85rem}
th,td{border:1px solid var(--bd);padding:.4rem .65rem;text-align:left;vertical-align:top}
th{background:var(--panel);white-space:nowrap}
blockquote{border-left:3px solid var(--acc);margin:.8rem 0;padding:.1rem .9rem;color:var(--dim)}
hr{border:0;border-top:1px solid var(--bd);margin:2rem 0}
.pager{display:flex;justify-content:space-between;gap:1rem;margin:2.6rem 0 1.2rem;border-top:1px solid var(--bd);padding-top:1rem;font-size:.85rem}
.pager .lbl{display:block;color:var(--dim);font-size:.68rem;text-transform:uppercase;letter-spacing:.08em}
.pager a{max-width:46%}
.pager .next{text-align:right;margin-left:auto}
.sources{margin-top:1.4rem;font-size:.8rem;color:var(--dim)}
.sources .chip{display:inline-block;background:var(--panel);border:1px solid var(--bd);border-radius:99px;padding:.12rem .6rem;margin:.18rem .25rem .18rem 0;color:var(--tx);font-size:.76rem}
.sources .chip:hover{border-color:var(--acc)}
.sources .chip i{font-style:normal;color:var(--dim);margin-left:.25rem;font-size:.9em}
@media(max-width:1150px){.layout{grid-template-columns:230px minmax(0,1fr)}.toc{display:none}}
@media(max-width:820px){.layout{display:block}aside{position:static;height:auto;border-right:0;border-bottom:1px solid var(--bd)}
aside nav{display:flex;gap:.4rem;overflow-x:auto;padding-bottom:.5rem}aside a{white-space:nowrap}aside h3{display:none}main{padding:1rem 1rem 3rem}}
"""

PAGE = """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title} · BeckCloud Wiki</title><style>{css}</style></head>
<body><div class="layout">
<aside><div class="brand">BeckCloud Wiki<small>private · admin SSO · Nova-generated</small></div>
<nav>{nav}</nav><div class="genstamp">generated {ts}<br>from wiki vault</div></aside>
<main><article>
{body}
<div class="pager">{pager}</div>
{sources}
<p class="sources">Pages are generated by Nova from the OpenClaw wiki vault —
edit at the source (<code>wiki_apply</code>), then re-run
<code>render-wiki.py</code>. Commit <code>{commit}</code> · {ts}.</p>
</article></main>
<aside class="toc"><b>On this page</b>{toc}</aside>
</div></body></html>
"""


def parse_frontmatter(text):
    m = re.match(r"^---\n(.*?)\n---\n", text, re.S)
    if not m:
        return {}, text
    meta, key = {}, None
    for line in m.group(1).splitlines():
        lm = re.match(r"^(\w+):\s*(.*)$", line)
        if lm:
            key, val = lm.group(1), lm.group(2).strip().strip('"')
            if val:
                meta[key] = val
            else:
                meta[key] = []
        elif re.match(r"^\s+-\s+", line) and key:
            if isinstance(meta.get(key), list):
                meta[key].append(line.split("-", 1)[1].strip())
    return meta, text[m.end():]


def strip_related(body):
    body = re.sub(r"\n<!-- openclaw:wiki:related:start -->.*?<!-- openclaw:wiki:related:end -->\s*", "\n", body, flags=re.S)
    body = re.sub(r"\n#+ Related\s*\n(?=\s*(?:#+ |\Z))", "\n", body)
    return body


def slugify(t):
    s = re.sub(r"[^a-z0-9 -]", "", t.lower())
    return re.sub(r"\s+", "-", s).strip("-")[:60]


def add_heading_ids_and_toc(body_html):
    toc = []
    def repl(m):
        level, attrs, inner = m.group(1), m.group(2), m.group(3)
        text = re.sub(r"<[^>]+>", "", inner)
        hid = slugify(text)
        if level == "2":
            toc.append((hid, text))
        return f'<h{level} id="{hid}"{attrs}>{inner}<a class="pil" href="#{hid}">¶</a></h{level}>'
    body_html = re.sub(r"<h([23])([^>]*)>(.*?)</h\1>", repl, body_html, flags=re.S)
    return body_html, toc


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--vault", default=str(pathlib.Path.home() / ".openclaw/wiki/main"))
    ap.add_argument("--repo", default=str(pathlib.Path.home() / ".openclaw/workspace/beck-cloud"))
    ap.add_argument("--skip-check", action="store_true")
    args = ap.parse_args()

    vault = pathlib.Path(args.vault).expanduser()
    repo = pathlib.Path(args.repo).expanduser()
    outdir = repo / "flux/infrastructure/webapps/wiki/html"
    outdir.mkdir(parents=True, exist_ok=True)
    for old in outdir.glob("*.html"):
        old.unlink()

    commit = subprocess.run(["git", "-C", str(repo), "rev-parse", "--short", "HEAD"],
                            capture_output=True, text=True).stdout.strip() or "dev"
    ts = datetime.date.today().isoformat()

    # --- source pages: id -> (label, url or out-html-name) ---
    src_meta = {}
    for f in (vault / "sources").glob("*.md"):
        if f.stem == "index":
            continue  # vault autoindex, not an ingested source
        meta, body = parse_frontmatter(f.read_text(encoding="utf-8"))
        sid = meta.get("id", f"source.{f.stem}")
        path = meta.get("sourcePath", "")
        if "/beck-cloud/" in path:
            rel = path.split("/beck-cloud/", 1)[1]
            src_meta[sid] = (pathlib.PurePath(path).stem, GH_BLOB + rel, "github")
        else:
            # internal artifact (Nova audit snapshot): publish as its own page
            inner = body.split("## Content", 1)[-1] if "## Content" in body else body
            inner = strip_related(inner)
            inner = re.sub(r"\(\.\./syntheses/(beckcloud-[a-z0-9-]+)\.md\)", r"(\1.html)", inner)
            conv = md.Markdown(extensions=["tables", "fenced_code", "sane_lists"])
            b_html, _ = add_heading_ids_and_toc(conv.convert(inner))
            (outdir / f"source-{f.stem}.html").write_text(PAGE.format(
                title=f"Source: {meta.get('title', f.stem)}", css=CSS, ts=ts,
                nav="", toc="", sources="", pager="", commit=commit,
                body=f'<h1>Source: {H.escape(meta.get("title", f.stem))}</h1>'
                     f'<p class="sources">Internal vault artifact · original path '
                     f'<code>{H.escape(path)}</code> · <a href="index.html">← back to wiki</a></p>'
                     + b_html), encoding="utf-8")
            src_meta[sid] = (meta.get("title", f.stem), f"source-{f.stem}.html", "internal")

    # --- synthesis pages ---
    pages = {}
    for f in sorted((vault / "syntheses").glob("*.md")):
        if f.stem == "index":
            continue  # vault autoindex, not a synthesis page
        meta, body = parse_frontmatter(f.read_text(encoding="utf-8"))
        pages[f.stem] = (meta.get("title", f.stem), strip_related(body), meta.get("sourceIds", []))

    order = [s for _, slugs in GROUPS for s in slugs if s in pages]
    extra = sorted(s for s in pages if s not in order)
    order += extra
    missing = [s for _, slugs in GROUPS for s in slugs if s not in pages]
    if missing:
        print(f"WARN missing pages: {missing}", file=sys.stderr)

    def nav_html(cur):
        out = []
        for gname, slugs in GROUPS:
            items = [s for s in slugs if s in pages]
            if not items:
                continue
            out.append(f"<h3>{gname}</h3>")
            for s in items:
                short = re.sub(r"^BeckCloud(?: Cluster Wiki)? — ", "", pages[s][0])
                if s == "beckcloud-cluster-wiki-index":
                    short = "Index"
                cls = ' class="cur"' if s == cur else ""
                href = "index.html" if s == "beckcloud-cluster-wiki-index" else f"{s}.html"
                out.append(f'<a href="{href}"{cls}>{H.escape(short)}</a>')
        return "".join(out)

    def fix_links(body, slug):
        # vault-relative links → site URLs
        body = re.sub(r"\((beckcloud-[a-z0-9-]+)\.md\)", r"(\1.html)", body)
        body = re.sub(r"\(\.\./sources/([a-z0-9-]+)\.md\)", r"(source-\1.html)", body)
        # bold titles in index → links (full and short forms)
        for s2 in order:
            if s2 == slug:
                continue
            t = pages[s2][0]
            short = re.sub(r"^BeckCloud(?: Cluster Wiki)? — ", "", t)
            for variant in {t, short}:
                body = body.replace(f"**{variant}**", f"[{variant}]({s2}.html)")
        return body

    written = []
    for i, slug in enumerate(order):
        title, body, sids = pages[slug]
        conv = md.Markdown(extensions=["tables", "fenced_code", "sane_lists"])
        body_html, toc = add_heading_ids_and_toc(conv.convert(fix_links(body, slug)))
        prev_s, next_s = (order[i - 1] if i else None, order[i + 1] if i + 1 < len(order) else None)
        pager = []
        for tgt, lbl, cls in ((prev_s, "← Prev", "prev"), (next_s, "Next →", "next")):
            if tgt:
                href = "index.html" if tgt == "beckcloud-cluster-wiki-index" else f"{tgt}.html"
                short = re.sub(r"^BeckCloud(?: Cluster Wiki)? — ", "", pages[tgt][0])
                pager.append(f'<a class="{cls}" href="{href}"><span class="lbl">{lbl}</span>{H.escape(short)}</a>')
        chips = []
        for sid in sids:
            if sid in src_meta:
                label, url, kind = src_meta[sid]
                chips.append(f'<a class="chip" href="{url}">{H.escape(label)}<i>{kind}</i></a>')
        sources_block = ('<div class="sources"><b>Sources:</b> ' + "".join(chips) + "</div>") if chips else ""
        toc_html = "".join(f'<a href="#{h}">{H.escape(t)}</a>' for h, t in toc)
        fname = "index.html" if slug == "beckcloud-cluster-wiki-index" else f"{slug}.html"
        (outdir / fname).write_text(PAGE.format(
            title=H.escape(title), css=CSS, ts=ts, nav=nav_html(slug),
            pager="".join(pager), sources=sources_block, toc=toc_html,
            body=body_html, commit=commit), encoding="utf-8")
        written.append(fname)

    # index source chips for the audit snapshot aren't needed; done
    files = sorted(written + [p.name for p in outdir.glob("source-*.html")])
    kut = [
        "# GENERATED by apps-source/scripts/render-wiki.py — do not hand-edit html/ or this file list.",
        "apiVersion: kustomize.config.k8s.io/v1beta1",
        "kind: Kustomization",
        "namespace: webapps",
        "resources:",
        "  - deployment.yaml",
        "  - service.yaml",
        "  - certificate.yaml",
        "  - ingressroute.yaml",
        "configMapGenerator:",
        "  - name: wiki-html",
        "    files:",
    ] + [f"      - html/{f}" for f in files] + [""]
    (outdir.parent / "kustomization.yaml").write_text("\n".join(kut), encoding="utf-8")
    print(f"rendered {len(written)} pages + {len(files)-len(written)} source page(s) -> {outdir}")

    # --- link check: every local href must exist, http(s) well-formed ---
    if not args.skip_check:
        bad = []
        for f in outdir.glob("*.html"):
            for href in re.findall(r'href="([^"#]+?)(?:#[^"]*)?"', f.read_text(encoding="utf-8")):
                if href.startswith(("https://", "http://")):
                    if not re.match(r"^https?://[\w./%+&?=~-]+$", href):
                        bad.append(f"{f.name}: malformed {href}")
                elif href.endswith(".html"):
                    if not (outdir / href).exists():
                        bad.append(f"{f.name}: missing target {href}")
                elif not href.startswith(("mailto:", "#")):
                    bad.append(f"{f.name}: non-web href {href}")
        if bad:
            print("LINK CHECK FAILED:\n  " + "\n  ".join(sorted(set(bad))[:40]), file=sys.stderr)
            sys.exit(1)
        print("link check OK")


if __name__ == "__main__":
    main()
