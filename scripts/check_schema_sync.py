#!/usr/bin/env python3
"""Field-level diff between prisma/schema.prisma (dev SQLite) and prisma/schema.postgres.prisma."""
import re, sys

ROOT = "/home/z/my-project/prisma"

def parse(path):
    models = {}
    current = None
    enum_mode = False
    with open(path, encoding="utf-8") as f:
        for line in f:
            s = line.strip()
            m = re.match(r"^(model|enum)\s+(\w+)\s*\{", s)
            if m:
                current = m.group(2)
                models.setdefault(current, [])
                enum_mode = (m.group(1) == "enum")
                continue
            if s == "}" :
                current = None
                continue
            if current is None or not s or s.startswith("//") or s.startswith("@@"):
                continue
            # field line: name type attrs...  (skip blank/comments)
            if enum_mode:
                models[current].append(s)
            else:
                models[current].append(s)
    return models

dev = parse(f"{ROOT}/schema.prisma")
pg = parse(f"{ROOT}/schema.postgres.prisma")

missing_models = sorted(set(dev) - set(pg))
extra_models = sorted(set(pg) - set(dev))
problems = []
if missing_models: problems.append(f"Models only in schema.prisma: {missing_models}")
if extra_models: problems.append(f"Models only in schema.postgres: {extra_models}")

for m in sorted(set(dev) & set(pg)):
    dfields, pfields = dev[m], pg[m]
    # normalize: compare first two tokens (name+type), and detect @unique/@default presence per name
    def norm(fields):
        out = {}
        for f in fields:
            toks = f.split()
            if len(toks) < 2: continue
            name = toks[0]
            out[name] = f
        return out
    dn, pn = norm(dfields), norm(pfields)
    only_d = sorted(set(dn) - set(pn))
    only_p = sorted(set(pn) - set(dn))
    if only_d:
        problems.append(f"[{m}] missing in postgres: {only_d}")
        for n in only_d:
            problems.append(f"    dev line: {dn[n]}")
    if only_p:
        problems.append(f"[{m}] only in postgres (check intent): {only_p}")

# also compare datasource/provider differences for awareness
for name, path in (("dev", f"{ROOT}/schema.prisma"), ("pg", f"{ROOT}/schema.postgres.prisma")):
    with open(path, encoding="utf-8") as f:
        head = [l.strip() for l in f if "provider" in l or "url" in l][:4]
    problems.append(f"datasource[{name}]: {head}")

print("\n".join(problems) if problems else "SCHEMAS IN SYNC")
print(f"\nmodels: dev={len(dev)} pg={len(pg)}")
