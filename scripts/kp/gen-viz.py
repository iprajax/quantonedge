#!/usr/bin/env python3
"""Regenerates the chart plug-in manifest inside assets/viz/viz.html from the r_*.js files next to it.
Each plug-in file defines one or more `R.<type> = function`; the page loads only the file a card asks for."""
import re, glob, os, json, sys
root = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "..")
viz = os.path.join(root, "app/src/main/assets/viz")
html_path = os.path.join(viz, "viz.html")
html = open(html_path, encoding="utf-8").read()
core = set(re.findall(r"^\s{2}(\w+)\s*\(d, h\)|^\s{2}(\w+):\s*(?:function)?\s*\(", html, flags=re.M))
plugins = {}
for f in sorted(glob.glob(os.path.join(viz, "r_*.js"))):
    name = os.path.basename(f)
    types = re.findall(r"\bR\.(\w+)\s*=\s*function", open(f, encoding="utf-8").read())
    if not types:
        sys.exit(f"{name}: defines no `R.<type> = function`")
    for t in types:
        if t in plugins and plugins[t] != name:
            sys.exit(f"chart type '{t}' is defined in both {plugins[t]} and {name}")
        plugins[t] = name
body = "const PLUGINS = {\n" + "".join(f'  {json.dumps(t)}: {json.dumps(n)},\n' for t, n in sorted(plugins.items())) + "};"
a, b = "<!-- plugins -->", "<!-- /plugins -->"
i, j = html.index(a), html.index(b)
html = html[: i + len(a)] + "\n<script>\n" + body + "\n</script>\n" + html[j:]
open(html_path, "w", encoding="utf-8").write(html)
print(f"viz.html: {len(plugins)} plug-in chart types in {len(set(plugins.values()))} files")
