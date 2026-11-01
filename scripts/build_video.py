#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""تجميع الفيديو الترويجي: Ken Burns على الشوتات الحقيقية + كابشنز + انتقالات + موسيقى"""
import subprocess, os

A = "/tmp/nkvideo/assets"
I = "/home/z/my-project/scripts/showcase_build/images"
T = "/tmp/nkvideo/scenes"
os.makedirs(T, exist_ok=True)

FPS = 30
XF = 0.7

# (صورة، كابشن أو None، المدة)
SCENES = [
    (f"{A}/brand_open.png",  None,                6.5),
    (f"{I}/login.png",       f"{A}/cap_login.png",      8.0),
    (f"{I}/portal.png",      f"{A}/cap_portal.png",     8.5),
    (f"{I}/wallet.png",      f"{A}/cap_wallet.png",     8.5),
    (f"{I}/groups.png",      f"{A}/cap_groups.png",     7.5),
    (f"{I}/attendance.png",  f"{A}/cap_attendance.png", 8.5),
    (f"{I}/students.png",    f"{A}/cap_students.png",   7.5),
    (f"{I}/site.png",        f"{A}/cap_site.png",       8.5),
    (f"{A}/brand_close.png", None,                7.5),
]

def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        print("FFMPEG ERROR:\n", r.stderr[-1800:])
        raise SystemExit(1)

def render_scene(idx, img, cap, dur):
    frames = int(dur * FPS)
    zoom_in = idx % 2 == 0
    z = f"1+0.07*on/{frames}" if zoom_in else f"1.07-0.07*on/{frames}"
    out = f"{T}/s{idx:02d}.mp4"
    if cap:
        fc = (
            f"[0:v]scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,"
            f"gblur=sigma=38,eq=brightness=-0.07:saturation=0.8[bg];"
            f"[1:v]scale=1810:980:force_original_aspect_ratio=decrease,"
            f"pad=1810:980:(ow-iw)/2:(oh-ih)/2:color=navy@0.0,"
            f"zoompan=z='{z}':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d={frames}:s=1660x900:fps={FPS}[fg];"
            f"[2:v]format=rgba,fade=t=in:st=0.5:d=0.6:alpha=1[cap];"
            f"[bg][fg]overlay=(W-w)/2:(H-h)/2[comp];"
            f"[comp][cap]overlay=0:0:format=auto,format=yuv420p[v]"
        )
        cmd = ["ffmpeg", "-y", "-loop", "1", "-t", str(dur), "-i", img,
               "-loop", "1", "-t", str(dur), "-i", img,
               "-loop", "1", "-t", str(dur), "-i", cap,
               "-filter_complex", fc, "-map", "[v]",
               "-t", str(dur), "-r", str(FPS), "-c:v", "libx264", "-preset", "medium", "-crf", "20", out]
    else:
        fc = (
            f"[0:v]scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,"
            f"gblur=sigma=38,eq=brightness=-0.07:saturation=0.8[bg];"
            f"[1:v]scale=1810:980:force_original_aspect_ratio=decrease,"
            f"zoompan=z='{z}':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d={frames}:s=1660x900:fps={FPS}[fg];"
            f"[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p[v]"
        )
        cmd = ["ffmpeg", "-y", "-loop", "1", "-t", str(dur), "-i", img,
               "-loop", "1", "-t", str(dur), "-i", img,
               "-filter_complex", fc, "-map", "[v]",
               "-t", str(dur), "-r", str(FPS), "-c:v", "libx264", "-preset", "medium", "-crf", "20", out]
    run(cmd)
    print("scene", idx, "ok", dur, "s")

for i, (img, cap, dur) in enumerate(SCENES):
    render_scene(i, img, cap, dur)

# ===== التجميع مع xfade =====
inputs = []
for i in range(len(SCENES)):
    inputs += ["-i", f"{T}/s{i:02d}.mp4"]

offsets = []
acc = 0.0
for i, (_, _, d) in enumerate(SCENES[:-1]):
    acc += d - XF
    offsets.append(round(acc, 3))

parts = []
prev = "[0:v]"
for i in range(1, len(SCENES)):
    trans = "fadeblack" if i == len(SCENES)-1 else "fade"
    outl = f"[x{i}]" if i < len(SCENES)-1 else "[vx]"
    parts.append(f"{prev}[{i}:v]xfade=transition={trans}:duration={XF}:offset={offsets[i-1]}{outl}")
    prev = f"[x{i}]"
fc = ";".join(parts)

final = "/tmp/nkvideo/Alnokhba_System_Showcase.mp4"
cmd = (["ffmpeg", "-y"] + inputs +
       ["-i", "/tmp/nkvideo/music.wav",
        "-filter_complex",
        fc + f";[vx]format=yuv420p[v];[9:a]afade=t=out:st={offsets[-1]-1}:d=4[a]",
        "-map", "[v]", "-map", "[a]",
        "-c:v", "libx264", "-preset", "medium", "-crf", "20",
        "-c:a", "aac", "-b:a", "160k",
        "-movflags", "+faststart", "-t", str(offsets[-1] + SCENES[-1][2]),
        final])
run(cmd)
print("FINAL:", final)
