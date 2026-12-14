#!/usr/bin/env python3
"""Draws every D3 chart in one or more card JSON files with the app's real offline chart page, in headless Chrome,
at the width the phone gives a chart (300 px, saved at 2x), and saves a PNG per chart so you can LOOK at it. Also reports charts that failed to draw.
usage: viz-shot.py <card.json | dir of card json> <out-dir> [--light]
Card JSON = what a Feature returns (PackTesting.assertVisuals writes them to app/build/kp-cards/)."""
import json, os, sys, glob, shutil, subprocess, tempfile, re
import html as html_lib
WIDTH = 300   # CSS px a chart gets inside a card on the phone
CHROME = os.environ.get("CHROME") or shutil.which("google-chrome") or shutil.which("chromium") or "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
viz = os.path.join(root, "app/src/main/assets/viz")
src, out = sys.argv[1], sys.argv[2]
theme = "light" if "--light" in sys.argv else "dark"
os.makedirs(out, exist_ok=True)
files = sorted(glob.glob(os.path.join(src, "*.json"))) if os.path.isdir(src) else [src]
tmp = tempfile.mkdtemp(prefix="kpviz")
shutil.copytree(viz, os.path.join(tmp, "viz"))
html = open(os.path.join(viz, "viz.html"), encoding="utf-8").read()
bg = "#F7F8FA" if theme == "light" else "#11151E"
ok = bad = 0
for f in files:
    try: card = json.load(open(f, encoding="utf-8"))
    except Exception as e: print("SKIP", f, e); continue
    if card.get("error"): print("ERROR-CARD", os.path.basename(f), "::", str(card["error"])[:160]); bad += 1; continue
    blocks = (card.get("card") or {}).get("blocks") or []
    n = 0
    for b in blocks:
        if b.get("type") != "viz": continue
        n += 1
        h = int(b.get("height") or 180)
        spec = {"type": b["viz"], "height": h, "data": b.get("data") or {}, "theme": theme}
        # d3 animates on requestAnimationFrame, which headless Chrome advances unreliably under load (charts were caught
        # half-drawn). Without it d3 falls back to setTimeout, which the virtual-time budget runs to the end.
        page = html.replace("<head>", "<head><script>window.requestAnimationFrame = undefined;</script>", 1)
        page = page.replace("</body>", "<style>html,body{background:%s !important}</style><script>window.addEventListener('load',function(){render(%s);});</script></body>" % (bg, json.dumps(spec)))
        name = "%s__%d_%s" % (os.path.splitext(os.path.basename(f))[0], n, b["viz"])
        hp = os.path.join(tmp, "viz", name + ".html"); open(hp, "w", encoding="utf-8").write(page)
        # The phone draws a chart about 300 CSS px wide (S24 Ultra: 384dp screen, card padding off). Headless Chrome won't
        # make a window that narrow, so the chart page sits in a 300px frame - the width it really gets in the app.
        wp = os.path.join(tmp, "viz", name + "__w.html")
        open(wp, "w", encoding="utf-8").write(
            "<!doctype html><html><body style='margin:0;background:%s'><iframe id='f' src='%s.html' style='width:%dpx;height:%dpx;border:0;display:block;margin:0 auto'></iframe>"
            "<pre id='probe' style='display:none'></pre><script>window.addEventListener('load',function(){setTimeout(function(){try{document.getElementById('probe').textContent="
            "document.getElementById('f').contentDocument.documentElement.outerHTML}catch(e){document.getElementById('probe').textContent='PROBE-ERROR '+e}},1500)})</script></body></html>"
            % (bg, name, WIDTH, h + 24))
        png = os.path.join(out, name + ".png")
        common = [CHROME, "--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", "--allow-file-access-from-files", "--force-device-scale-factor=2",
                  "--user-data-dir=" + os.path.join(tmp, "profile"), "--window-size=520,%d" % (h + 24), "--virtual-time-budget=9000"]
        dom = html_lib.unescape(subprocess.run(common + ["--dump-dom", "file://" + wp], capture_output=True, text=True, timeout=90).stdout)
        subprocess.run(common + ["--screenshot=" + png, "file://" + wp], capture_output=True, text=True, timeout=90)
        subprocess.run(["sips", "-c", str(2 * (h + 24)), str(2 * WIDTH), png], capture_output=True, text=True)   # centre crop = the frame
        marks = len(re.findall(r"<(rect|path|circle|line|text|polygon)\b", dom))
        unavailable = ">Chart unavailable</text>" in dom
        if unavailable or marks < 3:
            bad += 1; print("FAIL", name, "→ chart did not draw (%d marks)%s" % (marks, " [renderer missing or threw]" if unavailable else " [nothing visible: check the data shape the renderer expects]"))
        else:
            ok += 1; print("OK  ", name, "→ %d marks → %s" % (marks, png))
    if n == 0: print("NO-D3", os.path.basename(f), "(card has no D3 chart)")
shutil.rmtree(tmp, ignore_errors=True)
print("charts drawn: %d, failed: %d" % (ok, bad))
sys.exit(1 if bad else 0)
